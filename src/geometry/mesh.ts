import * as THREE from "three";
import polygonClipping, { type MultiPolygon, type Ring } from "polygon-clipping";
import { normalizedDepth } from "../model/document";
import { rectanglePolygon, repeatThresholds, resolveBaseThresholds } from "./contours";
import type { EngravingDocumentV1, MeshPayload } from "../model/types";

export function buildReliefMesh(document: EngravingDocumentV1): MeshPayload {
  const { repeatX, repeatY, engravingDepth, slabThickness } = document.preview;
  const width = document.width * repeatX;
  const height = document.height * repeatY;
  const baseThresholds = resolveBaseThresholds(document);
  const repeatedThresholds = repeatThresholds(
    baseThresholds,
    document.width,
    document.height,
    repeatX,
    repeatY,
  );
  const domain: MultiPolygon = [rectanglePolygon(0, 0, width, height)];
  const tileDomain: MultiPolygon = [rectanglePolygon(0, 0, document.width, document.height)];
  const positions: number[] = [];
  const indices: number[] = [];

  for (let tileY = 0; tileY < repeatY; tileY += 1) {
    for (let tileX = 0; tileX < repeatX; tileX += 1) {
      const offsetX = tileX * document.width;
      const offsetY = tileY * document.height;
      const firstThreshold = baseThresholds[0];
      const surface = firstThreshold?.length
        ? polygonClipping.difference(tileDomain, firstThreshold)
        : tileDomain;
      const surfaceZ = -normalizedDepth(0, document.levels, document.invert) * engravingDepth;
      addHorizontal(translateMultiPolygon(surface, offsetX, offsetY), surfaceZ, true, positions, indices);

      for (let level = 1; level < document.levels; level += 1) {
        const threshold = baseThresholds[level - 1] ?? [];
        const deeper = baseThresholds[level];
        const band = deeper?.length
          ? polygonClipping.difference(threshold, deeper)
          : threshold;
        const z = -normalizedDepth(level, document.levels, document.invert) * engravingDepth;
        addHorizontal(translateMultiPolygon(band, offsetX, offsetY), z, true, positions, indices);
        const upperZ = -normalizedDepth(level - 1, document.levels, document.invert) * engravingDepth;
        addThresholdWalls(
          threshold,
          upperZ,
          z,
          document.width,
          document.height,
          positions,
          indices,
          offsetX,
          offsetY,
        );
      }
    }
  }

  addHorizontal(domain, -slabThickness, false, positions, indices);
  addOuterWalls(
    width,
    height,
    -slabThickness,
    engravingDepth,
    document.levels,
    document.invert,
    repeatedThresholds,
    positions,
    indices,
  );

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    vertices: positions.length / 3,
    triangles: indices.length / 3,
  };
}

function addHorizontal(
  multiPolygon: MultiPolygon,
  z: number,
  upward: boolean,
  positions: number[],
  indices: number[],
): void {
  for (const triangle of triangulateMultiPolygon(multiPolygon)) {
    const baseIndex = positions.length / 3;
    const [first, second, third] = triangle;
    if (!first || !second || !third) continue;
    const winding = (second[0] - first[0]) * (third[1] - first[1])
      - (second[1] - first[1]) * (third[0] - first[0]);
    const ordered = (upward && winding < 0) || (!upward && winding > 0)
      ? [first, third, second]
      : [first, second, third];
    for (const point of ordered) positions.push(point[0], point[1], z);
    indices.push(baseIndex, baseIndex + 1, baseIndex + 2);
  }
}

export function triangulateMultiPolygon(multiPolygon: MultiPolygon): Ring[] {
  const result: Ring[] = [];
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
      const a = triangle[0];
      const b = triangle[1];
      const c = triangle[2];
      if (a === undefined || b === undefined || c === undefined) continue;
      const first = allPoints[a];
      const second = allPoints[b];
      const third = allPoints[c];
      if (first && second && third) result.push([first, second, third]);
    }
  }
  return result;
}

function addThresholdWalls(
  multiPolygon: MultiPolygon,
  upperZ: number,
  lowerZ: number,
  width: number,
  height: number,
  positions: number[],
  indices: number[],
  offsetX = 0,
  offsetY = 0,
): void {
  for (const polygon of multiPolygon) {
    for (const ring of polygon) addRingWalls(ring, upperZ, lowerZ, positions, indices, width, height, offsetX, offsetY);
  }
}

function addRingWalls(
  closedRing: Ring,
  upperZ: number,
  lowerZ: number,
  positions: number[],
  indices: number[],
  domainWidth?: number,
  domainHeight?: number,
  offsetX = 0,
  offsetY = 0,
): void {
  const ring = openRing(closedRing);
  for (let index = 0; index < ring.length; index += 1) {
    const current = ring[index];
    const next = ring[(index + 1) % ring.length];
    if (!current || !next) continue;
    if (domainWidth !== undefined && domainHeight !== undefined
      && liesOnBoundary(current, next, domainWidth, domainHeight)) continue;
    addWallSegment(
      [current[0]! + offsetX, current[1]! + offsetY],
      [next[0]! + offsetX, next[1]! + offsetY],
      upperZ,
      lowerZ,
      positions,
      indices,
    );
  }
}

