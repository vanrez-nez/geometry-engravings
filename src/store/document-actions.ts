import { cloneEngravingDocument, migrateEngravingDocument } from "@/model/document";
import { downloadDocumentExport, type DocumentExportFormat } from "@/export/document";
import { useWorkspaceStore } from "@/store/app";
import { useDocumentLibraryStore, type DocumentEntry } from "@/store/document-library";

export const TITLE_MAX_LENGTH = 50;

function saveCurrent(): void {
  useDocumentLibraryStore.getState().saveActive(useWorkspaceStore.getState().document);
}

function activateEntry(entry: DocumentEntry): void {
  useWorkspaceStore.getState().setDocument(entry.document);
}

export function initializeActiveDocument(): void {
  const library = useDocumentLibraryStore.getState();
  const entry = library.activeId ? library.documents[library.activeId] : undefined;
  if (entry) activateEntry(entry);
}

export function newDocument(): void {
  saveCurrent();
  activateEntry(useDocumentLibraryStore.getState().createDocument());
}

export function duplicateActiveDocument(): void {
  saveCurrent();
  const document = cloneEngravingDocument(useWorkspaceStore.getState().document);
  activateEntry(useDocumentLibraryStore.getState().importDocument(document, `Copy of ${activeTitle()}`));
}

export function openDocument(id: string): void {
  saveCurrent();
  const entry = useDocumentLibraryStore.getState().setActive(id);
  if (entry) activateEntry(entry);
}

export function importDocumentFromText(text: string, title?: string): void {
  saveCurrent();
  const document = migrateEngravingDocument(JSON.parse(text) as unknown, title);
  activateEntry(useDocumentLibraryStore.getState().importDocument(document, title));
}

export function removeDocument(id: string): void {
  const next = useDocumentLibraryStore.getState().deleteDocument(id);
  if (next) activateEntry(next);
}

export function renameDocument(id: string, rawTitle: string): void {
  const title = rawTitle.trim().slice(0, TITLE_MAX_LENGTH);
  if (!title) return;
  useDocumentLibraryStore.getState().renameDocument(id, title);
  if (id === useDocumentLibraryStore.getState().activeId) {
    useWorkspaceStore.setState((state) => ({ document: { ...state.document, metadata: { title } } }));
  }
}

export function renameActiveDocument(title: string): void {
  const id = useDocumentLibraryStore.getState().activeId;
  if (id) renameDocument(id, title);
}

export function activeTitle(): string {
  const { activeId, documents } = useDocumentLibraryStore.getState();
  return activeId ? documents[activeId]?.title ?? "Untitled" : "Untitled";
}

export function downloadActiveDocument(format: DocumentExportFormat = "editable"): void {
  const title = activeTitle();
  downloadDocumentExport(useWorkspaceStore.getState().document, title, format);
}
