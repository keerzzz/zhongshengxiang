import * as SwitchPrimitive from "@radix-ui/react-switch";
import type { ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn.js";

export type SwitchProps = ComponentPropsWithRef<typeof SwitchPrimitive.Root>;

/**
 * Accessible toggle switch built on `@radix-ui/react-switch` with `--zsx-accent` / `--zsx-bg-muted` track.
 */
export function Switch({ className, ref, ...props }: SwitchProps) {
  return (
    <SwitchPrimitive.Root
      ref={ref}
      className={cn(
        "peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-[var(--zsx-border-subtle)] p-0.5 transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-focus-ring)]",
        "disabled:cursor-not-allowed disabled:opacity-45",
        "data-[state=checked]:border-[var(--zsx-accent)] data-[state=checked]:bg-[var(--zsx-accent)]",
        "data-[state=unchecked]:bg-[var(--zsx-bg-muted)]",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "pointer-events-none block h-3.5 w-3.5 rounded-full bg-[var(--zsx-accent-fg)] shadow-sm motion-safe:transition-transform",
          "data-[state=checked]:translate-x-4 data-[state=unchecked]:translate-x-0",
        )}
      />
    </SwitchPrimitive.Root>
  );
}
