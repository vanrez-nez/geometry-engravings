import * as React from "react";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { Menubar as Primitive } from "radix-ui";
import { cn } from "@/lib/utils";

function Menubar({ className, ...props }: React.ComponentProps<typeof Primitive.Root>) { return <Primitive.Root className={cn("flex h-9 items-center gap-1 rounded-md border bg-background p-1 shadow-xs", className)} {...props} />; }
const MenubarMenu = Primitive.Menu;
function MenubarTrigger({ className, ...props }: React.ComponentProps<typeof Primitive.Trigger>) { return <Primitive.Trigger className={cn("flex cursor-default select-none items-center rounded-sm px-2 py-1 text-sm font-medium outline-none focus:bg-accent focus:text-accent-foreground data-[state=open]:bg-accent data-[state=open]:text-accent-foreground", className)} {...props} />; }
function MenubarContent({ className, align = "start", sideOffset = 6, ...props }: React.ComponentProps<typeof Primitive.Content>) { return <Primitive.Portal><Primitive.Content align={align} sideOffset={sideOffset} className={cn("z-50 min-w-40 rounded-md border bg-popover p-1 text-popover-foreground shadow-md", className)} {...props} /></Primitive.Portal>; }
function MenubarItem({ className, variant = "default", ...props }: React.ComponentProps<typeof Primitive.Item> & { variant?: "default" | "destructive" }) { return <Primitive.Item data-variant={variant} className={cn("relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none focus:bg-accent focus:text-accent-foreground data-[disabled]:opacity-50 data-[variant=destructive]:text-destructive", className)} {...props} />; }
function MenubarCheckboxItem({ className, children, checked, ...props }: React.ComponentProps<typeof Primitive.CheckboxItem>) { return <Primitive.CheckboxItem checked={checked} className={cn("relative flex cursor-default items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-none focus:bg-accent focus:text-accent-foreground", className)} {...props}><span className="absolute left-2"><Primitive.ItemIndicator><CheckIcon className="size-4" /></Primitive.ItemIndicator></span>{children}</Primitive.CheckboxItem>; }
function MenubarSeparator({ className, ...props }: React.ComponentProps<typeof Primitive.Separator>) { return <Primitive.Separator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />; }
const MenubarSub = Primitive.Sub;
function MenubarSubTrigger({ className, children, ...props }: React.ComponentProps<typeof Primitive.SubTrigger>) { return <Primitive.SubTrigger className={cn("flex cursor-default items-center rounded-sm px-2 py-1.5 text-sm outline-none focus:bg-accent", className)} {...props}>{children}<ChevronRightIcon className="ml-auto size-4" /></Primitive.SubTrigger>; }
function MenubarSubContent({ className, ...props }: React.ComponentProps<typeof Primitive.SubContent>) { return <Primitive.SubContent className={cn("z-50 min-w-36 rounded-md border bg-popover p-1 text-popover-foreground shadow-md", className)} {...props} />; }
export { Menubar, MenubarCheckboxItem, MenubarContent, MenubarItem, MenubarMenu, MenubarSeparator, MenubarSub, MenubarSubContent, MenubarSubTrigger, MenubarTrigger };
