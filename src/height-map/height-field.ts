import { exportResolvedSvg } from "@/export/svg";
import { depthGray } from "@/model/document";
import type { EngravingDocumentV1 } from "@/model/types";
import type { DerivedSurfaceMaps } from "./surface-maps";

export { deriveSurfaceMaps } from "./surface-maps";

export interface HeightFieldPayload extends DerivedSurfaceMaps {
  width: number;
  heightPx: number;
}

interface WorkerResponse extends DerivedSurfaceMaps {
  error?: string;
}

export async function buildHeightField(
  engraving: EngravingDocumentV1,
  maxDimension = 1024,
): Promise<HeightFieldPayload> {
  const scale = maxDimension / Math.max(engraving.width, engraving.height);
  const width = Math.max(1, Math.round(engraving.width * scale));
  const heightPx = Math.max(1, Math.round(engraving.height * scale));
  const roundLogicalPixels = engraving.preview.pixelCornerRadius > 0;
  const canvas = document.createElement("canvas");
  canvas.width = roundLogicalPixels ? engraving.width : width;
  canvas.height = roundLogicalPixels ? engraving.height : heightPx;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Height-map canvas is unavailable.");

  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(exportResolvedSvg(engraving))}`;
  await image.decode();
  context.imageSmoothingEnabled = false;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const height = new Uint8Array(canvas.width * canvas.height);
  const heightByLevel = Uint8Array.from(
    { length: engraving.levels },
    (_, level) => depthGray(level, engraving.levels, engraving.invert),
  );
  for (let index = 0; index < height.length; index += 1) {
    const value = rgba[index * 4] ?? 0;
    height[index] = roundLogicalPixels ? nearestLevel(value, heightByLevel) : value;
  }
  const derived = await deriveSurfaceMapsInWorker(
    height,
    canvas.width,
    canvas.height,
    width,
    heightPx,
    engraving.preview.normalRadius,
    engraving.preview.pixelCornerRadius,
    heightByLevel,
    engraving.width,
    engraving.height,
  );
  return { width, heightPx, ...derived };
}

async function deriveSurfaceMapsInWorker(
  height: Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  heightPx: number,
  normalRadius: number,
  pixelCornerRadius: number,
  heightByLevel: Uint8Array,
  logicalWidth: number,
  logicalHeight: number,
): Promise<DerivedSurfaceMaps> {
  const worker = new Worker(new URL("./height-field.worker.ts", import.meta.url), { type: "module" });
  const workerHeight = height.slice();
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      worker.terminate();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data);
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "Height-map processing failed."));
    };
    worker.postMessage({
      height: workerHeight,
      sourceWidth,
      sourceHeight,
      width,
      heightPx,
      normalRadius,
      pixelCornerRadius,
      heightByLevel,
      logicalWidth,
      logicalHeight,
    }, [workerHeight.buffer]);
  });
}

function nearestLevel(value: number, heightByLevel: Uint8Array): number {
  let nearest = 0;
  let distance = Number.POSITIVE_INFINITY;
  for (let level = 0; level < heightByLevel.length; level += 1) {
    const candidateDistance = Math.abs(value - heightByLevel[level]!);
    if (candidateDistance >= distance) continue;
    nearest = level;
    distance = candidateDistance;
  }
  return nearest;
}
