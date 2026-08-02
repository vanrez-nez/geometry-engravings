import * as React from "react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { Select as Primitive } from "radix-ui";
import { cn } from "@/lib/utils";

const Select = Primitive.Root;
const SelectValue = Primitive.Value;
function SelectTrigger({ className, size = "default", children, ...props }: React.ComponentProps<typeof Primitive.Trigger> & { size?: "xs" | "default" }) { return <Primitive.Trigger data-size={size} className={cn("flex w-fit items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[size=default]:h-9 data-[size=xs]:h-7 dark:bg-input/30", className)} {...props}>{children}<Primitive.Icon asChild><ChevronDownIcon className="size-4 opacity-50" /></Primitive.Icon></Primitive.Trigger>; }
function SelectContent({ className, children, ...props }: React.ComponentProps<typeof Primitive.Content>) { return <Primitive.Portal><Primitive.Content className={cn("z-50 max-h-80 min-w-32 overflow-y-auto rounded-md border bg-popover text-popover-foreground shadow-md", className)} {...props}><Primitive.Viewport className="p-1">{children}</Primitive.Viewport></Primitive.Content></Primitive.Portal>; }
function SelectItem({ className, children, ...props }: React.ComponentProps<typeof Primitive.Item>) { return <Primitive.Item className={cn("relative flex cursor-default items-center rounded-sm py-1.5 pl-2 pr-8 text-sm outline-none focus:bg-accent focus:text-accent-foreground", className)} {...props}><span className="absolute right-2"><Primitive.ItemIndicator><CheckIcon className="size-4" /></Primitive.ItemIndicator></span><Primitive.ItemText>{children}</Primitive.ItemText></Primitive.Item>; }
export { Select, SelectContent, SelectItem, SelectTrigger, SelectValue };
