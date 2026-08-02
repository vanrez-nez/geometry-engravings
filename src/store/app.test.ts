import { beforeEach, describe, expect, it } from "vitest";
import { activeEngraving, createEngravingDocument } from "@/model/document";
import { useWorkspaceStore } from "./app";

describe("workspace store", () => {
  beforeEach(() => {
    useWorkspaceStore.getState().setDocument(createEngravingDocument());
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

  it("caps history at fifty operations", () => {
    for (let index = 0; index < 60; index += 1) {
      useWorkspaceStore.getState().updateActiveEngraving((engraving) => { engraving.width = 20 + index; });
    }
    expect(useWorkspaceStore.getState().historyPast).toHaveLength(50);
  });
});
