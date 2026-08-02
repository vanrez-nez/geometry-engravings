import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { draggable, dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { attachClosestEdge, extractClosestEdge, type Edge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge";
import { Layers3, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/primitives/button";
import { Input } from "@/components/ui/primitives/input";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/primitives/context-menu";
import { cn } from "@/lib/utils";
import type { EngravingDocumentV1 } from "@/model/types";
import { useWorkspaceStore } from "@/store/app";
import { Widget } from "./Widget";

const DRAG_TYPE = "engraving";
type DragData = { type: typeof DRAG_TYPE; id: string; index: number };
function isDragData(data: Record<string, unknown>): data is DragData { return data.type === DRAG_TYPE && typeof data.id === "string" && typeof data.index === "number"; }

function EngravingRow({ engraving, index, selected, canDelete }: { engraving: EngravingDocumentV1; index: number; selected: boolean; canDelete: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(engraving.name);
  const [edge, setEdge] = useState<Edge | null>(null);
  const select = useWorkspaceStore((state) => state.selectEngraving);
  const rename = useWorkspaceStore((state) => state.renameEngraving);
  const remove = useWorkspaceStore((state) => state.deleteEngraving);
  useEffect(() => { if (editing) { inputRef.current?.focus(); inputRef.current?.select(); } }, [editing]);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return combine(
      draggable({ element, getInitialData: () => ({ type: DRAG_TYPE, id: engraving.id, index }) }),
      dropTargetForElements({ element, canDrop: ({ source }) => isDragData(source.data) && source.data.id !== engraving.id, getData: ({ element: target, input }) => attachClosestEdge({ type: DRAG_TYPE, id: engraving.id, index }, { allowedEdges: ["top", "bottom"], element: target, input }), onDrag: ({ self }) => setEdge(extractClosestEdge(self.data)), onDragLeave: () => setEdge(null), onDrop: () => setEdge(null) }),
    );
  }, [engraving.id, index]);
  const commit = () => { rename(engraving.id, draft); setEditing(false); };
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => { if (event.key === "Enter") commit(); if (event.key === "Escape") { setDraft(engraving.name); setEditing(false); } };
  return <ContextMenu><ContextMenuTrigger asChild><div ref={ref} role="option" tabIndex={0} aria-selected={selected} className={cn("relative flex h-8 cursor-grab items-center gap-2 rounded-md px-2 text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50", selected ? "bg-accent text-accent-foreground" : "hover:bg-accent hover:text-accent-foreground")} onClick={() => select(engraving.id)} onDoubleClick={() => { select(engraving.id); setDraft(engraving.name); setEditing(true); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") select(engraving.id); }}>
    {edge ? <span className={cn("absolute left-2 right-2 h-0.5 bg-ring", edge === "top" ? "top-0" : "bottom-0")} /> : null}
    <Layers3 className="size-3" />
    {editing ? <Input ref={inputRef} aria-label="Engraving name" className="h-6 min-w-0 flex-1 bg-background text-xs" value={draft} onClick={(event) => event.stopPropagation()} onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={keyDown} /> : <span className="min-w-0 flex-1 truncate">{engraving.name}</span>}
  </div></ContextMenuTrigger><ContextMenuContent><ContextMenuItem onSelect={() => { select(engraving.id); setDraft(engraving.name); setTimeout(() => setEditing(true), 0); }}>Rename</ContextMenuItem><ContextMenuSeparator /><ContextMenuItem disabled={!canDelete} variant="destructive" onSelect={() => remove(engraving.id)}>Delete</ContextMenuItem></ContextMenuContent></ContextMenu>;
}

export function EngravingsWidget() {
  const engravings = useWorkspaceStore((state) => state.document.engravings);
  const activeId = useWorkspaceStore((state) => state.document.activeEngravingId);
  const add = useWorkspaceStore((state) => state.addEngraving);
  const remove = useWorkspaceStore((state) => state.deleteEngraving);
  const reorder = useWorkspaceStore((state) => state.reorderEngraving);
  useEffect(() => monitorForElements({ canMonitor: ({ source }) => isDragData(source.data), onDrop: ({ source, location }) => { const target = location.current.dropTargets[0]; if (target && isDragData(source.data) && isDragData(target.data)) { const edge = extractClosestEdge(target.data); reorder(source.data.id, target.data.id, edge === "top" || edge === "bottom" ? edge : null); } } }), [reorder]);
  return <Widget title="Engravings" contentClassName="flex min-h-32 flex-col gap-2"><div aria-label="Engravings" className="flex flex-col gap-1" role="listbox">{engravings.map((engraving, index) => <EngravingRow key={engraving.id} engraving={engraving} index={index} selected={engraving.id === activeId} canDelete={engravings.length > 1} />)}</div><div className="mt-auto flex items-center justify-between border-t pt-2"><Button aria-label="Add engraving" onClick={add} size="icon-sm" variant="ghost"><Plus /></Button><Button aria-label="Delete selected engraving" className="hover:text-destructive" disabled={engravings.length <= 1} onClick={() => remove()} size="icon-sm" variant="secondary"><Trash2 /></Button></div></Widget>;
}
