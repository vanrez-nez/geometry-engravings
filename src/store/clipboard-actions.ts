import { readShapeClipboard, writeShapeClipboard } from "@/editor/shape-clipboard";
import { activeEngraving } from "@/model/document";
import { useWorkspaceStore } from "@/store/app";

export async function copySelectedShapesToClipboard(): Promise<void> {
  const state = useWorkspaceStore.getState();
  const selected = new Set(state.selectedShapeIndices);
  const shapes = activeEngraving(state.document).shapes.filter((_, index) => selected.has(index));
  if (shapes.length === 0) return;
  state.resetPasteSequence();
  const wroteSystemClipboard = await writeShapeClipboard(shapes);
  useWorkspaceStore.getState().setEditorStatus(
    `Copied ${shapes.length} ${shapes.length === 1 ? "shape" : "shapes"}.${wroteSystemClipboard ? "" : " Saved to the app clipboard."}`,
  );
}

export async function pasteShapesFromClipboard(): Promise<void> {
  const payload = await readShapeClipboard();
  if (!payload) {
    useWorkspaceStore.getState().setEditorStatus("The clipboard does not contain engraving shapes.");
    return;
  }
  useWorkspaceStore.getState().pasteShapes(payload.shapes);
}
