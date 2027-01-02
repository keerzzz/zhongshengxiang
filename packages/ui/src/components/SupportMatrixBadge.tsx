import type { SupportLevel } from "@zsx/spec";
import { cn } from "../utils/cn.js";
import { SupportLevelDot } from "./SupportLevelDot.js";

export interface SupportMatrixBadgeProps {
  readonly support: Record<string, SupportLevel>;
  readonly selectedModel?: string | undefined;
  readonly showAll?: boolean | undefined;
  readonly onSelectModel?: ((modelId: string) => void) | undefined;
  readonly modelLabels?: Record<string, string> | undefined;
  readonly locale?: "zh-CN" | "en-US" | undefined;
  readonly className?: string | undefined;
}

/**
 * Displays either the active model's single support indicator or the full multi-model matrix.
 */
export function SupportMatrixBadge({
  support,
  selectedModel,
  showAll = false,
  onSelectModel,
  modelLabels,
  locale = "zh-CN",
  className,
}: SupportMatrixBadgeProps) {
  if (selectedModel && !showAll) {
    const modelLabel = modelLabels?.[selectedModel] ?? selectedModel;
    if (!Object.hasOwn(support, selectedModel)) {
      return (
        <div className={cn("inline-flex items-center gap-1.5", className)}>
          <span
            role="status"
            aria-label={
              locale === "en-US"
                ? `${modelLabel}: unrecorded`
                : `${modelLabel}: 未收录`
            }
            className="inline-flex items-center gap-1.5 text-xs text-[var(--zsx-text-muted)]"
          >
            <span
              aria-hidden="true"
              className="inline-block h-2 w-2 shrink-0 rounded-full border border-[var(--zsx-border-strong)] bg-transparent"
            />
            <span className="zsx-mono">{locale === "en-US" ? "unrecorded" : "未收录"}</span>
          </span>
        </div>
      );
    }
    const level: SupportLevel = support[selectedModel]!;
    return (
      <div className={cn("inline-flex items-center gap-1.5", className)}>
        <SupportLevelDot level={level} modelName={modelLabel} locale={locale} showLabel />
      </div>
    );
  }

  const modelIds = showAll && modelLabels
    ? [...new Set([...Object.keys(modelLabels), ...Object.keys(support)])]
    : Object.keys(support);
  if (modelIds.length === 0) {
    return (
      <span className={cn("text-xs text-[var(--zsx-text-muted)]", className)}>
        {locale === "en-US" ? "No model support matrix" : "暂无模型支持矩阵"}
      </span>
    );
  }

  return (
    <div
      className={cn("grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4", className)}
      aria-label={locale === "en-US" ? "Model support matrix" : "模型支持矩阵"}
    >
      {modelIds.map((modelId) => {
        const level = Object.hasOwn(support, modelId) ? support[modelId] : undefined;
        const isCurrent = selectedModel === modelId;
        const displayLabel = modelLabels?.[modelId] ?? modelId;
        const unratedLabel = `${displayLabel}: ${locale === "en-US" ? "unannotated" : "未标注"}`;
        const cellClassName = cn(
          "flex items-center justify-between gap-2 rounded-md border px-2 py-1 text-xs leading-normal transition-colors",
          isCurrent
            ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]"
            : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)]",
          onSelectModel &&
            "cursor-pointer hover:border-[var(--zsx-border-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)]",
        );
        const content = (
          <>
            <span className="zsx-mono truncate font-medium text-[var(--zsx-text-primary)]">
              {displayLabel}
            </span>
            {level ? (
              <SupportLevelDot level={level} modelName={displayLabel} locale={locale} compact />
            ) : (
              <span
                role="status"
                aria-label={unratedLabel}
                title={unratedLabel}
                className="zsx-mono shrink-0 rounded-full border border-[var(--zsx-border-strong)] px-1.5 text-[var(--zsx-text-muted)]"
              >
                ?
              </span>
            )}
          </>
        );

        if (onSelectModel) {
          return (
            <button
              key={modelId}
              type="button"
              onClick={() => onSelectModel(modelId)}
              aria-pressed={isCurrent}
              data-matrix-model-id={modelId}
              data-selected-model={isCurrent ? "true" : "false"}
              className={cellClassName}
            >
              {content}
            </button>
          );
        }

        return (
          <div
            key={modelId}
            data-selected-model={isCurrent ? "true" : "false"}
            className={cellClassName}
          >
            {content}
          </div>
        );
      })}
    </div>
  );
}
