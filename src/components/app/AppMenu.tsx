import { useEffect, useRef, useState } from "react";
import { HotkeyManager } from "@tanstack/hotkeys";
import type { RegisterableHotkey } from "@tanstack/hotkeys";
import { Button } from "@/components/ui/primitives/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/primitives/dialog";
import { Kbd, KbdGroup } from "@/components/ui/primitives/kbd";
import { Menubar, MenubarCheckboxItem, MenubarContent, MenubarItem, MenubarMenu, MenubarSeparator, MenubarSub, MenubarSubContent, MenubarSubTrigger, MenubarTrigger } from "@/components/ui/primitives/menubar";
import { Input } from "@/components/ui/primitives/input";
import { activeEngraving, activeResolvedEngraving } from "@/model/document";
import { downloadText, exportResolvedSvg } from "@/export/svg";
import { duplicateActiveDocument, importDocumentFromText, newDocument } from "@/store/document-actions";
import { useWorkspaceStore } from "@/store/app";
import { copySelectedShapesToClipboard, pasteShapesFromClipboard } from "@/store/clipboard-actions";

function modifierLabel() { return /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"; }
function Shortcut({ keys }: { keys: string[] }) { return <KbdGroup className="ml-auto pl-8">{keys.map((key) => <Kbd key={key}>{key}</Kbd>)}</KbdGroup>; }

export function AppMenu({ onExportDocument, onOpenDocuments }: { onExportDocument: () => void; onOpenDocuments: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const document = useWorkspaceStore((state) => state.document);
  const selectedShapeIndices = useWorkspaceStore((state) => state.selectedShapeIndices);
  const canUndo = useWorkspaceStore((state) => state.historyPast.length > 0);
  const canRedo = useWorkspaceStore((state) => state.historyFuture.length > 0);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [loadStatus, setLoadStatus] = useState("");
  const engraving = activeEngraving(document);
  const mod = modifierLabel();

  useEffect(() => {
    const manager = HotkeyManager.getInstance();
    const register = (hotkey: string, action: () => void, name: string) => manager.register(hotkey as RegisterableHotkey, action, { ignoreInputs: true, preventDefault: true, stopPropagation: true, meta: { name } });
    const handles = [
      register("Mod+Z", () => useWorkspaceStore.getState().undoHistory(), "Undo"),
      register("Mod+Shift+Z", () => useWorkspaceStore.getState().redoHistory(), "Redo"),
      register("Mod+Y", () => useWorkspaceStore.getState().redoHistory(), "Redo"),
      register("Mod+N", newDocument, "New Document"),
      register("Mod+O", onOpenDocuments, "Open Document"),
      register("Mod+A", () => useWorkspaceStore.getState().selectAllShapes(), "Select All Shapes"),
      register("Backspace", () => useWorkspaceStore.getState().emitEditorCommand("delete"), "Delete Shape"),
      register("Delete", () => useWorkspaceStore.getState().emitEditorCommand("delete"), "Delete Shape"),
      register("Enter", () => useWorkspaceStore.getState().emitEditorCommand("finish"), "Finish Path"),
      register("Escape", () => useWorkspaceStore.getState().emitEditorCommand("cancel"), "Cancel"),
    ];
    const tools = { v: "select", n: "pencil", r: "rectangle", o: "ellipse", p: "polygon", b: "path", h: "hole" } as const;
    for (const [key, tool] of Object.entries(tools)) handles.push(register(key, () => useWorkspaceStore.getState().setActiveTool(tool), `${tool} tool`));
    return () => handles.forEach((handle) => handle.unregister());
  }, [onOpenDocuments]);

  const emit = (id: "delete" | "fit") => useWorkspaceStore.getState().emitEditorCommand(id);
  return <div className="flex h-full min-w-0 items-center justify-self-start"><Menubar aria-label="Application menu" className="h-8 border-0 bg-transparent p-0 shadow-none">
    <MenubarMenu><MenubarTrigger>File</MenubarTrigger><MenubarContent><MenubarItem onSelect={newDocument}>New<Shortcut keys={[mod, "N"]} /></MenubarItem><MenubarItem onSelect={duplicateActiveDocument}>Make a Copy</MenubarItem><MenubarItem onSelect={onOpenDocuments}>Open…<Shortcut keys={[mod, "O"]} /></MenubarItem><MenubarSeparator /><MenubarSub><MenubarSubTrigger>Export</MenubarSubTrigger><MenubarSubContent><MenubarItem onSelect={onExportDocument}>Document</MenubarItem><MenubarItem onSelect={() => downloadText(`${engraving.name}.svg`, exportResolvedSvg(activeResolvedEngraving(document)), "image/svg+xml")}>Active Engraving SVG</MenubarItem></MenubarSubContent></MenubarSub><MenubarSeparator /><MenubarItem onSelect={() => fileRef.current?.click()}>Load</MenubarItem></MenubarContent></MenubarMenu>
    <MenubarMenu><MenubarTrigger>Edit</MenubarTrigger><MenubarContent><MenubarItem disabled={!canUndo} onSelect={() => useWorkspaceStore.getState().undoHistory()}>Undo<Shortcut keys={[mod, "Z"]} /></MenubarItem><MenubarItem disabled={!canRedo} onSelect={() => useWorkspaceStore.getState().redoHistory()}>Redo<Shortcut keys={[mod, "⇧", "Z"]} /></MenubarItem><MenubarSeparator /><MenubarItem onSelect={() => useWorkspaceStore.getState().selectAllShapes()}>Select All<Shortcut keys={[mod, "A"]} /></MenubarItem><MenubarSeparator /><MenubarItem disabled={selectedShapeIndices.length === 0} onSelect={() => { void copySelectedShapesToClipboard(); }}>Copy<Shortcut keys={[mod, "C"]} /></MenubarItem><MenubarItem onSelect={() => { void pasteShapesFromClipboard(); }}>Paste<Shortcut keys={[mod, "V"]} /></MenubarItem><MenubarItem disabled={selectedShapeIndices.length === 0} onSelect={() => emit("delete")}>Delete<Shortcut keys={["⌫"]} /></MenubarItem><MenubarSeparator /><MenubarSub><MenubarSubTrigger disabled={selectedShapeIndices.length === 0}>Transform</MenubarSubTrigger><MenubarSubContent><MenubarItem onSelect={() => useWorkspaceStore.getState().flipSelectedShapes("horizontal")}>Flip Horizontal</MenubarItem><MenubarItem onSelect={() => useWorkspaceStore.getState().flipSelectedShapes("vertical")}>Flip Vertical</MenubarItem></MenubarSubContent></MenubarSub></MenubarContent></MenubarMenu>
    <MenubarMenu><MenubarTrigger>Engraving</MenubarTrigger><MenubarContent><MenubarItem onSelect={() => useWorkspaceStore.getState().addEngraving()}>Add Engraving</MenubarItem><MenubarItem onSelect={() => { setRenameDraft(engraving.name); setRenameOpen(true); }}>Rename Engraving</MenubarItem><MenubarSeparator /><MenubarItem disabled={document.engravings.length <= 1} variant="destructive" onSelect={() => useWorkspaceStore.getState().deleteEngraving()}>Delete Engraving</MenubarItem></MenubarContent></MenubarMenu>
    <MenubarMenu><MenubarTrigger>View</MenubarTrigger><MenubarContent><MenubarCheckboxItem checked={engraving.showGrid} onCheckedChange={(checked) => useWorkspaceStore.getState().updateActiveEngraving((draft) => { draft.showGrid = checked === true; })}>Grid Guidelines</MenubarCheckboxItem><MenubarCheckboxItem checked={document.scene.wireframe} onCheckedChange={(checked) => useWorkspaceStore.getState().updateDocument((draft) => { draft.scene.wireframe = checked === true; })}>Wireframe</MenubarCheckboxItem><MenubarSeparator /><MenubarItem onSelect={() => emit("fit")}>Fit Editor</MenubarItem></MenubarContent></MenubarMenu>
  </Menubar><input ref={fileRef} className="hidden" type="file" accept="application/json,.json" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void file.text().then((text) => { importDocumentFromText(text, file.name.replace(/\.engraving\.json$|\.json$/i, "")); setLoadStatus(`Loaded ${file.name}`); }).catch((error: unknown) => setLoadStatus(error instanceof Error ? error.message : "Load failed")); }} /><span aria-live="polite" className="truncate px-2 text-xs text-muted-foreground">{loadStatus}</span>
  <Dialog open={renameOpen} onOpenChange={setRenameOpen}><DialogContent className="sm:max-w-sm"><DialogHeader><DialogTitle>Rename engraving</DialogTitle><DialogDescription>Choose a name for the active engraving.</DialogDescription></DialogHeader><Input autoFocus value={renameDraft} onChange={(event) => setRenameDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { useWorkspaceStore.getState().renameEngraving(document.activeEngravingIndex, renameDraft); setRenameOpen(false); } }} /><DialogFooter><Button variant="ghost" onClick={() => setRenameOpen(false)}>Cancel</Button><Button onClick={() => { useWorkspaceStore.getState().renameEngraving(document.activeEngravingIndex, renameDraft); setRenameOpen(false); }}>Rename</Button></DialogFooter></DialogContent></Dialog></div>;
}
