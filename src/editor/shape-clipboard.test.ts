import { describe, expect, it } from "vitest";
import { IDENTITY_MATRIX } from "../model/document";
import type { EngravingShape } from "../model/types";
import { parseShapeClipboard, serializeShapeClipboard, SHAPE_CLIPBOARD_PREFIX } from "./shape-clipboard";

describe("shape clipboard", () => {
  it("round-trips an ordered batch without sharing references", () => {
    const shapes = [rectangle(1), rectangle(2)];
    const parsed = parseShapeClipboard(serializeShapeClipboard(shapes));
    expect(parsed?.shapes).toEqual(shapes);
    expect(parsed?.shapes).not.toBe(shapes);
  });

  it("accepts raw custom-MIME JSON and rejects foreign or malformed payloads", () => {
    const serialized = serializeShapeClipboard([rectangle(1)]);
    expect(parseShapeClipboard(serialized.slice(SHAPE_CLIPBOARD_PREFIX.length))?.shapes).toHaveLength(1);
    expect(parseShapeClipboard("ordinary clipboard text")).toBeNull();
    expect(parseShapeClipboard(`${SHAPE_CLIPBOARD_PREFIX}{\"kind\":\"geometry-engravings/shapes\",\"version\":1,\"shapes\":[{}]}`)).toBeNull();
  });

  it("migrates legacy clipboard ids away", () => {
    const legacy = `geometry-engravings-shapes:v1\n${JSON.stringify({
      kind: "geometry-engravings/shapes", version: 1,
      shapes: [{ id: "legacy", ...rectangle(1) }],
    })}`;
    expect(parseShapeClipboard(legacy)?.shapes).toEqual([rectangle(1)]);
  });
});

function rectangle(level: number): EngravingShape {
  return { type: "rectangle", level, transform: IDENTITY_MATRIX, holes: [], x: 1, y: 2, width: 3, height: 4 };
}
