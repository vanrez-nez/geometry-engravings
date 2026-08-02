import type { ComponentPropsWithoutRef } from "react";
import { cn } from "@/lib/utils";

type Placement = "top-left" | "top-right" | "bottom-left" | "bottom-center";
const placements: Record<Placement, string> = {
  "top-left": "left-3 top-3",
  "top-right": "right-3 top-3",
  "bottom-left": "bottom-3 left-3",
  "bottom-center": "bottom-3 left-1/2 -translate-x-1/2",
};

export function FloatingActionPanel({ className, placement = "top-left", orientation = "horizontal", ...props }: ComponentPropsWithoutRef<"div"> & { placement?: Placement; orientation?: "horizontal" | "vertical" }) {
  return <div role="toolbar" className={cn("absolute z-10 flex gap-1 rounded-md border bg-card p-1 text-xs shadow-sm", placements[placement], orientation === "vertical" ? "flex-col" : "flex-row", className)} {...props} />;
}
