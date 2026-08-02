import { GripVerticalIcon } from "lucide-react";
import * as Primitive from "react-resizable-panels";
import { cn } from "@/lib/utils";

function ResizablePanelGroup({ className, ...props }: Primitive.GroupProps) { return <Primitive.Group className={cn("flex h-full w-full aria-[orientation=vertical]:flex-col", className)} {...props} />; }
function ResizablePanel(props: Primitive.PanelProps) { return <Primitive.Panel {...props} />; }
function ResizableHandle({ withHandle, className, ...props }: Primitive.SeparatorProps & { withHandle?: boolean }) { return <Primitive.Separator className={cn("relative flex w-px items-center justify-center bg-border after:absolute after:inset-y-0 after:left-1/2 after:w-1 after:-translate-x-1/2 focus-visible:ring-1 focus-visible:ring-ring", className)} {...props}>{withHandle ? <div className="z-10 flex h-4 w-3 items-center justify-center rounded-xs border bg-border"><GripVerticalIcon className="size-2.5" /></div> : null}</Primitive.Separator>; }
export { ResizableHandle, ResizablePanel, ResizablePanelGroup };
