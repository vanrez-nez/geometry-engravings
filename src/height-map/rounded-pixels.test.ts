import { describe, expect, it } from "vitest";
import { rasterizeRoundedPixelField } from "./rounded-pixels";

const BLACK = 0;
const WHITE = 255;
const BINARY_HEIGHTS = new Uint8Array([WHITE, BLACK]);

describe("rounded logical pixels", () => {
  it("rounds convex and concave corners of a merged pixel silhouette", () => {
    const source = new Uint8Array([
      0, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 1, 1, 0,
      0, 0, 0, 0,
    ]);
    const field = rasterizeRoundedPixelField(
      source,
      4,
      5,
      80,
      100,
      0.25,
      BINARY_HEIGHTS,
    );
    const sample = (x: number, y: number) => field[y * 80 + x]!;

    expect(sample(21, 21)).toBeGreaterThan(BLACK);
    expect(sample(30, 30)).toBe(BLACK);
    expect(sample(50, 50)).toBe(BLACK);
    expect(sample(30, 70)).toBe(BLACK);
    expect(sample(50, 70)).toBe(BLACK);
    expect(sample(40, 70)).toBe(BLACK);
  });

  it("merges orthogonal neighbors without an internal rounded notch", () => {
    const field = rasterizeRoundedPixelField(
      new Uint8Array([1, 1, 0]),
      3,
      1,
      60,
      20,
      0.4,
      BINARY_HEIGHTS,
    );
    for (let y = 0; y < 20; y += 1) expect(field[y * 60 + 20]).toBe(BLACK);
  });

  it("keeps diagonal-only pixels disconnected", () => {
    const field = rasterizeRoundedPixelField(
      new Uint8Array([
        0, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 0,
      ]),
      4,
      4,
      80,
      80,
      0.4,
      BINARY_HEIGHTS,
    );
    expect(field[39 * 80 + 39]).toBeGreaterThan(BLACK);
    expect(field[40 * 80 + 40]).toBeGreaterThan(BLACK);
  });

  it("composites multiple engraving levels without exposing the background", () => {
    const field = rasterizeRoundedPixelField(
      new Uint8Array([2, 1, 0, 1]),
      2,
      2,
      40,
      40,
      0.4,
      new Uint8Array([255, 128, 0]),
    );
    const values = new Set(field);
    expect(Math.min(...values)).toBe(0);
    expect(Math.max(...values)).toBe(255);
    expect([...values].some((value) => value > 0 && value < 128)).toBe(true);
    expect([...values].some((value) => value > 128 && value < 255)).toBe(true);
  });

  it("uses periodic neighbors so texture edges remain seamless", () => {
    const field = rasterizeRoundedPixelField(
      new Uint8Array([1, 0, 1]),
      3,
      1,
      60,
      20,
      0.45,
      BINARY_HEIGHTS,
    );
    for (let y = 4; y < 16; y += 1) {
      expect(field[y * 60]).toBe(BLACK);
      expect(field[y * 60 + 59]).toBe(BLACK);
    }
  });
});
