/// <reference lib="webworker" />

import { deriveSurfaceMaps } from "./surface-maps";

self.onmessage = (event: MessageEvent<{
  height: Uint8Array;
  width: number;
  heightPx: number;
  normalRadius: number;
}>) => {
  try {
    const maps = deriveSurfaceMaps(
      event.data.height,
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
