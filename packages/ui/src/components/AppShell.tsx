import { X } from "lucide-react";
import type { ReactNode } from "react";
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
  leftDrawerLabel = "Filters",
  rightDrawerLabel = "Inspector",
  fullHeight = false,
  className,
}: AppShellProps) {
  return (
    <div
      className={cn(
        "flex w-full flex-col bg-[var(--zsx-bg-canvas)] text-[var(--zsx-text-primary)]",
        fullHeight ? "h-dvh overflow-hidden" : "min-h-dvh",
        className,
      )}
    >
      {topBar && (
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center border-b border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3">
          {topBar}
        </header>
      )}

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {activityRail && (
          <nav
            aria-label="Workspace activity"
            data-testid="app-activity-rail"
            className="flex w-14 shrink-0 flex-col items-center justify-between border-r border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] py-2"
          >
            {activityRail}
          </nav>
        )}

        {leftFilter && (
          <aside
            aria-label={leftDrawerLabel}
            className="zsx-scroll hidden w-[240px] shrink-0 overflow-y-auto border-r border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] xl:block"
          >
            {leftFilter}
          </aside>
        )}

        <main
          className={cn(
            "min-w-0 flex-1 bg-[var(--zsx-bg-canvas)]",
            fullHeight ? "flex flex-col overflow-hidden" : "zsx-scroll overflow-y-auto",
          )}
        >
          {children}
        </main>

        {rightInspector && (
          <aside
            aria-label={rightDrawerLabel}
            className="zsx-scroll hidden w-[360px] shrink-0 overflow-y-auto border-l border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] xl:block"
          >
            {rightInspector}
          </aside>
        )}

        {leftFilter && leftDrawerOpen && (
          <div className="fixed inset-0 z-30 flex xl:hidden">
            <div
              className="fixed inset-0 bg-[var(--zsx-bg-canvas)]/70 backdrop-blur-[2px]"
              onClick={onLeftDrawerClose}
              aria-hidden="true"
            />
            <aside
              aria-label={leftDrawerLabel}
              className="zsx-scroll relative z-10 flex h-full w-[280px] max-w-[85vw] flex-col overflow-y-auto border-r border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-panel)] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[var(--zsx-border-subtle)] px-3 py-2">
                <span className="text-xs font-semibold text-[var(--zsx-text-secondary)]">
                  {leftDrawerLabel}
                </span>
                <button
                  type="button"
                  onClick={onLeftDrawerClose}
                  aria-label="Close"
                  className="rounded p-1 text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
              {leftFilter}
            </aside>
          </div>
        )}

        {rightInspector && rightDrawerOpen && (
          <div className="fixed inset-0 z-30 flex justify-end xl:hidden">
            <div
              className="fixed inset-0 bg-[var(--zsx-bg-canvas)]/70 backdrop-blur-[2px]"
              onClick={onRightDrawerClose}
              aria-hidden="true"
            />
            <aside
              aria-label={rightDrawerLabel}
              className="zsx-scroll relative z-10 flex h-full w-[360px] max-w-[92vw] flex-col overflow-y-auto border-l border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-panel)] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[var(--zsx-border-subtle)] px-3 py-2">
                <span className="text-xs font-semibold text-[var(--zsx-text-secondary)]">
                  {rightDrawerLabel}
                </span>
                <button
                  type="button"
                  onClick={onRightDrawerClose}
                  aria-label="Close"
                  className="rounded p-1 text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
              {rightInspector}
            </aside>
          </div>
        )}
      </div>

      {bottomBar && (
        <footer className="flex h-7 shrink-0 items-center border-t border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3 text-xs text-[var(--zsx-text-secondary)]">
          {bottomBar}
        </footer>
      )}
    </div>
  );
}
