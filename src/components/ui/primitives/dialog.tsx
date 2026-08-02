import * as React from "react";
import { XIcon } from "lucide-react";
import { Dialog as Primitive } from "radix-ui";
import { cn } from "@/lib/utils";

const Dialog = Primitive.Root;
const DialogTrigger = Primitive.Trigger;
const DialogClose = Primitive.Close;

function DialogContent({ className, children, showCloseButton = true, ...props }: React.ComponentProps<typeof Primitive.Content> & { showCloseButton?: boolean }) {
  return <Primitive.Portal><Primitive.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=closed]:animate-out" /><Primitive.Content className={cn("fixed left-1/2 top-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border bg-background p-6 shadow-lg outline-none sm:max-w-lg", className)} {...props}>{children}{showCloseButton ? <Primitive.Close className="absolute right-4 top-4 rounded-xs opacity-70 hover:opacity-100"><XIcon className="size-4" /><span className="sr-only">Close</span></Primitive.Close> : null}</Primitive.Content></Primitive.Portal>;
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) { return <div className={cn("flex flex-col gap-2 text-center sm:text-left", className)} {...props} />; }
function DialogFooter({ className, ...props }: React.ComponentProps<"div">) { return <div className={cn("-mx-6 -mb-6 mt-2 flex flex-col-reverse gap-2 border-t bg-muted/40 px-6 py-4 sm:flex-row sm:justify-end", className)} {...props} />; }
function DialogTitle({ className, ...props }: React.ComponentProps<typeof Primitive.Title>) { return <Primitive.Title className={cn("text-lg font-semibold leading-none", className)} {...props} />; }
function DialogDescription({ className, ...props }: React.ComponentProps<typeof Primitive.Description>) { return <Primitive.Description className={cn("text-sm text-muted-foreground", className)} {...props} />; }

export { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger };
