import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/primitives/dialog";
import { ImagePreview } from "@/components/ui/composables/ImagePreview";
import { exportResolvedSvg } from "@/export/svg";
import { activeEngraving, remapLevels } from "@/model/document";
import { useWorkspaceStore } from "@/store/app";
import { CheckboxField, NumberField } from "./fields";
import { Widget } from "./Widget";

const SCOPE = "engraving-properties";

export function EngravingPropertiesWidget() {
  const document = useWorkspaceStore((state) => state.document);
  const engraving = activeEngraving(document);
  const update = useWorkspaceStore((state) => state.updateActiveEngraving);
  const begin = useWorkspaceStore((state) => state.beginHistoryTransaction);
  const commit = useWorkspaceStore((state) => state.commitHistoryTransaction);
  const [previewOpen, setPreviewOpen] = useState(false);
  const src = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(exportResolvedSvg(engraving))}`, [engraving]);
  const transaction = { onInteractionStart: () => begin(SCOPE), onInteractionEnd: () => commit(SCOPE) };
  return <Widget title="Engraving" contentClassName="grid gap-3">
    <button aria-label="Preview engraving" className="transparent-checker relative aspect-video min-h-32 overflow-hidden rounded-md border border-dashed" onClick={() => setPreviewOpen(true)} type="button"><img alt={`${engraving.name} thumbnail`} className="size-full object-contain" src={src} /></button>
    <div className="grid grid-cols-2 gap-3"><NumberField label="Width" min={1} max={256} step={1} value={engraving.width} onChange={(value) => update((draft) => { draft.width = value; }, "skip")} {...transaction} /><NumberField label="Height" min={1} max={256} step={1} value={engraving.height} onChange={(value) => update((draft) => { draft.height = value; }, "skip")} {...transaction} /></div>
    <NumberField label="Levels" min={2} max={32} step={1} value={engraving.levels} onChange={(value) => update((draft) => remapLevels(draft, value), "skip")} {...transaction} />
    <div className="grid gap-2"><CheckboxField label="Grid guidelines" checked={engraving.showGrid} onChange={(checked) => update((draft) => { draft.showGrid = checked; })} /><CheckboxField label="Wrap X" checked={engraving.wrapX} onChange={(checked) => update((draft) => { draft.wrapX = checked; })} /><CheckboxField label="Wrap Y" checked={engraving.wrapY} onChange={(checked) => update((draft) => { draft.wrapY = checked; })} /></div>
    <Dialog open={previewOpen} onOpenChange={setPreviewOpen}><DialogContent className="w-auto max-w-none p-4 pt-12 sm:max-w-none"><DialogTitle className="sr-only">Engraving preview</DialogTitle><p className="absolute left-4 top-4 text-xs text-muted-foreground">{engraving.name} · {engraving.width} × {engraving.height} · {engraving.levels} levels</p><ImagePreview alt={engraving.name} className="h-[400px] max-h-[70vh] min-h-64 w-[600px]" naturalHeight={engraving.height} naturalWidth={engraving.width} src={src} /></DialogContent></Dialog>
  </Widget>;
}
