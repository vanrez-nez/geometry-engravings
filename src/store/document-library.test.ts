import { beforeEach, describe, expect, it } from "vitest";
import { createEngravingDocument } from "@/model/document";
import { openDocument, renameActiveDocument } from "./document-actions";
import { useWorkspaceStore } from "./app";
import { useDocumentLibraryStore, type DocumentEntry } from "./document-library";

function entry(id: string, title: string, updatedAt: number): DocumentEntry {
  return { id, title, updatedAt, document: createEngravingDocument(title) };
}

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
});
