import type { TargetModelId } from "@zsx/compiler";
/** TODO: Implement dnd-kit + Canvas timeline & duration clamping per packages/timeline/AGENTS.md. */
export interface TimelineClip { readonly shotId: string; readonly targetModel: TargetModelId; readonly durationSec: number; }
