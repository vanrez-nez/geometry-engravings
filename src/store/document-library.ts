import { create } from "zustand";
import { persist } from "zustand/middleware";

import {
  createEngravingDocument,
  DOCUMENT_LIBRARY_STORAGE_KEY,
  encodeCompactDocument,
  LEGACY_STORAGE_KEY,
  migrateEngravingDocument,
  STORAGE_KEY,
} from "@/model/document";
import type { EngravingDocumentV4 } from "@/model/types";

export interface DocumentEntry {
  document: EngravingDocumentV4;
  id: string;
  title: string;
  updatedAt: number;
}

interface DocumentLibraryStore {
  activeId: string | null;
  documents: Record<string, DocumentEntry>;
  createDocument: () => DocumentEntry;
  deleteDocument: (id: string) => DocumentEntry | null;
  importDocument: (document: EngravingDocumentV4, title?: string) => DocumentEntry;
  renameDocument: (id: string, title: string) => void;
  saveActive: (document: EngravingDocumentV4) => DocumentEntry;
  setActive: (id: string) => DocumentEntry | null;
}

type PersistedEntryV2 = [id: string, title: string, updatedAt: number, document: unknown];

export function encodePersistedLibrary(state: Pick<DocumentLibraryStore, "activeId" | "documents">) {
  return {
    activeId: state.activeId,
    documents: Object.values(state.documents).map((entry): PersistedEntryV2 => [
      entry.id,
      entry.title,
      entry.updatedAt,
      encodeCompactDocument(entry.document, { includeTitle: false }),
    ]),
  };
}

export function hydratePersistedLibrary(persisted: unknown): Pick<DocumentLibraryStore, "activeId" | "documents"> {
  const stored = persisted as { activeId?: unknown; documents?: unknown } | undefined;
  const rawDocuments = stored?.documents;
  const documents: Record<string, DocumentEntry> = {};
  if (Array.isArray(rawDocuments)) {
    for (const value of rawDocuments) {
      if (!Array.isArray(value) || value.length !== 4) continue;
      const [id, title, updatedAt, document] = value;
      if (typeof id !== "string" || typeof title !== "string" || typeof updatedAt !== "number") continue;
      documents[id] = { id, title, updatedAt, document: migrateEngravingDocument(document, title) };
    }
  } else if (rawDocuments && typeof rawDocuments === "object") {
    for (const [id, value] of Object.entries(rawDocuments)) {
      if (!value || typeof value !== "object") continue;
      const entry = value as { title?: unknown; updatedAt?: unknown; document?: unknown };
      if (typeof entry.title !== "string" || typeof entry.updatedAt !== "number") continue;
      documents[id] = {
        id,
        title: entry.title,
        updatedAt: entry.updatedAt,
        document: migrateEngravingDocument(entry.document, entry.title),
      };
    }
  }
  const requestedActiveId = typeof stored?.activeId === "string" ? stored.activeId : null;
  return {
    activeId: requestedActiveId && documents[requestedActiveId]
      ? requestedActiveId
      : Object.keys(documents)[0] ?? null,
    documents,
  };
}

function newId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `document-${Date.now()}-${Math.random()}`;
}

function nextUntitledTitle(documents: Record<string, DocumentEntry>): string {
  let maximum = 0;
  for (const entry of Object.values(documents)) {
    const match = /^Untitled(?:\s+(\d+))?$/.exec(entry.title.trim());
    if (match) maximum = Math.max(maximum, match[1] ? Number(match[1]) : 1);
  }
  return maximum === 0 ? "Untitled" : `Untitled ${maximum + 1}`;
}

function withTitle(document: EngravingDocumentV4, title: string): EngravingDocumentV4 {
  return { ...structuredClone(document), metadata: { title } };
}

function createEntry(documents: Record<string, DocumentEntry>, document: EngravingDocumentV4, title?: string): DocumentEntry {
  const resolvedTitle = title?.trim() || document.metadata.title.trim() || nextUntitledTitle(documents);
  return {
    document: withTitle(document, resolvedTitle),
    id: newId(),
    title: resolvedTitle,
    updatedAt: Date.now(),
  };
}

function initialLibrary(): Pick<DocumentLibraryStore, "activeId" | "documents"> {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
      ?? globalThis.localStorage?.getItem(LEGACY_STORAGE_KEY);
    const document = raw ? migrateEngravingDocument(JSON.parse(raw) as unknown) : createEngravingDocument();
    const entry = createEntry({}, document);
    return { activeId: entry.id, documents: { [entry.id]: entry } };
  } catch {
    const entry = createEntry({}, createEngravingDocument());
    return { activeId: entry.id, documents: { [entry.id]: entry } };
  }
}

const initial = initialLibrary();

export const useDocumentLibraryStore = create<DocumentLibraryStore>()(
  persist(
    (set, get) => ({
      ...initial,
      createDocument: () => {
        const state = get();
        const title = nextUntitledTitle(state.documents);
        const entry = createEntry(state.documents, createEngravingDocument(title), title);
        set({ activeId: entry.id, documents: { ...state.documents, [entry.id]: entry } });
        return entry;
      },
      deleteDocument: (id) => {
        const state = get();
        if (!state.documents[id]) return null;
        const documents = { ...state.documents };
        delete documents[id];
        if (state.activeId !== id) {
          set({ documents });
          return null;
        }
        const fallback = listDocuments(documents)[0] ?? createEntry({}, createEngravingDocument());
        set({ activeId: fallback.id, documents: { ...documents, [fallback.id]: fallback } });
        return fallback;
      },
      importDocument: (document, title) => {
        const state = get();
        const entry = createEntry(state.documents, document, title);
        set({ activeId: entry.id, documents: { ...state.documents, [entry.id]: entry } });
        return entry;
      },
      renameDocument: (id, rawTitle) => {
        const state = get();
        const target = state.documents[id];
        const title = rawTitle.trim().slice(0, 50);
        if (!target || !title) return;
        const entry = { ...target, title, updatedAt: Date.now(), document: withTitle(target.document, title) };
        set({ documents: { ...state.documents, [id]: entry } });
      },
      saveActive: (document) => {
        const state = get();
        const active = state.activeId ? state.documents[state.activeId] : undefined;
        if (!active) {
          const entry = createEntry(state.documents, document);
          set({ activeId: entry.id, documents: { ...state.documents, [entry.id]: entry } });
          return entry;
        }
        const entry = { ...active, document: withTitle(document, active.title), updatedAt: Date.now() };
        set({ documents: { ...state.documents, [entry.id]: entry } });
        return entry;
      },
      setActive: (id) => {
        const entry = get().documents[id];
        if (!entry) return null;
        set({ activeId: id });
        return entry;
      },
    }),
    {
      name: DOCUMENT_LIBRARY_STORAGE_KEY,
      version: 2,
      partialize: (state) => encodePersistedLibrary(state) as unknown as DocumentLibraryStore,
      migrate: (persisted) => persisted as DocumentLibraryStore,
      merge: (persisted, current) => {
        const hydrated = hydratePersistedLibrary(persisted);
        return {
          ...current,
          activeId: hydrated.activeId ?? current.activeId,
          documents: Object.keys(hydrated.documents).length > 0 ? hydrated.documents : current.documents,
        };
      },
    },
  ),
);

export function listDocuments(documents: Record<string, DocumentEntry>): DocumentEntry[] {
  return Object.values(documents).sort((a, b) => b.updatedAt - a.updatedAt);
}
