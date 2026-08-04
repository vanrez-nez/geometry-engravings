import { describe, expect, it } from "vitest";

import { createDocument } from "./document";
import { migrateJsonValue } from "./storage-migration";

describe("document migration CLI codec", () => {
  it("migrates a legacy project to compact v4 without ids", () => {
    const result = migrateJsonValue(legacyProject());
    expect(result.kind).toBe("document");
    expect(result.value).toMatchObject({ v: 4, e: [{ s: [16, 16] }] });
    expect(JSON.stringify(result.value)).not.toMatch(/activeEngravingId|\"id\"|metadata|shapes/);
  });

  it("keeps library ids stable while compacting documents and removing duplicate titles", () => {
    const result = migrateJsonValue({
      version: 1,
      state: {
        activeId: "saved-1",
        documents: {
          "saved-1": { id: "saved-1", title: "Saved", updatedAt: 42, document: legacyProject() },
        },
      },
    });
    expect(result).toEqual({
      kind: "library",
      value: {
        version: 2,
        state: {
          activeId: "saved-1",
          documents: [["saved-1", "Saved", 42, { v: 4, e: [{ s: [16, 16] }] }]],
        },
      },
    });
  });

  it("rejects irreversible optimized exports", () => {
    expect(() => migrateJsonValue({ format: "geometry-engravings-optimized", version: 1, layers: {} }))
      .toThrow("cannot be migrated back");
  });
});

function legacyProject() {
  const engraving = { ...createDocument(), version: 1 as const, id: "legacy-engraving", shapes: [] };
  return { version: 2 as const, activeEngravingId: engraving.id, engravings: [engraving] };
}
