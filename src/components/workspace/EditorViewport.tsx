import { useEffect, useMemo, useRef } from "react";
import { Circle, CircleDotDashed, MousePointer2, Pencil, PenTool, Pentagon, Scan, Square } from "lucide-react";
import { Button } from "@/components/ui/primitives/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/primitives/tooltip";
import { SvgEditor, type SvgEditorStore } from "@/editor/svg-editor";
import {
  readShapeClipboardData,
  writeShapeClipboardData,
} from "@/editor/shape-clipboard";
import { activeEngraving, activeResolvedEngraving, cloneDocument, depthGray } from "@/model/document";
import type { EditorTool } from "@/model/types";
import { useWorkspaceStore } from "@/store/app";
import { FloatingActionPanel } from "./FloatingActionPanel";

const GESTURE_SCOPE = "svg-gesture";
const tools: Array<{ id: EditorTool; label: string; icon: typeof MousePointer2 }> = [
  { id: "select", label: "Select (V)", icon: MousePointer2 },
  { id: "pencil", label: "Pencil (N)", icon: Pencil },
  { id: "rectangle", label: "Rectangle (R)", icon: Square },
  { id: "ellipse", label: "Ellipse (O)", icon: Circle },
  { id: "polygon", label: "Polygon (P)", icon: Pentagon },
  { id: "path", label: "Bézier shape (B)", icon: PenTool },
  { id: "hole", label: "Add hole (H)", icon: CircleDotDashed },
];

function createBinding(): SvgEditorStore {
  return {
    get value() { return activeResolvedEngraving(useWorkspaceStore.getState().document); },
    subscribe(listener) {
      listener(activeResolvedEngraving(useWorkspaceStore.getState().document));
      return useWorkspaceStore.subscribe((state, previous) => {
        if (state.document !== previous.document) listener(activeResolvedEngraving(state.document));
      });
    },
    update(mutator) {
      const store = useWorkspaceStore.getState();
      const resolved = activeResolvedEngraving(store.document);
      mutator(resolved);
      store.replaceActiveEngraving(resolved);
    },
    preview(engraving) {
      const store = useWorkspaceStore.getState();
      if (!store.historyTransaction) store.beginHistoryTransaction(GESTURE_SCOPE);
      useWorkspaceStore.getState().replaceActiveEngraving(engraving, "skip");
    },
    commitGesture() { useWorkspaceStore.getState().commitHistoryTransaction(GESTURE_SCOPE); },
    cancelGesture(before) {
      useWorkspaceStore.getState().replaceActiveEngraving(cloneDocument(before), "skip");
      useWorkspaceStore.getState().cancelHistoryTransaction(GESTURE_SCOPE);
    },
  };
}

export function EditorViewport() {
  const svgRef = useRef<SVGSVGElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<SvgEditor | null>(null);
  const activeTool = useWorkspaceStore((state) => state.activeTool);
  const selectedShapeIndices = useWorkspaceStore((state) => state.selectedShapeIndices);
  const editorStatus = useWorkspaceStore((state) => state.editorStatus);
  const engraving = useWorkspaceStore((state) => activeEngraving(state.document));
  const activeEngravingIndex = useWorkspaceStore((state) => state.document.activeEngravingIndex);
  const command = useWorkspaceStore((state) => state.editorCommand);
  const binding = useMemo(createBinding, []);
  useEffect(() => {
    if (!svgRef.current || !statusRef.current) return;
    const editor = new SvgEditor(svgRef.current, binding, statusRef.current, (indices) => useWorkspaceStore.getState().setSelectedShapeIndices(indices), (tool) => useWorkspaceStore.getState().setActiveTool(tool));
    editorRef.current = editor;
    editor.setTool(useWorkspaceStore.getState().activeTool);
    return () => { editor.dispose(); editorRef.current = null; };
  }, [activeEngravingIndex, binding]);
  useEffect(() => { editorRef.current?.setTool(activeTool); }, [activeTool]);
  useEffect(() => { editorRef.current?.setSelectedShapes(selectedShapeIndices); }, [selectedShapeIndices]);
  useEffect(() => { if (statusRef.current) statusRef.current.textContent = editorStatus; }, [editorStatus]);
  useEffect(() => {
    const copy = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target) || !event.clipboardData) return;
      const state = useWorkspaceStore.getState();
      const selected = new Set(state.selectedShapeIndices);
      const shapes = activeEngraving(state.document).shapes.filter((_, index) => selected.has(index));
      if (shapes.length === 0) return;
      event.preventDefault();
      writeShapeClipboardData(event.clipboardData, shapes);
      useWorkspaceStore.getState().resetPasteSequence();
      useWorkspaceStore.getState().setEditorStatus(copyStatus(shapes.length));
    };
    const paste = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target) || !event.clipboardData) return;
      const payload = readShapeClipboardData(event.clipboardData);
      if (!payload) return;
      event.preventDefault();
      useWorkspaceStore.getState().pasteShapes(payload.shapes);
    };
    document.addEventListener("copy", copy);
    document.addEventListener("paste", paste);
    return () => {
      document.removeEventListener("copy", copy);
      document.removeEventListener("paste", paste);
    };
  }, []);
  useEffect(() => {
    if (!command) return;
    const editor = editorRef.current;
    if (!editor) return;
    if (command.id === "delete") useWorkspaceStore.getState().deleteSelectedShapes();
    else if (command.id === "finish") editor.finishCurrentPath();
    else if (command.id === "cancel") editor.cancelCurrentAction();
    else if (command.id === "fit") editor.resetView();
  }, [command]);
  return <section aria-label="Engraving editor" className="relative h-full min-h-0 overflow-hidden bg-muted">
    <svg ref={svgRef} id="engraving-editor" role="application" aria-label="SVG engraving canvas" data-tool={activeTool} />
    <FloatingActionPanel aria-label="Drawing tools" orientation="vertical" placement="top-left">{tools.map(({ id, label, icon: Icon }) => <Tooltip key={id}><TooltipTrigger asChild><Button aria-label={label} data-active={activeTool === id} className="data-[active=true]:bg-primary data-[active=true]:text-primary-foreground" onClick={() => useWorkspaceStore.getState().setActiveTool(id)} size="icon-sm" variant="ghost"><Icon /></Button></TooltipTrigger><TooltipContent side="right">{label}</TooltipContent></Tooltip>)}<div className="mx-1 border-t" /><Tooltip><TooltipTrigger asChild><Button aria-label="Fit editor" onClick={() => editorRef.current?.resetView()} size="icon-sm" variant="ghost"><Scan /></Button></TooltipTrigger><TooltipContent side="right">Fit editor</TooltipContent></Tooltip></FloatingActionPanel>
    <FloatingActionPanel aria-label="Engraving levels" placement="bottom-center">{Array.from({ length: engraving.levels - 1 }, (_, index) => index + 1).map((level) => { const gray = depthGray(level, engraving.levels, engraving.invert); return <button key={level} className="depth-swatch flex items-center justify-center" data-active={engraving.activeLevel === level} style={{ "--swatch": `rgb(${gray} ${gray} ${gray})` } as React.CSSProperties} title={`Level ${level}`} onClick={() => useWorkspaceStore.getState().updateActiveEngraving((draft) => { draft.activeLevel = level; const selected = new Set(selectedShapeIndices); for (const [index, shape] of draft.shapes.entries()) if (selected.has(index)) shape.level = level; })} type="button"><span>{level}</span></button>; })}</FloatingActionPanel>
    <div ref={statusRef} className="pointer-events-none absolute bottom-3 left-3 max-w-[45%] rounded-md border bg-card/90 px-2 py-1 text-[11px] text-muted-foreground shadow-sm" />
  </section>;
}

function copyStatus(count: number): string {
  return `Copied ${count} ${count === 1 ? "shape" : "shapes"}.`;
}

function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement);
}
