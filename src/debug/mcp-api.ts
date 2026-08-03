import { multiPolygonArea, shapeToPolygon } from "@/geometry/contours";
import {
  activeEngraving,
  clampDocument,
  cloneEngravingDocument,
  createDocument,
  createId,
  IDENTITY_MATRIX,
  isShape,
  migrateEngravingDocument,
  remapLevels,
  shapeUsesSnappedUnits,
} from "@/model/document";
import type {
  EngravingDocumentV1,
  EngravingDocumentV3,
  EngravingShape,
  PreviewSettings,
} from "@/model/types";
import type { EngravingPreview } from "@/scene/main";
import { exportResolvedSvg } from "@/export/svg";
import { openDocument } from "@/store/document-actions";
import { useDocumentLibraryStore, listDocuments } from "@/store/document-library";
import { useWorkspaceStore } from "@/store/app";

const SNAPSHOT_STORAGE_KEY = "geometry-engravings:mcp:snapshots:v1";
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
  document: EngravingDocumentV3;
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
  const uuid = deps.uuid ?? createId;
  const storage = deps.storage ?? globalThis.localStorage;
  const snapshots = loadPersistedSnapshots(storage);

  function currentDocument(): EngravingDocumentV3 {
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

  function setFeedback(status: string, selectedIds: string[] = []): void {
    const store = useWorkspaceStore.getState();
    store.setActiveTool("select");
    store.setSelectedShapeIds(selectedIds);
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
        activeEngravingId: workspace.document.activeEngravingId,
        canRedo: workspace.historyFuture.length > 0,
        canUndo: workspace.historyPast.length > 0,
        editorStatus: workspace.editorStatus,
        selectedShapeIds: workspace.selectedShapeIds,
      };
    },

    list_engravings: () => {
      const document = useWorkspaceStore.getState().document;
      return document.engravings.map((engraving, index) => ({
        active: engraving.id === document.activeEngravingId,
        height: engraving.height,
        id: engraving.id,
        index,
        levels: engraving.levels,
        name: engraving.name,
        shapeCount: engraving.shapes.length,
        width: engraving.width,
      }));
    },

    get_engraving: (params) => structuredClone(resolveEngraving(currentDocument(), optionalString(params, "id"))),

    list_shapes: (params) => {
      const engraving = resolveEngraving(currentDocument(), optionalString(params, "engravingId"));
      return { engravingId: engraving.id, shapes: structuredClone(engraving.shapes) };
    },

    get_resolved_svg: (params) => {
      const engraving = resolveEngraving(currentDocument(), optionalString(params, "engravingId"));
      return {
        engravingId: engraving.id,
        height: engraving.height,
        svg: exportResolvedSvg(engraving),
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
        setFeedback(`Renamed document to ${title}.`, useWorkspaceStore.getState().selectedShapeIds);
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
      const engraving = createDocument(name);
      return mutating(`before add_engraving:${name}`, () => {
        useWorkspaceStore.getState().updateDocument((document) => {
          document.engravings.push(engraving);
          document.activeEngravingId = engraving.id;
        });
        setFeedback(`Added ${name}.`);
        return { engraving: structuredClone(engraving) };
      });
    },

    update_engraving: async (params) => {
      const document = currentDocument();
      const engraving = resolveEngraving(document, optionalString(params, "id"));
      const updated = patchedEngraving(engraving, requireObject(params, "patch"));
      return mutating(`before update_engraving:${engraving.id}`, () => {
        useWorkspaceStore.getState().updateDocument((draft) => {
          const index = draft.engravings.findIndex((candidate) => candidate.id === engraving.id);
          if (index >= 0) draft.engravings[index] = updated;
          draft.activeEngravingId = engraving.id;
        });
        setFeedback(`Updated ${updated.name}.`);
        return { engraving: structuredClone(updated) };
      });
    },

    remove_engraving: async (params) => {
      const document = currentDocument();
      const engraving = resolveEngraving(document, optionalString(params, "id"));
      if (document.engravings.length <= 1) throw new Error("the final engraving cannot be removed");
      return mutating(`before remove_engraving:${engraving.id}`, () => {
        useWorkspaceStore.getState().deleteEngraving(engraving.id);
        setFeedback(`Removed ${engraving.name}.`);
        return { removed: engraving.id };
      });
    },

    select_engraving: async (params) => {
      const id = requireString(params, "id");
      const engraving = resolveEngraving(currentDocument(), id);
      return mutating(`before select_engraving:${id}`, () => {
        useWorkspaceStore.getState().updateDocument((document) => { document.activeEngravingId = id; });
        setFeedback(`Selected ${engraving.name}.`);
        return { selected: id };
      });
    },

    reorder_engraving: async (params) => {
      const document = currentDocument();
      const sourceId = requireString(params, "sourceId");
      const targetId = requireString(params, "targetId");
      resolveEngraving(document, sourceId);
      resolveEngraving(document, targetId);
      if (sourceId === targetId) throw new Error("source and target engravings must differ");
      const edge = requireEnum(params, "edge", ["top", "bottom"] as const);
      return mutating("before reorder_engraving", () => {
        useWorkspaceStore.getState().reorderEngraving(sourceId, targetId, edge);
        useWorkspaceStore.getState().setEditorStatus("Reordered engraving.");
        return { edge, sourceId, targetId };
      });
    },

    add_shapes: async (params) => {
      const document = currentDocument();
      const engraving = resolveEngraving(document, optionalString(params, "engravingId"));
      if (!Array.isArray(params.shapes) || params.shapes.length === 0) {
        throw new Error("shapes must be a non-empty array");
      }
      const ids = new Set(engraving.shapes.map((shape) => shape.id));
      const shapes = params.shapes.map((shape) => normalizeNewShape(shape, engraving, ids));
      return mutating(`before add_shapes:${shapes.length}`, () => {
        useWorkspaceStore.getState().updateDocument((draft) => {
          const target = resolveEngraving(draft, engraving.id);
          target.shapes.push(...structuredClone(shapes));
          draft.activeEngravingId = target.id;
        });
        const shapeIds = shapes.map((shape) => shape.id);
        setFeedback(`Added ${shapes.length} ${plural(shapes.length, "shape")}.`, shapeIds);
        return { engravingId: engraving.id, ids: shapeIds, shapes: structuredClone(shapes) };
      });
    },

    update_shape: async (params) => {
      const document = currentDocument();
      const engraving = resolveEngraving(document, optionalString(params, "engravingId"));
      const id = requireString(params, "id");
      const existing = engraving.shapes.find((shape) => shape.id === id);
      if (!existing) throw new Error(`no shape with id ${id}`);
      const updated = patchedShape(existing, requireObject(params, "patch"), engraving);
      return mutating(`before update_shape:${id}`, () => {
        useWorkspaceStore.getState().updateDocument((draft) => {
          const target = resolveEngraving(draft, engraving.id);
          const index = target.shapes.findIndex((shape) => shape.id === id);
          if (index >= 0) target.shapes[index] = structuredClone(updated);
          draft.activeEngravingId = target.id;
        });
        setFeedback(`Updated ${updated.type} ${id}.`, [id]);
        return { engravingId: engraving.id, shape: structuredClone(updated) };
      });
    },

    remove_shapes: async (params) => {
      const document = currentDocument();
      const engraving = resolveEngraving(document, optionalString(params, "engravingId"));
      const ids = requireStringArray(params, "ids");
      const uniqueIds = [...new Set(ids)];
      const available = new Set(engraving.shapes.map((shape) => shape.id));
      const missing = uniqueIds.filter((id) => !available.has(id));
      if (missing.length > 0) throw new Error(`unknown shape ids: ${missing.join(", ")}`);
      return mutating(`before remove_shapes:${uniqueIds.length}`, () => {
        useWorkspaceStore.getState().updateDocument((draft) => {
          const target = resolveEngraving(draft, engraving.id);
          const removed = new Set(uniqueIds);
          target.shapes = target.shapes.filter((shape) => !removed.has(shape.id));
          draft.activeEngravingId = target.id;
        });
        setFeedback(`Removed ${uniqueIds.length} ${plural(uniqueIds.length, "shape")}.`);
        return { engravingId: engraving.id, removed: uniqueIds };
      });
    },

    move_shape: async (params) => {
      const document = currentDocument();
      const engraving = resolveEngraving(document, optionalString(params, "engravingId"));
      const id = requireString(params, "id");
      const currentIndex = engraving.shapes.findIndex((shape) => shape.id === id);
      if (currentIndex < 0) throw new Error(`no shape with id ${id}`);
      const index = requireInteger(params, "index", 0, engraving.shapes.length - 1);
      return mutating(`before move_shape:${id}`, () => {
        useWorkspaceStore.getState().updateDocument((draft) => {
          const target = resolveEngraving(draft, engraving.id);
          const from = target.shapes.findIndex((shape) => shape.id === id);
          const [shape] = target.shapes.splice(from, 1);
          if (shape) target.shapes.splice(index, 0, shape);
          draft.activeEngravingId = target.id;
        });
        setFeedback(`Moved shape ${id} to index ${index}.`, [id]);
        return { engravingId: engraving.id, id, index };
      });
    },

    set_selection: (params) => {
      const ids = requireStringArray(params, "ids", true);
      const engraving = activeEngraving(useWorkspaceStore.getState().document);
      const available = new Set(engraving.shapes.map((shape) => shape.id));
      const missing = ids.filter((id) => !available.has(id));
      if (missing.length > 0) throw new Error(`unknown shape ids: ${missing.join(", ")}`);
      setFeedback(ids.length > 0 ? `Selected ${ids.length} ${plural(ids.length, "shape")}.` : "Selection cleared.", ids);
      return { selectedShapeIds: useWorkspaceStore.getState().selectedShapeIds };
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
      const engraving = resolveEngraving(currentDocument(), optionalString(params, "engravingId"));
      const repeatX = optionalInteger(params, "repeatX", 1, 8) ?? engraving.preview.repeatX;
      const repeatY = optionalInteger(params, "repeatY", 1, 8) ?? engraving.preview.repeatY;
      const maxDim = optionalInteger(params, "maxDim", 64, MAX_IMAGE_DIMENSION) ?? 768;
      return renderResolvedPreview(engraving, repeatX, repeatY, maxDim);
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

export function validateDocument(raw: unknown, title?: string): EngravingDocumentV3 {
  validateRawDocumentIds(raw);
  const document = migrateEngravingDocument(raw, title);
  if (title) document.metadata.title = title.trim().slice(0, 50) || document.metadata.title;
  const engravingIds = new Set<string>();
  for (const engraving of document.engravings) {
    if (engravingIds.has(engraving.id)) throw new Error(`duplicate engraving id: ${engraving.id}`);
    engravingIds.add(engraving.id);
    validateEngraving(engraving);
  }
  if (!engravingIds.has(document.activeEngravingId)) throw new Error("activeEngravingId does not identify an engraving");
  return document;
}

function validateRawDocumentIds(raw: unknown): void {
  if (!raw || typeof raw !== "object") throw new Error("document must be an object");
  const candidate = raw as { activeEngravingId?: unknown; engravings?: unknown };
  if (!Array.isArray(candidate.engravings)) return;
  const ids = candidate.engravings.map((value) => (
    value && typeof value === "object" ? (value as { id?: unknown }).id : undefined
  ));
  const strings = ids.filter((id): id is string => typeof id === "string" && id.length > 0);
  if (new Set(strings).size !== strings.length) throw new Error("document contains duplicate engraving ids");
  if (typeof candidate.activeEngravingId === "string" && !strings.includes(candidate.activeEngravingId)) {
    throw new Error("activeEngravingId does not identify an engraving");
  }
  for (const value of candidate.engravings) {
    if (!value || typeof value !== "object") continue;
    const shapes = (value as { shapes?: unknown }).shapes;
    if (!Array.isArray(shapes)) continue;
    const shapeIds = shapes.map((shape) => (
      shape && typeof shape === "object" ? (shape as { id?: unknown }).id : undefined
    )).filter((id): id is string => typeof id === "string" && id.length > 0);
    if (new Set(shapeIds).size !== shapeIds.length) throw new Error("engraving contains duplicate shape ids");
  }
}

function validateEngraving(engraving: EngravingDocumentV1): void {
  const ids = new Set<string>();
  for (const shape of engraving.shapes) {
    if (ids.has(shape.id)) throw new Error(`duplicate shape id: ${shape.id}`);
    ids.add(shape.id);
    validateShape(shape, engraving);
  }
}

function validateShape(shape: EngravingShape, engraving: EngravingDocumentV1): void {
  if (!isShape(shape)) throw new Error("invalid shape payload");
  if (!shape.id.trim()) throw new Error("shape id cannot be empty");
  if (!Number.isInteger(shape.level) || shape.level < 1 || shape.level >= engraving.levels) {
    throw new Error(`shape ${shape.id} level must be an integer from 1 to ${engraving.levels - 1}`);
  }
  if (shape.type === "rectangle" && (shape.width <= 0 || shape.height <= 0)) {
    throw new Error(`rectangle ${shape.id} must have positive width and height`);
  }
  if (shape.type === "ellipse" && (shape.rx <= 0 || shape.ry <= 0)) {
    throw new Error(`ellipse ${shape.id} must have positive radii`);
  }
  if (!shapeUsesSnappedUnits(shape)) {
    throw new Error(`shape ${shape.id} must use integer grid placements`);
  }
  const polygon = shapeToPolygon(shape, engraving.preview.curveTolerance);
  if (polygon.length === 0 || multiPolygonArea([polygon]) <= 1e-12) {
    throw new Error(`shape ${shape.id} is degenerate`);
  }
}

function normalizeNewShape(raw: unknown, engraving: EngravingDocumentV1, usedIds: Set<string>): EngravingShape {
  if (!raw || typeof raw !== "object") throw new Error("each shape must be an object");
  const candidate = structuredClone(raw) as Partial<EngravingShape> & Record<string, unknown>;
  candidate.id = typeof candidate.id === "string" && candidate.id.trim() ? candidate.id : createId();
  if (usedIds.has(candidate.id)) throw new Error(`duplicate shape id: ${candidate.id}`);
  candidate.level = candidate.level ?? engraving.activeLevel;
  candidate.transform = candidate.transform ?? IDENTITY_MATRIX;
  candidate.holes = candidate.holes ?? [];
  if (!isShape(candidate)) throw new Error(`invalid ${String(candidate.type ?? "shape")} payload`);
  validateShape(candidate, engraving);
  usedIds.add(candidate.id);
  return candidate;
}

function patchedShape(existing: EngravingShape, patch: Record<string, unknown>, engraving: EngravingDocumentV1): EngravingShape {
  if ("id" in patch && patch.id !== existing.id) throw new Error("shape id cannot be changed");
  if ("type" in patch && patch.type !== existing.type) throw new Error("shape type cannot be changed");
  const common = ["id", "type", "level", "transform", "holes"];
  const specific: Record<EngravingShape["type"], string[]> = {
    ellipse: ["cx", "cy", "rx", "ry"],
    path: ["contour"],
    polygon: ["points"],
    rectangle: ["x", "y", "width", "height"],
  };
  const allowed = new Set([...common, ...specific[existing.type]]);
  const unknown = Object.keys(patch).filter((key) => !allowed.has(key));
  if (unknown.length > 0) throw new Error(`unknown shape patch fields: ${unknown.join(", ")}`);
  const merged = { ...structuredClone(existing), ...structuredClone(patch), id: existing.id, type: existing.type };
  if (!isShape(merged)) throw new Error("shape patch produced an invalid shape");
  validateShape(merged, engraving);
  return merged;
}

function patchedEngraving(engraving: EngravingDocumentV1, patch: Record<string, unknown>): EngravingDocumentV1 {
  const allowed = new Set([
    "name", "width", "height", "levels", "activeLevel", "showGrid", "invert", "wrapX", "wrapY", "preview",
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
  for (const key of ["width", "height", "activeLevel"] as const) {
    if (patch[key] === undefined) continue;
    if (typeof patch[key] !== "number" || !Number.isFinite(patch[key])) throw new Error(`${key} must be a number`);
    updated[key] = patch[key];
  }
  for (const key of ["showGrid", "invert", "wrapX", "wrapY"] as const) {
    if (patch[key] === undefined) continue;
    if (typeof patch[key] !== "boolean") throw new Error(`${key} must be a boolean`);
    updated[key] = patch[key];
  }
  if (patch.preview !== undefined) {
    if (!patch.preview || typeof patch.preview !== "object" || Array.isArray(patch.preview)) {
      throw new Error("preview must be an object");
    }
    const preview = patch.preview as Partial<PreviewSettings>;
    const previewAllowed = new Set([
      "repeatX", "repeatY", "engravingDepth", "slabThickness", "curveTolerance", "wireframe", "lightPosition",
    ]);
    const previewUnknown = Object.keys(preview).filter((key) => !previewAllowed.has(key));
    if (previewUnknown.length > 0) throw new Error(`unknown preview fields: ${previewUnknown.join(", ")}`);
    for (const key of ["repeatX", "repeatY", "engravingDepth", "slabThickness", "curveTolerance"] as const) {
      if (preview[key] !== undefined && (typeof preview[key] !== "number" || !Number.isFinite(preview[key]))) {
        throw new Error(`preview.${key} must be a number`);
      }
    }
    if (preview.wireframe !== undefined && typeof preview.wireframe !== "boolean") {
      throw new Error("preview.wireframe must be a boolean");
    }
    if (preview.lightPosition !== undefined) {
      if (!preview.lightPosition || typeof preview.lightPosition !== "object" || Array.isArray(preview.lightPosition)) {
        throw new Error("preview.lightPosition must be an object");
      }
      const light = preview.lightPosition as Partial<PreviewSettings["lightPosition"]>;
      const lightUnknown = Object.keys(light).filter((key) => !["x", "y", "z"].includes(key));
      if (lightUnknown.length > 0) throw new Error(`unknown light position fields: ${lightUnknown.join(", ")}`);
      for (const key of ["x", "y", "z"] as const) {
        if (light[key] !== undefined && (typeof light[key] !== "number" || !Number.isFinite(light[key]))) {
          throw new Error(`preview.lightPosition.${key} must be a number`);
        }
      }
    }
    updated.preview = {
      ...updated.preview,
      ...preview,
      lightPosition: { ...updated.preview.lightPosition, ...(preview.lightPosition ?? {}) },
    };
  }
  clampDocument(updated);
  validateEngraving(updated);
  return updated;
}

function resolveEngraving(document: EngravingDocumentV3, id?: string): EngravingDocumentV1 {
  const engraving = id
    ? document.engravings.find((candidate) => candidate.id === id)
    : activeEngraving(document);
  if (!engraving) throw new Error(`no engraving with id ${id}`);
  return engraving;
}

function syncActiveLibraryTitle(title: string): void {
  const library = useDocumentLibraryStore.getState();
  if (library.activeId) library.renameDocument(library.activeId, title);
}

function nextEngravingName(document: EngravingDocumentV3): string {
  const names = new Set(document.engravings.map((engraving) => engraving.name));
  let index = document.engravings.length + 1;
  while (names.has(`Engraving ${index}`)) index += 1;
  return `Engraving ${index}`;
}

function diffDocuments(before: EngravingDocumentV3, after: EngravingDocumentV3) {
  const beforeEngravings = new Set(before.engravings.map((engraving) => engraving.id));
  const afterEngravings = new Set(after.engravings.map((engraving) => engraving.id));
  const shapeCount = (document: EngravingDocumentV3) => document.engravings.reduce((sum, engraving) => sum + engraving.shapes.length, 0);
  return {
    engravingCount: { after: after.engravings.length, before: before.engravings.length },
    engravingsAdded: [...afterEngravings].filter((id) => !beforeEngravings.has(id)),
    engravingsRemoved: [...beforeEngravings].filter((id) => !afterEngravings.has(id)),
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
    const parsed = JSON.parse(storage.getItem(SNAPSHOT_STORAGE_KEY) ?? "[]") as unknown;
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
    storage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshots.slice(0, SNAPSHOT_PERSIST)));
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

function requireTrimmedString(params: Record<string, unknown>, key: string, maximum: number): string {
  const value = requireString(params, key).trim().slice(0, maximum);
  if (!value) throw new Error(`${key} cannot be empty`);
  return value;
}

function optionalTrimmedString(params: Record<string, unknown>, key: string, maximum: number): string | undefined {
  if (params[key] === undefined) return undefined;
  return requireTrimmedString(params, key, maximum);
}

function requireStringArray(params: Record<string, unknown>, key: string, allowEmpty = false): string[] {
  const value = params[key];
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0) || value.some((item) => typeof item !== "string" || !item)) {
    throw new Error(`${key} must be ${allowEmpty ? "an" : "a non-empty"} array of strings`);
  }
  return value as string[];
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
