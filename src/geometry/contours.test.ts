import { describe, expect, it } from "vitest";
import polygonClipping, { type Polygon } from "polygon-clipping";
import { createDocument, IDENTITY_MATRIX, makeContour } from "../model/document";
import type { EngravingDocumentV1, EngravingShape } from "../model/types";
import { exactDepthBands, rectanglePolygon, repeatThresholds, resolveBaseThresholds } from "./contours";
import { buildReliefMesh, triangulateMultiPolygon } from "./mesh";

describe("contour resolution", () => {
  it("wraps filled geometry across both tile edges", () => {
    const document = createDocument();
    document.shapes.push(rectangle("edge", 1, 15, 15, 2, 2));
    const threshold = resolveBaseThresholds(document)[0] ?? [];
    expect(multiPolygonArea(threshold)).toBeCloseTo(4, 6);
  });

  it("resolves overlaps using deepest wins", () => {
    const document = createDocument();
    document.levels = 3;
    document.wrapX = false;
    document.wrapY = false;
    document.shapes.push(rectangle("shallow", 1, 1, 1, 4, 4));
    document.shapes.push(rectangle("deep", 2, 3, 3, 4, 4));
    const thresholds = resolveBaseThresholds(document);
    expect(multiPolygonArea(thresholds[0] ?? [])).toBeCloseTo(28, 6);
    expect(multiPolygonArea(thresholds[1] ?? [])).toBeCloseTo(16, 6);
    const bands = exactDepthBands(thresholds);
    expect(multiPolygonArea(bands[0] ?? [])).toBeCloseTo(12, 6);
    expect(multiPolygonArea(bands[1] ?? [])).toBeCloseTo(16, 6);
  });

  it("preserves compound holes", () => {
    const document = createDocument();
    const shape = rectangle("frame", 1, 2, 2, 8, 8);
    shape.holes.push(makeContour([[4, 4], [8, 4], [8, 8], [4, 8]]));
    document.shapes.push(shape);
    expect(multiPolygonArea(resolveBaseThresholds(document)[0] ?? [])).toBeCloseTo(48, 6);
  });
});

