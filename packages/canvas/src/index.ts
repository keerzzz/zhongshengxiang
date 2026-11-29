import type { Shot } from "@zsx/spec";
/** TODO: Implement React Flow nodes & port validation per packages/canvas/AGENTS.md. */
export type StoryboardNodeKind = "asset" | "image" | "prompt" | "shot" | "recipe";
export interface StoryboardNodeData { readonly id: string; readonly kind: StoryboardNodeKind; readonly shot?: Shot; }
