import { X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cn } from "../utils/cn.js";

const NativeDialogPortalContext = createContext<HTMLElement | null>(null);

/**
 * Returns the nearest ancestor `NativeDialog`'s `<dialog>` DOM element so Radix Portals
 * (`Select`, `Popover`, etc.) can render inside the browser Top Layer when opened within a modal dialog.
 */
export function useNativeDialogPortalContainer(): HTMLElement | null {
  return useContext(NativeDialogPortalContext);
}

export interface NativeDialogProps {
  readonly open: boolean;
  readonly onClose: (returnValue?: string) => void;
  readonly title: ReactNode;
  readonly subtitle?: ReactNode | undefined;
  readonly headerActions?: ReactNode | undefined;
  readonly footer?: ReactNode | undefined;
  readonly children: ReactNode;
  readonly closeLabel?: string | undefined;
  readonly className?: string | undefined;
  readonly maxWidthClassName?: string | undefined;
}

/**
 * Native modal `<dialog>` wrapper following modern web dialog guidance:
 * uses `showModal()`, `closedby="any"` with `getBoundingClientRect()` pointer fallback,
 * `<h1>` title wired to `aria-labelledby`, and `returnValue` reset on close.
 */
export function NativeDialog({
  open,
  onClose,
  title,
  subtitle,
  headerActions,
  footer,
  children,
  closeLabel = "Close",
  className,
  maxWidthClassName = "max-w-3xl",
}: NativeDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [portalContainer, setPortalContainer] = useState<HTMLDialogElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const setDialogRef = useCallback((node: HTMLDialogElement | null) => {
    dialogRef.current = node;
    setPortalContainer(node);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (open && !dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }
    } else if (!open && dialog.open) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    const handleNativeCancel = (event: Event) => {
      // Only an open popup owns Escape. A permanent results list is part of the dialog.
      if (dialog.querySelector('[role="listbox"][data-state="open"], [data-radix-popper-content-wrapper]')) {
        event.preventDefault();
      }
    };

    const handleNativeClose = () => {
      const rv = dialog.returnValue;
      dialog.returnValue = "";
      onCloseRef.current(rv);
    };

    dialog.addEventListener("cancel", handleNativeCancel);
    dialog.addEventListener("close", handleNativeClose);
    return () => {
      dialog.removeEventListener("cancel", handleNativeCancel);
      dialog.removeEventListener("close", handleNativeClose);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof HTMLDialogElement === "undefined") {
      return;
    }
    if ("closedBy" in HTMLDialogElement.prototype) {
      return;
    }

    let pressedOutside = false;
    const isOutside = (event: PointerEvent): boolean => {
      if (event.target instanceof Node && event.target !== dialog && dialog.contains(event.target)) {
        return false;
      }
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event) && dialog.open) {
        if (typeof dialog.close === "function") {
          dialog.close();
        } else {
          dialog.removeAttribute("open");
          onCloseRef.current("");
        }
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", handlePointerDown);
    dialog.addEventListener("pointerup", handlePointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", handlePointerDown);
      dialog.removeEventListener("pointerup", handlePointerUp);
    };
  }, []);

  const handleCloseButton = () => {
    const dialog = dialogRef.current;
    if (!dialog) {
      onClose("");
      return;
    }
    if (typeof dialog.close === "function") {
      dialog.close("dismiss");
    } else {
      dialog.removeAttribute("open");
      onClose("dismiss");
    }
  };

  return (
    <dialog
      ref={setDialogRef}
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, unknown>)}
      className={cn(
        "zsx-dialog m-auto max-h-[86dvh] w-[min(92vw,100%)] overflow-hidden rounded-xl border p-0 shadow-2xl",
        "border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-primary)]",
        maxWidthClassName,
        className,
      )}
    >
      <NativeDialogPortalContext.Provider value={portalContainer}>
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <h1
              id={titleId}
              className="truncate text-base font-semibold leading-snug text-[var(--zsx-text-primary)]"
            >
              {title}
            </h1>
            {subtitle && (
              <div className="mt-0.5 truncate text-xs text-[var(--zsx-text-secondary)]">
                {subtitle}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerActions}
            <button
              type="button"
              onClick={handleCloseButton}
              aria-label={closeLabel}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)] transition-colors hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className="zsx-scroll min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {footer && (
          <footer className="shrink-0 border-t border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-5 py-3">
            {footer}
          </footer>
        )}
      </NativeDialogPortalContext.Provider>
    </dialog>
  );
}
