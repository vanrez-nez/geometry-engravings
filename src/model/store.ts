import {
  clampDocument,
  clampProject,
  cloneDocument,
  cloneProject,
  createDocument,
  createProject,
  LEGACY_STORAGE_KEY,
  parseProject,
  STORAGE_KEY,
} from "./document";
import type { EngravingDocumentV1, EngravingProjectV2 } from "./types";

type Listener = (
  document: EngravingDocumentV1,
  project: EngravingProjectV2,
) => void;

export class DocumentStore {
  private project: EngravingProjectV2;
  private readonly listeners = new Set<Listener>();
  private readonly undoStack: EngravingProjectV2[] = [];
  private readonly redoStack: EngravingProjectV2[] = [];

  constructor(initial = loadAutosave()) {
    this.project = initial;
  }

  get value(): EngravingDocumentV1 {
    return activeEngraving(this.project);
  }

  get projectValue(): EngravingProjectV2 {
    return this.project;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.value, this.project);
    return () => this.listeners.delete(listener);
  }

  update(mutator: (draft: EngravingDocumentV1) => void): void {
    const before = cloneProject(this.project);
    const draft = cloneProject(this.project);
    mutator(activeEngraving(draft));
    this.undoStack.push(before);
    this.redoStack.length = 0;
    this.set(clampProject(draft));
  }

  preview(document: EngravingDocumentV1): void {
    const draft = cloneProject(this.project);
    replaceActive(draft, clampDocument(cloneDocument(document)));
    this.set(draft, false);
  }

  commitGesture(before: EngravingDocumentV1): void {
    if (JSON.stringify(before) === JSON.stringify(this.value)) return;
    const beforeProject = cloneProject(this.project);
    replaceActive(beforeProject, cloneDocument(before));
    this.undoStack.push(beforeProject);
    this.redoStack.length = 0;
    saveAutosave(this.project);
    this.emit();
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (!previous) return;
    this.redoStack.push(cloneProject(this.project));
    this.set(previous);
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(cloneProject(this.project));
    this.set(next);
  }

  reset(): void {
    this.replaceProject(createProject());
  }

  import(json: string): void {
    this.replaceProject(parseProject(json));
  }

  addEngraving(): void {
    const before = cloneProject(this.project);
    const draft = cloneProject(this.project);
    const engraving = createDocument(nextEngravingName(draft));
    draft.engravings.push(engraving);
    draft.activeEngravingId = engraving.id;
    this.undoStack.push(before);
    this.redoStack.length = 0;
    this.set(draft);
  }

  deleteActiveEngraving(): void {
    if (this.project.engravings.length <= 1) return;
    const before = cloneProject(this.project);
    const draft = cloneProject(this.project);
    const activeIndex = draft.engravings.findIndex(
      (engraving) => engraving.id === draft.activeEngravingId,
    );
    draft.engravings.splice(activeIndex, 1);
    const nextIndex = Math.max(0, Math.min(activeIndex, draft.engravings.length - 1));
    draft.activeEngravingId = draft.engravings[nextIndex]!.id;
    this.undoStack.push(before);
    this.redoStack.length = 0;
    this.set(draft);
  }

  selectEngraving(id: string): void {
    if (id === this.project.activeEngravingId) return;
    if (!this.project.engravings.some((engraving) => engraving.id === id)) return;
    const draft = cloneProject(this.project);
    draft.activeEngravingId = id;
    this.set(draft);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  private replaceProject(project: EngravingProjectV2): void {
    this.undoStack.push(cloneProject(this.project));
    this.redoStack.length = 0;
    this.set(clampProject(cloneProject(project)));
  }

  private set(project: EngravingProjectV2, persist = true): void {
    this.project = clampProject(project);
    if (persist) saveAutosave(this.project);
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.value, this.project);
  }
}

function activeEngraving(project: EngravingProjectV2): EngravingDocumentV1 {
  return project.engravings.find(
    (engraving) => engraving.id === project.activeEngravingId,
  ) ?? project.engravings[0]!;
}

function replaceActive(
  project: EngravingProjectV2,
  document: EngravingDocumentV1,
): void {
  const index = project.engravings.findIndex(
    (engraving) => engraving.id === project.activeEngravingId,
  );
  project.engravings[index] = document;
  project.activeEngravingId = document.id;
}

function nextEngravingName(project: EngravingProjectV2): string {
  let index = project.engravings.length + 1;
  const names = new Set(project.engravings.map((engraving) => engraving.name));
  while (names.has(`Engraving ${index}`)) index += 1;
  return `Engraving ${index}`;
}

function loadAutosave(): EngravingProjectV2 {
  try {
    const stored = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (stored) return parseProject(stored);
    const legacy = globalThis.localStorage?.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const migrated = parseProject(legacy);
      saveAutosave(migrated);
      return migrated;
    }
    return createProject();
  } catch {
    return createProject();
  }
}

function saveAutosave(project: EngravingProjectV2): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(project));
  } catch {
    // The editor still works when storage is unavailable or full.
  }
}
