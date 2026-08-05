/// <reference lib="webworker" />

import { deriveSurfaceMaps } from "./surface-maps";
import { rasterizeRoundedPixelField } from "./rounded-pixels";

self.onmessage = (event: MessageEvent<{
  height: Uint8Array;
  sourceWidth: number;
  sourceHeight: number;
  width: number;
  heightPx: number;
  normalRadius: number;
  pixelCornerRadius: number;
  heightByLevel: Uint8Array;
}>) => {
  try {
    const height = event.data.pixelCornerRadius > 0
      ? rasterizeRoundedPixelField(
        event.data.height,
        event.data.sourceWidth,
        event.data.sourceHeight,
        event.data.width,
        event.data.heightPx,
        event.data.pixelCornerRadius,
        event.data.heightByLevel,
      )
      : event.data.height;
    const maps = deriveSurfaceMaps(
      height,
      event.data.width,
      event.data.heightPx,
      event.data.normalRadius,
    );
    self.postMessage(maps, {
      transfer: [
        ...maps.ambientOcclusionMipmaps.map((level) => level.data.buffer),
        ...maps.normalMipmaps.map((level) => level.data.buffer),
      ],
    });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "Height-map processing failed." });
  }
};

export {};
