import type { DimensionKind, SupportLevel } from "@zsx/spec";
/** TODO: Implement Tailwind CSS 4 tokens & shadcn/ui components per docs/design/DESIGN_SYSTEM.md. */
export interface GuardrailBadgeProps { readonly mode: "force_lock" | "forbid" | "blocked" | "warning"; readonly reason: string; }
export interface ElementCardProps { readonly id: string; readonly dimension: DimensionKind; readonly support?: Record<string, SupportLevel>; }
