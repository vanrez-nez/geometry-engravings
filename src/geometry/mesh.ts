import * as THREE from "three";
import type { MultiPolygon } from "polygon-clipping";
import { normalizedDepth } from "../model/document";
import type { EngravingDocumentV1, MeshPayload, Point } from "../model/types";
import { multiPolygonArea, openRing } from "./contours";
import { resolveReliefPlan, type ReliefWall, type ResolvedReliefPlan } from "./relief-plan";

type Triangle2D = readonly [Point, Point, Point];

export function buildReliefMesh(document: EngravingDocumentV1): MeshPayload {
  const plan = resolveReliefPlan(document);
  const builder = new ReliefMeshBuilder(plan);
  const depthAtLevel = (level: number) => (
    -normalizedDepth(level, document.levels, document.invert) * document.preview.engravingDepth
  );

  for (const region of plan.regions) {
    const triangles = triangulateValidated(region.polygons, plan.epsilon);
    for (const triangle of triangles) builder.addHorizontal(triangle, depthAtLevel(region.level), true);
  }

  for (const wall of plan.walls) {
    const fromZ = depthAtLevel(wall.fromLevel);
    if (wall.toLevel === null) {
      const bottomZ = -document.preview.slabThickness;
      const stops = [
        fromZ,
        ...Array.from({ length: document.levels }, (_, level) => depthAtLevel(level))
          .filter((z) => z < fromZ - plan.epsilon && z > bottomZ + plan.epsilon),
        bottomZ,
      ].sort((a, b) => b - a);
      for (let index = 0; index < stops.length - 1; index += 1) {
        builder.addWall(wall, stops[index]!, stops[index + 1]!);
      }
    } else {
      builder.addWall(wall, fromZ, depthAtLevel(wall.toLevel));
    }
  }

  builder.addBottom(-document.preview.slabThickness);
  return builder.payload();
}

export function triangulateMultiPolygon(multiPolygon: MultiPolygon): Triangle2D[] {
  const result: Triangle2D[] = [];
  for (const polygon of multiPolygon) {
    const rings = polygon.map(openRing).filter((ring) => ring.length >= 3);
    const outer = rings[0];
    if (!outer) continue;
    const holes = rings.slice(1);
    const contour = outer.map((point) => new THREE.Vector2(point[0], point[1]));
    const holeVectors = holes.map((ring) => ring.map((point) => new THREE.Vector2(point[0], point[1])));
    const triangleIndices = THREE.ShapeUtils.triangulateShape(contour, holeVectors);
    const allPoints = [...outer, ...holes.flat()];
    for (const triangle of triangleIndices) {
      const first = triangle[0] === undefined ? undefined : allPoints[triangle[0]];
      const second = triangle[1] === undefined ? undefined : allPoints[triangle[1]];
      const third = triangle[2] === undefined ? undefined : allPoints[triangle[2]];
      if (first && second && third) result.push([first, second, third]);
    }
  }
  return result;
}

function triangulateValidated(multiPolygon: MultiPolygon, epsilon: number): Triangle2D[] {
  const contourPoints = multiPolygon.flatMap((polygon) => polygon.flatMap((ring) => openRing(ring))) as Point[];
  const triangles = splitTrianglesAtCollinearPoints(
    triangulateMultiPolygon(multiPolygon).filter((triangle) => !triangleIsDegenerate(triangle, epsilon)),
    contourPoints,
    epsilon,
  );
  const expectedArea = multiPolygonArea(multiPolygon);
  let triangleArea = 0;
  for (const triangle of triangles) {
    const area = signedTriangleArea(triangle);
    if (triangleIsDegenerate(triangle, epsilon)) {
      throw new Error("Relief triangulation produced an unrepaired zero-area triangle.");
    }
    triangleArea += Math.abs(area);
  }
  const tolerance = Math.max(epsilon * epsilon * 16, expectedArea * 1e-9);
  if (Math.abs(expectedArea - triangleArea) > tolerance) {
    throw new Error(`Relief triangulation covers ${triangleArea}, expected ${expectedArea}.`);
  }
  return triangles;
}

function splitTrianglesAtCollinearPoints(
  triangles: Triangle2D[],
  points: Point[],
  epsilon: number,
): Triangle2D[] {
  let result = triangles;
  for (const point of points) {
    result = result.flatMap((triangle) => {
      const edgeIndex = triangleEdgeContainingPoint(triangle, point, epsilon);
      if (edgeIndex === -1) return [triangle];
      const start = triangle[edgeIndex]!;
      const end = triangle[(edgeIndex + 1) % 3]!;
      const opposite = triangle[(edgeIndex + 2) % 3]!;
      return [
        [start, point, opposite],
        [point, end, opposite],
      ];
    });
  }
  return result;
}

