import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/primitives/button";
import { cn } from "@/lib/utils";

export function ImagePreview({ alt, className, naturalHeight, naturalWidth, src }: { alt: string; className?: string; naturalHeight: number; naturalWidth: number; src: string }) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: number; startX: number; startY: number; x: number; y: number } | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const observer = new ResizeObserver(([entry]) => entry && setViewport({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(surface);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { setZoom(1); setPan({ x: 0, y: 0 }); }, [src]);
  const fit = viewport.width && viewport.height ? Math.min(viewport.width / naturalWidth, viewport.height / naturalHeight) : 1;
  const width = naturalWidth * fit * zoom;
  const height = naturalHeight * fit * zoom;
  const clampPan = (next: { x: number; y: number }) => {
    const maxX = Math.max(0, (width - viewport.width) / 2);
    const maxY = Math.max(0, (height - viewport.height) / 2);
    return { x: Math.max(-maxX, Math.min(maxX, next.x)), y: Math.max(-maxY, Math.min(maxY, next.y)) };
  };
  useEffect(() => { setPan((current) => clampPan(current)); }, [height, viewport.height, viewport.width, width]);
  return <div ref={surfaceRef} className={cn("transparent-checker relative flex touch-none items-center justify-center overflow-hidden rounded-md border", className)}
    onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); dragRef.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, ...pan }; }}
    onPointerMove={(event) => { const drag = dragRef.current; if (drag?.id === event.pointerId) setPan(clampPan({ x: drag.x + event.clientX - drag.startX, y: drag.y + event.clientY - drag.startY })); }}
    onPointerUp={() => { dragRef.current = null; }}>
    <div className="absolute right-2 top-2 z-10 flex gap-1" onPointerDown={(event) => event.stopPropagation()}>
      <Button aria-label="Zoom out" disabled={zoom <= .5} onClick={() => setZoom((value) => Math.max(.5, value - .25))} size="icon-sm" variant="secondary"><ZoomOut /></Button>
      <Button aria-label="Zoom in" disabled={zoom >= 4} onClick={() => setZoom((value) => Math.min(4, value + .25))} size="icon-sm" variant="secondary"><ZoomIn /></Button>
    </div>
    <img alt={alt} className="pointer-events-none absolute left-1/2 top-1/2 max-h-none max-w-none select-none" src={src} style={{ width, height, transform: `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px)` }} />
  </div>;
}
