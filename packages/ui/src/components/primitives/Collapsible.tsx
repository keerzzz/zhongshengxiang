import * as CollapsiblePrimitive from "@radix-ui/react-collapsible";
import type { ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn.js";

export type CollapsibleProps = ComponentPropsWithRef<typeof CollapsiblePrimitive.Root>;

export const Collapsible = CollapsiblePrimitive.Root;

export type CollapsibleTriggerProps = ComponentPropsWithRef<
  typeof CollapsiblePrimitive.CollapsibleTrigger
>;

/**
 * Accessible Radix Collapsible trigger themed with `--zsx-accent` focus ring.
 */
export function CollapsibleTrigger({ className, ref, ...props }: CollapsibleTriggerProps) {
  return (
    <CollapsiblePrimitive.CollapsibleTrigger
      ref={ref}
      className={cn(
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]",
        className,
      )}
      {...props}
    />
  );
}

export type CollapsibleContentProps = ComponentPropsWithRef<
  typeof CollapsiblePrimitive.CollapsibleContent
>;

/**
 * Radix Collapsible content panel container.
 */
export function CollapsibleContent({ className, ref, ...props }: CollapsibleContentProps) {
  return (
    <CollapsiblePrimitive.CollapsibleContent
      ref={ref}
      className={cn("overflow-hidden", className)}
      {...props}
    />
  );
}
