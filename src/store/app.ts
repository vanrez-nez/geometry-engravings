import { create } from "zustand";

import {
  activeEngraving,
  clampEngravingDocument,
  cloneDocument,
  cloneEngravingDocument,
  createDocument,
  createEngravingDocument,
  createId,
  multiplyMatrices,
  remapLevels,
  scalingMatrix,
  translateShape,
} from "@/model/document";
import { shapeBounds } from "@/geometry/contours";
import type { EditorTool, EngravingDocumentV1, EngravingDocumentV3, EngravingShape } from "@/model/types";

type HistorySnapshot = {
  document: EngravingDocumentV3;
  selectedShapeIds: string[];
};

type HistoryTransaction = { scope: string; snapshot: HistorySnapshot };
export type HistoryMode = "checkpoint" | "skip";
export type EditorCommand = "cancel" | "delete" | "finish" | "fit";

interface WorkspaceStore {
  activeTool: EditorTool;
  document: EngravingDocumentV3;
  editorCommand: { id: EditorCommand; issuedAt: number } | null;
  editorStatus: string;
  historyFuture: HistorySnapshot[];
  historyPast: HistorySnapshot[];
  historyTransaction: HistoryTransaction | null;
  pasteCount: number;
  selectedShapeIds: string[];
  addEngraving: () => void;
  beginHistoryTransaction: (scope?: string) => void;
  cancelHistoryTransaction: (scope?: string) => void;
  clearHistory: () => void;
  commitHistoryTransaction: (scope?: string) => void;
  deleteEngraving: (id?: string) => void;
  deleteSelectedShapes: () => void;
  emitEditorCommand: (id: EditorCommand) => void;
  flipSelectedShapes: (axis: "horizontal" | "vertical") => void;
  pasteShapes: (shapes: EngravingShape[]) => void;
  redoHistory: () => void;
  renameEngraving: (id: string, name: string) => void;
  reorderEngraving: (sourceId: string, targetId: string, edge: "top" | "bottom" | null) => void;
  replaceWorkspaceDocument: (document: EngravingDocumentV3, history?: HistoryMode) => void;
  replaceActiveEngraving: (engraving: EngravingDocumentV1, history?: HistoryMode) => void;
  selectEngraving: (id: string) => void;
  setActiveTool: (tool: EditorTool) => void;
  setDocument: (document: EngravingDocumentV3) => void;
  setEditorStatus: (status: string) => void;
  resetPasteSequence: () => void;
  selectAllShapes: () => void;
  setSelectedShapeIds: (ids: string[]) => void;
  undoHistory: () => void;
  updateActiveEngraving: (mutator: (draft: EngravingDocumentV1) => void, history?: HistoryMode) => void;
  updateDocument: (mutator: (draft: EngravingDocumentV3) => void, history?: HistoryMode) => void;
}

const MAX_HISTORY = 50;
const DEFAULT_SCOPE = "global";

function snapshot(state: WorkspaceStore): HistorySnapshot {
  return { document: cloneEngravingDocument(state.document), selectedShapeIds: [...state.selectedShapeIds] };
}

function checkpoint(state: WorkspaceStore): Pick<WorkspaceStore, "historyPast" | "historyFuture" | "historyTransaction"> {
  return {
    historyPast: [...state.historyPast, state.historyTransaction?.snapshot ?? snapshot(state)].slice(-MAX_HISTORY),
    historyFuture: [],
    historyTransaction: null,
  };
}

function documentPatch(state: WorkspaceStore, document: EngravingDocumentV3, history: HistoryMode) {
  const clamped = clampEngravingDocument(document);
  return {
    document: clamped,
    selectedShapeIds: orderedSelection(clamped, state.selectedShapeIds),
    ...(history === "checkpoint" ? checkpoint(state) : {}),
  };
}

function orderedSelection(document: EngravingDocumentV3, ids: string[]): string[] {
  const selected = new Set(ids);
  return activeEngraving(document).shapes
    .filter((shape) => selected.has(shape.id))
    .map((shape) => shape.id);
}

