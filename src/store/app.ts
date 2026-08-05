import { create } from "zustand";

import {
  activeEngraving,
  clampEngraving,
  clampEngravingDocument,
  cloneEngravingDocument,
  createEngraving,
  createEngravingDocument,
  multiplyMatrices,
  remapLevels,
  scalingMatrix,
  translateShape,
} from "@/model/document";
import { shapeBounds } from "@/geometry/contours";
import type { EditorTool, Engraving, EngravingDocumentV1, EngravingDocumentV4, EngravingShape } from "@/model/types";

type HistorySnapshot = {
  document: EngravingDocumentV4;
  selectedShapeIndices: number[];
};

type HistoryTransaction = { scope: string; snapshot: HistorySnapshot };
export type HistoryMode = "checkpoint" | "skip";
export type EditorCommand = "cancel" | "delete" | "finish" | "fit";

interface WorkspaceStore {
  activeTool: EditorTool;
  document: EngravingDocumentV4;
  editorCommand: { id: EditorCommand; issuedAt: number } | null;
  editorStatus: string;
  historyFuture: HistorySnapshot[];
  historyPast: HistorySnapshot[];
  historyTransaction: HistoryTransaction | null;
  pasteCount: number;
  selectedShapeIndices: number[];
  addEngraving: () => void;
  beginHistoryTransaction: (scope?: string) => void;
  cancelHistoryTransaction: (scope?: string) => void;
  clearHistory: () => void;
  commitHistoryTransaction: (scope?: string) => void;
  deleteEngraving: (index?: number) => void;
  deleteSelectedShapes: () => void;
  emitEditorCommand: (id: EditorCommand) => void;
  flipSelectedShapes: (axis: "horizontal" | "vertical") => void;
  pasteShapes: (shapes: EngravingShape[]) => void;
  redoHistory: () => void;
  renameEngraving: (index: number, name: string) => void;
  reorderEngraving: (sourceIndex: number, targetIndex: number, edge: "top" | "bottom" | null) => void;
  replaceWorkspaceDocument: (document: EngravingDocumentV4, history?: HistoryMode) => void;
  replaceActiveEngraving: (engraving: EngravingDocumentV1, history?: HistoryMode) => void;
  selectEngraving: (index: number) => void;
  setActiveTool: (tool: EditorTool) => void;
  setDocument: (document: EngravingDocumentV4) => void;
  setEditorStatus: (status: string) => void;
  resetPasteSequence: () => void;
  selectAllShapes: () => void;
  setSelectedShapeIndices: (indices: number[]) => void;
  undoHistory: () => void;
  updateActiveEngraving: (mutator: (draft: Engraving) => void, history?: HistoryMode) => void;
  updateDocument: (mutator: (draft: EngravingDocumentV4) => void, history?: HistoryMode) => void;
}

const MAX_HISTORY = 50;
const DEFAULT_SCOPE = "global";

function snapshot(state: WorkspaceStore): HistorySnapshot {
  return { document: cloneEngravingDocument(state.document), selectedShapeIndices: [...state.selectedShapeIndices] };
}

function checkpoint(state: WorkspaceStore): Pick<WorkspaceStore, "historyPast" | "historyFuture" | "historyTransaction"> {
  return {
    historyPast: [...state.historyPast, state.historyTransaction?.snapshot ?? snapshot(state)].slice(-MAX_HISTORY),
    historyFuture: [],
    historyTransaction: null,
  };
}

function documentPatch(state: WorkspaceStore, document: EngravingDocumentV4, history: HistoryMode) {
  const clamped = clampEngravingDocument(document);
  return {
    document: clamped,
    selectedShapeIndices: orderedSelection(clamped, state.selectedShapeIndices),
    ...(history === "checkpoint" ? checkpoint(state) : {}),
  };
}

function orderedSelection(document: EngravingDocumentV4, indices: number[]): number[] {
  const maximum = activeEngraving(document).shapes.length;
  return [...new Set(indices)]
    .filter((index) => Number.isInteger(index) && index >= 0 && index < maximum)
    .sort((left, right) => left - right);
}

