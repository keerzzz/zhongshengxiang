import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils/cn.js";

export interface AppShellProps {
  readonly topBar?: ReactNode | undefined;
  readonly activityRail?: ReactNode | undefined;
  readonly leftFilter?: ReactNode | undefined;
  readonly rightInspector?: ReactNode | undefined;
  readonly bottomBar?: ReactNode | undefined;
  readonly children: ReactNode;
  readonly leftDrawerOpen?: boolean | undefined;
  readonly onLeftDrawerClose?: (() => void) | undefined;
  readonly rightDrawerOpen?: boolean | undefined;
  readonly onRightDrawerClose?: (() => void) | undefined;
  readonly leftDrawerLabel?: string | undefined;
  readonly rightDrawerLabel?: string | undefined;
  readonly locale?: "zh-CN" | "en-US" | undefined;
  readonly fullHeight?: boolean | undefined;
  readonly className?: string | undefined;
}

/**
 * Five-slot adaptive workbench layout shell shared across Web, Desktop, and Mobile shells.
 * Collapses left filter & right inspector into slide-over drawers below `xl` (`1280px`).
 */
export function AppShell({
  topBar,
  activityRail,
  leftFilter,
  rightInspector,
  bottomBar,
  children,
  leftDrawerOpen = false,
  onLeftDrawerClose,
  rightDrawerOpen = false,
  onRightDrawerClose,
  leftDrawerLabel,
  rightDrawerLabel,
  locale = "en-US",
  fullHeight = false,
  className,
}: AppShellProps) {
  const isZh = locale === "zh-CN";
  const resolvedLeftLabel = leftDrawerLabel ?? (isZh ? "筛选" : "Filters");
  const resolvedRightLabel = rightDrawerLabel ?? (isZh ? "检查器" : "Inspector");
  const activityAriaLabel = isZh ? "工作区导航" : "Workspace activity";
  const closeAriaLabel = isZh ? "关闭抽屉" : "Close";

  const [isBelowXl, setIsBelowXl] = useState<boolean>(() => {
    if (typeof window === "undefined") {
      return false;
    }
    return window.matchMedia?.("(width < 80rem)").matches ?? false;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }
    const mql = window.matchMedia("(width < 80rem)");
    const sync = () => setIsBelowXl(mql.matches);
    sync();
    mql.addEventListener("change", sync);
    return () => mql.removeEventListener("change", sync);
  }, []);

  const activeDrawer =
    isBelowXl && rightDrawerOpen && rightInspector
      ? "right"
      : isBelowXl && leftDrawerOpen && leftFilter
        ? "left"
        : null;
  const closeDrawer = activeDrawer === "right" ? onRightDrawerClose : onLeftDrawerClose;
  const closeButton = useRef<HTMLButtonElement>(null);
  const header = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const fallback = useRef<HTMLElement | null>(null);

  // Discard requests for panels that disappeared on navigation or became desktop columns.
  useEffect(() => {
    if (leftDrawerOpen && activeDrawer !== "left") onLeftDrawerClose?.();
    if (rightDrawerOpen && activeDrawer !== "right") onRightDrawerClose?.();
  }, [activeDrawer, leftDrawerOpen, rightDrawerOpen, onLeftDrawerClose, onRightDrawerClose]);

  useLayoutEffect(() => {
    if (activeDrawer) {
      if (!opener.current) {
        opener.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        // The selection dock can disappear when the last item is removed in the inspector.
        fallback.current =
          header.current?.querySelector<HTMLElement>('[aria-expanded="true"]') ?? null;
        closeButton.current?.focus();
      } else if (
        document.activeElement === document.body &&
        !document.querySelector("dialog[open]")
      ) {
        // Clearing a selection or dismissing a command can remove the focused control.
        closeButton.current?.focus();
      }
    } else if (opener.current) {
      (opener.current.isConnected ? opener.current : fallback.current)?.focus();
      opener.current = null;
      fallback.current = null;
    }
  });

  useEffect(() => {
    if (!activeDrawer) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      // Native modals and portalled controls dismiss their own top layer first.
      if (event.key !== "Escape" && event.key !== "Tab") return;
      if (event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeDrawer?.();
      } else {
        const panel = closeButton.current?.closest("aside");
        if (!panel || !panel.contains(document.activeElement)) return;
        const stops = Array.from(
          panel.querySelectorAll<HTMLElement>(
            "button, input, select, textarea, a[href], [tabindex]",
          ),
        ).filter(
          (el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length,
        );
        const first = stops[0];
        const last = stops.at(-1);
        if (first && last && document.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeDrawer, closeDrawer]);

  // Keep one panel per slot so form labels always target the visible control.
  const renderPanel = (side: "left" | "right", label: string, content: ReactNode) => {
    const open = activeDrawer === side;
    // A modal in a CSS-hidden panel would still block pointer and keyboard interaction.
    if (!content || (isBelowXl && !open)) return null;
    return (
      <aside
        role={open ? "dialog" : undefined}
        aria-modal={open || undefined}
        aria-label={label}
        className={cn(
          "zsx-scroll shrink-0 overflow-y-auto bg-[var(--zsx-bg-panel)]",
          side === "left" ? "left-0 w-[240px] border-r" : "right-0 w-[360px] border-l",
          open
            ? "fixed inset-y-0 z-40 overscroll-contain border-[var(--zsx-border-strong)] shadow-2xl"
            : "hidden border-[var(--zsx-border-subtle)] xl:block",
          open && (side === "left" ? "w-[280px] max-w-[85vw]" : "max-w-[92vw]"),
        )}
      >
        {open && (
          <div className="flex items-center justify-between border-b border-[var(--zsx-border-subtle)] px-3 py-2">
            <span className="text-xs font-semibold text-[var(--zsx-text-secondary)]">{label}</span>
            <button
              ref={closeButton}
              type="button"
              onClick={closeDrawer}
              aria-label={closeAriaLabel}
              className="rounded p-1 text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        )}
        {content}
      </aside>
    );
  };

  return (
    <div
      className={cn(
        "flex w-full flex-col bg-[var(--zsx-bg-canvas)] text-[var(--zsx-text-primary)]",
        fullHeight ? "h-dvh overflow-hidden" : "min-h-dvh",
        className,
      )}
    >
      {topBar && (
        <header
          ref={header}
          inert={activeDrawer ? true : undefined}
          className="sticky top-0 z-20 flex h-12 shrink-0 items-center border-b border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3"
        >
          {topBar}
        </header>
      )}

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {activityRail && (
          <nav
            inert={activeDrawer ? true : undefined}
            aria-label={activityAriaLabel}
            data-testid="app-activity-rail"
            className="flex w-14 shrink-0 flex-col items-center justify-between border-r border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] py-2"
          >
            {activityRail}
          </nav>
        )}

        {renderPanel("left", resolvedLeftLabel, leftFilter)}

        <main
          inert={activeDrawer ? true : undefined}
          className={cn(
            "min-w-0 flex-1 bg-[var(--zsx-bg-canvas)]",
            fullHeight ? "flex flex-col overflow-hidden" : "zsx-scroll overflow-y-auto",
          )}
        >
          {children}
        </main>

        {renderPanel("right", resolvedRightLabel, rightInspector)}
        {activeDrawer && (
          <div
            className="fixed inset-0 z-30 bg-[var(--zsx-bg-canvas)]/70 backdrop-blur-[2px]"
            onClick={closeDrawer}
            aria-hidden="true"
          />
        )}
      </div>

      {bottomBar && (
        <footer
          inert={activeDrawer ? true : undefined}
          className="flex h-7 shrink-0 items-center border-t border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3 text-xs text-[var(--zsx-text-secondary)]"
        >
          {bottomBar}
        </footer>
      )}
    </div>
  );
}
