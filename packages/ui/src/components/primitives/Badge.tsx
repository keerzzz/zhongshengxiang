import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn.js";

export const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none transition-colors",
  {
    variants: {
      variant: {
        default:
          "border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-primary)]",
        muted:
          "border-transparent bg-[var(--zsx-bg-muted)] text-[var(--zsx-text-secondary)]",
        accent:
          "border-[color-mix(in_srgb,var(--zsx-accent)_40%,transparent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-accent)]",
        outline:
          "border-[var(--zsx-border-subtle)] bg-transparent text-[var(--zsx-text-secondary)]",
        success:
          "border-[color-mix(in_srgb,var(--zsx-support-native)_40%,transparent)] bg-[color-mix(in_srgb,var(--zsx-support-native)_12%,transparent)] text-[var(--zsx-support-native)]",
        warning:
          "border-[color-mix(in_srgb,var(--zsx-warning)_40%,transparent)] bg-[var(--zsx-warning-soft)] text-[var(--zsx-warning)]",
        danger:
          "border-[color-mix(in_srgb,var(--zsx-blocked)_40%,transparent)] bg-[var(--zsx-blocked-soft)] text-[var(--zsx-blocked)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends ComponentPropsWithRef<"span">,
    VariantProps<typeof badgeVariants> {}

/**
 * Compact status badge primitive using `--zsx-*` semantic color tokens.
 */
export function Badge({ className, variant, ref, ...props }: BadgeProps) {
  return <span ref={ref} className={cn(badgeVariants({ variant }), className)} {...props} />;
}
