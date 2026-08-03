import { describe, expect, it } from "vitest";
import { createDocument, IDENTITY_MATRIX } from "../model/document";
import type { EngravingShape } from "../model/types";
import { applyPencilStroke, pencilLineCells, traceMaximalRectangles } from "./pencil";

describe("pencil rectangle tracing", () => {
  it("paints one cell as one selectable rectangle", () => {
    const engraving = createDocument();
    const result = applyPencilStroke(engraving, [{ x: 2, y: 3 }], "paint", idFactory);
    expect(result).toEqual({ changed: true, selectedIds: ["pencil:2,3,1,1"] });
    expect(engraving.shapes).toEqual([rectangle("pencil:2,3,1,1", 2, 3, 1, 1)]);
  });

  it("covers fast diagonal drags without disconnected gaps", () => {
    expect(pencilLineCells({ x: 0, y: 0 }, { x: 3, y: 3 })).toEqual([
      { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 },
      { x: 2, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 3 },
    ]);
  });

  it("uses deterministic maximal rectangles without filling empty cells", () => {
    const cells = new Set(["0,0", "1,0", "2,0", "0,1", "1,1", "0,2"]);
    expect(traceMaximalRectangles(cells)).toEqual([
      { x: 0, y: 0, width: 2, height: 2 },
      { x: 2, y: 0, width: 1, height: 1 },
      { x: 0, y: 2, width: 1, height: 1 },
    ]);
  });

  it("merges touched rectangles while preserving unrelated ids", () => {
    const engraving = createDocument();
    engraving.shapes.push(
      rectangle("left", 0, 0, 2, 2),
      rectangle("far", 10, 10, 2, 2),
    );
    const result = applyPencilStroke(engraving, [{ x: 2, y: 0 }, { x: 2, y: 1 }], "paint", idFactory);
    expect(result.selectedIds).toEqual(["pencil:0,0,3,2"]);
    expect(engraving.shapes.map((shape) => shape.id)).toEqual(["pencil:0,0,3,2", "far"]);
  });

  it("splits an erased rectangle and selects all surviving rectangles", () => {
    const engraving = createDocument();
    engraving.shapes.push(rectangle("block", 0, 0, 3, 3));
    const result = applyPencilStroke(engraving, [{ x: 1, y: 1 }], "erase", idFactory);
    expect(result.selectedIds).toEqual([
      "pencil:0,0,3,1",
      "pencil:0,1,1,2",
      "pencil:2,1,1,2",
      "pencil:1,2,1,1",
    ]);
    expect(engraving.shapes.every((shape) => shape.type === "rectangle")).toBe(true);
  });

  it("edits only compatible rectangles at the active depth", () => {
    const engraving = createDocument();
    engraving.levels = 3;
    engraving.activeLevel = 1;
    const deeper = { ...rectangle("deep", 0, 0, 2, 2), level: 2 };
    const rotated = { ...rectangle("rotated", 4, 4, 2, 2), transform: [0, 1, -1, 0, 10, 0] as const };
    const polygon: EngravingShape = { id: "poly", type: "polygon", level: 1, transform: IDENTITY_MATRIX, holes: [], points: [[0, 0], [2, 0], [0, 2]] };
    engraving.shapes.push(deeper, rotated, polygon);
    applyPencilStroke(engraving, [{ x: 0, y: 0 }], "erase", idFactory);
    expect(engraving.shapes.map((shape) => shape.id)).toEqual(["deep", "rotated", "poly"]);
  });

  it("clips cells to the base tile", () => {
    const engraving = createDocument();
    engraving.width = 2;
    engraving.height = 2;
    applyPencilStroke(engraving, [{ x: -1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }], "paint", idFactory);
    expect(engraving.shapes).toEqual([rectangle("pencil:1,1,1,1", 1, 1, 1, 1)]);
  });
});

function idFactory(rectangle: { x: number; y: number; width: number; height: number }): string {
  return `pencil:${rectangle.x},${rectangle.y},${rectangle.width},${rectangle.height}`;
}

function rectangle(id: string, x: number, y: number, width: number, height: number): EngravingShape {
  return { id, type: "rectangle", level: 1, transform: IDENTITY_MATRIX, holes: [], x, y, width, height };
}
