import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/primitives/dialog";
import { ImagePreview } from "@/components/ui/composables/ImagePreview";
import { Point2Input, Point3Input, type LockPair } from "@/components/ui/composables/point-input";
import { NumericDragField } from "@/components/ui/composables/numeric-drag-input";
import { Switch } from "@/components/ui/primitives/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/primitives/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/primitives/tabs";
import { exportResolvedSvg } from "@/export/svg";
import { activeEngraving, remapLevels, resolveEngraving } from "@/model/document";
import type { SceneSettings } from "@/model/types";
import { useWorkspaceStore } from "@/store/app";
import { Widget } from "./Widget";

const SCOPE = "engraving-properties";
const SCENE_SCOPE = "scene-properties";

export function EngravingPropertiesWidget() {
  const document = useWorkspaceStore((state) => state.document);
  const engraving = activeEngraving(document);
  const scene = document.scene;
  const update = useWorkspaceStore((state) => state.updateActiveEngraving);
  const updateDocument = useWorkspaceStore((state) => state.updateDocument);
  const begin = useWorkspaceStore((state) => state.beginHistoryTransaction);
  const commit = useWorkspaceStore((state) => state.commitHistoryTransaction);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sizeLockedPairs, setSizeLockedPairs] = useState<LockPair[]>([["x", "y"]]);
  const [repeatLockedPairs, setRepeatLockedPairs] = useState<LockPair[]>([]);
  const src = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(exportResolvedSvg(resolveEngraving(engraving, scene)))}`, [engraving, scene]);
  const transaction = {
    onFocus: () => begin(SCOPE),
    onBlur: () => commit(SCOPE),
    onInteractionStart: () => begin(SCOPE),
    onInteractionEnd: () => commit(SCOPE),
  };
  const sceneTransaction = {
    onFocus: () => begin(SCENE_SCOPE),
    onBlur: () => commit(SCENE_SCOPE),
    onInteractionStart: () => begin(SCENE_SCOPE),
    onInteractionEnd: () => commit(SCENE_SCOPE),
  };
  const setScene = (mutator: (scene: SceneSettings) => void) => updateDocument((draft) => mutator(draft.scene), "skip");
  return <Widget title="Engraving" contentClassName="grid gap-3">
    <button aria-label="Preview engraving" className="transparent-checker relative aspect-video min-h-32 overflow-hidden rounded-md border border-dashed" onClick={() => setPreviewOpen(true)} type="button"><img alt={`${engraving.name} thumbnail`} className="size-full object-contain" src={src} /></button>
    <Tabs defaultValue="document">
      <TabsList className="w-full">
        <TabsTrigger className="flex-1" value="document">Document</TabsTrigger>
        <TabsTrigger className="flex-1" value="scene">Project Scene</TabsTrigger>
      </TabsList>
      <TabsContent className="grid gap-3" value="document">
        <Point2Input
          fields={{ x: { label: "W", min: 1, max: 256, step: 1 }, y: { label: "H", min: 1, max: 256, step: 1 } }}
          formatValue={(value) => String(Math.round(value))}
          label="Size"
          lockedPairs={sizeLockedPairs}
          locks={[{ defaultLocked: true, optional: true, pair: ["x", "y"] }]}
          onLockedPairsChange={setSizeLockedPairs}
          onValueChange={(value) => update((draft) => { draft.width = value.x; draft.height = value.y; }, "skip")}
          value={{ x: engraving.width, y: engraving.height }}
          {...transaction}
        />
        <NumericDragField ariaLabel="Levels" fieldLabel="L" label="Levels" min={2} max={32} step={1} value={engraving.levels} onValueChange={(value) => update((draft) => remapLevels(draft, value), "skip")} {...transaction} />
        <div className="grid gap-2">
          <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>Grid guidelines</span><Switch aria-label="Grid guidelines" checked={engraving.showGrid} onCheckedChange={(value) => update((draft) => { draft.showGrid = value; })} size="sm" /></label>
          <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>Invert engraving</span><Switch aria-label="Invert engraving" checked={engraving.invert} onCheckedChange={(value) => update((draft) => { draft.invert = value; })} size="sm" /></label>
          <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>Wrap X</span><Switch aria-label="Wrap X" checked={engraving.wrapX} onCheckedChange={(value) => update((draft) => { draft.wrapX = value; })} size="sm" /></label>
          <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>Wrap Y</span><Switch aria-label="Wrap Y" checked={engraving.wrapY} onCheckedChange={(value) => update((draft) => { draft.wrapY = value; })} size="sm" /></label>
        </div>
        <Point2Input
          fields={{ x: { min: 1, max: 8, step: 1 }, y: { min: 1, max: 8, step: 1 } }}
          formatValue={(value) => String(Math.round(value))}
          label="Repeat"
          lockedPairs={repeatLockedPairs}
          locks={[{ optional: true, pair: ["x", "y"] }]}
          onLockedPairsChange={setRepeatLockedPairs}
          onValueChange={(value) => update((draft) => { draft.repeatX = value.x; draft.repeatY = value.y; }, "skip")}
          value={{ x: engraving.repeatX, y: engraving.repeatY }}
          {...transaction}
        />
        <NumericDragField ariaLabel="Pixel corner radius" fieldLabel="R" label="Pixel corner radius" min={0} max={.5} step={.01} value={engraving.pixelCornerRadius} onValueChange={(value) => update((draft) => { draft.pixelCornerRadius = value; }, "skip")} {...transaction} />
        <NumericDragField ariaLabel="Moisture" fieldLabel="M" label="Moisture" min={0} max={1} step={.05} value={engraving.moistureLevel} onValueChange={(value) => update((draft) => { draft.moistureLevel = value; }, "skip")} {...transaction} />
      </TabsContent>
      <TabsContent className="grid gap-3" value="scene">
        <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>Preview mode</span>
          <Select value={scene.renderMode} onValueChange={(value) => setScene((draft) => { draft.renderMode = value as "geometry" | "heightMap"; })}>
            <SelectTrigger aria-label="Preview mode" className="w-32 bg-background" size="xs"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="geometry">Geometry</SelectItem><SelectItem value="heightMap">Normal Map</SelectItem></SelectContent>
          </Select>
        </label>
        <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>Wireframe</span><Switch aria-label="Wireframe" checked={scene.wireframe} onCheckedChange={(value) => setScene((draft) => { draft.wireframe = value; })} size="sm" /></label>
        <NumericDragField ariaLabel="Cut depth" fieldLabel="D" label="Cut depth" min={.001} max={100} step={.05} value={scene.engravingDepth} onValueChange={(value) => setScene((draft) => { draft.engravingDepth = value; })} {...sceneTransaction} />
        {scene.renderMode === "heightMap" ? <>
          <NumericDragField ariaLabel="Normal strength" fieldLabel="S" label="Normal strength" min={0} max={8} step={.05} value={scene.normalStrength} onValueChange={(value) => setScene((draft) => { draft.normalStrength = value; })} {...sceneTransaction} />
          <NumericDragField ariaLabel="Normal radius" fieldLabel="R" label="Normal radius" min={1} max={16} step={1} value={scene.normalRadius} onValueChange={(value) => setScene((draft) => { draft.normalRadius = Math.round(value); })} {...sceneTransaction} />
          <NumericDragField ariaLabel="AO intensity" fieldLabel="AO" label="AO intensity" min={0} max={4} step={.05} value={scene.aoIntensity} onValueChange={(value) => setScene((draft) => { draft.aoIntensity = value; })} {...sceneTransaction} />
          <NumericDragField ariaLabel="Texture scale" fieldLabel="T" label="Texture scale" min={.25} max={16} step={.25} value={scene.textureScale} onValueChange={(value) => setScene((draft) => { draft.textureScale = value; })} {...sceneTransaction} />
        </> : null}
        <NumericDragField ariaLabel="Slab thickness" fieldLabel="T" label="Slab thickness" min={.01} max={200} step={.05} value={scene.slabThickness} onValueChange={(value) => setScene((draft) => { draft.slabThickness = value; })} {...sceneTransaction} />
        <NumericDragField ariaLabel="Curve tolerance" fieldLabel="T" label="Curve tolerance" min={.005} max={1} step={.005} value={scene.curveTolerance} onValueChange={(value) => setScene((draft) => { draft.curveTolerance = value; })} {...sceneTransaction} />
        <Point3Input
          fields={{ x: { min: -100, max: 100, step: 1 }, y: { min: -100, max: 100, step: 1 }, z: { min: -100, max: 100, step: 1 } }}
          label="Light position"
          layout="inline-stacked"
          onValueChange={(value) => setScene((draft) => { draft.lightPosition.x = value.x; draft.lightPosition.y = value.y; draft.lightPosition.z = value.z; })}
          value={scene.lightPosition}
          {...sceneTransaction}
        />
      </TabsContent>
    </Tabs>
    <Dialog open={previewOpen} onOpenChange={setPreviewOpen}><DialogContent className="w-auto max-w-none p-4 pt-12 sm:max-w-none"><DialogTitle className="sr-only">Engraving preview</DialogTitle><p className="absolute left-4 top-4 text-xs text-muted-foreground">{engraving.name} · {engraving.width} × {engraving.height} · {engraving.levels} levels</p><ImagePreview alt={engraving.name} className="h-[400px] max-h-[70vh] min-h-64 w-[600px]" naturalHeight={engraving.height} naturalWidth={engraving.width} src={src} /></DialogContent></Dialog>
  </Widget>;
}
