import { describe, expect, it } from "vitest";
import { extractPixelGrid, minimumSupportedRun } from "./extract-pixel-grid.mjs";

describe("extractPixelGrid", () => {
  it("detects the minimum repeated cell and samples cell centers", () => {
    const cells = [
      ".......",
      ".##.##.",
      ".#...#.",
      ".#####.",
      ".......",
    ];
    const unit = 4;
    const width = cells[0].length * unit;
    const height = cells.length * unit;
    const pixels = new Uint8Array(width * height).fill(12);
    for (let row = 0; row < cells.length; row += 1) {
      for (let column = 0; column < cells[row].length; column += 1) {
        if (cells[row][column] !== "#") continue;
        for (let y = row * unit; y < (row + 1) * unit; y += 1) {
          for (let x = column * unit; x < (column + 1) * unit; x += 1) {
            pixels[y * width + x] = 242;
          }
        }
      }
    }
    // Sparse one-pixel noise must not become the detected unit or affect centers.
    pixels[0] = 242;
    pixels[width * height - 1] = 242;

    const result = extractPixelGrid({ pixels, width, height });

    expect(result.cellSize).toBe(unit);
    expect(result.columns).toBe(7);
    expect(result.rows).toBe(5);
    expect(result.cells).toEqual(cells);
  });

  it("uses the minimum supported run across both scan axes", () => {
    expect(minimumSupportedRun(new Map([[1, 2], [5, 20], [10, 80]]), 0.1)).toBe(5);
  });
});
