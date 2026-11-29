import type { CanonicalPrompt, Spec } from "@zsx/spec";
/** TODO: Implement expandRecipes -> validate -> route -> render(model) per packages/compiler/AGENTS.md. */
export type TargetModelId =
  | "kling" | "seedance" | "hailuo" | "vidu" | "wan" | "pixverse" | "veo" | "runway" | "luma" | "pika"
  | "midjourney" | "seedream" | "nano_banana" | "gpt_image" | "flux" | "qwen_image";
export interface CompileInput { readonly elementIds: string[]; readonly specs: Spec; readonly targetModel: TargetModelId; readonly canonicalOverrides?: Partial<CanonicalPrompt>; }
export interface CompileWarning { readonly code: string; readonly message: string; }
export interface CompileBlockedIssue { readonly ruleId: string; readonly message: string; }
export interface CompileResult { readonly model: TargetModelId; readonly prompt: string; readonly negative?: string; readonly params: Record<string, unknown>; readonly warnings: CompileWarning[]; readonly blocked: CompileBlockedIssue[]; }
export interface PromptCompiler { compile(input: CompileInput): CompileResult; }
