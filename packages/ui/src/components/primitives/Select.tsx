import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import type { ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn.js";
import { useNativeDialogPortalContainer } from "../NativeDialog.js";

export const Select = SelectPrimitive.Root;
export const SelectGroup = SelectPrimitive.Group;
export const SelectValue = SelectPrimitive.Value;

export type SelectTriggerProps = ComponentPropsWithRef<typeof SelectPrimitive.Trigger>;

/**
 * Radix Select trigger themed with `--zsx-*` tokens and forwarding standard/data/aria attributes.
 */
export function SelectTrigger({ className, children, ref, ...props }: SelectTriggerProps) {
  return (
    <SelectPrimitive.Trigger
      ref={ref}
      className={cn(
        "inline-flex h-8 w-full items-center justify-between gap-2 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2.5 py-1 text-xs text-[var(--zsx-text-primary)] transition-colors",
        "hover:border-[var(--zsx-border-strong)]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]",
        "disabled:cursor-not-allowed disabled:bg-[var(--zsx-bg-muted)] disabled:text-[var(--zsx-text-muted)] disabled:opacity-60",
        "[&>span]:truncate",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)]" aria-hidden="true" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export interface SelectContentProps extends ComponentPropsWithRef<typeof SelectPrimitive.Content> {
  /**
   * Optional Portal mount target. When omitted inside a `NativeDialog`,
   * automatically mounts inside the modal `<dialog>` so options stay interactive in the Top Layer.
   */
  readonly container?: HTMLElement | null | undefined;
}

/**
 * Portal-safe Radix Select dropdown content themed with `--zsx-bg-elevated` and `--zsx-border-strong`.
 */
export function SelectContent({
  className,
  children,
  position = "popper",
  sideOffset = 4,
  container,
  ref,
  ...props
}: SelectContentProps) {
  const dialogContainer = useNativeDialogPortalContainer();
  const portalContainer = container !== undefined ? container : dialogContainer;

  return (
    <SelectPrimitive.Portal {...(portalContainer ? { container: portalContainer } : {})}>
      <SelectPrimitive.Content
        ref={ref}
        position={position}
        sideOffset={sideOffset}
        className={cn(
          "z-50 max-h-64 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-primary)] shadow-xl",
          className,
        )}
        {...props}
      >
        <SelectPrimitive.Viewport className="zsx-scroll max-h-64 p-1">
          {children}
        </SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export type SelectItemProps = ComponentPropsWithRef<typeof SelectPrimitive.Item>;

/**
 * Radix Select item with active indicator check icon.
 */
export function SelectItem({ className, children, ref, ...props }: SelectItemProps) {
  return (
    <SelectPrimitive.Item
      ref={ref}
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center rounded py-1.5 pl-7 pr-2 text-xs text-[var(--zsx-text-primary)] outline-none transition-colors",
        "data-[highlighted]:bg-[var(--zsx-bg-muted)] data-[state=checked]:font-medium data-[state=checked]:text-[var(--zsx-accent)]",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        className,
      )}
      {...props}
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check className="h-3.5 w-3.5 text-[var(--zsx-accent)]" strokeWidth={2.2} aria-hidden="true" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}