function nextEngravingName(document: EngravingDocumentV3): string {
  const names = new Set(document.engravings.map((engraving) => engraving.name));
  let index = document.engravings.length + 1;
  while (names.has(`Engraving ${index}`)) index += 1;
  return `Engraving ${index}`;
}

export const useWorkspaceStore = create<WorkspaceStore>((set) => ({
  activeTool: "select",
  document: createEngravingDocument(),
  editorCommand: null,
  editorStatus: "Select and drag shapes.",
  historyFuture: [],
  historyPast: [],
  historyTransaction: null,
  pasteCount: 0,
  selectedShapeIds: [],
  addEngraving: () => set((state) => {
    const document = cloneEngravingDocument(state.document);
    const engraving = createDocument(nextEngravingName(document));
    document.engravings.push(engraving);
    document.activeEngravingId = engraving.id;
    return { ...documentPatch(state, document, "checkpoint"), selectedShapeIds: [] };
  }),
  beginHistoryTransaction: (scope = DEFAULT_SCOPE) => set((state) => state.historyTransaction ? state : { historyTransaction: { scope, snapshot: snapshot(state) } }),
  cancelHistoryTransaction: (scope) => set((state) => !state.historyTransaction || (scope && state.historyTransaction.scope !== scope) ? state : { historyTransaction: null }),
  clearHistory: () => set({ historyPast: [], historyFuture: [], historyTransaction: null }),
  commitHistoryTransaction: (scope) => set((state) => {
    const transaction = state.historyTransaction;
    if (!transaction || (scope && transaction.scope !== scope)) return state;
    if (JSON.stringify(transaction.snapshot.document) === JSON.stringify(state.document)
      && JSON.stringify(transaction.snapshot.selectedShapeIds) === JSON.stringify(state.selectedShapeIds)) return { historyTransaction: null };
    return { historyPast: [...state.historyPast, transaction.snapshot].slice(-MAX_HISTORY), historyFuture: [], historyTransaction: null };
  }),
  deleteEngraving: (id) => set((state) => {
    if (state.document.engravings.length <= 1) return state;
    const document = cloneEngravingDocument(state.document);
    const targetId = id ?? document.activeEngravingId;
    const index = document.engravings.findIndex((engraving) => engraving.id === targetId);
    if (index < 0) return state;
    document.engravings.splice(index, 1);
    document.activeEngravingId = document.engravings[Math.min(index, document.engravings.length - 1)]!.id;
    return { ...documentPatch(state, document, "checkpoint"), selectedShapeIds: [] };
  }),
  deleteSelectedShapes: () => set((state) => {
    if (state.selectedShapeIds.length === 0) return state;
    const document = cloneEngravingDocument(state.document);
    const engraving = activeEngraving(document);
    const selected = new Set(state.selectedShapeIds);
    const deleted = engraving.shapes.filter((shape) => selected.has(shape.id)).length;
    engraving.shapes = engraving.shapes.filter((shape) => !selected.has(shape.id));
    return {
      ...documentPatch(state, document, "checkpoint"),
      selectedShapeIds: [],
      editorStatus: `Deleted ${deleted} ${deleted === 1 ? "shape" : "shapes"}.`,
    };
  }),
  emitEditorCommand: (id) => set({ editorCommand: { id, issuedAt: Date.now() } }),
  flipSelectedShapes: (axis) => set((state) => {
    if (state.selectedShapeIds.length === 0) return state;
    const document = cloneEngravingDocument(state.document);
    const engraving = activeEngraving(document);
    const selectedIds = new Set(state.selectedShapeIds);
    const shapes = engraving.shapes.filter((shape) => selectedIds.has(shape.id));
    if (shapes.length === 0) return state;
    const bounds = shapes.map((shape) => shapeBounds(shape, engraving.preview.curveTolerance));
    const minX = Math.min(...bounds.map((value) => value.minX));
    const minY = Math.min(...bounds.map((value) => value.minY));
    const maxX = Math.max(...bounds.map((value) => value.maxX));
    const maxY = Math.max(...bounds.map((value) => value.maxY));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const reflection = scalingMatrix(
      axis === "horizontal" ? -1 : 1,
      axis === "vertical" ? -1 : 1,
      centerX,
      centerY,
    );
    for (const shape of shapes) shape.transform = multiplyMatrices(reflection, shape.transform);
    const direction = axis === "horizontal" ? "horizontally" : "vertically";
    return {
      ...documentPatch(state, document, "checkpoint"),
      activeTool: "select",
      editorStatus: `Flipped ${shapes.length} ${shapes.length === 1 ? "shape" : "shapes"} ${direction}.`,
    };
  }),
  pasteShapes: (shapes) => set((state) => {
    if (shapes.length === 0) return state;
    const document = cloneEngravingDocument(state.document);
    const pasteCount = state.pasteCount + 1;
    const engraving = activeEngraving(document);
    const clones = shapes.map((shape) => {
      const clone = structuredClone(shape);
      clone.id = createId();
      clone.level = Math.max(1, Math.min(engraving.levels - 1, Math.round(clone.level)));
      translateShape(clone, pasteCount, pasteCount);
      return clone;
    });
    engraving.shapes.push(...clones);
    return {
      ...documentPatch(state, document, "checkpoint"),
      activeTool: "select",
      pasteCount,
      selectedShapeIds: clones.map((shape) => shape.id),
      editorStatus: `Pasted ${clones.length} ${clones.length === 1 ? "shape" : "shapes"}.`,
    };
  }),
  redoHistory: () => set((state) => {
    const next = state.historyFuture[0];
    if (!next) return state;
    return { document: cloneEngravingDocument(next.document), selectedShapeIds: [...next.selectedShapeIds], historyPast: [...state.historyPast, snapshot(state)].slice(-MAX_HISTORY), historyFuture: state.historyFuture.slice(1), historyTransaction: null };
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
  replaceWorkspaceDocument: (nextDocument, history = "checkpoint") => set((state) => ({
    ...documentPatch(state, cloneEngravingDocument(nextDocument), history),
    activeTool: "select",
    selectedShapeIds: [],
  })),
  replaceActiveEngraving: (engraving, history = "skip") => set((state) => {
    const document = cloneEngravingDocument(state.document);
    const index = document.engravings.findIndex((candidate) => candidate.id === document.activeEngravingId);
    if (index < 0) return state;
    document.engravings[index] = cloneDocument(engraving);
    document.activeEngravingId = engraving.id;
    return documentPatch(state, document, history);
  }),
  resetPasteSequence: () => set({ pasteCount: 0 }),
  selectAllShapes: () => set((state) => ({
    activeTool: "select",
    selectedShapeIds: activeEngraving(state.document).shapes.map((shape) => shape.id),
  })),
  selectEngraving: (id) => set((state) => state.document.engravings.some((engraving) => engraving.id === id) ? { document: { ...state.document, activeEngravingId: id }, selectedShapeIds: [] } : state),
  setActiveTool: (tool) => set({ activeTool: tool }),
  setDocument: (document) => set({ document: clampEngravingDocument(cloneEngravingDocument(document)), selectedShapeIds: [], historyPast: [], historyFuture: [], historyTransaction: null, activeTool: "select" }),
  setEditorStatus: (editorStatus) => set({ editorStatus }),
  setSelectedShapeIds: (ids) => set((state) => ({ selectedShapeIds: orderedSelection(state.document, ids) })),
  undoHistory: () => set((state) => {
    const previous = state.historyPast.at(-1);
    if (!previous) return state;
    return { document: cloneEngravingDocument(previous.document), selectedShapeIds: [...previous.selectedShapeIds], historyPast: state.historyPast.slice(0, -1), historyFuture: [snapshot(state), ...state.historyFuture].slice(0, MAX_HISTORY), historyTransaction: null };
  }),
  updateActiveEngraving: (mutator, history = "checkpoint") => set((state) => {
    const document = cloneEngravingDocument(state.document);
    mutator(activeEngraving(document));
    return documentPatch(state, document, history);
  }),
  updateDocument: (mutator, history = "checkpoint") => set((state) => {
    const document = cloneEngravingDocument(state.document);
    mutator(document);
    return documentPatch(state, document, history);
  }),
}));

export function setEngravingLevels(levels: number): void {
  useWorkspaceStore.getState().updateActiveEngraving((engraving) => remapLevels(engraving, levels));
}
