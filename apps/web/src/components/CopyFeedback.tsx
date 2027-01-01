import type { CompileResult } from "@zsx/compiler";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

type Feedback = { copiedKey: string; failedText?: never } | { copiedKey?: never; failedText: string };

/**
 * Reveal a newly mounted fallback inside its nearest local scroll container with the minimal
 * scroll delta. Never scrolls the page or other regions and never moves focus.
 */
function revealInLocalScroller(element: HTMLElement) {
  const box = element.getBoundingClientRect();
  if (box.height <= 0) return;

  let container: HTMLElement | null = null;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent === document.body || parent === document.documentElement) break;
    const style = window.getComputedStyle(parent);
    if (style.overflowY !== "auto" && style.overflowY !== "scroll" && style.overflowY !== "overlay") {
      continue;
    }
    if (parent.clientHeight <= 0 || parent.scrollHeight <= parent.clientHeight) continue;
    container = parent;
    break;
  }
  if (!container) return;

  const style = window.getComputedStyle(container);
  const scrollPaddingTop = Number.parseFloat(style.scrollPaddingTop) || 0;
  const scrollPaddingBottom = Number.parseFloat(style.scrollPaddingBottom) || 0;
  const viewport = container.getBoundingClientRect();
  const visibleTop = viewport.top + container.clientTop + scrollPaddingTop;
  const visibleBottom =
    viewport.top + container.clientTop + container.clientHeight - scrollPaddingBottom;
  if (visibleBottom <= visibleTop) return;

  let delta = 0;
  if (box.height <= visibleBottom - visibleTop) {
    if (box.top < visibleTop) delta = box.top - visibleTop;
    else if (box.bottom > visibleBottom) delta = box.bottom - visibleBottom;
  } else if (box.top < visibleTop || box.bottom > visibleBottom) {
    // Taller than the viewport: keep the error message and the top of the manual-copy field in view.
    delta = box.top - visibleTop;
  }
  if (delta === 0) return;

  container.scrollTop += delta > 0 ? Math.ceil(delta) : Math.floor(delta);
}

/** A late clipboard response belongs only to the attempt and output that initiated it. */
export function useCopyFeedback(result: CompileResult | null, displayedPrompt?: string) {
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const attempt = useRef(0);

  useLayoutEffect(() => {
    setFeedback(null);
    return () => { attempt.current += 1; };
  }, [result, displayedPrompt]);

  useEffect(() => {
    if (!feedback?.copiedKey) return undefined;
    const timer = window.setTimeout(() => setFeedback(null), 1800);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const copyText = async (key: string, text: string) => {
    if (!text) return;
    const current = ++attempt.current;
    setFeedback(null);
    try {
      await navigator.clipboard.writeText(text);
      if (current === attempt.current) setFeedback({ copiedKey: key });
    } catch {
      // The API may be absent, synchronously inaccessible, or reject after a permission prompt.
      if (current === attempt.current) setFeedback({ failedText: text });
    }
  };

  return { copyText, copiedKey: feedback?.copiedKey, failedText: feedback?.failedText };
}

export function CopyFallback({ text }: { readonly text: string }) {
  const { t } = useTranslation();
  const message = t("exportCopyFailed");
  const fallbackRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (fallbackRef.current) revealInLocalScroller(fallbackRef.current);
  }, [text]);

  return (
    <div ref={fallbackRef} className="min-w-0 basis-full text-xs">
      <p role="alert" className="mb-1 text-[var(--zsx-danger)]">{message}</p>
      <textarea
        aria-label={message}
        readOnly
        rows={2}
        value={text}
        onFocus={(event) => event.currentTarget.select()}
        className="zsx-scroll w-full rounded-md border border-[var(--zsx-danger)] bg-[var(--zsx-bg-canvas)] p-1.5 text-[var(--zsx-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-focus-ring)]"
      />
    </div>
  );
}
