import type { DimensionKind, SupportLevel } from "@zsx/spec";
import { Check, CircleDot, Eye, Info, Lock, Plus, RefreshCw } from "lucide-react";
import { useId } from "react";
import { cn } from "../utils/cn.js";
import { DimensionBadge } from "./DimensionBadge.js";
import { GuardrailBadge } from "./GuardrailBadge.js";
import { SupportLevelDot } from "./SupportLevelDot.js";

function isSafePreviewImageUri(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  if ((trimmed.startsWith("/") && !trimmed.startsWith("//")) || trimmed.startsWith("./")) {
    return !trimmed.includes("..");
  }
  if (/^data:image\/(?:png|jpe?g|webp|gif|avif|svg\+xml)[;,]/i.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "blob:"
    );
  } catch {
    return false;
  }
}

export interface ElementCardSecondaryAction {
  readonly label: string;
  readonly title?: string | undefined;
  readonly ariaLabel?: string | undefined;
  readonly testId?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly onClick: () => void;
}

export interface ElementCardProps {
  readonly id: string;
  readonly dimension: DimensionKind;
  readonly nameZh?: string | undefined;
  readonly nameEn?: string | undefined;
  readonly tier?: "core" | "extended" | undefined;
  readonly categoryLabel?: string | undefined;
  readonly assetRoleBadge?: "anchor" | "attachment" | "hybrid" | undefined;
  readonly support?: Record<string, SupportLevel> | undefined;
  readonly selectedModel?: string | undefined;
  readonly supportLevel?: SupportLevel | undefined;
  readonly selected?: boolean | undefined;
  readonly locked?: boolean | undefined;
  readonly forbiddenReason?: string | undefined;
  readonly selectionMode?: "single" | "multi" | undefined;
  readonly assetRole?: "anchor" | "attachment" | undefined;
  readonly willReplace?: boolean | undefined;
  readonly primaryActionLabel?: string | undefined;
  readonly secondaryAction?: ElementCardSecondaryAction | undefined;
  readonly attachTargetHint?: string | undefined;
  readonly modalityNotice?: string | undefined;
  readonly promptPreview?: string | undefined;
  readonly previewImage?: string | undefined;
  readonly showSemanticId?: boolean | undefined;
  readonly showDimensionBadge?: boolean | undefined;
  readonly inspectPlacement?: "footer" | "header" | undefined;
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
  categoryLabel,
  assetRoleBadge,
  support,
  selectedModel,
  supportLevel,
  selected = false,
  locked = false,
  forbiddenReason,
  selectionMode = "multi",
  assetRole,
  willReplace = false,
  primaryActionLabel,
  secondaryAction,
  attachTargetHint,
  modalityNotice,
  promptPreview,
  previewImage,
  showSemanticId = false,
  showDimensionBadge = true,
  inspectPlacement = "footer",
  locale = "zh-CN",
  onToggle,
  onInspect,
  className,
}: ElementCardProps) {
  const guardrailId = useId();
  const isForbidden = Boolean(forbiddenReason);
  const isLockedSelected = locked && selected;
  const isToggleDisabled = isForbidden || isLockedSelected;
  const safePreviewImage =
    previewImage && isSafePreviewImageUri(previewImage) ? previewImage.trim() : undefined;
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

  const tierTitle =
    tier === "core"
      ? locale === "en-US"
        ? "Core curated baseline (with native parameter bindings and guardrails)"
        : "核心精选基线（含原生参数绑定与防呆规则）"
      : tier === "extended"
        ? locale === "en-US"
          ? "Extended taxonomy element"
          : "扩展细粒度词条"
        : undefined;

  const roleBadgeLabel =
    assetRoleBadge === "hybrid"
      ? locale === "en-US"
        ? "Anchor/Attach"
        : "可主可附"
      : assetRoleBadge === "anchor"
        ? locale === "en-US"
          ? "Anchor"
          : "主干"
        : assetRoleBadge === "attachment"
          ? locale === "en-US"
            ? "Attach"
            : "附件"
          : undefined;

  const roleBadgeClass =
    assetRoleBadge === "hybrid"
      ? "border-[color-mix(in_srgb,var(--zsx-dim-d1)_45%,transparent)] bg-[color-mix(in_srgb,var(--zsx-dim-d1)_12%,transparent)] text-[var(--zsx-dim-d1)]"
      : assetRoleBadge === "anchor"
        ? "border-[color-mix(in_srgb,var(--zsx-accent)_40%,transparent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-accent)]"
        : "border-dashed border-[var(--zsx-border-strong)] bg-[var(--zsx-bg-muted)] text-[var(--zsx-text-secondary)]";

  const lockAriaLabel = locale === "en-US" ? "FORCE_LOCK" : "规格锁定";
  const lockText = locale === "en-US" ? "LOCK" : "已锁定";

  const handleToggle = () => {
    if (isToggleDisabled) {
      return;
    }
    onToggle?.(id);
  };

  const inspectButton = onInspect ? (
    <button
      type="button"
      onClick={() => onInspect(id)}
      aria-label={locale === "en-US" ? `Inspect ${id}` : `查看 ${id} 详情`}
      title={locale === "en-US" ? "Details" : "详情"}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] leading-normal text-[var(--zsx-text-secondary)] transition-colors hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]",
        inspectPlacement === "header" ? "h-6 w-6 p-0" : "p-1.5",
      )}
    >
      <Eye className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
    </button>
  ) : null;

  const isCompactHeader = inspectPlacement === "header";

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
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {showDimensionBadge && <DimensionBadge dimension={dimension} />}
            {isCompactHeader && categoryLabel && (
              <span
                data-category-label="true"
                title={categoryLabel}
                className="truncate text-[11px] font-medium leading-tight text-[var(--zsx-text-muted)]"
              >
                {categoryLabel}
              </span>
            )}
            {tierLabel && (
              <span
                title={tierTitle}
                data-tier-badge={tier}
                className={cn(
                  "zsx-mono rounded border px-1.5 py-0.5 text-[10px] leading-normal uppercase",
                  tier === "core"
                    ? "border-[color-mix(in_srgb,var(--zsx-lock)_45%,transparent)] bg-[var(--zsx-lock-soft)] font-semibold text-[var(--zsx-lock)]"
                    : "border-transparent bg-[var(--zsx-bg-muted)] text-[var(--zsx-text-secondary)]",
                )}
              >
                {tier === "core" ? `★ ${tierLabel}` : tierLabel}
              </span>
            )}
            {roleBadgeLabel && assetRoleBadge && (
              <span
                data-role-badge={assetRoleBadge}
                className={cn(
                  "rounded border px-1.5 py-0.5 text-[10px] font-medium leading-normal",
                  roleBadgeClass,
                )}
              >
                {roleBadgeLabel}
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
          <div className="flex shrink-0 items-center gap-1">
            {resolvedSupport && (
              <SupportLevelDot
                level={resolvedSupport}
                modelName={selectedModel}
                locale={locale}
                compact
              />
            )}
            {isCompactHeader && inspectButton}
          </div>
        </div>

        {safePreviewImage && (
          <div className="aspect-video overflow-hidden rounded-md bg-[var(--zsx-bg-muted)]">
            <img
              src={safePreviewImage}
              alt={primaryTitle}
              className="h-full w-full object-cover"
            />
          </div>
        )}

        <div className="min-w-0">
          {!isCompactHeader && categoryLabel && (
            <div
              data-category-label="true"
              title={categoryLabel}
              className="mb-0.5 truncate text-[11px] leading-tight text-[var(--zsx-text-muted)]"
            >
              {categoryLabel}
            </div>
          )}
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
          <GuardrailBadge
            id={guardrailId}
            mode="forbid"
            reason={forbiddenReason}
            locale={locale}
          />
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

        {attachTargetHint && !isForbidden && (
          <div
            data-attach-hint="true"
            title={attachTargetHint}
            className="truncate text-[11px] leading-tight text-[var(--zsx-text-muted)]"
          >
            {attachTargetHint}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-1.5 pt-1">
        <button
          type="button"
          aria-disabled={isToggleDisabled ? "true" : undefined}
          aria-describedby={isForbidden && forbiddenReason ? guardrailId : undefined}
          aria-pressed={selected}
          data-selection-mode={selectionMode}
          data-asset-role={assetRole}
          data-will-replace={willReplace ? "true" : "false"}
          onClick={handleToggle}
          className={cn(
            "inline-flex min-w-0 flex-1 items-center justify-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium leading-normal transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]",
            isForbidden
              ? "cursor-not-allowed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)] text-[var(--zsx-text-muted)]"
              : selected
                ? cn(
                    "border-[var(--zsx-accent)] bg-[var(--zsx-accent)] text-[var(--zsx-accent-fg)]",
                    isLockedSelected && "cursor-not-allowed opacity-85",
                  )
                : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] text-[var(--zsx-text-primary)] hover:border-[var(--zsx-border-strong)] hover:bg-[var(--zsx-bg-muted)]",
          )}
        >
          {selected ? (
            <>
              <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span className="truncate">{primaryActionLabel ?? (locale === "en-US" ? "Selected" : "已选")}</span>
            </>
          ) : willReplace ? (
            <>
              <RefreshCw className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span className="truncate">{primaryActionLabel ?? (locale === "en-US" ? "Replace" : "替换")}</span>
            </>
          ) : primaryActionLabel ? (
            <>
              {assetRole === "attachment" ? (
                <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              ) : selectionMode === "single" ? (
                <CircleDot className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              ) : null}
              <span className="truncate">{primaryActionLabel}</span>
            </>
          ) : selectionMode === "single" ? (
            <>
              <CircleDot className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span className="truncate">{locale === "en-US" ? "Select" : "选择"}</span>
            </>
          ) : assetRole === "attachment" ? (
            <>
              <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span className="truncate">{locale === "en-US" ? "Insert" : "插入"}</span>
            </>
          ) : assetRole === "anchor" ? (
            <span className="truncate">{locale === "en-US" ? "Select" : "选择"}</span>
          ) : (
            <span className="truncate">{locale === "en-US" ? "+ Select" : "+ 选用"}</span>
          )}
        </button>

        {secondaryAction && !isForbidden && (
          <button
            type="button"
            disabled={Boolean(secondaryAction.disabled)}
            aria-disabled={secondaryAction.disabled ? "true" : undefined}
            data-testid={secondaryAction.testId}
            aria-label={secondaryAction.ariaLabel ?? secondaryAction.label}
            title={secondaryAction.title ?? secondaryAction.label}
            onClick={() => {
              if (!secondaryAction.disabled) {
                secondaryAction.onClick();
              }
            }}
            className={cn(
              "inline-flex shrink-0 items-center justify-center gap-1 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 py-1.5 text-xs font-medium leading-normal text-[var(--zsx-text-secondary)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]",
              secondaryAction.disabled
                ? "cursor-not-allowed opacity-45"
                : "hover:border-[var(--zsx-accent)] hover:text-[var(--zsx-accent)]",
            )}
          >
            <span className="whitespace-nowrap">{secondaryAction.label}</span>
          </button>
        )}

        {!isCompactHeader && inspectButton}
      </div>
    </article>
  );
}
