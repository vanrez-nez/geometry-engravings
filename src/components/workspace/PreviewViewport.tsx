import { useEffect, useRef } from "react";
import { Scan } from "lucide-react";
import { Button } from "@/components/ui/primitives/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/primitives/tooltip";
import { activeEngraving } from "@/model/document";
import { EngravingPreview } from "@/scene/main";
import { useWorkspaceStore } from "@/store/app";
import { FloatingActionPanel } from "./FloatingActionPanel";

export function PreviewViewport() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statsRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<EngravingPreview | null>(null);
  const engraving = useWorkspaceStore((state) => activeEngraving(state.document));
  const engravingIndex = useWorkspaceStore((state) => state.document.activeEngravingIndex);
  useEffect(() => {
    if (!canvasRef.current || !statsRef.current) return;
    const canvas = canvasRef.current;
    const stats = statsRef.current;
    let preview: EngravingPreview | null = null;
    let disposeBridge: (() => void) | undefined;
    let disposed = false;
    // Strict Mode runs an immediate setup/cleanup/setup cycle in development. Delay GPU
    // construction so its throwaway first pass cannot initialize a second device on this canvas.
    const startFrame = window.requestAnimationFrame(() => {
      if (disposed) return;
      preview = new EngravingPreview(canvas, stats);
      previewRef.current = preview;
      const document = useWorkspaceStore.getState().document;
      preview.setDocument(activeEngraving(document), document.activeEngravingIndex);
      if (import.meta.env.DEV) {
        void import("@/debug/mcp-bridge").then(({ installMcpBridge }) => {
          if (!disposed && preview) disposeBridge = installMcpBridge(preview);
        });
      }
    });
    return () => {
      disposed = true;
      window.cancelAnimationFrame(startFrame);
      disposeBridge?.();
      preview?.dispose();
      if (previewRef.current === preview) previewRef.current = null;
    };
  }, []);
  useEffect(() => previewRef.current?.setDocument(engraving, engravingIndex), [engraving, engravingIndex]);
  return <section aria-label="Three dimensional preview" className="relative h-full min-h-0 overflow-hidden bg-neutral-950"><canvas ref={canvasRef} id="preview-canvas" /><div className="pointer-events-none absolute left-3 top-3 rounded-md border bg-card/80 px-2 py-1 text-xs shadow-sm">{engraving.preview.renderMode === "heightMap" ? "Normal-map preview · Lichen Stone" : "Relief preview"}</div><FloatingActionPanel aria-label="Preview controls" placement="top-right"><Tooltip><TooltipTrigger asChild><Button aria-label="Reset camera and zoom" onClick={() => previewRef.current?.resetCamera()} size="icon-sm" variant="ghost"><Scan /></Button></TooltipTrigger><TooltipContent side="left">Reset camera and zoom</TooltipContent></Tooltip></FloatingActionPanel><div ref={statsRef} className="absolute bottom-3 right-3 rounded-md border bg-card/90 px-2 py-1 text-[11px] text-muted-foreground shadow-sm">Resolving contours…</div></section>;
}
