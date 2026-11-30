import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import type { ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn.js";

export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export type TooltipContentProps = ComponentPropsWithRef<typeof TooltipPrimitive.Content>;

/**
 * Portal-safe Radix Tooltip content styled with `--zsx-bg-elevated` and `--zsx-border-strong`.
 */
export function TooltipContent({
  className,
  sideOffset = 6,
  ref,
  ...props
}: TooltipContentProps) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        ref={ref}
        sideOffset={sideOffset}
        className={cn(
          "z-50 max-w-xs rounded-md border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--zsx-text-primary)] shadow-lg",
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}
