import { describe, expect, it } from "vitest";
import { createProject } from "./document";
import { DocumentStore } from "./store";

describe("multi-engraving document store", () => {
  it("keeps each engraving's editor and geometry settings independent", () => {
    const store = new DocumentStore(createProject());
    const firstId = store.value.id;
    store.update((engraving) => {
      engraving.name = "First";
      engraving.width = 32;
      engraving.levels = 5;
      engraving.activeLevel = 3;
      engraving.showGrid = false;
    });

    store.addEngraving();
    const secondId = store.value.id;
    store.update((engraving) => {
      engraving.name = "Second";
      engraving.height = 9;
      engraving.levels = 3;
    });

    expect(secondId).not.toBe(firstId);
    expect(store.value.name).toBe("Second");
    expect(store.value.width).toBe(16);
    expect(store.value.height).toBe(9);
    expect(store.value.showGrid).toBe(true);

    store.selectEngraving(firstId);
    expect(store.value.name).toBe("First");
    expect(store.value.width).toBe(32);
    expect(store.value.levels).toBe(5);
    expect(store.value.activeLevel).toBe(3);
    expect(store.value.showGrid).toBe(false);
  });

  it("adds and deletes engravings through undoable project snapshots", () => {
    const store = new DocumentStore(createProject());
    store.addEngraving();
    const addedId = store.value.id;
    expect(store.projectValue.engravings).toHaveLength(2);

    store.deleteActiveEngraving();
    expect(store.projectValue.engravings).toHaveLength(1);
    expect(store.projectValue.engravings.some((engraving) => engraving.id === addedId)).toBe(false);

    store.undo();
    expect(store.projectValue.engravings).toHaveLength(2);
    expect(store.value.id).toBe(addedId);
  });

  it("never deletes the final engraving", () => {
    const store = new DocumentStore(createProject());
    store.deleteActiveEngraving();
    expect(store.projectValue.engravings).toHaveLength(1);
  });
});
