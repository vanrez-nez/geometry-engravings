import * as React from "react";
import { Slider as Primitive } from "radix-ui";
import { cn } from "@/lib/utils";

function Slider({ className, value, defaultValue, min = 0, max = 100, ...props }: React.ComponentProps<typeof Primitive.Root>) {
  const values = React.useMemo(() => Array.isArray(value) ? value : Array.isArray(defaultValue) ? defaultValue : [min], [defaultValue, min, value]);
  return <Primitive.Root className={cn("relative flex w-full touch-none items-center select-none data-[disabled]:opacity-50", className)} value={value} defaultValue={defaultValue} min={min} max={max} {...props}><Primitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-primary/20"><Primitive.Range className="absolute h-full bg-primary" /></Primitive.Track>{values.map((_, index) => <Primitive.Thumb key={index} className="block size-4 shrink-0 rounded-full border border-primary bg-background shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />)}</Primitive.Root>;
}
export { Slider };
