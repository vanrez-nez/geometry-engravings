import { beforeEach, describe, expect, it } from "vitest";

import { createDocument, createEngravingDocument } from "@/model/document";
import { openDocument, renameActiveDocument } from "./document-actions";
import { useWorkspaceStore } from "./app";
import { encodePersistedLibrary, hydratePersistedLibrary, useDocumentLibraryStore, type DocumentEntry } from "./document-library";

type LibraryState = ReturnType<typeof useDocumentLibraryStore.getState>;

describe("document library", () => {
  beforeEach(() => {
    useDocumentLibraryStore.setState({
      activeId: "first",
      documents: {
        first: entry("first", "First", 1),
        second: entry("second", "Second", 2),
      },
    });
    useWorkspaceStore.getState().setDocument(createEngravingDocument("First"));
  });

  it("keeps the title in the entry and exported document metadata", () => {
    renameActiveDocument("Borders");
    const active = useDocumentLibraryStore.getState().documents.first;
    expect(active?.title).toBe("Borders");
    expect(active?.document.metadata.title).toBe("Borders");
    expect(useWorkspaceStore.getState().document.metadata.title).toBe("Borders");
  });

  it("saves before switching and clears history at the document boundary", () => {
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => { engraving.width = 28; });
    expect(useWorkspaceStore.getState().historyPast).toHaveLength(1);
    openDocument("second");
    expect(useDocumentLibraryStore.getState().documents.first?.document.engravings[0]?.width).toBe(28);
    expect(useWorkspaceStore.getState().document.metadata.title).toBe("Second");
    expect(useWorkspaceStore.getState().historyPast).toHaveLength(0);
  });

  it("creates a blank fallback after deleting the final saved document", () => {
    useDocumentLibraryStore.setState({ activeId: "first", documents: { first: entry("first", "First", 1) } });
    const fallback = useDocumentLibraryStore.getState().deleteDocument("first");
    expect(fallback?.title).toBe("Untitled");
    expect(Object.values(useDocumentLibraryStore.getState().documents)).toHaveLength(1);
  });

  it("persists stable library ids around compact title-free v4 documents", () => {
    const document = createEngravingDocument("Saved title");
    document.engravings[0]!.shapes.push({
      type: "rectangle", level: 1, transform: [1, 0, 0, 1, 0, 0], holes: [],
      x: 1, y: 2, width: 3, height: 4,
    });
    const state: LibraryState = {
      ...useDocumentLibraryStore.getState(),
      activeId: "stable-library-id",
      documents: {
        "stable-library-id": {
          id: "stable-library-id", title: "Saved title", updatedAt: 123, document,
        },
      },
    };
    const persisted = encodePersistedLibrary(state);
    expect(persisted).toEqual({
      activeId: "stable-library-id",
      documents: [[
        "stable-library-id", "Saved title", 123,
        { v: 4, e: [{ s: [16, 16], g: [[0, 1, 1, 2, 3, 4]] }] },
      ]],
    });
  });

  it("hydrates legacy object entries as id-free v4 runtime documents", () => {
    const hydrated = hydratePersistedLibrary({
      activeId: "legacy-library-id",
      documents: {
        "legacy-library-id": {
          id: "legacy-library-id",
          title: "Legacy",
          updatedAt: 42,
          document: legacyProject(),
        },
      },
    });
    expect(hydrated.activeId).toBe("legacy-library-id");
    expect(hydrated.documents["legacy-library-id"]?.document.version).toBe(4);
    expect(JSON.stringify(hydrated.documents["legacy-library-id"]?.document)).not.toMatch(/activeEngravingId|\"id\"/);
  });
});

function entry(id: string, title: string, updatedAt: number): DocumentEntry {
  return { id, title, updatedAt, document: createEngravingDocument(title) };
}

function legacyProject() {
  const engraving = { ...createDocument(), version: 1 as const, id: "legacy-engraving", shapes: [] };
  return { version: 2 as const, activeEngravingId: engraving.id, engravings: [engraving] };
}
