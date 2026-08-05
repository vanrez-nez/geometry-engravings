import { beforeEach, describe, expect, it } from "vitest";
import { activeEngraving, createEngraving, createEngravingDocument, IDENTITY_MATRIX } from "@/model/document";
import type { EngravingDocumentV4, EngravingShape } from "@/model/types";
import type { EngravingPreview } from "@/scene/main";
import { useWorkspaceStore } from "@/store/app";
import { useDocumentLibraryStore, type DocumentEntry } from "@/store/document-library";
import { createMcpApi, validateDocument } from "./mcp-api";

class MemoryStorage {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

const preview = {
  getStatus: () => ({ appliedRevision: 1, revision: 1, state: "ready", triangles: 12, vertices: 8 }),
} as unknown as EngravingPreview;

describe("Geometry Engravings MCP API", () => {
  let storage: MemoryStorage;
  let nextSnapshot: number;

  beforeEach(() => {
    const document = createEngravingDocument("First");
    useWorkspaceStore.getState().setDocument(document);
    const first = entry("first", document, 1);
    useDocumentLibraryStore.setState({ activeId: first.id, documents: { [first.id]: first } });
    storage = new MemoryStorage();
    nextSnapshot = 1;
  });

  it("adds index-addressed shapes through one undoable mutation and selects the result", async () => {
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);
    const result = await api.handlers.add_shapes?.({
      shapes: [{ type: "rectangle", x: 1, y: 2, width: 4, height: 3 }],
    }) as { shapeIndices: number[] };

    expect(result.shapeIndices).toEqual([0]);
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toHaveLength(1);
    expect(useWorkspaceStore.getState().selectedShapeIndices).toEqual([0]);
    expect(useWorkspaceStore.getState().historyPast).toHaveLength(1);
    expect(await api.handlers.list_snapshots?.({})).toEqual([
      expect.objectContaining({ id: "snapshot-1", source: "auto" }),
    ]);
    expect([...storage.values.values()][0]).toContain("snapshot-1");
  });

  it("rejects invalid geometry without taking a safety snapshot", async () => {
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);
    await expect(api.handlers.add_shapes?.({
      shapes: [{ type: "rectangle", x: 0, y: 0, width: 0, height: 2 }],
    })).rejects.toThrow("positive width and height");
    expect(await api.handlers.list_snapshots?.({})).toEqual([]);
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toEqual([]);
  });

