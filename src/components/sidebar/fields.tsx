import { useEffect, useState } from "react";
import { Checkbox } from "@/components/ui/primitives/checkbox";
import { Input } from "@/components/ui/primitives/input";
import { Slider } from "@/components/ui/primitives/slider";

export function NumberField({ label, value, min, max, step, onChange, onInteractionStart, onInteractionEnd }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void; onInteractionStart?: () => void; onInteractionEnd?: () => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => { const next = Number(draft); if (Number.isFinite(next)) onChange(Math.max(min, Math.min(max, next))); else setDraft(String(value)); onInteractionEnd?.(); };
  return <div className="grid gap-1.5"><div className="flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>{label}</span><Input aria-label={label} className="h-7 w-20 px-2 font-mono text-xs text-foreground" type="number" min={min} max={max} step={step} value={draft} onFocus={(event) => { event.currentTarget.select(); onInteractionStart?.(); }} onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { setDraft(String(value)); event.currentTarget.blur(); } }} /></div><Slider aria-label={`${label} slider`} min={min} max={max} step={step} value={[value]} onPointerDown={onInteractionStart} onPointerUp={onInteractionEnd} onValueChange={(next) => onChange(next[0] ?? value)} /></div>;
}

export function CheckboxField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>{label}</span><Checkbox aria-label={label} checked={checked} onCheckedChange={(value) => onChange(value === true)} /></label>;
}