function triangleEdgeContainingPoint(triangle: Triangle2D, point: Point, epsilon: number): number {
  for (let index = 0; index < 3; index += 1) {
    const start = triangle[index]!;
    const end = triangle[(index + 1) % 3]!;
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared <= epsilon * epsilon) continue;
    const t = ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared;
    const endpointTolerance = epsilon / Math.sqrt(lengthSquared);
    if (t <= endpointTolerance || t >= 1 - endpointTolerance) continue;
    const cross = (point[0] - start[0]) * dy - (point[1] - start[1]) * dx;
    if (Math.abs(cross) <= epsilon * Math.sqrt(lengthSquared)) return index;
  }
  return -1;
}

function triangleIsDegenerate(triangle: Triangle2D, epsilon: number): boolean {
  const edgeScale = Math.max(
    Math.hypot(triangle[1][0] - triangle[0][0], triangle[1][1] - triangle[0][1]),
    Math.hypot(triangle[2][0] - triangle[1][0], triangle[2][1] - triangle[1][1]),
    Math.hypot(triangle[0][0] - triangle[2][0], triangle[0][1] - triangle[2][1]),
  );
  return Math.abs(signedTriangleArea(triangle)) <= epsilon * Math.max(edgeScale, epsilon);
}

class ReliefMeshBuilder {
  private readonly positions: number[] = [];
  private readonly indices: number[] = [];
  private readonly vertices = new Map<string, number>();
  private readonly coordinateEpsilon: number;

  constructor(private readonly plan: ResolvedReliefPlan) {
    this.coordinateEpsilon = Math.max(plan.epsilon, 1e-12);
  }

  addHorizontal(triangle: Triangle2D, z: number, upward: boolean): void {
    const vertices = triangle.map((point) => this.vertex(point, z)) as [number, number, number];
    const world = triangle.map((point) => this.worldPoint(point));
    const winding = (world[1]![0] - world[0]![0]) * (world[2]![1] - world[0]![1])
      - (world[1]![1] - world[0]![1]) * (world[2]![0] - world[0]![0]);
    if ((upward && winding < 0) || (!upward && winding > 0)) {
      this.addFace(vertices[0], vertices[2], vertices[1]);
    } else {
      this.addFace(vertices[0], vertices[1], vertices[2]);
    }
  }

  addWall(wall: ReliefWall, fromZ: number, toZ: number): void {
    if (Math.abs(fromZ - toZ) <= this.coordinateEpsilon) return;
    const a = this.vertex(wall.start, fromZ);
    const b = this.vertex(wall.end, fromZ);
    const c = this.vertex(wall.end, toZ);
    const d = this.vertex(wall.start, toZ);
    const start = this.worldPoint(wall.start);
    const end = this.worldPoint(wall.end);
    const desiredDocumentNormal: Point = wall.normalSide === "left"
      ? [-(wall.end[1] - wall.start[1]), wall.end[0] - wall.start[0]]
      : [wall.end[1] - wall.start[1], -(wall.end[0] - wall.start[0])];
    const desiredWorldNormal: Point = desiredDocumentNormal;
    const dz = toZ - fromZ;
    const generatedNormal: Point = [
      (end[1] - start[1]) * dz,
      -(end[0] - start[0]) * dz,
    ];
    const aligned = generatedNormal[0] * desiredWorldNormal[0]
      + generatedNormal[1] * desiredWorldNormal[1] >= 0;
    if (aligned) {
      this.addFace(a, b, c);
      this.addFace(a, c, d);
    } else {
      this.addFace(a, c, b);
      this.addFace(a, d, c);
    }
  }

  addBottom(z: number): void {
    const perimeter = this.plan.walls.filter((wall) => wall.toLevel === null);
    const center: Point = [this.plan.width / 2, this.plan.height / 2];
    for (const wall of perimeter) this.addHorizontal([wall.start, wall.end, center], z, false);
  }

  payload(): MeshPayload {
    return {
      positions: new Float32Array(this.positions),
      indices: new Uint32Array(this.indices),
      vertices: this.positions.length / 3,
      triangles: this.indices.length / 3,
    };
  }

  private vertex(point: Point, z: number): number {
    const [x, y] = this.worldPoint(point);
    const key = [x, y, z].map((value) => Math.round(value / this.coordinateEpsilon)).join(":");
    const existing = this.vertices.get(key);
    if (existing !== undefined) return existing;
    const index = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.vertices.set(key, index);
    return index;
  }

  private worldPoint(point: Point): Point {
    return point;
  }

  private addFace(a: number, b: number, c: number): void {
    if (a === b || b === c || c === a) throw new Error("Relief mesh produced a collapsed face.");
    this.indices.push(a, b, c);
  }
}

function signedTriangleArea(triangle: Triangle2D): number {
  const [a, b, c] = triangle;
  return ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
}
