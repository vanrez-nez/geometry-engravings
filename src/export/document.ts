import { pointInMultiPolygon, resolveBaseThresholds } from "@/geometry/contours";
import { cloneEngravingDocument, encodeCompactDocument, resolveEngraving } from "@/model/document";
import type { CompactEngravingDocumentV4, EngravingDocumentV1, EngravingDocumentV4 } from "@/model/types";

import { downloadText } from "./svg";

export const OPTIMIZED_DOCUMENT_FORMAT = "geometry-engravings-optimized";

export type DocumentExportFormat = "editable" | "optimized";

export interface OptimizedEngravingLayerV1 {
  width: number;
  height: number;
  levels: number;
  data: string;
  pixelCornerRadius?: number;
  moisture?: number;
}

export interface OptimizedEngravingDocumentV1 {
  format: typeof OPTIMIZED_DOCUMENT_FORMAT;
  version: 1;
  layers: Record<string, OptimizedEngravingLayerV1>;
}

export function bitsPerCell(levels: number): number {
  return Math.max(1, Math.ceil(Math.log2(levels)));
}

export function resolvedCellDepths(engraving: EngravingDocumentV1): number[] {
  const thresholds = resolveBaseThresholds(engraving);
  const depths: number[] = [];

  for (let y = 0; y < engraving.height; y += 1) {
    for (let x = 0; x < engraving.width; x += 1) {
      const center = [x + 0.5, y + 0.5] as const;
      let level = 0;
      for (let index = 0; index < thresholds.length; index += 1) {
        if (pointInMultiPolygon(center, thresholds[index] ?? [])) level = index + 1;
      }
      depths.push(engraving.invert ? engraving.levels - 1 - level : level);
    }
  }

  return depths;
}

export function packDepthValues(values: readonly number[], levels: number): Uint8Array {
  const bits = bitsPerCell(levels);
  const packed = new Uint8Array(Math.ceil((values.length * bits) / 8));
  let bitOffset = 0;

  for (const value of values) {
    if (!Number.isInteger(value) || value < 0 || value >= levels) {
      throw new Error(`Depth ${value} cannot be encoded with ${levels} levels.`);
    }
    for (let bit = 0; bit < bits; bit += 1) {
      if ((value & (1 << bit)) !== 0) {
        const byteIndex = bitOffset >> 3;
        packed[byteIndex] = (packed[byteIndex] ?? 0) | (1 << (bitOffset & 7));
      }
      bitOffset += 1;
    }
  }

  return packed;
}

export function layerIdBase(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "layer";
}

export function allocateLayerIds(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base = layerIdBase(name);
    let id = base;
    let suffix = 2;
    while (used.has(id)) {
      id = `${base}-${suffix}`;
      suffix += 1;
    }
    used.add(id);
    return id;
  });
}

export function buildOptimizedDocumentExport(
  document: EngravingDocumentV4,
): OptimizedEngravingDocumentV1 {
  const ids = allocateLayerIds(document.engravings.map((engraving) => engraving.name));
  const layers: Record<string, OptimizedEngravingLayerV1> = {};

  document.engravings.forEach((engraving, index) => {
    const id = ids[index];
    if (!id) return;
    layers[id] = {
      width: engraving.width,
      height: engraving.height,
      levels: engraving.levels,
      data: bytesToBase64(packDepthValues(resolvedCellDepths(resolveEngraving(engraving, document.scene)), engraving.levels)),
      ...(engraving.pixelCornerRadius > 0 ? { pixelCornerRadius: engraving.pixelCornerRadius } : {}),
      ...(engraving.moistureLevel > 0 ? { moisture: engraving.moistureLevel } : {}),
    };
  });

  return {
    format: OPTIMIZED_DOCUMENT_FORMAT,
    version: 1,
    layers,
  };
}

export function buildEditableDocumentExport(
  document: EngravingDocumentV4,
  title: string,
): CompactEngravingDocumentV4 {
  const titled = {
    ...cloneEngravingDocument(document),
    metadata: { title },
  };
  return encodeCompactDocument(titled);
}

export function serializeDocumentExport(
  document: EngravingDocumentV4,
  title: string,
  format: DocumentExportFormat,
): string {
  return format === "optimized"
    ? JSON.stringify(buildOptimizedDocumentExport(document))
    : JSON.stringify(buildEditableDocumentExport(document, title));
}

export function downloadDocumentExport(
  document: EngravingDocumentV4,
  title: string,
  format: DocumentExportFormat,
): void {
  downloadText(
    documentExportFileName(title, format),
    serializeDocumentExport(document, title, format),
    "application/json",
  );
}

export function documentExportFileName(title: string, format: DocumentExportFormat): string {
  const suffix = format === "optimized" ? ".engraving.optimized.json" : ".engraving.json";
  return `${documentBaseName(title)}${suffix}`;
}

export function documentBaseName(title: string): string {
  return title.trim().replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase()
    || "engraving";
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}
