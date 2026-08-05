import { describe, expect, it } from "vitest";
import {
  applyMatrix,
  clampDocument,
  createDocument,
  createEngraving,
  createEngravingDocument,
  depthGray,
  encodeCompactDocument,
  makeContour,
  parseDocument,
  parseEngravingDocument,
  remapLevels,
  shapeUsesSnappedUnits,
} from "./document";

describe("engraving document", () => {
  it("uses white for the surface and black for maximum depth", () => {
    const defaults = createDocument();
    expect(defaults.preview.slabThickness).toBe(2);
    expect(defaults.preview.pixelCornerRadius).toBe(0);
    expect(defaults.pixelCornerRadius).toBe(0);
    expect(createDocument().showGrid).toBe(true);
    expect(createDocument().invert).toBe(false);
    expect(createDocument().moistureLevel).toBe(0);
    expect(depthGray(0, 3)).toBe(255);
    expect(depthGray(1, 3)).toBe(128);
    expect(depthGray(2, 3)).toBe(0);
  });

  it("proportionally remaps shape levels", () => {
    const document = createDocument();
    document.levels = 3;
    document.shapes.push({
      type: "rectangle",
      level: 1,
      transform: [1, 0, 0, 1, 0, 0],
      holes: [],
      x: 1,
      y: 1,
      width: 2,
      height: 2,
    });
    remapLevels(document, 5);
    expect(document.shapes[0]?.level).toBe(2);
    expect(document.activeLevel).toBe(2);
  });

  it("normalizes fractional primitive placement onto the integer grid", () => {
    const document = createDocument();
    document.shapes.push({
      type: "rectangle",
      level: 1,
      transform: [1, 0, 0, 1, 0, 0],
      holes: [],
      x: 1.25,
      y: 2.5,
      width: 3.5,
      height: 4.25,
    });

    clampDocument(document);

    const shape = document.shapes[0]!;
    expect(shapeUsesSnappedUnits(shape)).toBe(true);
    if (shape.type !== "rectangle") throw new Error("expected rectangle");
    expect([
      applyMatrix([shape.x, shape.y], shape.transform),
      applyMatrix([shape.x + shape.width, shape.y + shape.height], shape.transform),
    ]).toEqual([[1, 3], [5, 7]]);
  });

  it("bakes transformed polygon anchors and handles onto integer units", () => {
    const document = createDocument();
    document.shapes.push({
      type: "polygon",
      level: 1,
      transform: [1, 0, 0, 1, 0.4, 0.6],
      holes: [],
      points: [[0, 0], [3, 0], [0, 3]],
    });

    clampDocument(document);

    const shape = document.shapes[0]!;
    expect(shapeUsesSnappedUnits(shape)).toBe(true);
    expect(shape.transform).toEqual([1, 0, 0, 1, 0, 0]);
    if (shape.type !== "polygon") throw new Error("expected polygon");
    expect(shape.points).toEqual([[0, 1], [3, 1], [0, 4]]);
  });

  it("rejects unrelated JSON and clamps imported settings", () => {
    expect(() => parseDocument('{"hello":"world"}')).toThrow(/not a Geometry Engravings/i);
    const document = createDocument();
    document.levels = 99;
    document.preview.repeatX = 100;
    document.moistureLevel = 2;
    const parsed = parseDocument(JSON.stringify(document));
    expect(parsed.levels).toBe(32);
    expect(parsed.preview.repeatX).toBe(8);
    expect(parsed.moistureLevel).toBe(1);
  });

  it("adds current preview defaults to older v1 projects", () => {
    const legacy = {
      ...createDocument(), id: "legacy", version: 1,
    } as unknown as { showGrid?: boolean; invert?: boolean; preview: Record<string, unknown> };
    delete legacy.showGrid;
    delete legacy.invert;
    delete legacy.preview.wireframe;
    delete legacy.preview.lightPosition;
    delete legacy.preview.renderMode;
    delete legacy.preview.textureScale;
    delete legacy.preview.normalStrength;
    delete legacy.preview.normalRadius;
    delete legacy.preview.aoIntensity;
    delete legacy.preview.pixelCornerRadius;
    const parsed = parseDocument(JSON.stringify(legacy));
    expect(parsed.preview.wireframe).toBe(false);
    expect(parsed.preview.lightPosition).toEqual({ x: -8, y: -10, z: 18 });
    expect(parsed.preview.renderMode).toBe("geometry");
    expect(parsed.preview.textureScale).toBe(1);
    expect(parsed.preview.normalStrength).toBe(1);
    expect(parsed.preview.normalRadius).toBe(1);
    expect(parsed.preview.aoIntensity).toBe(1);
    expect(parsed.preview.pixelCornerRadius).toBe(0);
    expect(parsed.showGrid).toBe(true);
    expect(parsed.invert).toBe(false);
  });

  it("migrates mistaken slab rounding settings into a bounded pixel radius", () => {
    const legacy = createDocument() as unknown as {
      preview: Record<string, unknown>;
    };
    delete legacy.preview.pixelCornerRadius;
    legacy.preview.cornerRadius = 2.5;
    legacy.preview.cornerSegments = 12;
    legacy.preview.edgeBevel = 0.3;
    legacy.preview.bevelSegments = 5;

    const parsed = parseDocument(JSON.stringify(legacy));
    expect(parsed.preview.pixelCornerRadius).toBe(0.5);
    expect(parsed.preview).not.toHaveProperty("cornerRadius");
    expect(parsed.preview).not.toHaveProperty("edgeBevel");
  });

  it("decodes legacy compact slab rounding as pixel radius", () => {
    const parsed = parseEngravingDocument(JSON.stringify({
      v: 4,
      e: [{ s: [16, 16], p: { q: [0.3, 8, 0.2, 3] } }],
    }));
    expect(parsed.engravings[0]?.pixelCornerRadius).toBe(0.3);
    expect(parsed.engravings[0]).not.toHaveProperty("preview");
  });

  it("migrates the former global compact pixel radius onto every engraving", () => {
    const parsed = parseEngravingDocument(JSON.stringify({
      v: 4,
      p: { q: 0.4 },
      e: [{ s: [16, 16] }, { s: [8, 8] }],
    }));
    expect(parsed.engravings.map((engraving) => engraving.pixelCornerRadius)).toEqual([0.4, 0.4]);
    expect(parsed.scene).not.toHaveProperty("pixelCornerRadius");
  });

  it("migrates per-engraving previews to one project scene while retaining each repeat", () => {
    const first = createDocument("First");
    first.preview.normalStrength = 2;
    first.preview.repeatX = 4;
    first.preview.pixelCornerRadius = 0.2;
    const second = createDocument("Second");
    second.preview.normalStrength = 5;
    second.preview.repeatX = 6;
    second.preview.pixelCornerRadius = 0.45;

    const parsed = parseEngravingDocument(JSON.stringify({
      version: 4,
      metadata: { title: "Legacy scene ownership" },
      activeEngravingIndex: 1,
      engravings: [first, second],
    }));

    expect(parsed.scene.normalStrength).toBe(5);
    expect(parsed.engravings.map((engraving) => engraving.repeatX)).toEqual([4, 6]);
    expect(parsed.engravings.map((engraving) => engraving.pixelCornerRadius)).toEqual([0.2, 0.45]);
    expect(parsed.engravings.every((engraving) => !("preview" in engraving))).toBe(true);
  });

  it("round-trips named multi-engraving v4 documents", () => {
    const document = createEngravingDocument("Border collection");
    document.engravings.push(createEngraving("Second tile"));
    const parsed = parseEngravingDocument(JSON.stringify(document));
    expect(parsed.version).toBe(4);
    expect(parsed.metadata.title).toBe("Border collection");
    expect(parsed.engravings.map((engraving) => engraving.name)).toEqual([
      "Engraving 1",
      "Second tile",
    ]);
  });

  it("migrates v2 projects into named v4 documents", () => {
    const parsed = parseEngravingDocument(JSON.stringify(legacyProject()));
    expect(parsed.version).toBe(4);
    expect(parsed.metadata.title).toBe("Untitled");
    expect(parsed.engravings).toHaveLength(1);
  });

  it("round-trips the compact v4 codec without runtime ids or default metadata", () => {
    const document = createEngravingDocument("Compact");
    document.engravings[0]!.shapes.push({
      type: "rectangle", level: 1, transform: [1, 0, 0, 1, 0, 0], holes: [],
      x: 1, y: 2, width: 3, height: 4,
    });
    const compact = encodeCompactDocument(document);
    expect(compact).toEqual({ v: 4, t: "Compact", e: [{ s: [16, 16], g: [[0, 1, 1, 2, 3, 4]] }] });
    expect(parseEngravingDocument(JSON.stringify(compact))).toEqual(document);
    expect(JSON.stringify(compact)).not.toMatch(/\"id\"|metadata|activeEngravingIndex|transform|holes/);
  });

  it("round-trips every compact shape tuple and non-default engraving setting", () => {
    const document = createEngravingDocument("All shapes");
    const engraving = document.engravings[0]!;
    engraving.name = "Relief";
    engraving.levels = 5;
    engraving.activeLevel = 3;
    engraving.showGrid = false;
    engraving.invert = true;
    engraving.wrapX = false;
    engraving.repeatX = 2;
    engraving.pixelCornerRadius = 0.35;
    engraving.moistureLevel = 0.65;
    document.scene.engravingDepth = 0.75;
    document.scene.renderMode = "heightMap";
    document.scene.textureScale = 2.5;
    document.scene.normalStrength = 1.75;
    document.scene.normalRadius = 3;
    document.scene.aoIntensity = 1.5;
    const hole = makeContour([[1, 1], [2, 1], [1, 2]]);
    engraving.shapes = [
      { type: "rectangle", level: 1, transform: [1, 0, 0, 1, 2, 3], holes: [hole], x: 0, y: 0, width: 4, height: 4 },
      { type: "ellipse", level: 2, transform: [1, 0, 0, 1, 0, 0], holes: [], cx: 8, cy: 8, rx: 2, ry: 3 },
      { type: "polygon", level: 3, transform: [1, 0, 0, 1, 0, 0], holes: [], points: [[0, 0], [4, 0], [0, 4]] },
      { type: "path", level: 4, transform: [1, 0, 0, 1, 0, 0], holes: [], contour: makeContour([[5, 5], [9, 5], [5, 9]]) },
    ];
    const parsed = parseEngravingDocument(JSON.stringify(encodeCompactDocument(document)));
    expect(encodeCompactDocument(document).e[0]?.q).toBe(0.35);
    expect(encodeCompactDocument(document).p).not.toHaveProperty("q");
    expect(encodeCompactDocument(document).e[0]?.m).toBe(0.65);
    expect(parsed).toEqual(document);
  });
});

function legacyProject() {
  const engraving = { ...createDocument(), version: 1 as const, id: "legacy-engraving", shapes: [] };
  return { version: 2 as const, activeEngravingId: engraving.id, engravings: [engraving] };
}
