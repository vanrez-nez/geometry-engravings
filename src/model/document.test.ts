import { describe, expect, it } from "vitest";
import {
  applyMatrix,
  clampDocument,
  createDocument,
  createEngravingDocument,
  createProject,
  depthGray,
  parseDocument,
  parseEngravingDocument,
  parseProject,
  remapLevels,
  shapeUsesSnappedUnits,
} from "./document";

describe("engraving document", () => {
  it("uses white for the surface and black for maximum depth", () => {
    expect(createDocument().preview.slabThickness).toBe(2);
    expect(createDocument().showGrid).toBe(true);
    expect(createDocument().invert).toBe(false);
    expect(depthGray(0, 3)).toBe(255);
    expect(depthGray(1, 3)).toBe(128);
    expect(depthGray(2, 3)).toBe(0);
  });

  it("proportionally remaps shape levels", () => {
    const document = createDocument();
    document.levels = 3;
    document.shapes.push({
      id: "middle",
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
      id: "fractional",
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
      id: "polygon",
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
    expect(() => parseDocument('{"hello":"world"}')).toThrow(/not a geometry-engravings/);
    const document = createDocument();
    document.levels = 99;
    document.preview.repeatX = 100;
    const parsed = parseDocument(JSON.stringify(document));
    expect(parsed.levels).toBe(32);
    expect(parsed.preview.repeatX).toBe(8);
  });

  it("adds current preview defaults to older v1 projects", () => {
    const legacy = createDocument() as unknown as { showGrid?: boolean; invert?: boolean; preview: Record<string, unknown> };
    delete legacy.showGrid;
    delete legacy.invert;
    delete legacy.preview.wireframe;
    delete legacy.preview.lightPosition;
    const parsed = parseDocument(JSON.stringify(legacy));
    expect(parsed.preview.wireframe).toBe(false);
    expect(parsed.preview.lightPosition).toEqual({ x: -8, y: -10, z: 18 });
    expect(parsed.showGrid).toBe(true);
    expect(parsed.invert).toBe(false);
  });

  it("migrates a legacy single engraving into a v2 project", () => {
    const legacy = createDocument("Legacy tile");
    legacy.width = 24;
    const project = parseProject(JSON.stringify(legacy));
    expect(project.version).toBe(2);
    expect(project.engravings).toHaveLength(1);
    expect(project.engravings[0]?.name).toBe("Legacy tile");
    expect(project.engravings[0]?.width).toBe(24);
    expect(project.activeEngravingId).toBe(project.engravings[0]?.id);
  });

  it("creates projects with a stable active engraving", () => {
    const project = createProject();
    expect(project.engravings).toHaveLength(1);
    expect(project.activeEngravingId).toBe(project.engravings[0]?.id);
  });

  it("round-trips named multi-engraving v3 documents", () => {
    const document = createEngravingDocument("Border collection");
    document.engravings.push(createDocument("Second tile"));
    const parsed = parseEngravingDocument(JSON.stringify(document));
    expect(parsed.version).toBe(3);
    expect(parsed.metadata.title).toBe("Border collection");
    expect(parsed.engravings.map((engraving) => engraving.name)).toEqual([
      "Engraving 1",
      "Second tile",
    ]);
  });

  it("migrates v2 projects into named v3 documents", () => {
    const parsed = parseEngravingDocument(JSON.stringify(createProject()));
    expect(parsed.version).toBe(3);
    expect(parsed.metadata.title).toBe("Untitled");
    expect(parsed.engravings).toHaveLength(1);
  });
});
