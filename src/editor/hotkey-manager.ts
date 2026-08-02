export type HotkeyHandler = (event: KeyboardEvent) => void;

interface Binding {
  shortcut: string;
  handler: HotkeyHandler;
}

type KeyboardEventLike = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"
>;

export class HotkeyManager {
  private readonly bindings: Binding[] = [];

  constructor(private readonly target: Window = window) {
    this.target.addEventListener("keydown", this.keyDown);
  }

  bind(shortcuts: string | string[], handler: HotkeyHandler): () => void {
    const added = (Array.isArray(shortcuts) ? shortcuts : [shortcuts]).map((shortcut) => ({
      shortcut: shortcut.toLowerCase(),
      handler,
    }));
    this.bindings.push(...added);
    return () => {
      for (const binding of added) {
        const index = this.bindings.indexOf(binding);
        if (index >= 0) this.bindings.splice(index, 1);
      }
    };
  }

  destroy(): void {
    this.target.removeEventListener("keydown", this.keyDown);
    this.bindings.length = 0;
  }

  private readonly keyDown = (event: KeyboardEvent): void => {
    if (isEditableTarget(event.target)) return;
    const binding = this.bindings.find((candidate) => matchesHotkey(candidate.shortcut, event));
    if (!binding) return;
    event.preventDefault();
    binding.handler(event);
  };
}

export function matchesHotkey(shortcut: string, event: KeyboardEventLike): boolean {
  const parts = shortcut.toLowerCase().split("+");
  const key = normalizeKey(parts.at(-1) ?? "");
  const expectsMod = parts.includes("mod");
  const expectsCtrl = parts.includes("ctrl");
  const expectsMeta = parts.includes("meta");
  const expectsShift = parts.includes("shift");
  const expectsAlt = parts.includes("alt");
  const hasMod = event.ctrlKey || event.metaKey;

  if (expectsMod && !hasMod) return false;
  if (!expectsMod && expectsCtrl !== event.ctrlKey) return false;
  if (!expectsMod && expectsMeta !== event.metaKey) return false;
  if (expectsShift !== event.shiftKey) return false;
  if (expectsAlt !== event.altKey) return false;
  return normalizeKey(event.key) === key;
}

function normalizeKey(key: string): string {
  return key.toLowerCase() === "del" ? "delete" : key.toLowerCase();
}

function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && (target.isContentEditable || target.matches("input, textarea, select"));
}
