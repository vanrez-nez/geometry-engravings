import { describe, expect, it } from "vitest";
import { moveBezierAnchor, moveBezierHandle } from "./bezier-controls";
import type { BezierNode } from "../model/types";

describe("Bezier controls", () => {
  it("moves an anchor and both tangents together", () => {
    const node = createNode();
    moveBezierAnchor(node, [4, 5]);
    expect(node).toEqual({ point: [4, 5], in: [3, 5], out: [5, 5] });
  });

  it("mirrors the opposite tangent by default", () => {
    const node = createNode();
    moveBezierHandle(node, "out", [5, 4], true);
    expect(node.out).toEqual([5, 4]);
    expect(node.in).toEqual([-3, -4]);
  });

  it("allows a tangent to break away independently", () => {
    const node = createNode();
    moveBezierHandle(node, "in", [2, 3], false);
    expect(node.in).toEqual([2, 3]);
    expect(node.out).toEqual([2, 0]);
  });
});

function createNode(): BezierNode {
  return { point: [1, 0], in: [0, 0], out: [2, 0] };
}