function nextEngravingName(document: EngravingDocumentV4): string {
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
  selectedShapeIndices: [],
  addEngraving: () => set((state) => {
    const document = cloneEngravingDocument(state.document);
    const engraving = createEngraving(nextEngravingName(document));
    document.engravings.push(engraving);
    document.activeEngravingIndex = document.engravings.length - 1;
    return { ...documentPatch(state, document, "checkpoint"), selectedShapeIndices: [] };
  }),
  beginHistoryTransaction: (scope = DEFAULT_SCOPE) => set((state) => state.historyTransaction ? state : { historyTransaction: { scope, snapshot: snapshot(state) } }),
  cancelHistoryTransaction: (scope) => set((state) => !state.historyTransaction || (scope && state.historyTransaction.scope !== scope) ? state : { historyTransaction: null }),
  clearHistory: () => set({ historyPast: [], historyFuture: [], historyTransaction: null }),
  commitHistoryTransaction: (scope) => set((state) => {
    const transaction = state.historyTransaction;
    if (!transaction || (scope && transaction.scope !== scope)) return state;
    if (JSON.stringify(transaction.snapshot.document) === JSON.stringify(state.document)
      && JSON.stringify(transaction.snapshot.selectedShapeIndices) === JSON.stringify(state.selectedShapeIndices)) return { historyTransaction: null };
    return { historyPast: [...state.historyPast, transaction.snapshot].slice(-MAX_HISTORY), historyFuture: [], historyTransaction: null };
  }),
  deleteEngraving: (requestedIndex) => set((state) => {
    if (state.document.engravings.length <= 1) return state;
    const document = cloneEngravingDocument(state.document);
    const index = requestedIndex ?? document.activeEngravingIndex;
    if (index < 0 || index >= document.engravings.length) return state;
    document.engravings.splice(index, 1);
    if (index < document.activeEngravingIndex) document.activeEngravingIndex -= 1;
    else if (index === document.activeEngravingIndex) {
      document.activeEngravingIndex = Math.min(index, document.engravings.length - 1);
    }
    return { ...documentPatch(state, document, "checkpoint"), selectedShapeIndices: [] };
  }),
  deleteSelectedShapes: () => set((state) => {
    if (state.selectedShapeIndices.length === 0) return state;
    const document = cloneEngravingDocument(state.document);
    const engraving = activeEngraving(document);
    const selected = new Set(state.selectedShapeIndices);
    const deleted = selected.size;
    engraving.shapes = engraving.shapes.filter((_, index) => !selected.has(index));
    return {
      ...documentPatch(state, document, "checkpoint"),
      selectedShapeIndices: [],
      editorStatus: `Deleted ${deleted} ${deleted === 1 ? "shape" : "shapes"}.`,
    };
  }),
  emitEditorCommand: (id) => set({ editorCommand: { id, issuedAt: Date.now() } }),
  flipSelectedShapes: (axis) => set((state) => {
    if (state.selectedShapeIndices.length === 0) return state;
    const document = cloneEngravingDocument(state.document);
    const engraving = activeEngraving(document);
    const selectedIndices = new Set(state.selectedShapeIndices);
    const shapes = engraving.shapes.filter((_, index) => selectedIndices.has(index));
    if (shapes.length === 0) return state;
    const bounds = shapes.map((shape) => shapeBounds(shape, document.scene.curveTolerance));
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
      clone.level = Math.max(1, Math.min(engraving.levels - 1, Math.round(clone.level)));
      translateShape(clone, pasteCount, pasteCount);
      return clone;
    });
    const firstIndex = engraving.shapes.length;
    engraving.shapes.push(...clones);
    return {
      ...documentPatch(state, document, "checkpoint"),
      activeTool: "select",
      pasteCount,
      selectedShapeIndices: clones.map((_, index) => firstIndex + index),
      editorStatus: `Pasted ${clones.length} ${clones.length === 1 ? "shape" : "shapes"}.`,
    };
  }),
  redoHistory: () => set((state) => {
    const next = state.historyFuture[0];
    if (!next) return state;
    return { document: cloneEngravingDocument(next.document), selectedShapeIndices: [...next.selectedShapeIndices], historyPast: [...state.historyPast, snapshot(state)].slice(-MAX_HISTORY), historyFuture: state.historyFuture.slice(1), historyTransaction: null };
  }),
  renameEngraving: (index, rawName) => set((state) => {
    const name = rawName.trim().slice(0, 80);
    if (!name) return state;
    const document = cloneEngravingDocument(state.document);
    const engraving = document.engravings[index];
    if (!engraving || engraving.name === name) return state;
    engraving.name = name;
    return documentPatch(state, document, "checkpoint");
  }),
  reorderEngraving: (sourceIndex, targetIndex, edge) => set((state) => {
    const document = cloneEngravingDocument(state.document);
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return state;
    if (sourceIndex >= document.engravings.length || targetIndex >= document.engravings.length) return state;
    const active = document.engravings[document.activeEngravingIndex];
    const [source] = document.engravings.splice(sourceIndex, 1);
    if (!source) return state;
    const adjustedTarget = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
    document.engravings.splice(adjustedTarget + (edge === "bottom" ? 1 : 0), 0, source);
    document.activeEngravingIndex = active ? document.engravings.indexOf(active) : 0;
    return documentPatch(state, document, "checkpoint");
  }),
  replaceWorkspaceDocument: (nextDocument, history = "checkpoint") => set((state) => ({
    ...documentPatch(state, cloneEngravingDocument(nextDocument), history),
    activeTool: "select",
    selectedShapeIndices: [],
  })),
  replaceActiveEngraving: (engraving, history = "skip") => set((state) => {
    const document = cloneEngravingDocument(state.document);
    const index = document.activeEngravingIndex;
    if (index < 0) return state;
    document.engravings[index] = clampEngraving(structuredClone(engraving) as Engraving);
    return documentPatch(state, document, history);
  }),
  resetPasteSequence: () => set({ pasteCount: 0 }),
  selectAllShapes: () => set((state) => ({
    activeTool: "select",
    selectedShapeIndices: activeEngraving(state.document).shapes.map((_, index) => index),
  })),
  selectEngraving: (index) => set((state) => index >= 0 && index < state.document.engravings.length
    ? { document: { ...state.document, activeEngravingIndex: index }, selectedShapeIndices: [] }
    : state),
  setActiveTool: (tool) => set({ activeTool: tool }),
  setDocument: (document) => set({ document: clampEngravingDocument(cloneEngravingDocument(document)), selectedShapeIndices: [], historyPast: [], historyFuture: [], historyTransaction: null, activeTool: "select" }),
  setEditorStatus: (editorStatus) => set({ editorStatus }),
  setSelectedShapeIndices: (indices) => set((state) => ({ selectedShapeIndices: orderedSelection(state.document, indices) })),
  undoHistory: () => set((state) => {
    const previous = state.historyPast.at(-1);
    if (!previous) return state;
    return { document: cloneEngravingDocument(previous.document), selectedShapeIndices: [...previous.selectedShapeIndices], historyPast: state.historyPast.slice(0, -1), historyFuture: [snapshot(state), ...state.historyFuture].slice(0, MAX_HISTORY), historyTransaction: null };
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
