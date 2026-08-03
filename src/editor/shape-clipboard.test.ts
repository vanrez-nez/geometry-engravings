import { describe, expect, it } from "vitest";
import { IDENTITY_MATRIX } from "../model/document";
import type { EngravingShape } from "../model/types";
import { parseShapeClipboard, serializeShapeClipboard, SHAPE_CLIPBOARD_PREFIX } from "./shape-clipboard";

describe("shape clipboard", () => {
  it("round-trips an ordered batch without sharing references", () => {
    const shapes = [rectangle("back", 1), rectangle("front", 2)];
    const parsed = parseShapeClipboard(serializeShapeClipboard(shapes));
    expect(parsed?.shapes.map((shape) => shape.id)).toEqual(["back", "front"]);
    expect(parsed?.shapes).toEqual(shapes);
    expect(parsed?.shapes).not.toBe(shapes);
  });

  it("accepts raw custom-MIME JSON and rejects foreign or malformed payloads", () => {
    const serialized = serializeShapeClipboard([rectangle("shape", 1)]);
    expect(parseShapeClipboard(serialized.slice(SHAPE_CLIPBOARD_PREFIX.length))?.shapes).toHaveLength(1);
    expect(parseShapeClipboard("ordinary clipboard text")).toBeNull();
    expect(parseShapeClipboard(`${SHAPE_CLIPBOARD_PREFIX}{\"kind\":\"geometry-engravings/shapes\",\"version\":1,\"shapes\":[{}]}`)).toBeNull();
  });
});

function rectangle(id: string, level: number): EngravingShape {
  return { id, type: "rectangle", level, transform: IDENTITY_MATRIX, holes: [], x: 1, y: 2, width: 3, height: 4 };
}
