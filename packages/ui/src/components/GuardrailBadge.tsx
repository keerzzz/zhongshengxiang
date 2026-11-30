import { AlertTriangle, Ban, Lock, ShieldAlert } from "lucide-react";
import type { CSSProperties } from "react";
import { cn } from "../utils/cn.js";

export interface GuardrailBadgeProps {
  readonly mode: "force_lock" | "forbid" | "blocked" | "warning";
  readonly reason: string;
  readonly recipeName?: string | undefined;
  readonly className?: string | undefined;
}

const MODE_CONFIG: Record<
  GuardrailBadgeProps["mode"],
  {
    readonly colorVar: string;
    readonly bgVar: string;
    readonly label: string;
  }
> = {
  force_lock: {
    colorVar: "var(--zsx-lock)",
    bgVar: "var(--zsx-lock-soft)",
    label: "FORCE_LOCK",
  },
  forbid: {
    colorVar: "var(--zsx-blocked)",
    bgVar: "var(--zsx-blocked-soft)",
    label: "FORBID",
  },
  blocked: {
    colorVar: "var(--zsx-blocked)",
    bgVar: "var(--zsx-blocked-soft)",
    label: "BLOCKED",
  },
  warning: {
    colorVar: "var(--zsx-warning)",
    bgVar: "var(--zsx-warning-soft)",
    label: "WARNING",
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
 * Accessible guardrail indicator combining Lucide icon, status code, recipe attribution, and reason text.
 */
export function GuardrailBadge({ mode, reason, recipeName, className }: GuardrailBadgeProps) {
  const cfg = MODE_CONFIG[mode];
  const style: CSSProperties = {
    color: cfg.colorVar,
    backgroundColor: cfg.bgVar,
    borderColor: `color-mix(in srgb, ${cfg.colorVar} 40%, transparent)`,
  };

  return (
    <div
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
        <span className="zsx-mono mr-1.5 font-semibold tracking-tight">{cfg.label}</span>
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
