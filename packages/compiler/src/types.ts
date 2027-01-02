import type {
  CanonicalPrompt,
  Element,
  ModelProfile,
  Recipe,
  RecipeInputs,
  SpatialSubjectDirective,
  Spec,
  SupportLevel,
  TargetModelId,
} from "@zsx/spec";

export type { TargetModelId } from "@zsx/spec";

export type PromptLanguage = "zh" | "en";

export type CameraSpeedLevel = "very_slow" | "slow" | "medium" | "fast" | "crash";

export type NegativeHandlingMode =
  | "dedicated_field"
  | "inline_selective"
  | "positive_rewrite"
  | "cli_flag_no";

export interface SubjectGroupInput {
  readonly id: string;
  readonly actorId?: string | undefined;
  readonly characterPackId?: string | undefined;
  /** Per-shot expression inheritance/override/clear/neutral semantics. */
  readonly expressionMode?: "inherit" | "override" | "clear" | "neutral" | undefined;
  readonly anchorId?: string | null | undefined;
  readonly traitIds?: readonly string[] | undefined;
  readonly lookIds?: readonly string[] | undefined;
  readonly actionIds?: readonly string[] | undefined;
  readonly voiceIds?: readonly string[] | undefined;
}

export interface CompileInput {
  readonly elementIds: string[];
  readonly subjectGroups?: readonly SubjectGroupInput[];
  /** C3/T18: shared media timing metadata; mapped to D4 `params` only, never prompt text. */
  readonly mediaTiming?: Record<string, unknown> | undefined;
  readonly spatialDirectives?: readonly SpatialSubjectDirective[];
  readonly recipeIds?: string[];
  readonly recipeInputs?: RecipeInputs;
  /** Issues found when resolving the project's assets and their permitted uses. */
  readonly bindingIssues?: readonly CompileWarning[];
  readonly bindingWarnings?: readonly CompileWarning[];
  readonly protectedText?: readonly string[];
  readonly specs: Spec;
  readonly targetModel: TargetModelId | (string & {});
  readonly modelVersion?: string;
  readonly canonicalOverrides?: Partial<CanonicalPrompt>;
  readonly firstFrameShotHint?: string;
  readonly hasReferenceAssets?: boolean;
  readonly language?: "zh" | "en" | "bilingual";
  readonly templateId?: string;
}

export interface CompileWarning {
  readonly code: string;
  readonly message: string;
  readonly field?: string;
}

export interface CompileBlockedIssue {
  readonly ruleId: string;
  readonly message: string;
  readonly conflictingIds?: string[];
  readonly suggestedFix?: string;
}

export interface CompileResult {
  readonly model: TargetModelId;
  readonly modelVersion?: string;
  /** Draft may be previewed and saved. Production actions require no outstanding issues. */
  readonly productionIssues?: readonly CompileWarning[];
  readonly routedFromModel?: string;
  readonly prompt: string;
  readonly negative?: string;
  readonly params: Record<string, unknown>;
  readonly warnings: CompileWarning[];
  readonly blocked: CompileBlockedIssue[];
  readonly lockedSlots?: Record<string, unknown>;
  readonly forbiddenIds?: string[];
  readonly supportSummary?: Record<string, SupportLevel>;
}

export interface PromptCompiler {
  compile(input: CompileInput): CompileResult;
}

export interface ExpandedContext {
  readonly input: CompileInput;
  readonly specs: Spec;
  readonly elements: Element[];
  readonly recipes: Recipe[];
  readonly lockedSlots: Record<string, unknown>;
  readonly forbiddenIds: string[];
  readonly forbidModels: string[];
  readonly forbidRecipes: string[];
  readonly recommendedLocks: Record<string, unknown>;
  readonly warnings: CompileWarning[];
  readonly blocked: CompileBlockedIssue[];
}

export interface VersionGateConfig {
  readonly versionPattern: RegExp;
  readonly ignores: readonly string[];
  readonly warningCode: string;
  readonly warningMessage: string;
}

export interface RoutedContext extends ExpandedContext {
  readonly model: TargetModelId;
  readonly routedFromModel?: string;
  readonly modelVersion: string;
  readonly ignoredParams: readonly string[];
  readonly profile?: ModelProfile;
  readonly supportSummary: Record<string, SupportLevel>;
}

export interface NormalizedSlots {
  readonly language: PromptLanguage;
  readonly subject: string[];
  readonly look: string[];
  readonly action: string[];
  readonly scene: string[];
  readonly era: string[];
  readonly timeWeather: string[];
  readonly style: string[];
  readonly lighting: string[];
  readonly color: string[];
  readonly fx: string[];
  readonly shot: string[];
  readonly angle: string[];
  readonly cameraMove: string[];
  readonly lens: string[];
  readonly speed: string[];
  readonly edit: string[];
  readonly texture: string[];
  readonly ambience: string[];
  readonly sfx: string[];
  readonly voice: string[];
  readonly music: string[];
  readonly other: string[];
  readonly freeText: string;
  readonly negativeItems: string[];
  readonly inlineExclusions: string[];
  readonly positiveAnchors: string[];
  readonly referencesText: string[];
  readonly dialogueLines: Array<{
    readonly speaker: string;
    readonly emotion: string;
    readonly text: string;
    readonly language: string;
  }>;
  readonly segmentsText: string[];
  readonly spatialAnchorSummary: string[];
  readonly i2vSubjectMotions: string[];
}

export interface AdapterRenderOutput {
  readonly prompt: string;
  readonly negative?: string;
  readonly params: Record<string, unknown>;
  readonly warnings?: CompileWarning[];
  readonly supportSummary?: Record<string, SupportLevel>;
}

export interface ModelAdapter {
  readonly id: TargetModelId;
  readonly modality: "video" | "image" | "multimodal";
  readonly defaultVersion: string;
  readonly preferredLanguage: PromptLanguage | "bilingual";
  readonly maxLengthChars: number;
  readonly negativeMode: NegativeHandlingMode;
  readonly supportsAudio: boolean;
  readonly supportsMultiShot: boolean;
  render(ctx: RoutedContext): AdapterRenderOutput;
}
