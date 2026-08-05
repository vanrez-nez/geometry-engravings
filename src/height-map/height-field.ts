import { exportResolvedSvg } from "@/export/svg";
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
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = heightPx;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Height-map canvas is unavailable.");

  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(exportResolvedSvg(engraving))}`;
  await image.decode();
  context.imageSmoothingEnabled = false;
  context.drawImage(image, 0, 0, width, heightPx);
  const rgba = context.getImageData(0, 0, width, heightPx).data;
  const height = new Uint8Array(width * heightPx);
  for (let index = 0; index < height.length; index += 1) height[index] = rgba[index * 4] ?? 0;
  const derived = await deriveSurfaceMapsInWorker(
    height,
    width,
    heightPx,
    engraving.preview.normalRadius,
  );
  return { width, heightPx, ...derived };
}

async function deriveSurfaceMapsInWorker(
  height: Uint8Array,
  width: number,
  heightPx: number,
  normalRadius: number,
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
    worker.postMessage({ height: workerHeight, width, heightPx, normalRadius }, [workerHeight.buffer]);
  });
}
