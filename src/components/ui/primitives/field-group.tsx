import { type ComponentPropsWithoutRef, type ReactNode, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export function FieldGroup({ children, className, contentClassName, label, collapsible = false }: Omit<ComponentPropsWithoutRef<"div">, "children"> & { children: ReactNode; contentClassName?: string; label: ReactNode; collapsible?: boolean }) {
  const [collapsed, setCollapsed] = useState(false);
  return <div className={cn("flex min-w-0 flex-col gap-2", className)}>{collapsible ? <button aria-expanded={!collapsed} className="flex items-center gap-2 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" onClick={() => setCollapsed(!collapsed)} type="button"><span className="flex size-6 items-center justify-center">{collapsed ? <ChevronRight className="size-3" /> : <ChevronDown className="size-3" />}</span><span className="text-xs font-medium">{label}</span></button> : <div className="text-xs font-medium">{label}</div>}<div className={cn("grid transition-[grid-template-rows] duration-200", collapsed ? "grid-rows-[0fr]" : "grid-rows-[1fr]")}><div className="min-h-0 overflow-hidden"><div className={cn(collapsible && "pl-8 pb-2", contentClassName)}>{children}</div></div></div></div>;
}
