import { multiPolygonArea, shapeToPolygon } from "@/geometry/contours";
import {
  activeEngraving,
  clampEngraving,
  clampSceneSettings,
  cloneEngravingDocument,
  createEngraving,
  createStableId,
  encodeCompactDocument,
  IDENTITY_MATRIX,
  isShape,
  migrateEngravingDocument,
  remapLevels,
  resolveEngraving,
  shapeUsesSnappedUnits,
} from "@/model/document";
import type {
  Engraving,
  EngravingDocumentV1,
  EngravingDocumentV4,
  EngravingShape,
  SceneSettings,
} from "@/model/types";
import type { EngravingPreview } from "@/scene/main";
import { exportResolvedSvg } from "@/export/svg";
import { openDocument } from "@/store/document-actions";
import { useDocumentLibraryStore, listDocuments } from "@/store/document-library";
import { useWorkspaceStore } from "@/store/app";

const SNAPSHOT_STORAGE_KEY = "geometry-engravings:mcp:snapshots:v2";
const LEGACY_SNAPSHOT_STORAGE_KEY = "geometry-engravings:mcp:snapshots:v1";
const SNAPSHOT_CAP = 30;
const SNAPSHOT_PERSIST = 10;
const MAX_IMAGE_DIMENSION = 2048;

export interface McpImageResult {
  base64: string;
  height: number;
  mime: string;
  width: number;
}