describe("relief mesh", () => {
  it("contains the surface, cut floor, and slab bottom heights", () => {
    const document = createDocument();
    document.preview.repeatX = 1;
    document.preview.repeatY = 1;
    document.shapes.push(rectangle("cut", 1, 3, 3, 5, 5));
    const mesh = buildReliefMesh(document);
    const heights = new Set<number>();
    for (let index = 2; index < mesh.positions.length; index += 3) {
      heights.add(Number(mesh.positions[index]?.toFixed(6)));
    }
    expect(heights).toEqual(new Set([0, -0.25, -2]));
    expect(mesh.triangles).toBeGreaterThan(0);
    expect(Array.from(mesh.positions).every(Number.isFinite)).toBe(true);
  });

  it("raises engraving shapes and cuts the background when inverted", () => {
    const document = createDocument();
    document.invert = true;
    document.wrapX = false;
    document.wrapY = false;
    document.preview.repeatX = 1;
    document.preview.repeatY = 1;
    document.shapes.push(rectangle("raised", 1, 3, 3, 5, 5));
    const mesh = buildReliefMesh(document);
    expect(meshCoversPointAtHeight(mesh, 4, 4, 0)).toBe(true);
    expect(meshCoversPointAtHeight(mesh, 1, 1, -document.preview.engravingDepth)).toBe(true);
    expect(meshCoversPointAtHeight(mesh, 4, 4, -document.preview.engravingDepth)).toBe(false);
  });

  it("does not scale contour complexity with logical document area", () => {
    const small = createDocument();
    small.preview.repeatX = 1;
    small.preview.repeatY = 1;
    small.shapes.push(rectangle("cut", 1, 2, 2, 3, 3));
    const large: EngravingDocumentV1 = structuredClone(small);
    large.width = 128;
    large.height = 128;
    expect(buildReliefMesh(large).triangles).toBe(buildReliefMesh(small).triangles);
  });

  it("uses tolerance rather than a fixed curve segment count", () => {
    const document = createDocument();
    document.preview.repeatX = 1;
    document.preview.repeatY = 1;
    document.wrapX = false;
    document.wrapY = false;
    document.shapes.push({
      id: "circle",
      type: "ellipse",
      level: 1,
      transform: IDENTITY_MATRIX,
      holes: [],
      cx: 8,
      cy: 8,
      rx: 5,
      ry: 5,
    });
    document.preview.curveTolerance = 0.5;
    const coarse = buildReliefMesh(document);
    document.preview.curveTolerance = 0.01;
    const fine = buildReliefMesh(document);
    expect(coarse.triangles).toBeLessThan(fine.triangles);
  });

  it("does not emit duplicate faces for repeated wrapped rectilinear engravings", () => {
    const document = createDocument();
    document.preview.repeatX = 3;
    document.preview.repeatY = 3;
    document.preview.engravingDepth = 0.75;
    document.shapes.push(
      rectangle("top-bar", 1, 0, 0, 16, 2),
      rectangle("bottom-bar", 1, 0, 14, 16, 2),
      { ...rectangle("upper-window", 1, 5, 4, 2, 2), transform: [6, 0, 0, 1, -28, 0] },
      { ...rectangle("lower-window", 1, 13, 3, 2, 12), transform: [3.5, 0, 0, 1 / 6, -38.5, 9.5] },
      { ...rectangle("left-window", 1, 1, 3, 2, 12), transform: [1, 0, 0, 2 / 3, 1, 4] },
      rectangle("right-window", 1, 12, 6, 2, 4),
      rectangle("center", 1, 7, 8, 2, 2),
    );

    const width = document.width * document.preview.repeatX;
    const height = document.height * document.preview.repeatY;
    const thresholds = repeatThresholds(
      resolveBaseThresholds(document),
      document.width,
      document.height,
      document.preview.repeatX,
      document.preview.repeatY,
    );
    const threshold = thresholds[0] ?? [];
    const surface = polygonClipping.difference([rectanglePolygon(0, 0, width, height)], threshold);
    for (const [triangles, region] of [[triangulateMultiPolygon(surface), surface], [triangulateMultiPolygon(threshold), threshold]] as const) {
      for (const triangle of triangles) {
        const trianglePolygon: Polygon = [[
          triangle[0]!,
          triangle[1]!,
          triangle[2]!,
          triangle[0]!,
        ]];
        const overlap = polygonClipping.intersection([trianglePolygon], region);
        expect(multiPolygonArea(overlap)).toBeCloseTo(Math.abs(signedArea(trianglePolygon[0]!)), 6);
      }
    }

    const mesh = buildReliefMesh(document);
    for (let tileY = 0; tileY < document.preview.repeatY; tileY += 1) {
      for (let tileX = 0; tileX < document.preview.repeatX; tileX += 1) {
        for (const [x, y] of [[8, 1], [8, 5]] as const) {
          expect(meshCoversPointAtHeight(
            mesh,
            tileX * document.width + x,
            tileY * document.height + y,
            -document.preview.engravingDepth,
          )).toBe(true);
        }
      }
    }
    const nonWrappingMesh = buildReliefMesh({ ...document, wrapX: false, wrapY: false });
    for (let tileY = 0; tileY < document.preview.repeatY; tileY += 1) {
      for (let tileX = 0; tileX < document.preview.repeatX; tileX += 1) {
        expect(meshCoversPointAtHeight(
          nonWrappingMesh,
          tileX * document.width + 8,
          tileY * document.height + 1,
          -document.preview.engravingDepth,
        )).toBe(true);
        expect(meshCoversPointAtHeight(
          nonWrappingMesh,
          tileX * document.width + 8,
          tileY * document.height + 1,
          0,
        )).toBe(false);
      }
    }
    const singleTileMesh = buildReliefMesh({
      ...document,
      wrapX: false,
      wrapY: false,
      preview: { ...document.preview, repeatX: 1, repeatY: 1 },
    });
    for (let y = 0; y < document.height; y += 1) {
      for (let x = 0; x < document.width; x += 1) {
        const engraved = y < 2
          || y >= 14
          || (x >= 2 && x < 14 && y >= 4 && y < 6)
          || (x >= 2 && x < 4 && y >= 6 && y < 14)
          || (x >= 12 && x < 14 && y >= 6 && y < 10)
          || (x >= 7 && x < 9 && y >= 8 && y < 10)
          || (x >= 7 && x < 14 && y >= 10 && y < 12);
        expect(meshCoversPointAtHeight(singleTileMesh, x + 0.5, y + 0.5, -document.preview.engravingDepth))
          .toBe(engraved);
        expect(meshCoversPointAtHeight(singleTileMesh, x + 0.5, y + 0.5, 0))
          .toBe(!engraved);
      }
    }
    const faces = new Set<string>();
    for (let index = 0; index < mesh.indices.length; index += 3) {
      const triangle = [0, 1, 2].map((offset) => {
        const vertex = mesh.indices[index + offset]! * 3;
        return [mesh.positions[vertex], mesh.positions[vertex + 1], mesh.positions[vertex + 2]]
          .map((value) => value!.toFixed(6))
          .join(",");
      }).sort().join("|");
      expect(faces.has(triangle)).toBe(false);
      faces.add(triangle);
      const first = mesh.indices[index]! * 3;
      const second = mesh.indices[index + 1]! * 3;
      const third = mesh.indices[index + 2]! * 3;
      const ax = mesh.positions[second]! - mesh.positions[first]!;
      const ay = mesh.positions[second + 1]! - mesh.positions[first + 1]!;
      const az = mesh.positions[second + 2]! - mesh.positions[first + 2]!;
      const bx = mesh.positions[third]! - mesh.positions[first]!;
      const by = mesh.positions[third + 1]! - mesh.positions[first + 1]!;
      const bz = mesh.positions[third + 2]! - mesh.positions[first + 2]!;
      const normalZ = ax * by - ay * bx;
      expect(Math.hypot(ay * bz - az * by, az * bx - ax * bz, normalZ)).toBeGreaterThan(1e-7);
      if (az === 0 && bz === 0) {
        const z = mesh.positions[first + 2]!;
        expect(z === -document.preview.slabThickness ? -normalZ : normalZ).toBeGreaterThan(1e-7);
        if (z !== -document.preview.slabThickness) {
          const maxTileDiagonal = Math.hypot(document.width, document.height);
          expect(Math.hypot(ax, ay)).toBeLessThanOrEqual(maxTileDiagonal);
          expect(Math.hypot(bx, by)).toBeLessThanOrEqual(maxTileDiagonal);
          expect(Math.hypot(mesh.positions[third]! - mesh.positions[second]!, mesh.positions[third + 1]! - mesh.positions[second + 1]!)).toBeLessThanOrEqual(maxTileDiagonal);
        }
      }
    }
  });
});

