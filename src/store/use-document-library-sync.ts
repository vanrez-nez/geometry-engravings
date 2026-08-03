import { useEffect } from "react";

import { initializeActiveDocument } from "@/store/document-actions";
import { useDocumentLibraryStore } from "@/store/document-library";
import { useWorkspaceStore } from "@/store/app";

const AUTOSAVE_DEBOUNCE_MS = 800;

export function useDocumentLibrarySync(): void {
  useEffect(() => {
    initializeActiveDocument();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = useWorkspaceStore.subscribe((state, previous) => {
      if (state.document === previous.document) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const document = useWorkspaceStore.getState().document;
        const library = useDocumentLibraryStore.getState();
        const active = library.activeId ? library.documents[library.activeId] : undefined;
        if (active && active.title !== document.metadata.title) {
          library.renameDocument(active.id, document.metadata.title);
        }
        useDocumentLibraryStore.getState().saveActive(document);
      }, AUTOSAVE_DEBOUNCE_MS);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);
}
