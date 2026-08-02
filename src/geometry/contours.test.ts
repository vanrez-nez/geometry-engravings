import { describe, expect, it } from "vitest";
import { createDocument, IDENTITY_MATRIX, makeContour } from "../model/document";
import type { EngravingDocumentV1, EngravingShape } from "../model/types";
import { exactDepthBands, resolveBaseThresholds } from "./contours";
import { buildReliefMesh } from "./mesh";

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
