import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn.js";

export const buttonVariants = cva(
  [
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-medium transition-colors",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-focus-ring)]",
    "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
    "aria-disabled:pointer-events-none aria-disabled:cursor-not-allowed aria-disabled:opacity-45",
  ].join(" "),
  {
    variants: {
      variant: {
        default:
          "border-[var(--zsx-accent)] bg-[var(--zsx-accent)] text-[var(--zsx-accent-fg)] hover:border-[var(--zsx-accent-hover)] hover:bg-[var(--zsx-accent-hover)]",
        secondary:
          "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] text-[var(--zsx-text-primary)] hover:border-[var(--zsx-border-strong)] hover:bg-[var(--zsx-bg-elevated)]",
        outline:
          "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] hover:border-[var(--zsx-border-strong)] hover:bg-[var(--zsx-bg-muted)]",
        ghost:
          "border-transparent bg-transparent text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]",
        danger:
          "border-[color-mix(in_srgb,var(--zsx-blocked)_45%,transparent)] bg-[var(--zsx-blocked-soft)] text-[var(--zsx-blocked)] hover:border-[var(--zsx-blocked)]",
      },
      size: {
        xs: "h-6 px-2 text-[11px] leading-none",
        sm: "h-7 px-2.5 text-xs",
        md: "h-8 px-3 text-xs",
        icon: "h-7 w-7 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "md",
    },
  },
);

export interface ButtonProps
  extends ComponentPropsWithRef<"button">,
    VariantProps<typeof buttonVariants> {
  readonly asChild?: boolean | undefined;
}

/**
 * Accessible button primitive styled exclusively with `--zsx-*` semantic tokens.
 */
export function Button({
  className,
  variant,
  size,
  asChild = false,
  type,
  onClick,
  onKeyDown,
  ref,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  const isAriaDisabled =
    props["aria-disabled"] === true || props["aria-disabled"] === "true";

  const handleClick: ComponentPropsWithRef<"button">["onClick"] = (event) => {
    if (isAriaDisabled || props.disabled) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    onClick?.(event);
  };

  const handleKeyDown: ComponentPropsWithRef<"button">["onKeyDown"] = (event) => {
    if (isAriaDisabled && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    onKeyDown?.(event);
  };

  return (
    <Comp
      ref={ref}
      type={asChild ? type : (type ?? "button")}
      className={cn(buttonVariants({ variant, size }), className)}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      {...props}
    />
  );
}
