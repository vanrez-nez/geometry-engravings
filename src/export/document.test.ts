import { describe, expect, it } from "vitest";

import {
  createDocument,
  createEngravingDocument,
  IDENTITY_MATRIX,
  makeContour,
} from "@/model/document";
import type { RectangleShape } from "@/model/types";

import {
  allocateLayerIds,
  bitsPerCell,
  buildOptimizedDocumentExport,
  documentExportFileName,
  packDepthValues,
  resolvedCellDepths,
  serializeDocumentExport,
} from "./document";

describe("optimized document export", () => {
  it("uses the minimum number of bits for the layer's depth count", () => {
    expect([2, 3, 4, 5, 16, 17, 32].map(bitsPerCell)).toEqual([1, 2, 2, 3, 4, 5, 5]);
  });

  it("packs consecutive LSB-first values across byte boundaries", () => {
    expect([...packDepthValues([0, 1, 1, 0, 1], 2)]).toEqual([0b00010110]);
    expect([...packDepthValues([0, 1, 2, 1, 2], 3)]).toEqual([0x64, 0x02]);
    expect([...packDepthValues([0, 4, 3], 5)]).toEqual([0xe0, 0x00]);
    expect([...packDepthValues([31, 1], 32)]).toEqual([0x3f, 0x00]);
    expect(() => packDepthValues([3], 3)).toThrow("Depth 3 cannot be encoded");
  });

  it("samples resolved depth at each cell center in row-major order", () => {
    const engraving = createDocument();
    engraving.width = 4;
    engraving.height = 2;
    engraving.levels = 3;
    engraving.shapes = [
      rectangle("shallow", 1, 0, 0, 2, 1),
      rectangle("deep", 2, 1, 0, 2, 2),
    ];

    expect(resolvedCellDepths(engraving)).toEqual([
      1, 2, 2, 0,
      0, 2, 2, 0,
    ]);
  });

  it("honors holes, wrapping, and inversion before packing", () => {
    const engraving = createDocument();
    engraving.width = 4;
    engraving.height = 1;
    engraving.levels = 3;
    engraving.wrapX = true;
    const wrapped = rectangle("wrapped", 2, 3, 0, 2, 1);
    wrapped.holes = [makeContour([[3, 0], [4, 0], [4, 1], [3, 1]])];
    engraving.shapes = [wrapped];

    expect(resolvedCellDepths(engraving)).toEqual([2, 0, 0, 0]);
    engraving.invert = true;
    expect(resolvedCellDepths(engraving)).toEqual([0, 2, 2, 2]);
  });

  it("creates deterministic unique IDs from layer names", () => {
    expect(allocateLayerIds([
      "Stone Face",
      "Stone Face",
      "stone-face-2",
      "Crème brûlée",
      "***",
      "***",
    ])).toEqual([
      "stone-face",
      "stone-face-2",
      "stone-face-2-2",
      "creme-brulee",
      "layer",
      "layer-2",
    ]);

    expect(allocateLayerIds(["Stone Face-2", "Stone Face", "Stone Face"]))
      .toEqual(["stone-face-2", "stone-face", "stone-face-3"]);
  });

  it("emits only the runtime envelope and packed layer fields", () => {
    const document = createEngravingDocument("Secret title");
    const first = document.engravings[0]!;
    first.id = "source-id";
    first.name = "Stone Face";
    first.width = 2;
    first.height = 1;
    first.showGrid = false;
    first.preview.wireframe = true;

    const optimized = buildOptimizedDocumentExport(document);
    expect(optimized).toEqual({
      format: "geometry-engravings-optimized",
      version: 1,
      layers: {
        "stone-face": { width: 2, height: 1, levels: 2, data: "AA==" },
      },
    });
    expect(JSON.stringify(optimized)).not.toMatch(
      /Secret title|source-id|activeEngravingId|metadata|shapes|preview|showGrid|invert|wrapX|wrapY/,
    );
  });

  it("keeps editable exports unchanged and optimized JSON whitespace-free", () => {
    const document = createEngravingDocument("Stored title");
    const editable = serializeDocumentExport(document, "Export title", "editable");
    const optimized = serializeDocumentExport(document, "Export title", "optimized");

    expect(JSON.parse(editable)).toMatchObject({
      version: 3,
      metadata: { title: "Export title" },
      activeEngravingId: document.activeEngravingId,
    });
    expect(editable.endsWith("\n")).toBe(true);
    expect(optimized).toBe(JSON.stringify(JSON.parse(optimized)));
    expect(optimized).not.toContain("Export title");
    expect(documentExportFileName("Export title", "editable"))
      .toBe("export-title.engraving.json");
    expect(documentExportFileName("Export title", "optimized"))
      .toBe("export-title.engraving.optimized.json");
  });
});

function rectangle(
  id: string,
  level: number,
  x: number,
  y: number,
  width: number,
  height: number,
): RectangleShape {
  return {
    id,
    type: "rectangle" as const,
    level,
    transform: IDENTITY_MATRIX,
    holes: [],
    x,
    y,
    width,
    height,
  };
}
