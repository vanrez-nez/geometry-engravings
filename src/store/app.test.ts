import { beforeEach, describe, expect, it } from "vitest";
import { activeEngraving, activeResolvedEngraving, cloneDocument, createEngravingDocument, IDENTITY_MATRIX } from "@/model/document";
import { applyPencilStroke } from "@/editor/pencil";
import { shapeBounds } from "@/geometry/contours";
import type { EngravingShape } from "@/model/types";
import { useWorkspaceStore } from "./app";

describe("workspace store", () => {
  beforeEach(() => {
    useWorkspaceStore.getState().setDocument(createEngravingDocument());
    useWorkspaceStore.getState().resetPasteSequence();
  });

  it("keeps engraving settings per layer and scene settings per project", () => {
    const store = useWorkspaceStore.getState();
    store.updateActiveEngraving((engraving) => { engraving.width = 32; engraving.levels = 5; });
    const firstIndex = useWorkspaceStore.getState().document.activeEngravingIndex;
    useWorkspaceStore.getState().addEngraving();
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => { engraving.height = 9; engraving.repeatX = 6; engraving.moistureLevel = 0.8; });
    useWorkspaceStore.getState().updateDocument((document) => { document.scene.slabThickness = 4; });
    useWorkspaceStore.getState().selectEngraving(firstIndex);
    expect(activeEngraving(useWorkspaceStore.getState().document).width).toBe(32);
    expect(activeEngraving(useWorkspaceStore.getState().document).height).toBe(16);
    expect(activeEngraving(useWorkspaceStore.getState().document).repeatX).toBe(3);
    expect(activeEngraving(useWorkspaceStore.getState().document).moistureLevel).toBe(0);
    expect(useWorkspaceStore.getState().document.scene.slabThickness).toBe(4);
  });

  it("undoes engraving administration and prevents deleting the final engraving", () => {
    useWorkspaceStore.getState().addEngraving();
    const addedName = activeEngraving(useWorkspaceStore.getState().document).name;
    useWorkspaceStore.getState().deleteEngraving();
    expect(useWorkspaceStore.getState().document.engravings).toHaveLength(1);
    useWorkspaceStore.getState().undoHistory();
    expect(useWorkspaceStore.getState().document.engravings.some((engraving) => engraving.name === addedName)).toBe(true);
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
    const before = cloneDocument(activeResolvedEngraving(store.document));
    store.beginHistoryTransaction("pencil");
    for (const cells of [[{ x: 1, y: 1 }], [{ x: 1, y: 1 }, { x: 2, y: 1 }]]) {
      const draft = cloneDocument(before);
      applyPencilStroke(draft, cells, "paint");
      useWorkspaceStore.getState().replaceActiveEngraving(draft, "skip");
    }
    useWorkspaceStore.getState().setSelectedShapeIndices([0]);
    useWorkspaceStore.getState().commitHistoryTransaction("pencil");

    expect(useWorkspaceStore.getState().historyPast).toHaveLength(1);
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toEqual([
      rectangleAt(1, 1, 2, 1),
    ]);
    useWorkspaceStore.getState().undoHistory();
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toEqual([]);
    expect(useWorkspaceStore.getState().selectedShapeIndices).toEqual([]);
    useWorkspaceStore.getState().redoHistory();
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toEqual([
      rectangleAt(1, 1, 2, 1),
    ]);
    expect(useWorkspaceStore.getState().selectedShapeIndices).toEqual([0]);
  });

  it("caps history at fifty operations", () => {
    for (let index = 0; index < 60; index += 1) {
      useWorkspaceStore.getState().updateActiveEngraving((engraving) => { engraving.width = 20 + index; });
    }
    expect(useWorkspaceStore.getState().historyPast).toHaveLength(50);
  });

  it("keeps multi-selection ordered and deletes it as one undoable operation", () => {
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => {
      engraving.shapes.push(rectangle(1), rectangle(1), rectangle(1));
    });
    useWorkspaceStore.getState().clearHistory();
    useWorkspaceStore.getState().setSelectedShapeIndices([2, 0, 99]);
    expect(useWorkspaceStore.getState().selectedShapeIndices).toEqual([0, 2]);

    useWorkspaceStore.getState().deleteSelectedShapes();
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toHaveLength(1);
    expect(useWorkspaceStore.getState().selectedShapeIndices).toEqual([]);

    useWorkspaceStore.getState().undoHistory();
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes).toHaveLength(3);
    expect(useWorkspaceStore.getState().selectedShapeIndices).toEqual([0, 2]);
  });

  it("pastes an ordered batch with a shared offset and target-level clamping", () => {
    const copied = [rectangle(1), rectangle(7)];
    useWorkspaceStore.getState().pasteShapes(copied);
    const engraving = activeEngraving(useWorkspaceStore.getState().document);
    expect(engraving.shapes).toHaveLength(2);
    expect(engraving.shapes.map((shape) => shape.level)).toEqual([1, 1]);
    expect(engraving.shapes.map((shape) => shape.transform.slice(4))).toEqual([[1, 1], [1, 1]]);
    expect(useWorkspaceStore.getState().selectedShapeIndices).toEqual([0, 1]);

    useWorkspaceStore.getState().pasteShapes(copied);
    expect(activeEngraving(useWorkspaceStore.getState().document).shapes.slice(2).map((shape) => shape.transform.slice(4)))
      .toEqual([[2, 2], [2, 2]]);
  });

  it("selects all shapes and clears selection when changing engravings", () => {
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => {
      engraving.shapes.push(rectangle(1), rectangle(1));
    });
    useWorkspaceStore.getState().selectAllShapes();
    expect(useWorkspaceStore.getState().selectedShapeIndices).toEqual([0, 1]);
    useWorkspaceStore.getState().addEngraving();
    expect(useWorkspaceStore.getState().selectedShapeIndices).toEqual([]);
  });

  it("flips the current selection around its combined bounds as one undoable operation", () => {
    useWorkspaceStore.getState().updateActiveEngraving((engraving) => {
      engraving.shapes.push(
        rectangleAt(1, 2, 2, 2),
        rectangleAt(4, 5, 1, 1),
        rectangleAt(7, 8, 1, 2),
      );
    });
    useWorkspaceStore.getState().clearHistory();
    useWorkspaceStore.getState().setSelectedShapeIndices([2, 0]);

    useWorkspaceStore.getState().flipSelectedShapes("horizontal");

    let engraving = activeEngraving(useWorkspaceStore.getState().document);
    expect(boundsOf(engraving.shapes, 0)).toEqual({ minX: 6, minY: 2, maxX: 8, maxY: 4 });
    expect(boundsOf(engraving.shapes, 2)).toEqual({ minX: 1, minY: 8, maxX: 2, maxY: 10 });
    expect(boundsOf(engraving.shapes, 1)).toEqual({ minX: 4, minY: 5, maxX: 5, maxY: 6 });
    expect(useWorkspaceStore.getState().selectedShapeIndices).toEqual([0, 2]);
    expect(useWorkspaceStore.getState().historyPast).toHaveLength(1);

    useWorkspaceStore.getState().undoHistory();
    useWorkspaceStore.getState().flipSelectedShapes("vertical");

    engraving = activeEngraving(useWorkspaceStore.getState().document);
    expect(boundsOf(engraving.shapes, 0)).toEqual({ minX: 1, minY: 8, maxX: 3, maxY: 10 });
    expect(boundsOf(engraving.shapes, 2)).toEqual({ minX: 7, minY: 2, maxX: 8, maxY: 4 });
    expect(boundsOf(engraving.shapes, 1)).toEqual({ minX: 4, minY: 5, maxX: 5, maxY: 6 });
  });
});

function rectangle(level: number): EngravingShape {
  return { type: "rectangle", level, transform: IDENTITY_MATRIX, holes: [], x: 0, y: 0, width: 2, height: 2 };
}

function rectangleAt(x: number, y: number, width: number, height: number): EngravingShape {
  return { type: "rectangle", level: 1, transform: IDENTITY_MATRIX, holes: [], x, y, width, height };
}

function boundsOf(shapes: EngravingShape[], index: number): ReturnType<typeof shapeBounds> {
  const shape = shapes[index];
  if (!shape) throw new Error(`missing shape ${index}`);
  return shapeBounds(shape);
}
