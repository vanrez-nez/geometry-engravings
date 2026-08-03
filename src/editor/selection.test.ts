import { describe, expect, it } from "vitest";
import { IDENTITY_MATRIX, rotationMatrix } from "../model/document";
import type { EngravingShape } from "../model/types";
import { selectionRectangle, shapesContainedByRectangle } from "./selection";

describe("marquee selection", () => {
  it("normalizes drags in every direction, including outside the page", () => {
    expect(selectionRectangle([5, 4], [-3, -2])).toEqual({ x: -3, y: -2, width: 8, height: 6 });
  });

  it("selects only shapes fully contained by the marquee", () => {
    const diamond = rectangle("diamond", 0, 0, 2, 2);
    diamond.transform = rotationMatrix(Math.PI / 4, 1, 1);
    const outsideDiamond = selectionRectangle([-0.42, -0.42], [-0.25, -0.25]);
    const crossingDiamond = selectionRectangle([0.8, -0.5], [1.2, 0.2]);
    const containingDiamond = selectionRectangle([-0.5, -0.5], [2.5, 2.5]);

    expect(shapesContainedByRectangle([diamond], outsideDiamond, 0.01)).toEqual([]);
    expect(shapesContainedByRectangle([diamond], crossingDiamond, 0.01)).toEqual([]);
    expect(shapesContainedByRectangle([diamond], containingDiamond, 0.01)).toEqual(["diamond"]);
  });

  it("returns contained shapes in document stacking order", () => {
    const shapes = [
      rectangle("outside", -5, -5, 2, 2),
      rectangle("first", 1, 1, 3, 3),
      rectangle("second", 3, 3, 3, 3),
    ];
    expect(shapesContainedByRectangle(shapes, selectionRectangle([0, 0], [5, 5]), 0.01))
      .toEqual(["first"]);
  });

  it("includes shapes whose edges lie exactly on the marquee", () => {
    const exact = rectangle("exact", 0, 0, 5, 5);
    expect(shapesContainedByRectangle([exact], selectionRectangle([0, 0], [5, 5]), 0.01))
      .toEqual(["exact"]);
  });
});

function rectangle(id: string, x: number, y: number, width: number, height: number): Extract<EngravingShape, { type: "rectangle" }> {
  return { id, type: "rectangle", level: 1, transform: IDENTITY_MATRIX, holes: [], x, y, width, height };
}
