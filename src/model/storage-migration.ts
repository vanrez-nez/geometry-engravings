import { encodeCompactDocument, migrateEngravingDocument } from "./document";

export interface StorageMigrationResult {
  kind: "document" | "library";
  value: unknown;
}

export function migrateJsonValue(raw: unknown): StorageMigrationResult {
  if (isRecord(raw) && raw.format === "geometry-engravings-optimized") {
    throw new Error("Optimized exports are runtime-only and cannot be migrated back to editable documents.");
  }
  if (isRecord(raw) && isRecord(raw.state) && "documents" in raw.state) {
    return {
      kind: "library",
      value: { ...raw, state: migrateLibraryState(raw.state), version: 2 },
    };
  }
  if (isRecord(raw) && "documents" in raw && "activeId" in raw) {
    return { kind: "library", value: migrateLibraryState(raw) };
  }
  return {
    kind: "document",
    value: encodeCompactDocument(migrateEngravingDocument(raw)),
  };
}

function migrateLibraryState(raw: Record<string, unknown>): Record<string, unknown> {
  const documents: Array<[string, string, number, unknown]> = [];
  if (Array.isArray(raw.documents)) {
    for (const value of raw.documents) {
      if (!Array.isArray(value) || value.length !== 4) continue;
      const [id, title, updatedAt, document] = value;
      if (typeof id !== "string" || typeof title !== "string" || typeof updatedAt !== "number") continue;
      documents.push([id, title, updatedAt, encodeCompactDocument(
        migrateEngravingDocument(document, title),
        { includeTitle: false },
      )]);
    }
  } else if (isRecord(raw.documents)) {
    for (const [id, value] of Object.entries(raw.documents)) {
      if (!isRecord(value) || typeof value.title !== "string" || typeof value.updatedAt !== "number") continue;
      documents.push([id, value.title, value.updatedAt, encodeCompactDocument(
        migrateEngravingDocument(value.document, value.title),
        { includeTitle: false },
      )]);
    }
  } else {
    throw new Error("Library dump has no recognized documents collection.");
  }
  if (documents.length === 0) throw new Error("Library dump contains no valid documents.");
  const activeId = typeof raw.activeId === "string" && documents.some(([id]) => id === raw.activeId)
    ? raw.activeId
    : documents[0]![0];
  return { activeId, documents };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
