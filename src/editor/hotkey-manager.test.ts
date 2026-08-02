import { describe, expect, it } from "vitest";
import { matchesHotkey } from "./hotkey-manager";

describe("hotkey matching", () => {
  it("maps mod bindings to Control or Command", () => {
    expect(matchesHotkey("mod+c", event("c", { ctrlKey: true }))).toBe(true);
    expect(matchesHotkey("mod+c", event("c", { metaKey: true }))).toBe(true);
  });

  it("distinguishes undo from redo modifiers", () => {
    expect(matchesHotkey("mod+z", event("z", { ctrlKey: true }))).toBe(true);
    expect(matchesHotkey("mod+z", event("z", { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(matchesHotkey("mod+shift+z", event("z", { metaKey: true, shiftKey: true }))).toBe(true);
  });

  it("matches unmodified deletion keys", () => {
    expect(matchesHotkey("backspace", event("Backspace"))).toBe(true);
    expect(matchesHotkey("delete", event("Delete"))).toBe(true);
  });
});

function event(
  key: string,
  modifiers: Partial<Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey">> = {},
): Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"> {
  return {
    key,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
  };
}
