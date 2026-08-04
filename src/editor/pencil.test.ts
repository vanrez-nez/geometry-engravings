import { describe, expect, it } from "vitest";
import { createDocument, IDENTITY_MATRIX } from "../model/document";
import type { EngravingShape } from "../model/types";
import { applyPencilStroke, pencilLineCells, traceMaximalRectangles } from "./pencil";

describe("pencil rectangle tracing", () => {
  it("paints one cell as one selectable rectangle", () => {
    const engraving = createDocument();
    const result = applyPencilStroke(engraving, [{ x: 2, y: 3 }], "paint");
    expect(result).toEqual({ changed: true, selectedIndices: [0] });
    expect(engraving.shapes).toEqual([rectangle(2, 3, 1, 1)]);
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

  it("merges touched rectangles while preserving unrelated shapes", () => {
    const engraving = createDocument();
    engraving.shapes.push(
      rectangle(0, 0, 2, 2),
      rectangle(10, 10, 2, 2),
    );
    const result = applyPencilStroke(engraving, [{ x: 2, y: 0 }, { x: 2, y: 1 }], "paint");
    expect(result.selectedIndices).toEqual([0]);
    expect(engraving.shapes).toEqual([rectangle(0, 0, 3, 2), rectangle(10, 10, 2, 2)]);
  });

  it("splits an erased rectangle and selects all surviving rectangles", () => {
    const engraving = createDocument();
    engraving.shapes.push(rectangle(0, 0, 3, 3));
    const result = applyPencilStroke(engraving, [{ x: 1, y: 1 }], "erase");
    expect(result.selectedIndices).toEqual([0, 1, 2, 3]);
    expect(engraving.shapes.every((shape) => shape.type === "rectangle")).toBe(true);
  });

  it("reports replacement indices when editing the last shape", () => {
    const engraving = createDocument();
    engraving.shapes.push(rectangle(10, 10, 1, 1), rectangle(0, 0, 3, 3));
    const result = applyPencilStroke(engraving, [{ x: 1, y: 1 }], "erase");
    expect(result.selectedIndices).toEqual([1, 2, 3, 4]);
  });

  it("edits only compatible rectangles at the active depth", () => {
    const engraving = createDocument();
    engraving.levels = 3;
    engraving.activeLevel = 1;
    const deeper = { ...rectangle(0, 0, 2, 2), level: 2 };
    const rotated = { ...rectangle(4, 4, 2, 2), transform: [0, 1, -1, 0, 10, 0] as const };
    const polygon: EngravingShape = { type: "polygon", level: 1, transform: IDENTITY_MATRIX, holes: [], points: [[0, 0], [2, 0], [0, 2]] };
    engraving.shapes.push(deeper, rotated, polygon);
    applyPencilStroke(engraving, [{ x: 0, y: 0 }], "erase");
    expect(engraving.shapes).toEqual([deeper, rotated, polygon]);
  });

  it("clips cells to the base tile", () => {
    const engraving = createDocument();
    engraving.width = 2;
    engraving.height = 2;
    applyPencilStroke(engraving, [{ x: -1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }], "paint");
    expect(engraving.shapes).toEqual([rectangle(1, 1, 1, 1)]);
  });
});

function rectangle(x: number, y: number, width: number, height: number): EngravingShape {
  return { type: "rectangle", level: 1, transform: IDENTITY_MATRIX, holes: [], x, y, width, height };
}
