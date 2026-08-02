import { activeEngraving } from "@/model/document";
import { useWorkspaceStore } from "@/store/app";
import { FieldGroup } from "@/components/ui/primitives/field-group";
import { CheckboxField, NumberField } from "./fields";
import { Widget } from "./Widget";

const SCOPE = "preview-properties";

export function PreviewSettingsWidget() {
  const engraving = useWorkspaceStore((state) => activeEngraving(state.document));
  const update = useWorkspaceStore((state) => state.updateActiveEngraving);
  const begin = useWorkspaceStore((state) => state.beginHistoryTransaction);
  const commit = useWorkspaceStore((state) => state.commitHistoryTransaction);
  const transaction = { onInteractionStart: () => begin(SCOPE), onInteractionEnd: () => commit(SCOPE) };
  const set = (mutator: (preview: typeof engraving.preview) => void) => update((draft) => mutator(draft.preview), "skip");
  return <Widget title="Preview" contentClassName="grid gap-3">
    <div className="grid grid-cols-2 gap-3"><NumberField label="Repeat X" min={1} max={8} step={1} value={engraving.preview.repeatX} onChange={(value) => set((preview) => { preview.repeatX = value; })} {...transaction} /><NumberField label="Repeat Y" min={1} max={8} step={1} value={engraving.preview.repeatY} onChange={(value) => set((preview) => { preview.repeatY = value; })} {...transaction} /></div>
    <NumberField label="Cut depth" min={.001} max={100} step={.05} value={engraving.preview.engravingDepth} onChange={(value) => set((preview) => { preview.engravingDepth = value; })} {...transaction} />
    <NumberField label="Slab thickness" min={.01} max={200} step={.05} value={engraving.preview.slabThickness} onChange={(value) => set((preview) => { preview.slabThickness = value; })} {...transaction} />
    <NumberField label="Curve tolerance" min={.005} max={1} step={.005} value={engraving.preview.curveTolerance} onChange={(value) => set((preview) => { preview.curveTolerance = value; })} {...transaction} />
    <CheckboxField label="Wireframe" checked={engraving.preview.wireframe} onChange={(checked) => update((draft) => { draft.preview.wireframe = checked; })} />
    <FieldGroup collapsible label="Light position" className="border-t pt-2" contentClassName="grid gap-3">
      <NumberField label="X" min={-100} max={100} step={1} value={engraving.preview.lightPosition.x} onChange={(value) => set((preview) => { preview.lightPosition.x = value; })} {...transaction} />
      <NumberField label="Y" min={-100} max={100} step={1} value={engraving.preview.lightPosition.y} onChange={(value) => set((preview) => { preview.lightPosition.y = value; })} {...transaction} />
      <NumberField label="Z" min={-100} max={100} step={1} value={engraving.preview.lightPosition.z} onChange={(value) => set((preview) => { preview.lightPosition.z = value; })} {...transaction} />
    </FieldGroup>
  </Widget>;
}
