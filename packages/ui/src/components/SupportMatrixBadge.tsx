import type { SupportLevel } from "@zsx/spec";
import { cn } from "../utils/cn.js";
import { SupportLevelDot } from "./SupportLevelDot.js";

export interface SupportMatrixBadgeProps {
  readonly support: Record<string, SupportLevel>;
  readonly selectedModel?: string | undefined;
  readonly showAll?: boolean | undefined;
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
  locale = "zh-CN",
  className,
}: SupportMatrixBadgeProps) {
  const entries = Object.entries(support);

  if (selectedModel && !showAll) {
    const level: SupportLevel = support[selectedModel] ?? "prompt";
    return (
      <div className={cn("inline-flex items-center gap-1.5", className)}>
        <SupportLevelDot level={level} modelName={selectedModel} locale={locale} showLabel />
      </div>
    );
  }

  if (entries.length === 0) {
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
      {entries.map(([modelId, level]) => {
        const isCurrent = selectedModel === modelId;
        return (
          <div
            key={modelId}
            data-selected-model={isCurrent ? "true" : "false"}
            className={cn(
              "flex items-center justify-between gap-2 rounded-md border px-2 py-1 text-xs",
              isCurrent
                ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)]"
                : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)]",
            )}
          >
            <span className="zsx-mono truncate font-medium text-[var(--zsx-text-primary)]">
              {modelId}
            </span>
            <SupportLevelDot level={level} modelName={modelId} locale={locale} compact />
          </div>
        );
      })}
    </div>
  );
}
