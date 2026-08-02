/// <reference lib="webworker" />

import { buildReliefMesh } from "./mesh";
import type { EngravingDocumentV1 } from "../model/types";

interface WorkerRequest {
  revision: number;
  document: EngravingDocumentV1;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const { revision, document } = event.data;
  try {
    const payload = buildReliefMesh(document);
    self.postMessage(
      { revision, payload },
      { transfer: [payload.positions.buffer, payload.indices.buffer] },
    );
  } catch (error) {
    self.postMessage({
      revision,
      error: error instanceof Error ? error.message : "Geometry generation failed.",
    });
  }
};

export {};