function translateMultiPolygon(multiPolygon: MultiPolygon, offsetX: number, offsetY: number): MultiPolygon {
  return multiPolygon.map((polygon) => polygon.map((ring) => ring.map((point) => [
    point[0]! + offsetX,
    point[1]! + offsetY,
  ])));
}

function addOuterWalls(
  width: number,
  height: number,
  lowerZ: number,
  engravingDepth: number,
  levels: number,
  invert: boolean,
  thresholds: MultiPolygon[],
  positions: number[],
  indices: number[],
): void {
  const edges: Array<{ start: [number, number]; end: [number, number]; inward: [number, number] }> = [
    { start: [0, 0], end: [width, 0], inward: [0, 1] },
    { start: [width, 0], end: [width, height], inward: [-1, 0] },
    { start: [width, height], end: [0, height], inward: [0, -1] },
    { start: [0, height], end: [0, 0], inward: [1, 0] },
  ];
  const epsilon = Math.max(width, height) * 1e-8;
  for (const edge of edges) {
    const horizontal = edge.start[1] === edge.end[1];
    const values = [horizontal ? edge.start[0] : edge.start[1], horizontal ? edge.end[0] : edge.end[1]];
    for (const threshold of thresholds) {
      for (const polygon of threshold) {
        for (const ring of polygon) {
          for (const point of ring) {
            if (pointOnEdge(point, edge.start, edge.end)) values.push(horizontal ? point[0] : point[1]);
          }
        }
      }
    }
    const direction = values[1]! >= values[0]! ? 1 : -1;
    const sorted = [...new Set(values.map((value) => Number(value.toFixed(9))))]
      .sort((a, b) => direction * (a - b));
    for (let index = 0; index < sorted.length - 1; index += 1) {
      const a = sorted[index];
      const b = sorted[index + 1];
      if (a === undefined || b === undefined || Math.abs(a - b) < 1e-9) continue;
      const start: [number, number] = horizontal ? [a, edge.start[1]] : [edge.start[0], a];
      const end: [number, number] = horizontal ? [b, edge.start[1]] : [edge.start[0], b];
      const midpoint: [number, number] = [
        (start[0] + end[0]) / 2 + edge.inward[0] * epsilon,
        (start[1] + end[1]) / 2 + edge.inward[1] * epsilon,
      ];
      let level = 0;
      for (let thresholdIndex = 0; thresholdIndex < thresholds.length; thresholdIndex += 1) {
        const threshold = thresholds[thresholdIndex];
        if (threshold && pointInMultiPolygon(midpoint, threshold)) level = thresholdIndex + 1;
      }
      const upperZ = -normalizedDepth(level, levels, invert) * engravingDepth;
      addWallSegment(start, end, upperZ, lowerZ, positions, indices);
    }
  }
}

function addWallSegment(
  start: number[],
  end: number[],
  upperZ: number,
  lowerZ: number,
  positions: number[],
  indices: number[],
): void {
  const base = positions.length / 3;
  positions.push(
    start[0]!, start[1]!, upperZ,
    end[0]!, end[1]!, upperZ,
    end[0]!, end[1]!, lowerZ,
    start[0]!, start[1]!, lowerZ,
  );
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function liesOnBoundary(a: number[], b: number[], width: number, height: number): boolean {
  const epsilon = 1e-8;
  return (Math.abs(a[0]!) < epsilon && Math.abs(b[0]!) < epsilon)
    || (Math.abs(a[0]! - width) < epsilon && Math.abs(b[0]! - width) < epsilon)
    || (Math.abs(a[1]!) < epsilon && Math.abs(b[1]!) < epsilon)
    || (Math.abs(a[1]! - height) < epsilon && Math.abs(b[1]! - height) < epsilon);
}

function pointOnEdge(point: number[], start: number[], end: number[]): boolean {
  const epsilon = 1e-8;
  const cross = (point[0]! - start[0]!) * (end[1]! - start[1]!)
    - (point[1]! - start[1]!) * (end[0]! - start[0]!);
  if (Math.abs(cross) > epsilon) return false;
  return point[0]! >= Math.min(start[0]!, end[0]!) - epsilon
    && point[0]! <= Math.max(start[0]!, end[0]!) + epsilon
    && point[1]! >= Math.min(start[1]!, end[1]!) - epsilon
    && point[1]! <= Math.max(start[1]!, end[1]!) + epsilon;
}

function pointInMultiPolygon(point: [number, number], multiPolygon: MultiPolygon): boolean {
  return multiPolygon.some((polygon) => {
    const outer = polygon[0];
    if (!outer || !pointInRing(point, outer)) return false;
    return polygon.slice(1).every((hole) => !pointInRing(point, hole));
  });
}

function pointInRing(point: [number, number], ring: Ring): boolean {
  let inside = false;
  for (let index = 0, previousIndex = ring.length - 1; index < ring.length; previousIndex = index, index += 1) {
    const current = ring[index];
    const previous = ring[previousIndex];
    if (!current || !previous) continue;
    const crosses = current[1] > point[1] !== previous[1] > point[1]
      && point[0] < ((previous[0] - current[0]) * (point[1] - current[1]))
        / (previous[1] - current[1]) + current[0];
    if (crosses) inside = !inside;
  }
  return inside;
}

function openRing(ring: Ring): Ring {
  const first = ring[0];
  const last = ring.at(-1);
  return first && last && first[0] === last[0] && first[1] === last[1]
    ? ring.slice(0, -1)
    : ring;
}
