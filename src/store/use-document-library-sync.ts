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
        useDocumentLibraryStore.getState().saveActive(useWorkspaceStore.getState().document);
      }, AUTOSAVE_DEBOUNCE_MS);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);
}
