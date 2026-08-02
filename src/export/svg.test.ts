import { describe, expect, it } from "vitest";
import { createDocument, IDENTITY_MATRIX } from "../model/document";
import { exportResolvedSvg } from "./svg";

describe("resolved SVG export", () => {
  it("writes dimensions, grayscale bands, and normalized metadata", () => {
    const document = createDocument();
    document.width = 12;
    document.height = 7;
    document.levels = 3;
    document.shapes.push({
      id: "middle",
      type: "ellipse",
      level: 1,
      transform: IDENTITY_MATRIX,
      holes: [],
      cx: 4,
      cy: 3,
      rx: 2,
      ry: 1,
    });
    const svg = exportResolvedSvg(document);
    expect(svg).toContain('viewBox="0 0 12 7"');
    expect(svg).toContain('fill="rgb(128 128 128)"');
    expect(svg).toContain('data-engraving-level="1"');
    expect(svg).toContain('data-normalized-depth="0.500000"');
  });
});
