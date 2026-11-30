import type { DimensionKind, SupportLevel } from "@zsx/spec";
import { Check, CircleDot, Eye, Info, Lock, RefreshCw } from "lucide-react";
import { cn } from "../utils/cn.js";
import { DimensionBadge } from "./DimensionBadge.js";
import { GuardrailBadge } from "./GuardrailBadge.js";
import { SupportLevelDot } from "./SupportLevelDot.js";

export interface ElementCardProps {
  readonly id: string;
  readonly dimension: DimensionKind;
  readonly nameZh?: string | undefined;
  readonly nameEn?: string | undefined;
  readonly tier?: "core" | "extended" | undefined;
  readonly support?: Record<string, SupportLevel> | undefined;
  readonly selectedModel?: string | undefined;
  readonly supportLevel?: SupportLevel | undefined;
  readonly selected?: boolean | undefined;
  readonly locked?: boolean | undefined;
  readonly forbiddenReason?: string | undefined;
  readonly selectionMode?: "single" | "multi" | undefined;
  readonly willReplace?: boolean | undefined;
  readonly modalityNotice?: string | undefined;
  readonly promptPreview?: string | undefined;
  readonly previewImage?: string | undefined;
  readonly showSemanticId?: boolean | undefined;
  readonly locale?: "zh-CN" | "en-US" | undefined;
  readonly onToggle?: ((id: string) => void) | undefined;
  readonly onInspect?: ((id: string) => void) | undefined;
  readonly className?: string | undefined;
}

/**
 * Restrained asset card displaying single-model support light, dimension badge,
 * strict single-locale title, semantic dotted ID, and non-bypassable `FORBID` / `FORCE_LOCK` guardrails.
 */
export function ElementCard({
  id,
  dimension,
  nameZh,
  nameEn,
  tier,
  support,
  selectedModel,
  supportLevel,
  selected = false,
  locked = false,
  forbiddenReason,
  selectionMode = "multi",
  willReplace = false,
  modalityNotice,
  promptPreview,
  previewImage,
  showSemanticId = false,
  locale = "zh-CN",
  onToggle,
  onInspect,
  className,
}: ElementCardProps) {
  const isForbidden = Boolean(forbiddenReason);
  const resolvedSupport: SupportLevel | undefined =
    supportLevel ?? (selectedModel ? support?.[selectedModel] : undefined);

  const primaryTitle =
    locale === "en-US" ? (nameEn ?? nameZh ?? id) : (nameZh ?? nameEn ?? id);

  const tierLabel =
    tier === "core"
      ? locale === "en-US"
        ? "CORE"
        : "核心"
      : tier === "extended"
        ? locale === "en-US"
          ? "EXT"
          : "扩展"
        : undefined;

  const lockAriaLabel = locale === "en-US" ? "FORCE_LOCK" : "规格锁定";
  const lockText = locale === "en-US" ? "LOCK" : "已锁定";

  const handleToggle = () => {
    if (isForbidden) {
      return;
    }
    onToggle?.(id);
  };

  return (
    <article
      data-element-id={id}
      data-forbidden={isForbidden ? "true" : "false"}
      data-selected={selected ? "true" : "false"}
      className={cn(
        "group relative flex flex-col justify-between gap-2.5 rounded-lg border p-3 transition-colors",
        "bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-primary)]",
        "shadow-[inset_0_1px_0_0_var(--zsx-highlight-top)]",
        selected
          ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]"
          : "border-[var(--zsx-border-subtle)] hover:border-[var(--zsx-border-strong)]",
        isForbidden && "opacity-45",
        className,
      )}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <DimensionBadge dimension={dimension} />
            {tierLabel && (
              <span className="zsx-mono rounded bg-[var(--zsx-bg-muted)] px-1.5 py-0.5 text-[10px] leading-normal uppercase text-[var(--zsx-text-secondary)]">
                {tierLabel}
              </span>
            )}
            {locked && (
              <span
                role="status"
                aria-label={lockAriaLabel}
                className="inline-flex items-center gap-1 rounded border border-[var(--zsx-lock)] bg-[var(--zsx-lock-soft)] px-1.5 py-0.5 text-[10px] font-semibold leading-normal text-[var(--zsx-lock)]"
              >
                <Lock className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span className="zsx-mono">{lockText}</span>
              </span>
            )}
          </div>
          {resolvedSupport && (
            <SupportLevelDot
              level={resolvedSupport}
              modelName={selectedModel}
              locale={locale}
              compact
            />
          )}
        </div>

        {previewImage && previewImage.trim().length > 0 && (
          <div className="aspect-video overflow-hidden rounded-md bg-[var(--zsx-bg-muted)]">
            <img
              src={previewImage}
              alt={primaryTitle}
              className="h-full w-full object-cover"
            />
          </div>
        )}

        <div className="min-w-0">
          <div
            title={id}
            className="truncate text-sm font-semibold leading-snug text-[var(--zsx-text-primary)]"
          >
            {primaryTitle}
          </div>
          {showSemanticId && (
            <div className="zsx-mono mt-1 truncate text-[11px] text-[var(--zsx-text-muted)]">
              {id}
            </div>
          )}
        </div>

        {promptPreview && (
          <p className="line-clamp-2 text-xs leading-relaxed text-[var(--zsx-text-secondary)]">
            {promptPreview}
          </p>
        )}

        {isForbidden && forbiddenReason && (
          <GuardrailBadge mode="forbid" reason={forbiddenReason} locale={locale} />
        )}

        {modalityNotice && (
          <div
            role="note"
            data-modality-notice="true"
            className="flex items-start gap-1.5 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] px-2 py-1 text-[11px] leading-snug text-[var(--zsx-text-secondary)]"
          >
            <Info
              className="mt-0.5 h-3 w-3 shrink-0 text-[var(--zsx-warning)]"
              strokeWidth={2}
              aria-hidden="true"
            />
            <span className="min-w-0 break-words">{modalityNotice}</span>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 pt-1">
        <button
          type="button"
          aria-disabled={isForbidden ? "true" : undefined}
          aria-pressed={selected}
          data-selection-mode={selectionMode}
          data-will-replace={willReplace ? "true" : "false"}
          onClick={handleToggle}
          className={cn(
            "inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium leading-normal transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]",
            isForbidden
              ? "cursor-not-allowed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] text-[var(--zsx-text-muted)]"
              : selected
                ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent)] text-[var(--zsx-accent-fg)]"
                : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] hover:border-[var(--zsx-border-strong)] hover:bg-[var(--zsx-bg-muted)]",
          )}
        >
          {selected ? (
            <>
              <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span>{locale === "en-US" ? "Selected" : "已选"}</span>
            </>
          ) : selectionMode === "single" ? (
            willReplace ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>{locale === "en-US" ? "Replace" : "替换"}</span>
              </>
            ) : (
              <>
                <CircleDot className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>{locale === "en-US" ? "Select" : "单选"}</span>
              </>
            )
          ) : (
            <span>{locale === "en-US" ? "+ Select" : "+ 选用"}</span>
          )}
        </button>

        {onInspect && (
          <button
            type="button"
            onClick={() => onInspect(id)}
            aria-label={locale === "en-US" ? `Inspect ${id}` : `查看 ${id} 详情`}
            title={locale === "en-US" ? "Details" : "详情"}
            className="inline-flex items-center justify-center rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-1.5 leading-normal text-[var(--zsx-text-secondary)] transition-colors hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]"
          >
            <Eye className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>
    </article>
  );
}
