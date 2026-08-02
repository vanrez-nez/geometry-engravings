import { create } from "zustand";

import {
  activeEngraving,
  clampEngravingDocument,
  cloneDocument,
  cloneEngravingDocument,
  createDocument,
  createEngravingDocument,
  createId,
  remapLevels,
  translateShape,
} from "@/model/document";
import type { EditorTool, EngravingDocumentV1, EngravingDocumentV3, EngravingShape } from "@/model/types";

type HistorySnapshot = {
  document: EngravingDocumentV3;
  selectedShapeId: string | null;
};

type HistoryTransaction = { scope: string; snapshot: HistorySnapshot };
export type HistoryMode = "checkpoint" | "skip";
export type EditorCommand = "cancel" | "copy" | "delete" | "finish" | "fit" | "paste";

interface WorkspaceStore {
  activeTool: EditorTool;
  clipboardShape: EngravingShape | null;
  document: EngravingDocumentV3;
  editorCommand: { id: EditorCommand; issuedAt: number } | null;
  editorStatus: string;
  historyFuture: HistorySnapshot[];
  historyPast: HistorySnapshot[];
  historyTransaction: HistoryTransaction | null;
  pasteCount: number;
  selectedShapeId: string | null;
  addEngraving: () => void;
  beginHistoryTransaction: (scope?: string) => void;
  cancelHistoryTransaction: (scope?: string) => void;
  clearHistory: () => void;
  commitHistoryTransaction: (scope?: string) => void;
  copySelectedShape: () => void;
  deleteEngraving: (id?: string) => void;
  deleteSelectedShape: () => void;
  emitEditorCommand: (id: EditorCommand) => void;
  pasteShape: () => void;
  redoHistory: () => void;
  renameEngraving: (id: string, name: string) => void;
  reorderEngraving: (sourceId: string, targetId: string, edge: "top" | "bottom" | null) => void;
  replaceActiveEngraving: (engraving: EngravingDocumentV1, history?: HistoryMode) => void;
  selectEngraving: (id: string) => void;
  setActiveTool: (tool: EditorTool) => void;
  setDocument: (document: EngravingDocumentV3) => void;
  setEditorStatus: (status: string) => void;
  setSelectedShapeId: (id: string | null) => void;
  undoHistory: () => void;
  updateActiveEngraving: (mutator: (draft: EngravingDocumentV1) => void, history?: HistoryMode) => void;
}

const MAX_HISTORY = 50;
const DEFAULT_SCOPE = "global";

function snapshot(state: WorkspaceStore): HistorySnapshot {
  return { document: cloneEngravingDocument(state.document), selectedShapeId: state.selectedShapeId };
}

function checkpoint(state: WorkspaceStore): Pick<WorkspaceStore, "historyPast" | "historyFuture" | "historyTransaction"> {
  return {
    historyPast: [...state.historyPast, state.historyTransaction?.snapshot ?? snapshot(state)].slice(-MAX_HISTORY),
    historyFuture: [],
    historyTransaction: null,
  };
}

function documentPatch(state: WorkspaceStore, document: EngravingDocumentV3, history: HistoryMode) {
  return {
    document: clampEngravingDocument(document),
    ...(history === "checkpoint" ? checkpoint(state) : {}),
  };
}

function nextEngravingName(document: EngravingDocumentV3): string {
  const names = new Set(document.engravings.map((engraving) => engraving.name));
  let index = document.engravings.length + 1;
  while (names.has(`Engraving ${index}`)) index += 1;
  return `Engraving ${index}`;
}

