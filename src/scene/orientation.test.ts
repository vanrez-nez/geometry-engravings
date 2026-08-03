import { describe, expect, it } from "vitest";
import { documentPointOnFront, frontPreviewTransform } from "./orientation";

describe("front preview orientation", () => {
  const center = { x: 8, y: 8, z: -1 };

  it("keeps document X left-to-right", () => {
    const left = documentPointOnFront([0, 8], center);
    const right = documentPointOnFront([16, 8], center);
    expect(left[0]).toBeLessThan(right[0]);
  });

  it("keeps the document top above its bottom", () => {
    const top = documentPointOnFront([8, 0], center);
    const bottom = documentPointOnFront([8, 16], center);
    expect(top[1]).toBeGreaterThan(bottom[1]);
  });

  it("provides the matching mesh transform", () => {
    expect(frontPreviewTransform(center)).toEqual({
      scale: [1, -1, 1],
      position: [-8, 8, 1],
    });
  });
});
