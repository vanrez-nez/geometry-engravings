import { describe, expect, it } from "vitest";
import { isRepeatedTargetClick, shouldCloseContour } from "./close-gesture";
import type { BezierNode } from "../model/types";

describe("polygon close gesture", () => {
  const points: Array<[number, number]> = [[1, 1], [5, 1], [5, 5]];
  const nodes = points.map(node);

  it("closes when the first anchor is clicked", () => {
    expect(shouldCloseContour(nodes, [1, 1], null, 1000)).toBe(true);
  });

  it("closes on the second click at the final anchor", () => {
    expect(shouldCloseContour(nodes, [3, 6], { point: [3, 6], time: 800 }, 1000)).toBe(true);
  });

  it("does not close an ordinary next point", () => {
    expect(shouldCloseContour(nodes, [2, 6], { point: [3, 6], time: 800 }, 1000)).toBe(false);
  });
});

describe("shape double click", () => {
  it("recognizes two clicks on the same shape inside the gesture window", () => {
    expect(isRepeatedTargetClick({ id: "polygon", time: 700 }, "polygon", 1000)).toBe(true);
    expect(isRepeatedTargetClick({ id: "other", time: 700 }, "polygon", 1000)).toBe(false);
    expect(isRepeatedTargetClick({ id: "polygon", time: 500 }, "polygon", 1000)).toBe(false);
  });
});

function node(point: [number, number]): BezierNode {
  return { point, in: point, out: point };
}