export interface McpSnapshot {
  document: EngravingDocumentV4;
  id: string;
  label: string;
  source: "auto" | "manual";
  timestamp: number;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface McpApiDeps {
  now?: () => number;
  preview: EngravingPreview;
  storage?: StorageLike;
  uuid?: () => string;
}

export type McpHandler = (params: Record<string, unknown>) => unknown | Promise<unknown>;

export interface McpApi {
  handlers: Record<string, McpHandler>;
}

export function createMcpApi(deps: McpApiDeps): McpApi {
  const now = deps.now ?? Date.now;
  const uuid = deps.uuid ?? createStableId;
  const storage = deps.storage ?? globalThis.localStorage;
  const snapshots = loadPersistedSnapshots(storage);

  function currentDocument(): EngravingDocumentV4 {
    return cloneEngravingDocument(useWorkspaceStore.getState().document);
  }

  function takeSnapshot(label: string, source: "auto" | "manual"): McpSnapshot {
    const snapshot: McpSnapshot = {
      document: currentDocument(),
      id: uuid(),
      label,
      source,
      timestamp: now(),
    };
    snapshots.unshift(snapshot);
    if (snapshots.length > SNAPSHOT_CAP) snapshots.length = SNAPSHOT_CAP;
    persistSnapshots(storage, snapshots);
    return snapshot;
  }

  async function mutating<T>(label: string, operation: () => T | Promise<T>): Promise<T> {
    takeSnapshot(label, "auto");
    return operation();
  }

  function setFeedback(status: string, selectedIndices: number[] = []): void {
    const store = useWorkspaceStore.getState();
    store.setActiveTool("select");
    store.setSelectedShapeIndices(selectedIndices);
    store.setEditorStatus(status);
  }

  const handlers: Record<string, McpHandler> = {
    get_document: () => currentDocument(),

    get_workspace_state: () => {
      const workspace = useWorkspaceStore.getState();
      const library = useDocumentLibraryStore.getState();
      return {
        activeTool: workspace.activeTool,
        activeVersionId: library.activeId,
        activeVersionTitle: library.activeId ? library.documents[library.activeId]?.title ?? null : null,
        activeEngravingIndex: workspace.document.activeEngravingIndex,
        canRedo: workspace.historyFuture.length > 0,
        canUndo: workspace.historyPast.length > 0,
        editorStatus: workspace.editorStatus,
        selectedShapeIndices: workspace.selectedShapeIndices,
      };
    },

    list_engravings: () => {
      const document = useWorkspaceStore.getState().document;
      return document.engravings.map((engraving, index) => ({
        active: index === document.activeEngravingIndex,
        height: engraving.height,
        index,
        levels: engraving.levels,
        moistureLevel: engraving.moistureLevel,
        name: engraving.name,
        shapeCount: engraving.shapes.length,
        width: engraving.width,
      }));
    },

    get_engraving: (params) => {
      const document = currentDocument();
      const engravingIndex = resolveEngravingIndex(document, optionalIndex(params, "engravingIndex"));
      return { engravingIndex, engraving: structuredClone(document.engravings[engravingIndex]) };
    },

    list_shapes: (params) => {
      const document = currentDocument();
      const engravingIndex = resolveEngravingIndex(document, optionalIndex(params, "engravingIndex"));
      const engraving = document.engravings[engravingIndex]!;
      return {
        engravingIndex,
        shapes: engraving.shapes.map((shape, index) => ({ index, ...structuredClone(shape) })),
      };
    },

    get_resolved_svg: (params) => {
      const document = currentDocument();
      const engravingIndex = resolveEngravingIndex(document, optionalIndex(params, "engravingIndex"));
      const engraving = document.engravings[engravingIndex]!;
      return {
        engravingIndex,
        height: engraving.height,
        svg: exportResolvedSvg(resolveEngraving(engraving, document.scene)),
        width: engraving.width,
      };
    },

    get_preview_status: () => deps.preview.getStatus(),

    load_document: async (params) => {
      const title = optionalString(params, "title");
      const document = validateDocument(params.document, title);
      const diff = diffDocuments(currentDocument(), document);
      if (params.dryRun === true) return { diff, dryRun: true, document };
      return mutating("before load_document", () => {
        useWorkspaceStore.getState().replaceWorkspaceDocument(document);
        syncActiveLibraryTitle(document.metadata.title);
        setFeedback(`Loaded ${document.engravings.length} ${plural(document.engravings.length, "engraving")}.`);
        return { diff, loaded: true };
      });
    },

    set_document_title: async (params) => {
      const title = requireTrimmedString(params, "title", 50);
      return mutating("before set_document_title", () => {
        useWorkspaceStore.getState().updateDocument((document) => { document.metadata.title = title; });
        syncActiveLibraryTitle(title);
        setFeedback(`Renamed document to ${title}.`, useWorkspaceStore.getState().selectedShapeIndices);
        return { title };
      });
    },

    undo: async () => {
      if (useWorkspaceStore.getState().historyPast.length === 0) throw new Error("nothing to undo");
      return mutating("before undo", () => {
        useWorkspaceStore.getState().undoHistory();
        syncActiveLibraryTitle(useWorkspaceStore.getState().document.metadata.title);
        useWorkspaceStore.getState().setEditorStatus("MCP change undone.");
        return { undone: true };
      });
    },

    redo: async () => {
      if (useWorkspaceStore.getState().historyFuture.length === 0) throw new Error("nothing to redo");
      return mutating("before redo", () => {
        useWorkspaceStore.getState().redoHistory();
        syncActiveLibraryTitle(useWorkspaceStore.getState().document.metadata.title);
        useWorkspaceStore.getState().setEditorStatus("MCP change redone.");
        return { redone: true };
      });
    },

    add_engraving: async (params) => {
      const name = optionalTrimmedString(params, "name", 80) ?? nextEngravingName(currentDocument());
      const engraving = createEngraving(name);
      return mutating(`before add_engraving:${name}`, () => {
        useWorkspaceStore.getState().updateDocument((document) => {
          document.engravings.push(engraving);
          document.activeEngravingIndex = document.engravings.length - 1;
        });
        setFeedback(`Added ${name}.`);
        return { engravingIndex: useWorkspaceStore.getState().document.activeEngravingIndex, engraving: structuredClone(engraving) };
      });
    },

    update_engraving: async (params) => {
      const document = currentDocument();
      const engravingIndex = resolveEngravingIndex(document, optionalIndex(params, "engravingIndex"));
      const engraving = document.engravings[engravingIndex]!;
      const updated = patchedEngraving(engraving, requireObject(params, "patch"));
      return mutating(`before update_engraving:${engravingIndex}`, () => {
        useWorkspaceStore.getState().updateDocument((draft) => {
          draft.engravings[engravingIndex] = updated;
          draft.activeEngravingIndex = engravingIndex;
        });
        setFeedback(`Updated ${updated.name}.`);
        return { engravingIndex, engraving: structuredClone(updated) };
      });
    },

    update_scene: async (params) => {
      const scene = patchedScene(currentDocument().scene, requireObject(params, "patch"));
      return mutating("before update_scene", () => {
        useWorkspaceStore.getState().updateDocument((document) => { document.scene = scene; });
        setFeedback("Updated project scene.", useWorkspaceStore.getState().selectedShapeIndices);
        return { scene: structuredClone(scene) };
      });
    },

    remove_engraving: async (params) => {
      const document = currentDocument();
      const engravingIndex = resolveEngravingIndex(document, requireIndex(params, "engravingIndex"));
      const engraving = document.engravings[engravingIndex]!;
      if (document.engravings.length <= 1) throw new Error("the final engraving cannot be removed");
      return mutating(`before remove_engraving:${engravingIndex}`, () => {
        useWorkspaceStore.getState().deleteEngraving(engravingIndex);
        setFeedback(`Removed ${engraving.name}.`);
        return { removedEngravingIndex: engravingIndex };
      });
    },

    select_engraving: async (params) => {
      const document = currentDocument();
      const engravingIndex = resolveEngravingIndex(document, requireIndex(params, "engravingIndex"));
      const engraving = document.engravings[engravingIndex]!;
      return mutating(`before select_engraving:${engravingIndex}`, () => {
        useWorkspaceStore.getState().selectEngraving(engravingIndex);
        setFeedback(`Selected ${engraving.name}.`);
        return { selectedEngravingIndex: engravingIndex };
      });
    },

    reorder_engraving: async (params) => {
      const document = currentDocument();
      const sourceIndex = resolveEngravingIndex(document, requireIndex(params, "sourceIndex"));
      const targetIndex = resolveEngravingIndex(document, requireIndex(params, "targetIndex"));
      if (sourceIndex === targetIndex) throw new Error("source and target engravings must differ");
      const edge = requireEnum(params, "edge", ["top", "bottom"] as const);
      return mutating("before reorder_engraving", () => {
        useWorkspaceStore.getState().reorderEngraving(sourceIndex, targetIndex, edge);
        useWorkspaceStore.getState().setEditorStatus("Reordered engraving.");
        return { edge, sourceIndex, targetIndex };
      });
    },

    add_shapes: async (params) => {
      const document = currentDocument();
      const engravingIndex = resolveEngravingIndex(document, optionalIndex(params, "engravingIndex"));
      const engraving = document.engravings[engravingIndex]!;
      if (!Array.isArray(params.shapes) || params.shapes.length === 0) {
        throw new Error("shapes must be a non-empty array");
      }
      const shapes = params.shapes.map((shape) => normalizeNewShape(shape, engraving, document.scene.curveTolerance));
      const startIndex = engraving.shapes.length;
      const shapeIndices = shapes.map((_, index) => startIndex + index);
      return mutating(`before add_shapes:${shapes.length}`, () => {
        useWorkspaceStore.getState().updateDocument((draft) => {
          const target = draft.engravings[engravingIndex]!;
          target.shapes.push(...structuredClone(shapes));
          draft.activeEngravingIndex = engravingIndex;
        });
        setFeedback(`Added ${shapes.length} ${plural(shapes.length, "shape")}.`, shapeIndices);
        return { engravingIndex, shapeIndices, shapes: structuredClone(shapes) };
      });
    },

    update_shape: async (params) => {
      const document = currentDocument();
      const engravingIndex = resolveEngravingIndex(document, optionalIndex(params, "engravingIndex"));
      const engraving = document.engravings[engravingIndex]!;
      const shapeIndex = resolveShapeIndex(engraving, requireIndex(params, "shapeIndex"));
      const existing = engraving.shapes[shapeIndex]!;
      const updated = patchedShape(existing, requireObject(params, "patch"), engraving, document.scene.curveTolerance);
      return mutating(`before update_shape:${shapeIndex}`, () => {
        useWorkspaceStore.getState().updateDocument((draft) => {
          draft.engravings[engravingIndex]!.shapes[shapeIndex] = structuredClone(updated);
          draft.activeEngravingIndex = engravingIndex;
        });
        setFeedback(`Updated ${updated.type} at index ${shapeIndex}.`, [shapeIndex]);
        return { engravingIndex, shapeIndex, shape: structuredClone(updated) };
      });
    },

    remove_shapes: async (params) => {
      const document = currentDocument();
      const engravingIndex = resolveEngravingIndex(document, optionalIndex(params, "engravingIndex"));
      const engraving = document.engravings[engravingIndex]!;
      const shapeIndices = requireIndexArray(params, "shapeIndices");
      const uniqueIndices = [...new Set(shapeIndices)];
      for (const index of uniqueIndices) resolveShapeIndex(engraving, index);
      return mutating(`before remove_shapes:${uniqueIndices.length}`, () => {
        useWorkspaceStore.getState().updateDocument((draft) => {
          const removed = new Set(uniqueIndices);
          const target = draft.engravings[engravingIndex]!;
          target.shapes = target.shapes.filter((_, index) => !removed.has(index));
          draft.activeEngravingIndex = engravingIndex;
        });
        setFeedback(`Removed ${uniqueIndices.length} ${plural(uniqueIndices.length, "shape")}.`);
        return { engravingIndex, removedShapeIndices: uniqueIndices };
      });
    },

    move_shape: async (params) => {
      const document = currentDocument();
      const engravingIndex = resolveEngravingIndex(document, optionalIndex(params, "engravingIndex"));
      const engraving = document.engravings[engravingIndex]!;
      const shapeIndex = resolveShapeIndex(engraving, requireIndex(params, "shapeIndex"));
      const targetIndex = resolveShapeIndex(engraving, requireIndex(params, "targetIndex"));
      return mutating(`before move_shape:${shapeIndex}`, () => {
        useWorkspaceStore.getState().updateDocument((draft) => {
          const target = draft.engravings[engravingIndex]!;
          const [shape] = target.shapes.splice(shapeIndex, 1);
          if (shape) target.shapes.splice(targetIndex, 0, shape);
          draft.activeEngravingIndex = engravingIndex;
        });
        setFeedback(`Moved shape ${shapeIndex} to index ${targetIndex}.`, [targetIndex]);
        return { engravingIndex, shapeIndex, targetIndex };
      });
    },

    set_selection: (params) => {
      const shapeIndices = requireIndexArray(params, "shapeIndices", true);
      const engraving = activeEngraving(useWorkspaceStore.getState().document);
      for (const index of shapeIndices) resolveShapeIndex(engraving, index);
      setFeedback(shapeIndices.length > 0 ? `Selected ${shapeIndices.length} ${plural(shapeIndices.length, "shape")}.` : "Selection cleared.", shapeIndices);
      return { selectedShapeIndices: useWorkspaceStore.getState().selectedShapeIndices };
    },

    list_snapshots: () => snapshots.map(({ id, label, source, timestamp }) => ({ id, label, source, timestamp })),

    create_snapshot: (params) => {
      const label = optionalTrimmedString(params, "label", 120) ?? "manual snapshot";
      const snapshot = takeSnapshot(label, "manual");
      return { id: snapshot.id, label: snapshot.label, timestamp: snapshot.timestamp };
    },

    restore_snapshot: (params) => {
      const id = requireString(params, "id");
      const snapshot = snapshots.find((candidate) => candidate.id === id);
      if (!snapshot) throw new Error(`no snapshot with id ${id}`);
      const document = validateDocument(snapshot.document);
      takeSnapshot("before restore_snapshot", "auto");
      useWorkspaceStore.getState().replaceWorkspaceDocument(document);
      syncActiveLibraryTitle(document.metadata.title);
      setFeedback(`Restored snapshot ${snapshot.label}.`);
      return { restored: id };
    },

    save_version: (params) => {
      const title = optionalTrimmedString(params, "title", 50);
      if (title && title !== currentDocument().metadata.title) {
        takeSnapshot("before save_version title change", "auto");
        useWorkspaceStore.getState().updateDocument((document) => { document.metadata.title = title; });
        syncActiveLibraryTitle(title);
      }
      const document = currentDocument();
      const library = useDocumentLibraryStore.getState();
      const entry = params.overwrite === true
        ? library.saveActive(document)
        : library.importDocument(document, title);
      useWorkspaceStore.getState().setEditorStatus(`Saved version ${entry.title}.`);
      return { id: entry.id, title: entry.title, updatedAt: entry.updatedAt };
    },

    list_versions: () => listDocuments(useDocumentLibraryStore.getState().documents).map((entry) => ({
      active: entry.id === useDocumentLibraryStore.getState().activeId,
      id: entry.id,
      title: entry.title,
      updatedAt: entry.updatedAt,
    })),

    open_version: (params) => {
      const id = requireString(params, "id");
      const entry = useDocumentLibraryStore.getState().documents[id];
      if (!entry) throw new Error(`no saved version with id ${id}`);
      takeSnapshot(`before open_version:${id}`, "auto");
      openDocument(id);
      setFeedback(`Opened version ${entry.title}.`);
      return { id: entry.id, opened: true, title: entry.title };
    },

    get_2d_preview: async (params) => {
      const document = currentDocument();
      const engravingIndex = resolveEngravingIndex(document, optionalIndex(params, "engravingIndex"));
      const engraving = document.engravings[engravingIndex]!;
      const repeatX = optionalInteger(params, "repeatX", 1, 8) ?? engraving.repeatX;
      const repeatY = optionalInteger(params, "repeatY", 1, 8) ?? engraving.repeatY;
      const maxDim = optionalInteger(params, "maxDim", 64, MAX_IMAGE_DIMENSION) ?? 768;
      return renderResolvedPreview(resolveEngraving(engraving, document.scene), repeatX, repeatY, maxDim);
    },

    get_render: async (params) => {
      const size = optionalInteger(params, "size", 64, MAX_IMAGE_DIMENSION) ?? 768;
      const maxDim = optionalInteger(params, "maxDim", 64, MAX_IMAGE_DIMENSION) ?? 768;
      const view = optionalEnum(params, "view", ["perspective", "front"] as const) ?? "perspective";
      return canvasToImage(await deps.preview.captureFitted(size, view), maxDim, "image/jpeg", 0.84);
    },

    get_viewport: async (params) => {
      const size = optionalInteger(params, "size", 64, MAX_IMAGE_DIMENSION) ?? 768;
      const maxDim = optionalInteger(params, "maxDim", 64, MAX_IMAGE_DIMENSION) ?? 768;
      return canvasToImage(await deps.preview.captureViewport(size), maxDim, "image/jpeg", 0.84);
    },
  };

  return { handlers };
}

export function validateDocument(raw: unknown, title?: string): EngravingDocumentV4 {
  const document = migrateEngravingDocument(raw, title);
  if (title) document.metadata.title = title.trim().slice(0, 50) || document.metadata.title;
  for (const [engravingIndex, engraving] of document.engravings.entries()) {
    validateEngraving(engraving, engravingIndex, document.scene.curveTolerance);
  }
  resolveEngravingIndex(document, document.activeEngravingIndex);
  return document;
}

function validateEngraving(engraving: Engraving, engravingIndex = 0, curveTolerance = 0.05): void {
  for (const [shapeIndex, shape] of engraving.shapes.entries()) {
    validateShape(shape, engraving, curveTolerance, engravingIndex, shapeIndex);
  }
}

function validateShape(shape: EngravingShape, engraving: Engraving, curveTolerance: number, engravingIndex = 0, shapeIndex = 0): void {
  const location = `shape ${shapeIndex} in engraving ${engravingIndex}`;
  if (!isShape(shape)) throw new Error("invalid shape payload");
  if (!Number.isInteger(shape.level) || shape.level < 1 || shape.level >= engraving.levels) {
    throw new Error(`${location} level must be an integer from 1 to ${engraving.levels - 1}`);
  }
  if (shape.type === "rectangle" && (shape.width <= 0 || shape.height <= 0)) {
    throw new Error(`${location} rectangle must have positive width and height`);
  }
  if (shape.type === "ellipse" && (shape.rx <= 0 || shape.ry <= 0)) {
    throw new Error(`${location} ellipse must have positive radii`);
  }
  if (!shapeUsesSnappedUnits(shape)) {
    throw new Error(`${location} must use integer grid placements`);
  }
  const polygon = shapeToPolygon(shape, curveTolerance);
  if (polygon.length === 0 || multiPolygonArea([polygon]) <= 1e-12) {
    throw new Error(`${location} is degenerate`);
  }
}

function normalizeNewShape(raw: unknown, engraving: Engraving, curveTolerance: number): EngravingShape {
  if (!raw || typeof raw !== "object") throw new Error("each shape must be an object");
  const candidate = structuredClone(raw) as Partial<EngravingShape> & Record<string, unknown>;
  if ("id" in candidate) throw new Error("shape id is obsolete; shapes are addressed by shapeIndex");
  candidate.level = candidate.level ?? engraving.activeLevel;
  candidate.transform = candidate.transform ?? IDENTITY_MATRIX;
  candidate.holes = candidate.holes ?? [];
  if (!isShape(candidate)) throw new Error(`invalid ${String(candidate.type ?? "shape")} payload`);
  validateShape(candidate, engraving, curveTolerance);
  return candidate;
}

function patchedShape(existing: EngravingShape, patch: Record<string, unknown>, engraving: Engraving, curveTolerance: number): EngravingShape {
  if ("id" in patch) throw new Error("shape id is obsolete; shapes are addressed by shapeIndex");
  if ("type" in patch && patch.type !== existing.type) throw new Error("shape type cannot be changed");
  const common = ["type", "level", "transform", "holes"];
  const specific: Record<EngravingShape["type"], string[]> = {
    ellipse: ["cx", "cy", "rx", "ry"],
    path: ["contour"],
    polygon: ["points"],
    rectangle: ["x", "y", "width", "height"],
  };
  const allowed = new Set([...common, ...specific[existing.type]]);
  const unknown = Object.keys(patch).filter((key) => !allowed.has(key));
  if (unknown.length > 0) throw new Error(`unknown shape patch fields: ${unknown.join(", ")}`);
  const merged = { ...structuredClone(existing), ...structuredClone(patch), type: existing.type };
  if (!isShape(merged)) throw new Error("shape patch produced an invalid shape");
  validateShape(merged, engraving, curveTolerance);
  return merged;
}

function patchedEngraving(engraving: Engraving, patch: Record<string, unknown>): Engraving {
  const allowed = new Set([
    "name", "width", "height", "levels", "activeLevel", "showGrid", "invert", "wrapX", "wrapY", "repeatX", "repeatY", "pixelCornerRadius", "moistureLevel",
  ]);
  const unknown = Object.keys(patch).filter((key) => !allowed.has(key));
  if (unknown.length > 0) throw new Error(`unknown engraving patch fields: ${unknown.join(", ")}`);
  const updated = structuredClone(engraving);
  if (patch.levels !== undefined) {
    if (typeof patch.levels !== "number" || !Number.isFinite(patch.levels)) throw new Error("levels must be a number");
    remapLevels(updated, patch.levels);
  }
  if (patch.name !== undefined) {
    if (typeof patch.name !== "string" || !patch.name.trim()) throw new Error("name must be a non-empty string");
    updated.name = patch.name;
  }
  for (const key of ["width", "height", "activeLevel", "repeatX", "repeatY", "pixelCornerRadius", "moistureLevel"] as const) {
    if (patch[key] === undefined) continue;
    if (typeof patch[key] !== "number" || !Number.isFinite(patch[key])) throw new Error(`${key} must be a number`);
    updated[key] = patch[key];
  }
  for (const key of ["showGrid", "invert", "wrapX", "wrapY"] as const) {
    if (patch[key] === undefined) continue;
    if (typeof patch[key] !== "boolean") throw new Error(`${key} must be a boolean`);
    updated[key] = patch[key];
  }
  return clampEngraving(updated);
}

function patchedScene(scene: SceneSettings, patch: Record<string, unknown>): SceneSettings {
  const allowed = new Set([
    "renderMode", "textureScale", "normalStrength", "normalRadius", "aoIntensity",
    "engravingDepth", "slabThickness", "curveTolerance",
    "wireframe", "lightPosition",
  ]);
  const unknown = Object.keys(patch).filter((key) => !allowed.has(key));
  if (unknown.length > 0) throw new Error(`unknown scene patch fields: ${unknown.join(", ")}`);
  for (const key of [
    "textureScale", "normalStrength", "normalRadius", "aoIntensity",
    "engravingDepth", "slabThickness", "curveTolerance",
  ] as const) {
    if (patch[key] !== undefined && (typeof patch[key] !== "number" || !Number.isFinite(patch[key]))) {
      throw new Error(`scene.${key} must be a number`);
    }
  }
  if (patch.renderMode !== undefined && patch.renderMode !== "geometry" && patch.renderMode !== "heightMap") {
    throw new Error('scene.renderMode must be "geometry" or "heightMap"');
  }
  if (patch.wireframe !== undefined && typeof patch.wireframe !== "boolean") {
    throw new Error("scene.wireframe must be a boolean");
  }
  let lightPosition = scene.lightPosition;
  if (patch.lightPosition !== undefined) {
    if (!patch.lightPosition || typeof patch.lightPosition !== "object" || Array.isArray(patch.lightPosition)) {
      throw new Error("scene.lightPosition must be an object");
    }
    const light = patch.lightPosition as Partial<SceneSettings["lightPosition"]>;
    const lightUnknown = Object.keys(light).filter((key) => !["x", "y", "z"].includes(key));
    if (lightUnknown.length > 0) throw new Error(`unknown light position fields: ${lightUnknown.join(", ")}`);
    for (const key of ["x", "y", "z"] as const) {
      if (light[key] !== undefined && (typeof light[key] !== "number" || !Number.isFinite(light[key]))) {
        throw new Error(`scene.lightPosition.${key} must be a number`);
      }
    }
    lightPosition = { ...scene.lightPosition, ...light };
  }
  return clampSceneSettings({ ...scene, ...patch, lightPosition } as SceneSettings);
}

function resolveEngravingIndex(document: EngravingDocumentV4, index?: number): number {
  const resolved = index ?? document.activeEngravingIndex;
  if (!Number.isInteger(resolved) || resolved < 0 || resolved >= document.engravings.length) {
    throw new Error(`engravingIndex must be an integer from 0 to ${document.engravings.length - 1}`);
  }
  return resolved;
}

function resolveShapeIndex(engraving: Engraving, index: number): number {
  if (!Number.isInteger(index) || index < 0 || index >= engraving.shapes.length) {
    throw new Error(`shapeIndex must be an integer from 0 to ${engraving.shapes.length - 1}`);
  }
  return index;
}

function syncActiveLibraryTitle(title: string): void {
  const library = useDocumentLibraryStore.getState();
  if (library.activeId) library.renameDocument(library.activeId, title);
}

function nextEngravingName(document: EngravingDocumentV4): string {
  const names = new Set(document.engravings.map((engraving) => engraving.name));
  let index = document.engravings.length + 1;
  while (names.has(`Engraving ${index}`)) index += 1;
  return `Engraving ${index}`;
}

function diffDocuments(before: EngravingDocumentV4, after: EngravingDocumentV4) {
  const shapeCount = (document: EngravingDocumentV4) => document.engravings.reduce((sum, engraving) => sum + engraving.shapes.length, 0);
  return {
    activeEngravingIndex: { after: after.activeEngravingIndex, before: before.activeEngravingIndex },
    engravingCount: { after: after.engravings.length, before: before.engravings.length },
    shapeCount: { after: shapeCount(after), before: shapeCount(before) },
  };
}

async function renderResolvedPreview(
  engraving: EngravingDocumentV1,
  repeatX: number,
  repeatY: number,
  maxDim: number,
): Promise<McpImageResult> {
  const logicalWidth = engraving.width * repeatX;
  const logicalHeight = engraving.height * repeatY;
  const scale = maxDim / Math.max(logicalWidth, logicalHeight);
  const width = Math.max(1, Math.round(logicalWidth * scale));
  const height = Math.max(1, Math.round(logicalHeight * scale));
  const tileWidth = width / repeatX;
  const tileHeight = height / repeatY;
  const svgBlob = new Blob([exportResolvedSvg(engraving)], { type: "image/svg+xml" });
  const url = URL.createObjectURL(svgBlob);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2D canvas is unavailable");
    for (let y = 0; y < repeatY; y += 1) {
      for (let x = 0; x < repeatX; x += 1) {
        context.drawImage(image, x * tileWidth, y * tileHeight, tileWidth, tileHeight);
      }
    }
    return canvasToImage(canvas, maxDim, "image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function canvasToImage(
  source: HTMLCanvasElement,
  maxDim: number,
  mime: "image/png" | "image/jpeg",
  quality?: number,
): Promise<McpImageResult> {
  const factor = Math.min(1, maxDim / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * factor));
  const height = Math.max(1, Math.round(source.height * factor));
  const output = document.createElement("canvas");
  output.width = width;
  output.height = height;
  const context = output.getContext("2d");
  if (!context) throw new Error("2D canvas is unavailable");
  context.drawImage(source, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, mime, quality));
  if (!blob) throw new Error("failed to encode image");
  return { base64: await blobToBase64(blob), height, mime, width };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
    reader.onload = () => {
      const result = String(reader.result);
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

function loadPersistedSnapshots(storage: StorageLike): McpSnapshot[] {
  try {
    const serialized = storage.getItem(SNAPSHOT_STORAGE_KEY) ?? storage.getItem(LEGACY_SNAPSHOT_STORAGE_KEY) ?? "[]";
    const parsed = JSON.parse(serialized) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((value): McpSnapshot[] => {
      if (!value || typeof value !== "object") return [];
      const candidate = value as Partial<McpSnapshot>;
      if (typeof candidate.id !== "string" || typeof candidate.label !== "string"
        || typeof candidate.timestamp !== "number" || (candidate.source !== "auto" && candidate.source !== "manual")) return [];
      try {
        return [{
          document: validateDocument(candidate.document),
          id: candidate.id,
          label: candidate.label,
          source: candidate.source,
          timestamp: candidate.timestamp,
        }];
      } catch {
        return [];
      }
    }).slice(0, SNAPSHOT_CAP);
  } catch {
    return [];
  }
}

function persistSnapshots(storage: StorageLike, snapshots: McpSnapshot[]): void {
  try {
    storage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshots.slice(0, SNAPSHOT_PERSIST).map((snapshot) => ({
      ...snapshot,
      document: encodeCompactDocument(snapshot.document),
    }))));
  } catch {
    // The in-memory ring remains available if localStorage is unavailable or full.
  }
}

