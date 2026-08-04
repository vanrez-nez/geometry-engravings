import { decodeCompactShapes, encodeCompactShapes, isShape } from "../model/document";
import type { EngravingShape } from "../model/types";

export const SHAPE_CLIPBOARD_MIME = "application/x-geometry-engravings-shapes+json";
export const SHAPE_CLIPBOARD_PREFIX = "geometry-engravings-shapes:v2\n";
const LEGACY_SHAPE_CLIPBOARD_PREFIX = "geometry-engravings-shapes:v1\n";
const FALLBACK_STORAGE_KEY = "geometry-engravings:shape-clipboard:v2";
const LEGACY_FALLBACK_STORAGE_KEY = "geometry-engravings:shape-clipboard:v1";

export interface ShapeClipboardV2 {
  kind: "geometry-engravings/shapes";
  shapes: EngravingShape[];
  version: 2;
}

let memoryFallback: string | null = null;

export function serializeShapeClipboard(shapes: EngravingShape[]): string {
  const payload = {
    v: 2,
    kind: "geometry-engravings/shapes",
    s: encodeCompactShapes(shapes),
  };
  return `${SHAPE_CLIPBOARD_PREFIX}${JSON.stringify(payload)}`;
}

export function parseShapeClipboard(text: string): ShapeClipboardV2 | null {
  const source = text.startsWith(SHAPE_CLIPBOARD_PREFIX)
    ? text.slice(SHAPE_CLIPBOARD_PREFIX.length)
    : text.startsWith(LEGACY_SHAPE_CLIPBOARD_PREFIX)
      ? text.slice(LEGACY_SHAPE_CLIPBOARD_PREFIX.length)
      : text;
  try {
    const value: unknown = JSON.parse(source);
    if (!value || typeof value !== "object") return null;
    const candidate = value as Record<string, unknown>;
    if (candidate.kind !== "geometry-engravings/shapes") return null;
    let shapes: EngravingShape[];
    if (candidate.v === 2 && Array.isArray(candidate.s) && candidate.s.length > 0) {
      shapes = decodeCompactShapes(candidate.s as unknown[][]);
    } else if (candidate.version === 1 && Array.isArray(candidate.shapes) && candidate.shapes.length > 0) {
      shapes = candidate.shapes.map((shape) => stripLegacyShapeId(shape));
    } else {
      return null;
    }
    if (!shapes.every(isShape)) return null;
    return {
      kind: "geometry-engravings/shapes",
      shapes: structuredClone(shapes),
      version: 2,
    };
  } catch {
    return null;
  }
}

export function writeShapeClipboardData(dataTransfer: DataTransfer, shapes: EngravingShape[]): void {
  const text = serializeShapeClipboard(shapes);
  rememberFallback(text);
  dataTransfer.setData(SHAPE_CLIPBOARD_MIME, text.slice(SHAPE_CLIPBOARD_PREFIX.length));
  dataTransfer.setData("text/plain", text);
}

export function readShapeClipboardData(dataTransfer: DataTransfer): ShapeClipboardV2 | null {
  const custom = dataTransfer.getData(SHAPE_CLIPBOARD_MIME);
  if (custom) return parseShapeClipboard(custom);
  const text = dataTransfer.getData("text/plain");
  return text ? parseShapeClipboard(text) : null;
}

export async function writeShapeClipboard(shapes: EngravingShape[]): Promise<boolean> {
  const text = serializeShapeClipboard(shapes);
  rememberFallback(text);
  if (!globalThis.navigator?.clipboard?.writeText) return false;
  try {
    await globalThis.navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function readShapeClipboard(): Promise<ShapeClipboardV2 | null> {
  if (globalThis.navigator?.clipboard?.readText) {
    try {
      const text = await globalThis.navigator.clipboard.readText();
      return text ? parseShapeClipboard(text) : null;
    } catch {
      return readFallback();
    }
  }
  return readFallback();
}

function rememberFallback(text: string): void {
  memoryFallback = text;
  try {
    globalThis.localStorage?.setItem(FALLBACK_STORAGE_KEY, text);
  } catch {
    // The in-memory copy remains available when storage is blocked.
  }
}

function readFallback(): ShapeClipboardV2 | null {
  let text = memoryFallback;
  try {
    text = globalThis.localStorage?.getItem(FALLBACK_STORAGE_KEY)
      ?? globalThis.localStorage?.getItem(LEGACY_FALLBACK_STORAGE_KEY)
      ?? text;
  } catch {
    // Use the in-memory fallback when storage is blocked.
  }
  return text ? parseShapeClipboard(text) : null;
}

function stripLegacyShapeId(value: unknown): EngravingShape {
  if (!value || typeof value !== "object") throw new Error("Invalid legacy clipboard shape.");
  const { id: _id, ...shape } = value as Record<string, unknown>;
  return shape as unknown as EngravingShape;
}
