import {
  clampDocument,
  cloneDocument,
  createDocument,
  parseDocument,
  STORAGE_KEY,
} from "./document";
import type { EngravingDocumentV1 } from "./types";

type Listener = (document: EngravingDocumentV1) => void;

export class DocumentStore {
  private document: EngravingDocumentV1;
  private readonly listeners = new Set<Listener>();
  private readonly undoStack: EngravingDocumentV1[] = [];
  private readonly redoStack: EngravingDocumentV1[] = [];

  constructor(initial = loadAutosave()) {
    this.document = initial;
  }

  get value(): EngravingDocumentV1 {
    return this.document;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.document);
    return () => this.listeners.delete(listener);
  }

  update(mutator: (draft: EngravingDocumentV1) => void): void {
    const before = cloneDocument(this.document);
    const draft = cloneDocument(this.document);
    mutator(draft);
    this.undoStack.push(before);
    this.redoStack.length = 0;
    this.set(clampDocument(draft));
  }

  replace(document: EngravingDocumentV1, record = true): void {
    if (record) {
      this.undoStack.push(cloneDocument(this.document));
      this.redoStack.length = 0;
    }
    this.set(clampDocument(cloneDocument(document)));
  }

  preview(document: EngravingDocumentV1): void {
    this.set(clampDocument(cloneDocument(document)), false);
  }

  commitGesture(before: EngravingDocumentV1): void {
    if (JSON.stringify(before) === JSON.stringify(this.document)) return;
    this.undoStack.push(cloneDocument(before));
    this.redoStack.length = 0;
    saveAutosave(this.document);
    for (const listener of this.listeners) listener(this.document);
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (!previous) return;
    this.redoStack.push(cloneDocument(this.document));
    this.set(previous);
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(cloneDocument(this.document));
    this.set(next);
  }

  reset(): void {
    this.replace(createDocument());
  }

  import(json: string): void {
    this.replace(parseDocument(json));
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  private set(document: EngravingDocumentV1, persist = true): void {
    this.document = document;
    if (persist) saveAutosave(document);
    for (const listener of this.listeners) listener(document);
  }
}

function loadAutosave(): EngravingDocumentV1 {
  try {
    const stored = globalThis.localStorage?.getItem(STORAGE_KEY);
    return stored ? parseDocument(stored) : createDocument();
  } catch {
    return createDocument();
  }
}

function saveAutosave(document: EngravingDocumentV1): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(document));
  } catch {
    // The editor still works when storage is unavailable or full.
  }
}
