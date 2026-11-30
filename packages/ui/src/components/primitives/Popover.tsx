import * as PopoverPrimitive from "@radix-ui/react-popover";
import type { ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn.js";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;

export type PopoverContentProps = ComponentPropsWithRef<typeof PopoverPrimitive.Content>;

/**
 * Portal-safe Radix Popover content themed with `--zsx-bg-elevated` and `--zsx-border-strong`.
 */
export function PopoverContent({
  className,
  align = "start",
  sideOffset = 6,
  ref,
  ...props
}: PopoverContentProps) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        ref={ref}
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 rounded-lg border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-elevated)] p-2 text-[var(--zsx-text-primary)] shadow-xl outline-none",
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}
