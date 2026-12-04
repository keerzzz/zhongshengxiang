import { AlertTriangle, Ban, Lock, ShieldAlert } from "lucide-react";
import type { CSSProperties } from "react";
import { cn } from "../utils/cn.js";

export interface GuardrailBadgeProps {
  readonly id?: string | undefined;
  readonly mode: "force_lock" | "forbid" | "blocked" | "warning";
  readonly reason: string;
  readonly recipeName?: string | undefined;
  readonly locale?: "zh-CN" | "en-US" | undefined;
  readonly className?: string | undefined;
}

const MODE_CONFIG: Record<
  GuardrailBadgeProps["mode"],
  {
    readonly colorVar: string;
    readonly bgVar: string;
    readonly labelZh: string;
    readonly labelEn: string;
  }
> = {
  force_lock: {
    colorVar: "var(--zsx-lock)",
    bgVar: "var(--zsx-lock-soft)",
    labelZh: "规格锁定",
    labelEn: "FORCE_LOCK",
  },
  forbid: {
    colorVar: "var(--zsx-blocked)",
    bgVar: "var(--zsx-blocked-soft)",
    labelZh: "配方禁用",
    labelEn: "FORBID",
  },
  blocked: {
    colorVar: "var(--zsx-blocked)",
    bgVar: "var(--zsx-blocked-soft)",
    labelZh: "冲突阻断",
    labelEn: "BLOCKED",
  },
  warning: {
    colorVar: "var(--zsx-warning)",
    bgVar: "var(--zsx-warning-soft)",
    labelZh: "告警",
    labelEn: "WARNING",
  },
};

function renderModeIcon(mode: GuardrailBadgeProps["mode"]) {
  switch (mode) {
    case "force_lock":
      return <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
    case "forbid":
      return <Ban className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
    case "blocked":
      return <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
    case "warning":
      return <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
  }
}

/**
 * Accessible guardrail indicator combining Lucide icon, localized status label, recipe attribution, and reason text.
 */
export function GuardrailBadge({
  id,
  mode,
  reason,
  recipeName,
  locale = "zh-CN",
  className,
}: GuardrailBadgeProps) {
  const cfg = MODE_CONFIG[mode];
  const label = locale === "en-US" ? cfg.labelEn : cfg.labelZh;
  const style: CSSProperties = {
    color: cfg.colorVar,
    backgroundColor: cfg.bgVar,
    borderColor: `color-mix(in srgb, ${cfg.colorVar} 40%, transparent)`,
  };

  return (
    <div
      id={id}
      role="status"
      data-guardrail-mode={mode}
      style={style}
      className={cn(
        "flex items-start gap-1.5 rounded-md border px-2 py-1 text-xs leading-snug",
        className,
      )}
    >
      <span className="mt-0.5 shrink-0">{renderModeIcon(mode)}</span>
      <div className="min-w-0 flex-1">
        <span className="zsx-mono mr-1.5 font-semibold tracking-tight">{label}</span>
        {recipeName && (
          <span className="mr-1.5 font-medium underline decoration-dotted underline-offset-2">
            [{recipeName}]
          </span>
        )}
        <span className="break-words">{reason}</span>
      </div>
    </div>
  );
}
