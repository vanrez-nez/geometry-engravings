import { depthGray } from "../model/document";
import { exactDepthBands, multiPolygonToPath, resolveBaseThresholds } from "../geometry/contours";
import type { EngravingDocumentV1 } from "../model/types";

export function exportResolvedSvg(document: EngravingDocumentV1): string {
  const bands = exactDepthBands(resolveBaseThresholds(document));
  const paths = bands
    .map((band, index) => {
      const level = index + 1;
      const normalized = level / (document.levels - 1);
      const gray = depthGray(level, document.levels);
      const path = multiPolygonToPath(band);
      if (!path) return "";
      return `  <path d="${path}" fill="rgb(${gray} ${gray} ${gray})" fill-rule="evenodd" data-engraving-level="${level}" data-normalized-depth="${normalized.toFixed(6)}"/>`;
    })
    .filter(Boolean)
    .join("\n");
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${document.width} ${document.height}" width="${document.width}" height="${document.height}">`,
    `  <rect width="100%" height="100%" fill="white"/>`,
    paths,
    `</svg>`,
  ].filter(Boolean).join("\n");
}

export function downloadText(filename: string, contents: string, type: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
