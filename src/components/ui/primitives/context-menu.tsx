import * as React from "react";
import { ContextMenu as Primitive } from "radix-ui";
import { cn } from "@/lib/utils";

const ContextMenu = Primitive.Root;
const ContextMenuTrigger = Primitive.Trigger;
function ContextMenuContent({ className, ...props }: React.ComponentProps<typeof Primitive.Content>) { return <Primitive.Portal><Primitive.Content className={cn("z-50 min-w-32 rounded-md border bg-popover p-1 text-popover-foreground shadow-md", className)} {...props} /></Primitive.Portal>; }
function ContextMenuItem({ className, variant = "default", ...props }: React.ComponentProps<typeof Primitive.Item> & { variant?: "default" | "destructive" }) { return <Primitive.Item data-variant={variant} className={cn("flex cursor-default items-center rounded-sm px-2 py-1.5 text-sm outline-none focus:bg-accent focus:text-accent-foreground data-[disabled]:opacity-50 data-[variant=destructive]:text-destructive", className)} {...props} />; }
function ContextMenuSeparator({ className, ...props }: React.ComponentProps<typeof Primitive.Separator>) { return <Primitive.Separator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />; }
export { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger };
