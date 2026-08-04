import { beforeEach, describe, expect, it } from "vitest";
import { activeEngraving, cloneDocument, createEngravingDocument, IDENTITY_MATRIX } from "@/model/document";
import { applyPencilStroke } from "@/editor/pencil";
import { shapeBounds } from "@/geometry/contours";
import type { EngravingShape } from "@/model/types";
import { useWorkspaceStore } from "./app";

describe("workspace store", () => {
  beforeEach(() => {
    useWorkspaceStore.getState().setDocument(createEngravingDocument());
    useWorkspaceStore.getState().resetPasteSequence();
  });

  it("keeps settings independent for every engraving", () => {
    const store = useWorkspaceStore.getState();
    store.updateActiveEngraving((engraving) => { engraving.width = 32; engraving.levels = 5; });
    const firstId = useWorkspaceStore.getState().document.activeEngravingId;
    useWorkspaceStore.getState().addEngraving();
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => { engraving.height = 9; engraving.preview.slabThickness = 4; });
    useWorkspaceStore.getState().selectEngraving(firstId);
    expect(activeEngraving(useWorkspaceStore.getState().document).width).toBe(32);
    expect(activeEngraving(useWorkspaceStore.getState().document).height).toBe(16);
    expect(activeEngraving(useWorkspaceStore.getState().document).preview.slabThickness).toBe(2);
  });

  it("undoes engraving administration and prevents deleting the final engraving", () => {
    useWorkspaceStore.getState().addEngraving();
    const addedId = useWorkspaceStore.getState().document.activeEngravingId;
    useWorkspaceStore.getState().deleteEngraving();
    expect(useWorkspaceStore.getState().document.engravings).toHaveLength(1);
    useWorkspaceStore.getState().undoHistory();
    expect(useWorkspaceStore.getState().document.engravings.some((engraving) => engraving.id === addedId)).toBe(true);
    useWorkspaceStore.getState().deleteEngraving();
    useWorkspaceStore.getState().deleteEngraving();
    expect(useWorkspaceStore.getState().document.engravings).toHaveLength(1);
  });

  it("records a continuous interaction as one history operation", () => {
    const store = useWorkspaceStore.getState();
    store.beginHistoryTransaction("size");
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => { engraving.width = 24; }, "skip");
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => { engraving.width = 30; }, "skip");
    useWorkspaceStore.getState().commitHistoryTransaction("size");
    expect(useWorkspaceStore.getState().historyPast).toHaveLength(1);
    useWorkspaceStore.getState().undoHistory();
    expect(activeEngraving(useWorkspaceStore.getState().document).width).toBe(16);
  });

  it("records a multi-preview pencil stroke as one undoable operation", () => {
    const store = useWorkspaceStore.getState();
    const before = cloneDocument(activeEngraving(store.document));
    store.beginHistoryTransaction("pencil");
    for (const cells of [[{ x: 1, y: 1 }], [{ x: 1, y: 1 }, { x: 2, y: 1 }]]) {
      const draft = cloneDocument(before);
      applyPencilStroke(draft, cells, "paint", (rectangle) => `pencil:${rectangle.x},${rectangle.y},${rectangle.width},${rectangle.height}`);
      useWorkspaceStore.getState().replaceActiveEngraving(draft, "skip");
    }
    useWorkspaceStore.getState().setSelectedShapeIds(["pencil:1,1,2,1"]);
    useWorkspaceStore.getState().commitHistoryTransaction("pencil");

    expect(useWorkspaceStore.getState().historyPast).toHaveLength(1);
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toEqual([
      rectangleAt("pencil:1,1,2,1", 1, 1, 2, 1),
    ]);
    useWorkspaceStore.getState().undoHistory();
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toEqual([]);
    expect(useWorkspaceStore.getState().selectedShapeIds).toEqual([]);
    useWorkspaceStore.getState().redoHistory();
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toEqual([
      rectangleAt("pencil:1,1,2,1", 1, 1, 2, 1),
    ]);
    expect(useWorkspaceStore.getState().selectedShapeIds).toEqual(["pencil:1,1,2,1"]);
  });

  it("caps history at fifty operations", () => {
    for (let index = 0; index < 60; index += 1) {
      useWorkspaceStore.getState().updateActiveEngraving((engraving) => { engraving.width = 20 + index; });
    }
    expect(useWorkspaceStore.getState().historyPast).toHaveLength(50);
  });

  it("keeps multi-selection ordered and deletes it as one undoable operation", () => {
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => {
      engraving.shapes.push(rectangle("back", 1), rectangle("middle", 1), rectangle("front", 1));
    });
    useWorkspaceStore.getState().clearHistory();
    useWorkspaceStore.getState().setSelectedShapeIds(["front", "back", "missing"]);
    expect(useWorkspaceStore.getState().selectedShapeIds).toEqual(["back", "front"]);

    useWorkspaceStore.getState().deleteSelectedShapes();
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes.map((shape) => shape.id)).toEqual(["middle"]);
    expect(useWorkspaceStore.getState().selectedShapeIds).toEqual([]);

    useWorkspaceStore.getState().undoHistory();
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes.map((shape) => shape.id)).toEqual(["back", "middle", "front"]);
    expect(useWorkspaceStore.getState().selectedShapeIds).toEqual(["back", "front"]);
  });

  it("pastes an ordered batch with unique IDs, a shared offset, and target-level clamping", () => {
    const copied = [rectangle("source-a", 1), rectangle("source-b", 7)];
    useWorkspaceStore.getState().pasteShapes(copied);
    const engraving = activeEngraving(useWorkspaceStore.getState().document);
    expect(engraving.shapes).toHaveLength(2);
    expect(engraving.shapes.map((shape) => shape.id)).not.toEqual(copied.map((shape) => shape.id));
    expect(new Set(engraving.shapes.map((shape) => shape.id)).size).toBe(2);
    expect(engraving.shapes.map((shape) => shape.level)).toEqual([1, 1]);
    expect(engraving.shapes.map((shape) => shape.transform.slice(4))).toEqual([[1, 1], [1, 1]]);
    expect(useWorkspaceStore.getState().selectedShapeIds).toEqual(engraving.shapes.map((shape) => shape.id));

    useWorkspaceStore.getState().pasteShapes(copied);
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes.slice(2).map((shape) => shape.transform.slice(4)))
      .toEqual([[2, 2], [2, 2]]);
  });

  it("selects all shapes and clears selection when changing engravings", () => {
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => {
      engraving.shapes.push(rectangle("one", 1), rectangle("two", 1));
    });
    useWorkspaceStore.getState().selectAllShapes();
    expect(useWorkspaceStore.getState().selectedShapeIds).toEqual(["one", "two"]);
    useWorkspaceStore.getState().addEngraving();
    expect(useWorkspaceStore.getState().selectedShapeIds).toEqual([]);
  });

  it("flips the current selection around its combined bounds as one undoable operation", () => {
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => {
      engraving.shapes.push(
        rectangleAt("left", 1, 2, 2, 2),
        rectangleAt("middle", 4, 5, 1, 1),
        rectangleAt("right", 7, 8, 1, 2),
      );
    });
    useWorkspaceStore.getState().clearHistory();
    useWorkspaceStore.getState().setSelectedShapeIds(["right", "left"]);

    useWorkspaceStore.getState().flipSelectedShapes("horizontal");

    let engraving = activeEngraving(useWorkspaceStore.getState().document);
    expect(boundsOf(engraving.shapes, "left")).toEqual({ minX: 6, minY: 2, maxX: 8, maxY: 4 });
    expect(boundsOf(engraving.shapes, "right")).toEqual({ minX: 1, minY: 8, maxX: 2, maxY: 10 });
    expect(boundsOf(engraving.shapes, "middle")).toEqual({ minX: 4, minY: 5, maxX: 5, maxY: 6 });
    expect(useWorkspaceStore.getState().selectedShapeIds).toEqual(["left", "right"]);
    expect(useWorkspaceStore.getState().historyPast).toHaveLength(1);

    useWorkspaceStore.getState().undoHistory();
    useWorkspaceStore.getState().flipSelectedShapes("vertical");

    engraving = activeEngraving(useWorkspaceStore.getState().document);
    expect(boundsOf(engraving.shapes, "left")).toEqual({ minX: 1, minY: 8, maxX: 3, maxY: 10 });
    expect(boundsOf(engraving.shapes, "right")).toEqual({ minX: 7, minY: 2, maxX: 8, maxY: 4 });
    expect(boundsOf(engraving.shapes, "middle")).toEqual({ minX: 4, minY: 5, maxX: 5, maxY: 6 });
  });
});

function rectangle(id: string, level: number): EngravingShape {
  return { id, type: "rectangle", level, transform: IDENTITY_MATRIX, holes: [], x: 0, y: 0, width: 2, height: 2 };
}

function rectangleAt(id: string, x: number, y: number, width: number, height: number): EngravingShape {
  return { id, type: "rectangle", level: 1, transform: IDENTITY_MATRIX, holes: [], x, y, width, height };
}

function boundsOf(shapes: EngravingShape[], id: string): ReturnType<typeof shapeBounds> {
  const shape = shapes.find((candidate) => candidate.id === id);
  if (!shape) throw new Error(`missing shape ${id}`);
  return shapeBounds(shape);
}
