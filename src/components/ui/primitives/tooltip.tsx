import * as React from "react";
import { Tooltip as Primitive } from "radix-ui";
import { cn } from "@/lib/utils";

function TooltipProvider({ delayDuration = 0, ...props }: React.ComponentProps<typeof Primitive.Provider>) { return <Primitive.Provider delayDuration={delayDuration} {...props} />; }
function Tooltip(props: React.ComponentProps<typeof Primitive.Root>) { return <TooltipProvider><Primitive.Root {...props} /></TooltipProvider>; }
const TooltipTrigger = Primitive.Trigger;
function TooltipContent({ className, sideOffset = 4, ...props }: React.ComponentProps<typeof Primitive.Content>) { return <Primitive.Portal><Primitive.Content sideOffset={sideOffset} className={cn("z-50 rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground shadow-md", className)} {...props} /></Primitive.Portal>; }
export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
