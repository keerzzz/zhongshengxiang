import { ChevronRight } from "lucide-react";
import type { ComponentPropsWithRef } from "react";
import { cn } from "../../utils/cn.js";

export type BreadcrumbProps = ComponentPropsWithRef<"nav">;

/**
 * Accessible breadcrumb navigation landmark.
 */
export function Breadcrumb({ ref, ...props }: BreadcrumbProps) {
  return <nav ref={ref} aria-label="breadcrumb" {...props} />;
}

export type BreadcrumbListProps = ComponentPropsWithRef<"ol">;

/**
 * Ordered list container for breadcrumb items.
 */
export function BreadcrumbList({ className, ref, ...props }: BreadcrumbListProps) {
  return (
    <ol
      ref={ref}
      className={cn(
        "flex flex-wrap items-center gap-1 text-xs text-[var(--zsx-text-secondary)]",
        className,
      )}
      {...props}
    />
  );
}

export type BreadcrumbItemProps = ComponentPropsWithRef<"li">;

/**
 * Individual breadcrumb item wrapper.
 */
export function BreadcrumbItem({ className, ref, ...props }: BreadcrumbItemProps) {
  return <li ref={ref} className={cn("inline-flex items-center gap-1", className)} {...props} />;
}

export type BreadcrumbLinkProps = ComponentPropsWithRef<"button">;

/**
 * Interactive breadcrumb button styled with `--zsx-*` hover and focus tokens.
 */
export function BreadcrumbLink({
  className,
  type = "button",
  ref,
  ...props
}: BreadcrumbLinkProps) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "rounded px-1 py-0.5 text-xs transition-colors hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]",
        className,
      )}
      {...props}
    />
  );
}

export type BreadcrumbPageProps = ComponentPropsWithRef<"span">;

/**
 * Current-page indicator within a breadcrumb trail.
 */
export function BreadcrumbPage({ className, ref, ...props }: BreadcrumbPageProps) {
  return (
    <span
      ref={ref}
      aria-current="page"
      className={cn("font-semibold text-[var(--zsx-text-primary)]", className)}
      {...props}
    />
  );
}

export type BreadcrumbSeparatorProps = ComponentPropsWithRef<"li">;

/**
 * Decorative separator between breadcrumb items.
 */
export function BreadcrumbSeparator({
  children,
  className,
  ref,
  ...props
}: BreadcrumbSeparatorProps) {
  return (
    <li
      ref={ref}
      role="presentation"
      aria-hidden="true"
      className={cn("inline-flex items-center text-[var(--zsx-text-muted)]", className)}
      {...props}
    >
      {children ?? <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
    </li>
  );
}