export const useWorkspaceStore = create<WorkspaceStore>((set) => ({
  activeTool: "select",
  clipboardShape: null,
  document: createEngravingDocument(),
  editorCommand: null,
  editorStatus: "Select and drag shapes.",
  historyFuture: [],
  historyPast: [],
  historyTransaction: null,
  pasteCount: 0,
  selectedShapeId: null,
  addEngraving: () => set((state) => {
    const document = cloneEngravingDocument(state.document);
    const engraving = createDocument(nextEngravingName(document));
    document.engravings.push(engraving);
    document.activeEngravingId = engraving.id;
    return { ...documentPatch(state, document, "checkpoint"), selectedShapeId: null };
  }),
  beginHistoryTransaction: (scope = DEFAULT_SCOPE) => set((state) => state.historyTransaction ? state : { historyTransaction: { scope, snapshot: snapshot(state) } }),
  cancelHistoryTransaction: (scope) => set((state) => !state.historyTransaction || (scope && state.historyTransaction.scope !== scope) ? state : { historyTransaction: null }),
  clearHistory: () => set({ historyPast: [], historyFuture: [], historyTransaction: null }),
  commitHistoryTransaction: (scope) => set((state) => {
    const transaction = state.historyTransaction;
    if (!transaction || (scope && transaction.scope !== scope)) return state;
    if (JSON.stringify(transaction.snapshot.document) === JSON.stringify(state.document) && transaction.snapshot.selectedShapeId === state.selectedShapeId) return { historyTransaction: null };
    return { historyPast: [...state.historyPast, transaction.snapshot].slice(-MAX_HISTORY), historyFuture: [], historyTransaction: null };
  }),
  copySelectedShape: () => set((state) => {
    const shape = activeEngraving(state.document).shapes.find((candidate) => candidate.id === state.selectedShapeId);
    return shape ? { clipboardShape: structuredClone(shape), pasteCount: 0, editorStatus: `Copied ${shape.type}.` } : state;
  }),
  deleteEngraving: (id) => set((state) => {
    if (state.document.engravings.length <= 1) return state;
    const document = cloneEngravingDocument(state.document);
    const targetId = id ?? document.activeEngravingId;
    const index = document.engravings.findIndex((engraving) => engraving.id === targetId);
    if (index < 0) return state;
    document.engravings.splice(index, 1);
    document.activeEngravingId = document.engravings[Math.min(index, document.engravings.length - 1)]!.id;
    return { ...documentPatch(state, document, "checkpoint"), selectedShapeId: null };
  }),
  deleteSelectedShape: () => set((state) => {
    if (!state.selectedShapeId) return state;
    const document = cloneEngravingDocument(state.document);
    const engraving = activeEngraving(document);
    engraving.shapes = engraving.shapes.filter((shape) => shape.id !== state.selectedShapeId);
    return { ...documentPatch(state, document, "checkpoint"), selectedShapeId: null };
  }),
  emitEditorCommand: (id) => set({ editorCommand: { id, issuedAt: Date.now() } }),
  pasteShape: () => set((state) => {
    if (!state.clipboardShape) return state;
    const document = cloneEngravingDocument(state.document);
    const clone = structuredClone(state.clipboardShape);
    const pasteCount = state.pasteCount + 1;
    clone.id = createId();
    translateShape(clone, pasteCount, pasteCount);
    activeEngraving(document).shapes.push(clone);
    return { ...documentPatch(state, document, "checkpoint"), activeTool: "select", pasteCount, selectedShapeId: clone.id, editorStatus: `Pasted ${clone.type}.` };
  }),
  redoHistory: () => set((state) => {
    const next = state.historyFuture[0];
    if (!next) return state;
    return { document: cloneEngravingDocument(next.document), selectedShapeId: next.selectedShapeId, historyPast: [...state.historyPast, snapshot(state)].slice(-MAX_HISTORY), historyFuture: state.historyFuture.slice(1), historyTransaction: null };
  }),
  renameEngraving: (id, rawName) => set((state) => {
    const name = rawName.trim().slice(0, 80);
    if (!name) return state;
    const document = cloneEngravingDocument(state.document);
    const engraving = document.engravings.find((candidate) => candidate.id === id);
    if (!engraving || engraving.name === name) return state;
    engraving.name = name;
    return documentPatch(state, document, "checkpoint");
  }),
  reorderEngraving: (sourceId, targetId, edge) => set((state) => {
    const document = cloneEngravingDocument(state.document);
    const sourceIndex = document.engravings.findIndex((engraving) => engraving.id === sourceId);
    const targetIndex = document.engravings.findIndex((engraving) => engraving.id === targetId);
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return state;
    const [source] = document.engravings.splice(sourceIndex, 1);
    if (!source) return state;
    const adjustedTarget = document.engravings.findIndex((engraving) => engraving.id === targetId);
    document.engravings.splice(adjustedTarget + (edge === "bottom" ? 1 : 0), 0, source);
    return documentPatch(state, document, "checkpoint");
  }),
  replaceActiveEngraving: (engraving, history = "skip") => set((state) => {
    const document = cloneEngravingDocument(state.document);
    const index = document.engravings.findIndex((candidate) => candidate.id === document.activeEngravingId);
    if (index < 0) return state;
    document.engravings[index] = cloneDocument(engraving);
    document.activeEngravingId = engraving.id;
    return documentPatch(state, document, history);
  }),
  selectEngraving: (id) => set((state) => state.document.engravings.some((engraving) => engraving.id === id) ? { document: { ...state.document, activeEngravingId: id }, selectedShapeId: null } : state),
  setActiveTool: (tool) => set({ activeTool: tool }),
  setDocument: (document) => set({ document: clampEngravingDocument(cloneEngravingDocument(document)), selectedShapeId: null, historyPast: [], historyFuture: [], historyTransaction: null, activeTool: "select" }),
  setEditorStatus: (editorStatus) => set({ editorStatus }),
  setSelectedShapeId: (selectedShapeId) => set({ selectedShapeId }),
  undoHistory: () => set((state) => {
    const previous = state.historyPast.at(-1);
    if (!previous) return state;
    return { document: cloneEngravingDocument(previous.document), selectedShapeId: previous.selectedShapeId, historyPast: state.historyPast.slice(0, -1), historyFuture: [snapshot(state), ...state.historyFuture].slice(0, MAX_HISTORY), historyTransaction: null };
  }),
  updateActiveEngraving: (mutator, history = "checkpoint") => set((state) => {
    const document = cloneEngravingDocument(state.document);
    mutator(activeEngraving(document));
    return documentPatch(state, document, history);
  }),
}));

export function setEngravingLevels(levels: number): void {
  useWorkspaceStore.getState().updateActiveEngraving((engraving) => remapLevels(engraving, levels));
}