  it("rejects fractional MCP placements without taking a safety snapshot", async () => {
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);
    await expect(api.handlers.add_shapes?.({
      shapes: [{ type: "rectangle", x: 1.25, y: 2, width: 4, height: 3 }],
    })).rejects.toThrow("must use integer grid placements");
    expect(await api.handlers.list_snapshots?.({})).toEqual([]);
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toEqual([]);
  });

  it("restores a manual snapshot and snapshots the state being replaced", async () => {
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);
    const manual = await api.handlers.create_snapshot?.({ label: "clean" }) as { id: string };
    await api.handlers.add_shapes?.({
      shapes: [{ type: "ellipse", cx: 4, cy: 4, rx: 2, ry: 1 }],
    });
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toHaveLength(1);

    await api.handlers.restore_snapshot?.({ id: manual.id });
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toEqual([]);
    expect(useWorkspaceStore.getState().selectedShapeIndices).toEqual([]);
    expect(await api.handlers.list_snapshots?.({})).toEqual([
      expect.objectContaining({ label: "before restore_snapshot", source: "auto" }),
      expect.objectContaining({ label: "before add_shapes:1", source: "auto" }),
      expect.objectContaining({ label: "clean", source: "manual" }),
    ]);
  });

  it("dry-runs a migrated document without changing state or snapshots", async () => {
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);
    const replacement = createEngravingDocument("Replacement");
    replacement.engravings[0]!.width = 32;
    const result = await api.handlers.load_document?.({ document: replacement, dryRun: true }) as { dryRun: boolean };
    expect(result.dryRun).toBe(true);
    expect(activeEngraving(useWorkspaceStore.getState().document).width).toBe(16);
    expect(await api.handlers.list_snapshots?.({})).toEqual([]);
  });

  it("remaps levels, activates the target engraving, and preserves shape feedback", async () => {
    const document = createEngravingDocument("Levels");
    const first = activeEngraving(document);
    first.levels = 3;
    first.shapes.push(rectangle(2));
    const second = { ...structuredClone(first), name: "Second", shapes: [] };
    document.engravings.push(second);
    document.activeEngravingIndex = 1;
    useWorkspaceStore.getState().setDocument(document);
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);

    await api.handlers.update_engraving?.({ engravingIndex: 0, patch: { levels: 5 } });
    const updated = activeEngraving(useWorkspaceStore.getState().document);
    expect(useWorkspaceStore.getState().document.activeEngravingIndex).toBe(0);
    expect(updated.levels).toBe(5);
    expect(updated.shapes[0]?.level).toBe(4);
    expect(useWorkspaceStore.getState().editorStatus).toBe("Updated Engraving 1.");
  });

  it("updates project-wide normal-map texture controls through a scene patch", async () => {
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);
    await api.handlers.update_scene?.({
      patch: {
        normalStrength: 2.25,
        normalRadius: 4,
        aoIntensity: 1.75,
      },
    });
    const scene = useWorkspaceStore.getState().document.scene;
    expect(scene.normalStrength).toBe(2.25);
    expect(scene.normalRadius).toBe(4);
    expect(scene.aoIntensity).toBe(1.75);
    await expect(api.handlers.update_scene?.({ patch: { pixelCornerRadius: 0.35 } }))
      .rejects.toThrow("unknown scene patch fields: pixelCornerRadius");
  });

  it("updates and clamps moisture and pixel corner radius on one engraving", async () => {
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);
    await api.handlers.update_engraving?.({ patch: { moistureLevel: 2, pixelCornerRadius: 0.35 } });
    expect(activeEngraving(useWorkspaceStore.getState().document).moistureLevel).toBe(1);
    expect(activeEngraving(useWorkspaceStore.getState().document).pixelCornerRadius).toBe(0.35);
    const listed = await api.handlers.list_engravings?.({}) as Array<{ moistureLevel: number }>;
    expect(listed[0]?.moistureLevel).toBe(1);
  });

  it("keeps pixel corner radius independent between engraving documents", async () => {
    const document = createEngravingDocument("Corners");
    document.engravings.push(createEngraving("Second"));
    useWorkspaceStore.getState().setDocument(document);
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);

    await api.handlers.update_engraving?.({ engravingIndex: 1, patch: { pixelCornerRadius: 0.4 } });

    expect(useWorkspaceStore.getState().document.engravings.map((engraving) => engraving.pixelCornerRadius))
      .toEqual([0, 0.4]);
  });

  it("forks and opens persistent library versions without exposing deletion", async () => {
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);
    const fork = await api.handlers.save_version?.({ title: "Fork" }) as { id: string };
    expect(useDocumentLibraryStore.getState().activeId).toBe(fork.id);
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => { engraving.width = 40; });

    await api.handlers.open_version?.({ id: "first" });
    expect(useDocumentLibraryStore.getState().activeId).toBe("first");
    expect(activeEngraving(useWorkspaceStore.getState().document).width).toBe(16);
    expect(api.handlers.delete_version).toBeUndefined();
  });

  it("keeps the library title synchronized when an MCP title change is undone", async () => {
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);
    await api.handlers.set_document_title?.({ title: "Changed" });
    expect(useDocumentLibraryStore.getState().documents.first?.title).toBe("Changed");

    await api.handlers.undo?.({});
    expect(useWorkspaceStore.getState().document.metadata.title).toBe("First");
    expect(useDocumentLibraryStore.getState().documents.first?.title).toBe("First");
  });

  it("rejects obsolete ids and degenerate shapes", async () => {
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);
    await expect(api.handlers.add_shapes?.({
      shapes: [{ id: "obsolete", type: "rectangle", x: 0, y: 0, width: 2, height: 2 }],
    })).rejects.toThrow("shape id is obsolete");
    const degenerate = createEngravingDocument();
    activeEngraving(degenerate).shapes.push({ ...rectangle(1), height: 0 });
    expect(() => validateDocument(degenerate)).toThrow("positive width and height");
  });

  it("updates and removes shapes by numeric index", async () => {
    const api = createApi(storage, () => `snapshot-${nextSnapshot++}`);
    await api.handlers.add_shapes?.({ shapes: [
      { type: "rectangle", x: 0, y: 0, width: 2, height: 2 },
      { type: "rectangle", x: 4, y: 0, width: 2, height: 2 },
    ] });
    await api.handlers.update_shape?.({ shapeIndex: 1, patch: { width: 3 } });
    expect((activeEngraving(useWorkspaceStore.getState().document).shapes[1] as { width: number }).width).toBe(3);
    await api.handlers.remove_shapes?.({ shapeIndices: [0] });
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toHaveLength(1);
  });
});

function createApi(storage: MemoryStorage, uuid: () => string) {
  return createMcpApi({ now: () => 100, preview, storage, uuid });
}

function entry(id: string, document: EngravingDocumentV4, updatedAt: number): DocumentEntry {
  return { document: structuredClone(document), id, title: document.metadata.title, updatedAt };
}

function rectangle(level: number): Extract<EngravingShape, { type: "rectangle" }> {
  return { type: "rectangle", level, transform: IDENTITY_MATRIX, holes: [], x: 0, y: 0, width: 2, height: 2 };
}
