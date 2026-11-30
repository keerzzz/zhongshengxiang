import * as TabsPrimitive from "@radix-ui/react-tabs";
import type { ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn.js";

export const Tabs = TabsPrimitive.Root;

export type TabsListProps = ComponentPropsWithRef<typeof TabsPrimitive.List>;

/**
 * Segmented tab list container themed with `--zsx-*` surface and border tokens.
 */
export function TabsList({ className, ref, ...props }: TabsListProps) {
  return (
    <TabsPrimitive.List
      ref={ref}
      className={cn(
        "inline-flex items-center gap-1 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] p-0.5 text-[var(--zsx-text-secondary)]",
        className,
      )}
      {...props}
    />
  );
}

export type TabsTriggerProps = ComponentPropsWithRef<typeof TabsPrimitive.Trigger>;

/**
 * Accessible Radix tab trigger with active surface elevation.
 */
export function TabsTrigger({ className, ref, ...props }: TabsTriggerProps) {
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
        "text-[var(--zsx-text-secondary)] hover:text-[var(--zsx-text-primary)]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]",
        "disabled:pointer-events-none disabled:opacity-45",
        "data-[state=active]:bg-[var(--zsx-bg-elevated)] data-[state=active]:text-[var(--zsx-text-primary)] data-[state=active]:shadow-sm",
        className,
      )}
      {...props}
    />
  );
}

export type TabsContentProps = ComponentPropsWithRef<typeof TabsPrimitive.Content>;

/**
 * Radix tab panel container with focus-visible ring.
 */
export function TabsContent({ className, ref, ...props }: TabsContentProps) {
  return (
    <TabsPrimitive.Content
      ref={ref}
      className={cn(
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]",
        className,
      )}
      {...props}
    />
  );
}
