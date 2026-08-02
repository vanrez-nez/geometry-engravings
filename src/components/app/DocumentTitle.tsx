import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Pencil } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/primitives/popover";
import { formatRelativeTime } from "@/lib/datetime";
import { openDocument, renameActiveDocument, TITLE_MAX_LENGTH } from "@/store/document-actions";
import { listDocuments, useDocumentLibraryStore } from "@/store/document-library";

export function DocumentTitle({ onShowAll }: { onShowAll: () => void }) {
  const documents = useDocumentLibraryStore((state) => state.documents);
  const activeId = useDocumentLibraryStore((state) => state.activeId);
  const title = activeId ? documents[activeId]?.title ?? "Untitled" : "Untitled";
  const recent = useMemo(() => listDocuments(documents).slice(0, 5), [documents]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) { inputRef.current?.focus(); inputRef.current?.select(); } }, [editing]);
  if (editing) return <input ref={inputRef} aria-label="Document title" className="h-6 min-w-45 max-w-85 rounded-sm border border-ring bg-background px-1.5 text-sm outline-none" maxLength={TITLE_MAX_LENGTH} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={() => { renameActiveDocument(draft); setEditing(false); }} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { setDraft(title); event.currentTarget.blur(); } }} />;
  return <div className="group flex max-w-85 items-center gap-0.5"><button className="flex min-w-0 items-center gap-1 rounded-sm px-1 py-0.5 text-sm" onClick={() => { setDraft(title); setEditing(true); }} type="button"><Pencil className="size-3.5 opacity-0 transition-opacity group-hover:opacity-70" /><span className="truncate">{title}</span></button><Popover><PopoverTrigger asChild><button aria-label="Recent documents" className="flex size-5 items-center justify-center rounded-sm opacity-0 hover:bg-accent group-hover:opacity-100" type="button"><ChevronDown className="size-3.5" /></button></PopoverTrigger><PopoverContent className="flex min-w-58 flex-col gap-px">{recent.map((entry) => <button key={entry.id} className="flex items-center justify-between gap-3 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent" onClick={() => entry.id !== activeId && openDocument(entry.id)} type="button"><span className="truncate">{entry.title}</span><span className="text-xs text-muted-foreground">{formatRelativeTime(entry.updatedAt)}</span></button>)}<div className="my-1 h-px bg-border" /><button className="rounded-sm px-2 py-1.5 text-left text-sm font-medium hover:bg-accent" onClick={onShowAll} type="button">Show All</button></PopoverContent></Popover></div>;
}