function rectangle(
  id: string,
  level: number,
  x: number,
  y: number,
  width: number,
  height: number,
): Extract<EngravingShape, { type: "rectangle" }> {
  return { id, type: "rectangle", level, transform: IDENTITY_MATRIX, holes: [], x, y, width, height };
}

function multiPolygonArea(multiPolygon: number[][][][]): number {
  return multiPolygon.reduce((sum, polygon) => sum + polygon.reduce((polygonArea, ring, index) => {
    const area = Math.abs(signedArea(ring));
    return polygonArea + (index === 0 ? area : -area);
  }, 0), 0);
}

function signedArea(ring: number[][]): number {
  let area = 0;
  for (let index = 0; index < ring.length - 1; index += 1) {
    const current = ring[index];
    const next = ring[index + 1];
    if (current && next) area += current[0]! * next[1]! - next[0]! * current[1]!;
  }
  return area / 2;
}

function meshCoversPointAtHeight(
  mesh: ReturnType<typeof buildReliefMesh>,
  x: number,
  y: number,
  z: number,
): boolean {
  for (let index = 0; index < mesh.indices.length; index += 3) {
    const vertices = [0, 1, 2].map((offset) => {
      const position = mesh.indices[index + offset]! * 3;
      return [mesh.positions[position]!, mesh.positions[position + 1]!, mesh.positions[position + 2]!];
    });
    if (vertices.some((vertex) => Math.abs(vertex[2]! - z) > 1e-6)) continue;
    const [first, second, third] = vertices;
    if (!first || !second || !third) continue;
    const denominator = (second[1]! - third[1]!) * (first[0]! - third[0]!)
      + (third[0]! - second[0]!) * (first[1]! - third[1]!);
    if (Math.abs(denominator) < 1e-8) continue;
    const a = ((second[1]! - third[1]!) * (x - third[0]!) + (third[0]! - second[0]!) * (y - third[1]!)) / denominator;
    const b = ((third[1]! - first[1]!) * (x - third[0]!) + (first[0]! - third[0]!) * (y - third[1]!)) / denominator;
    const c = 1 - a - b;
    if (a >= -1e-7 && b >= -1e-7 && c >= -1e-7) return true;
  }
  return false;
}
