import type { DimensionKind } from "@zsx/spec";
import type { CSSProperties } from "react";
import { cn } from "../utils/cn.js";

export interface DimensionBadgeProps {
  readonly dimension: DimensionKind;
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}

const DIMENSION_COLOR_VAR: Record<DimensionKind, string> = {
  D1: "var(--zsx-dim-d1)",
  D2: "var(--zsx-dim-d2)",
  D3: "var(--zsx-dim-d3)",
  SND: "var(--zsx-dim-snd)",
  D4: "var(--zsx-dim-d4)",
  RCP: "var(--zsx-dim-rcp)",
};

const DIMENSION_DEFAULT_LABELS: Record<DimensionKind, string> = {
  D1: "D1",
  D2: "D2",
  D3: "D3",
  SND: "SND",
  D4: "D4",
  RCP: "RCP",
};

/**
 * Orthogonal dimension badge using semantic CSS tokens (`--zsx-dim-*`).
 */
export function DimensionBadge({ dimension, label, className }: DimensionBadgeProps) {
  const tokenColor = DIMENSION_COLOR_VAR[dimension];
  const style: CSSProperties = {
    color: tokenColor,
    backgroundColor: `color-mix(in srgb, ${tokenColor} 14%, transparent)`,
    borderColor: `color-mix(in srgb, ${tokenColor} 36%, transparent)`,
  };

  return (
    <span
      data-dimension={dimension}
      style={style}
      className={cn(
        "zsx-mono inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-semibold leading-none tracking-tight",
        className,
      )}
    >
      {label ?? DIMENSION_DEFAULT_LABELS[dimension]}
    </span>
  );
}
