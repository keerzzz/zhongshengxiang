import type { ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn.js";

export type InputProps = ComponentPropsWithRef<"input">;

/**
 * Text input primitive with unified `--zsx-*` surface, border, focus, and disabled styles.
 */
export function Input({ className, type = "text", ref, ...props }: InputProps) {
  return (
    <input
      ref={ref}
      type={type}
      className={cn(
        "flex h-8 w-full rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2.5 py-1 text-xs text-[var(--zsx-text-primary)] transition-colors",
        "placeholder:text-[var(--zsx-text-muted)]",
        "hover:border-[var(--zsx-border-strong)]",
        "focus-visible:border-[var(--zsx-accent)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--zsx-accent-soft)]",
        "disabled:cursor-not-allowed disabled:bg-[var(--zsx-bg-muted)] disabled:text-[var(--zsx-text-muted)] disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}