function requireObject(params: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = params[key];
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${key} must be an object`);
  return value as Record<string, unknown>;
}

function requireString(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  if (typeof value !== "string" || !value) throw new Error(`missing required string param: ${key}`);
  return value;
}

function optionalString(params: Record<string, unknown>, key: string): string | undefined {
  const value = params[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value) throw new Error(`${key} must be a non-empty string`);
  return value;
}

function requireIndex(params: Record<string, unknown>, key: string): number {
  const value = params[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`${key} must be a non-negative integer`);
  }
  return value;
}

function optionalIndex(params: Record<string, unknown>, key: string): number | undefined {
  if (params[key] === undefined) return undefined;
  return requireIndex(params, key);
}

function requireIndexArray(params: Record<string, unknown>, key: string, allowEmpty = false): number[] {
  const value = params[key];
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)
    || value.some((item) => typeof item !== "number" || !Number.isInteger(item) || item < 0)) {
    throw new Error(`${key} must be ${allowEmpty ? "an" : "a non-empty"} array of non-negative integers`);
  }
  return value as number[];
}

function requireTrimmedString(params: Record<string, unknown>, key: string, maximum: number): string {
  const value = requireString(params, key).trim().slice(0, maximum);
  if (!value) throw new Error(`${key} cannot be empty`);
  return value;
}

function optionalTrimmedString(params: Record<string, unknown>, key: string, maximum: number): string | undefined {
  if (params[key] === undefined) return undefined;
  return requireTrimmedString(params, key, maximum);
}

function requireInteger(params: Record<string, unknown>, key: string, minimum: number, maximum: number): number {
  const value = params[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${key} must be an integer from ${minimum} to ${maximum}`);
  }
  return value;
}

function optionalInteger(params: Record<string, unknown>, key: string, minimum: number, maximum: number): number | undefined {
  if (params[key] === undefined) return undefined;
  return requireInteger(params, key, minimum, maximum);
}

function requireEnum<const T extends readonly string[]>(params: Record<string, unknown>, key: string, values: T): T[number] {
  const value = params[key];
  if (typeof value !== "string" || !values.includes(value)) throw new Error(`${key} must be one of ${values.join(", ")}`);
  return value as T[number];
}

function optionalEnum<const T extends readonly string[]>(params: Record<string, unknown>, key: string, values: T): T[number] | undefined {
  if (params[key] === undefined) return undefined;
  return requireEnum(params, key, values);
}

function plural(count: number, noun: string): string {
  return count === 1 ? noun : `${noun}s`;
}
