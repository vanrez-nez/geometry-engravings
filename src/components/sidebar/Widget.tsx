import { type ComponentPropsWithoutRef, type ReactNode, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/primitives/button";
import { cn } from "@/lib/utils";

type WidgetProps = Omit<ComponentPropsWithoutRef<"section">, "title"> & {
  contentClassName?: string;
  defaultCollapsed?: boolean;
  title: ReactNode;
};

export function Widget({ children, className, contentClassName, defaultCollapsed = false, title, ...props }: WidgetProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  return <section className={cn("widget-panel flex min-h-0 w-full flex-col overflow-hidden rounded-md border bg-card text-xs text-card-foreground", className)} {...props}>
    <header className={cn("flex h-9 shrink-0 items-center gap-2 px-3", !collapsed && "border-b")}>
      <Button aria-label={collapsed ? "Expand widget" : "Collapse widget"} onClick={() => setCollapsed(!collapsed)} size="icon-xs" type="button" variant="ghost">{collapsed ? <ChevronRight /> : <ChevronDown />}</Button>
      <button aria-expanded={!collapsed} className="min-w-0 flex-1 truncate text-left text-xs font-medium outline-none" onClick={() => setCollapsed(!collapsed)} type="button">{title}</button>
    </header>
    <div className={cn("grid min-h-0 transition-[grid-template-rows] duration-200", collapsed ? "grid-rows-[0fr]" : "grid-rows-[1fr]")}><div className="min-h-0 overflow-y-auto overflow-x-hidden"><div className={cn("min-h-16 p-3", contentClassName)}>{children}</div></div></div>
  </section>;
}
