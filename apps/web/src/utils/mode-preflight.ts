/**
 * A4 pure preflight module: five creative modes (t2i/i2i/t2v/i2v/v2v), protocol sub-modes
 * (flf2v/r2v/edit), per-model/version capability explanations, export types, current-runtime
 * execution state, measured evidence state, requirement destinations and fail-closed gates.
 *
 * Reuses `@zsx/compiler` (expandRecipes -> routeModel -> validateGuardrails -> renderModel)
 * instead of duplicating compiler logic. No React/DOM imports.
 */
import {
  createCompiler,
  MODE_REQUIRED_ROLES,
  productionFailure,
  detectD4LeakInFreeText,
  resolveModelVersion,
  resolvePromptFormat,
  selectElementPhrase,
  resolveEffectiveShotSpecs,
  type CompileResult,
  type CompileWarning,
  type TargetModelId,
} from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type {
  CanonicalReference,
  Element,
  InputMode,
  ModelProfile,
  Spec,
  SupportLevel,
} from "@zsx/spec";
import { readCompiledDuration } from "./project-timeline.js";
import type { LibrarySupport } from "./taxonomy.js";

export const CREATIVE_MODES = ["t2i", "i2i", "t2v", "i2v", "v2v"] as const;
export type CreativeMode = (typeof CREATIVE_MODES)[number];

export const INPUT_MODES: readonly InputMode[] = [
  "t2v",
  "i2v",
  "flf2v",
  "r2v",
  "v2v",
  "edit",
  "t2i",
  "i2i",
];

export type ModeFamily = "t2i" | "i2i" | "t2v" | "i2v" | "v2v";

export const MODE_FAMILY: Readonly<Record<InputMode, ModeFamily>> = {
  t2i: "t2i",
  i2i: "i2i",
  t2v: "t2v",
  i2v: "i2v",
  flf2v: "i2v",
  r2v: "i2v",
  v2v: "v2v",
  edit: "v2v",
};

export type PreflightDestination =
  | "prompt"
  | "negative"
  | "params"
  | "reference_assets"
  | "control_map"
  | "post_production"
  | "preview_only"
  | "blocked";

export type MeasuredStatus = "verified" | "failed" | "unverified";

export interface MeasuredEvidence {
  readonly status: MeasuredStatus;
  readonly observedAt?: string | undefined;
  readonly note?: string | undefined;
}

export interface PreflightCapabilities {
  readonly runtime: "web" | "desktop";
  readonly nativeBridge: boolean;
  readonly dispatchEnabled: boolean;
  readonly allowPaidApiDispatch?: boolean | undefined;
  readonly supportedModes?: readonly InputMode[] | undefined;
  readonly supportedModels?: readonly string[] | undefined;
  readonly evidence?: Readonly<Record<string, MeasuredEvidence>> | undefined;
}

export interface RequirementDisposition {
  readonly elementId?: string | undefined;
  readonly label: string;
  /** R13: bilingual labels so EN runtime never shows hard-coded Chinese. */
  readonly labelEn?: string | undefined;
  readonly destination: PreflightDestination;
  readonly support?: LibrarySupport | undefined;
  readonly note?: string | undefined;
  readonly noteEn?: string | undefined;
  /** R07: explicit handling mode, e.g. prompt vs weak vs ignored vs unsupported. */
  readonly handling?: "native" | "prompt" | "prompt_weak" | "ignored" | "unsupported" | "structured" | undefined;
}

export interface PreflightExportType {
  readonly id:
    | "zsx-manifest-json"
    | "markdown-shot-sheet"
    | "csv-shot-sheet"
    | "comfyui-control-pack"
    | "fcpxml"
    | "batch-prompts-txt"
    | "zsx-project-archive"
    | "single-prompt-text"
    | "single-params-json";
  readonly label: string;
  readonly available: boolean;
  readonly reason?: string | undefined;
}

export interface ModeNote {
  readonly code: string;
  readonly severity: "info" | "warning" | "blocked";
  readonly message: string;
  readonly messageEn?: string | undefined;
}

export interface PreservedIntent {
  readonly requestedModel: string;
  readonly requestedVersion?: string | undefined;
  readonly mode: InputMode;
  readonly sourceVideoUri?: string | undefined;
  readonly keepMotion?: boolean | undefined;
  readonly keepSubject?: boolean | undefined;
  readonly changePart?: string | undefined;
  readonly keepOriginalAudio?: boolean | undefined;
  readonly rawSpecs: Spec;
}

export interface LocalExecutionState {
  readonly executable: boolean;
  readonly path: "desktop-native" | "web-service" | "none";
  readonly reason: string;
  readonly reasonEn?: string | undefined;
  readonly fallback: "offline-handoff" | "none";
}

export interface ModePreflightResult {
  readonly requestedModel: string;
  readonly requestedVersion?: string | undefined;
  readonly effectiveModel: TargetModelId;
  readonly effectiveVersion: string;
  readonly routedFromModel?: string | undefined;
  /** R07: user-intended mode (before recipe/effective spec locks) vs final effective mode. */
  readonly requestedMode?: InputMode | undefined;
  readonly mode: InputMode;
  readonly family: ModeFamily;
  readonly modality: "video" | "image" | "multimodal" | "unknown";
  readonly compileStatus: "compiled" | "blocked";
  readonly compiled: CompileResult;
  readonly supportSummary: Readonly<Record<string, SupportLevel>>;
  readonly requirementDispositions: readonly RequirementDisposition[];
  readonly exports: readonly PreflightExportType[];
  readonly localExecution: LocalExecutionState;
  readonly measuredStatus: MeasuredStatus;
  readonly measuredReason: string;
  readonly measuredReasonEn?: string | undefined;
  readonly warningsEn?: readonly { readonly code: string; readonly message: string }[] | undefined;
  readonly warnings: readonly CompileWarning[];
  readonly blocked: CompileResult["blocked"];
  readonly lockedSlots?: Readonly<Record<string, unknown>> | undefined;
  readonly modeNotes: readonly ModeNote[];
  readonly preservedIntent: PreservedIntent;
  readonly recipeIds: readonly string[];
  readonly elementIds: readonly string[];
}

export interface PreflightActions {
  readonly canCopy: boolean;
  readonly canAdopt: boolean;
  readonly canExportProduction: boolean;
  readonly canDispatch: boolean;
  readonly canEditDraft: true;
  readonly reasons: Readonly<Record<"copy" | "adopt" | "exportProduction" | "dispatch", string | undefined>>;
}

export type PreflightActionKind = "copy" | "adopt" | "exportProduction" | "dispatch";

export interface PreflightActionGate {
  readonly allowed: boolean;
  readonly reason?: string | undefined;
  readonly sideEffect: false;
}

export interface AnalyzeModePreflightInput {
  readonly registry: LexiconRegistry;
  readonly elementIds: readonly string[];
  readonly recipeIds?: readonly string[] | undefined;
  readonly specs: Spec;
  readonly targetModel: TargetModelId | (string & {});
  readonly modelVersion?: string | undefined;
  readonly mode?: InputMode | undefined;
  /** R07: the user-intended mode before recipe/effective locks; reported separately from final mode. */
  readonly requestedMode?: InputMode | undefined;
  /** R07: authoritative compile result already shown to the user; preflight must not diverge from it. */
  readonly compileResult?: CompileResult | undefined;
  /** R07: full effective compile input when the caller has it (freeText, subjectGroups, dialogue...). */
  readonly subjectGroups?: readonly { readonly id: string; readonly anchorId?: string | null | undefined; readonly characterPackId?: string | undefined; readonly actorId?: string | undefined; readonly traitIds?: readonly string[] | undefined; readonly lookIds?: readonly string[] | undefined; readonly actionIds?: readonly string[] | undefined; readonly voiceIds?: readonly string[] | undefined; readonly expressionMode?: "inherit" | "override" | "clear" | "neutral" | undefined }[] | undefined;
  readonly dialogue?: readonly { readonly speaker?: string | undefined; readonly text: string }[] | undefined;
  readonly stageBlocking?: readonly { readonly actorId: string }[] | undefined;
  readonly spatialDirectives?: readonly unknown[] | undefined;
  readonly references?: readonly CanonicalReference[] | undefined;
  readonly hasReferenceAssets?: boolean | undefined;
  readonly freeText?: { readonly zh?: string | undefined; readonly en?: string | undefined } | undefined;
  readonly language?: "zh" | "en" | "bilingual" | undefined;
  readonly capabilities?: PreflightCapabilities | undefined;
  readonly measured?: Readonly<Record<string, MeasuredEvidence>> | undefined;
  readonly preservedIntent?: Partial<PreservedIntent> | undefined;
  readonly postProduction?: readonly { readonly kind: string; readonly note?: string | undefined }[] | undefined;
  readonly controlMaps?: readonly { readonly kind: string; readonly uri?: string | undefined }[] | undefined;
}

export interface ModeRequirementChecklist {
  readonly required: readonly {
    readonly role: CanonicalReference["role"];
    readonly present: boolean;
    readonly label: string;
  }[];
  readonly warnings: readonly string[];
  readonly warningsEn?: readonly string[] | undefined;
  readonly conflicts: readonly {
    readonly ruleId: string;
    readonly message: string;
    readonly userDecisionRequired: boolean;
  }[];
}

const MODE_LABELS: Readonly<Record<InputMode, string>> = {
  t2v: "文生视频 (T2V)",
  t2i: "文生图 (T2I)",
  i2v: "图生视频 (I2V)",
  flf2v: "首尾帧 (FLF2V)",
  r2v: "参考生视频 (R2V)",
  i2i: "图生图 (I2I)",
  v2v: "视频生视频 (V2V)",
  edit: "视频编辑 (EDIT)",
};

const ROLE_LABELS: Readonly<Record<CanonicalReference["role"], string>> = {
  first_frame: "首帧 (first_frame)",
  last_frame: "尾帧 (last_frame)",
  middle_frame: "中间帧 (middle_frame)",
  reference_image: "参考图 (reference_image)",
  reference_video: "参考视频 (reference_video)",
  feature_video: "运镜特征视频 (feature_video)",
  base_video: "待编辑原视频 (base_video)",
  reference_audio: "参考音频 (reference_audio)",
  voice: "音色 (voice)",
  element: "参考主体 (element)",
};

const ROLE_LABELS_EN: Readonly<Record<CanonicalReference["role"], string>> = {
  first_frame: "First frame (first_frame)",
  last_frame: "Last frame (last_frame)",
  middle_frame: "Middle frame (middle_frame)",
  reference_image: "Reference image (reference_image)",
  reference_video: "Reference video (reference_video)",
  feature_video: "Motion feature video (feature_video)",
  base_video: "Source video to edit (base_video)",
  reference_audio: "Reference audio (reference_audio)",
  voice: "Voice (voice)",
  element: "Subject reference (element)",
};

const MODE_LABELS_EN: Readonly<Record<InputMode, string>> = {
  t2v: "Text to Video (T2V)",
  t2i: "Text to Image (T2I)",
  i2v: "Image to Video (I2V)",
  flf2v: "First/Last Frame (FLF2V)",
  r2v: "Reference to Video (R2V)",
  i2i: "Image to Image (I2I)",
  v2v: "Video to Video (V2V)",
  edit: "Video Edit (EDIT)",
};

/** Resolves default runtime capabilities; dispatch stays off unless explicitly enabled. */
export function resolvePreflightCapabilities(
  platform: "web" | "desktop" = "web",
  overrides: Partial<PreflightCapabilities> = {},
): PreflightCapabilities {
  return {
    runtime: platform,
    nativeBridge: platform === "desktop" ? (overrides.nativeBridge ?? false) : false,
    dispatchEnabled: overrides.dispatchEnabled ?? false,
    allowPaidApiDispatch: overrides.allowPaidApiDispatch ?? false,
    ...(overrides.supportedModes !== undefined ? { supportedModes: overrides.supportedModes } : {}),
    ...(overrides.supportedModels !== undefined ? { supportedModels: overrides.supportedModels } : {}),
    ...(overrides.evidence !== undefined ? { evidence: overrides.evidence } : {}),
  };
}

function modelSupportsMode(
  profile: ModelProfile | undefined,
  mode: InputMode,
  references: readonly CanonicalReference[],
): { readonly supported: boolean; readonly note: string } {
  if (!profile) {
    return { supported: false, note: "模型档案缺失，无法确认输入模式能力。" };
  }
  const caps = profile.nativeCapabilities ?? {};
  const isImageModel = profile.modality === "image";
  if (mode === "v2v" || mode === "edit") {
    return {
      supported: false,
      note: `${profile.id} 档案未提供视频生视频/视频编辑专用执行通道；保留用户意图，不静默降级。`,
    };
  }
  if (mode === "t2i") {
    return isImageModel
      ? { supported: true, note: `${profile.id} 为图片模型，可直接承接 T2I。` }
      : { supported: false, note: `${profile.id} 为视频模型，T2I 模态不匹配，仅可作文本方案预检。` };
  }
  if (mode === "i2i") {
    if (!isImageModel) {
      return { supported: false, note: `${profile.id} 为视频模型，I2I 模态不匹配。` };
    }
    return {
      supported: true,
      note: `${profile.id} 为图片模型；编译器无蒙版参数，仅支持整图重做，不能承诺蒙版外不变。`,
    };
  }
  if (isImageModel) {
    return { supported: false, note: `${profile.id} 为图片模型，不支持 ${mode} 视频输入模式。` };
  }
  if (mode === "flf2v" || references.some((r) => r.role === "last_frame")) {
    if (caps.firstLastFrame === false) {
      return { supported: false, note: `${profile.id} 档案未声明首尾帧能力，尾帧意图会保留但可能不被模型承接。` };
    }
    if (caps.firstLastFrame === true) {
      return { supported: true, note: `${profile.id} 支持首尾帧 (firstLastFrame)。` };
    }
  }
  if (mode === "r2v" && caps.referenceAssets === false) {
    return { supported: false, note: `${profile.id} 档案未声明参考素材能力。` };
  }
  return { supported: true, note: `${profile.id} 支持 ${MODE_LABELS[mode]}。` };
}

function buildRequirementDispositions(
  registry: LexiconRegistry,
  elementIds: readonly string[],
  references: readonly CanonicalReference[],
  specs: Spec,
  compileResult: CompileResult,
  supportSummary: Readonly<Record<string, SupportLevel>>,
  mode: InputMode,
  options: AnalyzeModePreflightInput,
): RequirementDisposition[] {
  const out: RequirementDisposition[] = [];
  const promptText = compileResult.prompt ?? "";
  const params = compileResult.params ?? {};
  const negativeText = compileResult.negative ?? "";
  const blocked = compileResult.blocked.length > 0;
  const { language } = resolvePromptFormat(compileResult, options.language ? { language: options.language } : {});
  const seen = new Set<string>();
  const includeElement = (id: string) => {
    const el: Element | undefined = registry.getElement(id);
    const elementId = el?.id ?? id;
    if (seen.has(elementId)) return;
    seen.add(elementId);
    // The compiler's default prompt handling does not establish a support rating.
    const support: LibrarySupport | undefined = el
      ? el.support?.[compileResult.model] ?? "unannotated"
      : undefined;
    const item = {
      elementId,
      label: el ? `${el.name.zh} (${el.id})` : id,
      labelEn: el ? `${el.name.en} (${el.id})` : id,
      support,
    };
    if (blocked) {
      out.push({ ...item, destination: "blocked", handling: "unsupported",
        note: "主编译被防呆规则阻断，不产生生产输出。",
        noteEn: "Main compile is blocked by guardrails. No production output is available." });
      return;
    }
    const binding = el?.api_param_bindings?.[compileResult.model];
    const move = el?.id.startsWith("D3.MOVE.");
    const sound = el?.id.startsWith("SND.");
    // Use the compiler's chosen phrase. A profile's native support is not proof of an emitted field.
    const candidates = el ? [selectElementPhrase(el, compileResult.model, language, []),
      ...(!move && !sound ? [el.name.zh, el.name.en, el.prompt.zh, el.prompt.en] : []),
      ...(move && typeof binding === "string" && /^\[[^\]]+\]$/.test(binding) ? [binding] : []),
    ] : [id];
    const contains = (text: unknown) => typeof text === "string" && candidates.some(phrase =>
      phrase.trim() && text.toLowerCase().includes(phrase.trim().toLowerCase()));
    const before = out.length;
    if (contains(promptText)) {
      out.push({ ...item, destination: "prompt",
        handling: support === "prompt-weak" ? "prompt_weak" : support === "unsupported" ? "unsupported" : "prompt",
        ...(support === "unsupported" ? {
          note: "正文包含标为不支持的词条，请核对。", noteEn: "Present in the prompt despite unsupported status. Review manually.",
        } : {}) });
    }
    if (contains(negativeText)) {
      out.push({ ...item, destination: "negative", handling: "prompt" });
    }
    // Only name a structured field when its final value matches this element's binding.
    let field: string | undefined;
    if (move && el) {
      const camera: unknown = params.camera_control;
      const movement = params.camera_movement;
      if (typeof binding === "string" && camera && typeof camera === "object" &&
          "type" in camera && camera.type === binding) {
        field = "camera_control.type";
      } else if (typeof movement === "string" && movement && (typeof binding === "string"
        ? binding.split(/\s+/).includes("camera_movement=" + movement)
        : binding && typeof binding === "object" && "camera_movement" in binding && binding.camera_movement === movement)) {
        field = "camera_movement=" + movement;
      } else if (Array.isArray(params.concepts)) {
        const key = typeof binding === "string" ? binding.replace(/^key\s*=\s*/i, "").trim().replace(/\s+/g, "_") : undefined;
        const concept = params.concepts.find((c: unknown) => c && typeof c === "object" &&
          "key" in c && typeof c.key === "string" && (c.key === key || el.id.endsWith("." + c.key)));
        if (concept) field = "concepts · " + concept.key;
      }
    } else if (sound && contains(params.sound_effect_content)) {
      field = "sound_effect_content";
    }
    if (field) {
      const approximate = el?.id === "D3.MOVE.DOLLY.push_in" &&
        compileResult.warnings.some(w => w.code === "PIXVERSE_CAMERA_APPROXIMATION");
      out.push({ ...item, destination: "params", handling: "structured",
        label: item.label + " · " + field + (approximate ? "（近似）" : ""),
        labelEn: item.labelEn + " · " + field + (approximate ? " (approximate)" : ""),
        note: "结构化参数 " + field, noteEn: "Structured field " + field });
    }
    if (out.length === before) {
      out.push({ ...item, destination: "preview_only", handling: "ignored",
        note: "当前输出中未匹配到词条短语或对应参数，改写后请人工核对。",
        noteEn: "No matching phrase or field in the current output. Review any paraphrase manually." });
    }
  };
  for (const id of elementIds) includeElement(id);
  for (const id of Object.keys(supportSummary)) includeElement(id);
  const addSpec = (
    zh: string,
    en: string,
    destination: PreflightDestination,
    noteZh?: string,
    noteEn?: string,
  ) => {
    out.push({
      label: zh,
      labelEn: en,
      destination,
      ...(noteZh !== undefined ? { note: noteZh } : {}),
      ...(noteEn !== undefined ? { noteEn } : {}),
    });
  };
  // R07: specs are only listed when they are actually present in structured params (or used for routing).
  const paramSettings = (params as { settings?: Record<string, unknown> }).settings ?? {};
  const paramsHas = (key: string): boolean => Object.prototype.hasOwnProperty.call(params, key) || Object.prototype.hasOwnProperty.call(paramSettings, key);
  const specRoutingNote = (key: string, emitted: boolean, zh: string, en: string): { destination: PreflightDestination; noteZh: string; noteEn: string } => {
    if (blocked) {
      return { destination: "blocked", noteZh: zh, noteEn: en };
    }
    if (emitted) {
      return { destination: "params", noteZh: zh, noteEn: en };
    }
    return {
      destination: "preview_only",
      noteZh: "该规格未进入当前模型的结构化 params（未输出或由模型忽略）。",
      noteEn: "This spec was not emitted into structured params for the current model (not output or ignored).",
    };
  };
  // Some adapters encode both dimensions in one W*H or WxH parameter.
  const hasPixelSize = typeof params.size === "string" && /^\d+[*x]\d+$/i.test(params.size);
  if (specs.aspect_ratio !== undefined) {
    const emitted = paramsHas("aspect_ratio") || paramsHas("aspectRatio") || paramsHas("ratio") || hasPixelSize;
    const r = specRoutingNote("aspect_ratio", emitted, "D4 仅进入结构化 params/路由，不进入正文。", "D4 only enters structured params/routing, never prompt text.");
    addSpec("画幅比例 (aspect_ratio)", "Aspect ratio (aspect_ratio)", r.destination, r.noteZh, r.noteEn);
  }
  if (specs.duration_and_fps?.duration_sec !== undefined) {
    const emitted = compileResult.model === "luma"
      ? readCompiledDuration(compileResult) !== undefined
      : paramsHas("duration") || paramsHas("duration_sec") || paramsHas("durationSec") || paramsHas("durationSeconds");
    const r = specRoutingNote("duration", emitted, "D4 仅进入结构化 params，不进入正文。", "D4 only enters structured params, never prompt text.");
    addSpec("时长/帧率 (duration_and_fps)", "Duration / FPS (duration_and_fps)", r.destination, r.noteZh, r.noteEn);
  }
  if (specs.resolution_and_quality?.resolution !== undefined) {
    const emitted = paramsHas("resolution") || paramsHas("quality") || hasPixelSize;
    const r = specRoutingNote("resolution", emitted, "D4 仅进入结构化 params。", "D4 only enters structured params.");
    addSpec("分辨率与画质 (resolution_and_quality)", "Resolution & quality (resolution_and_quality)", r.destination, r.noteZh, r.noteEn);
  }
  if (specs.seed !== undefined) {
    const emitted = paramsHas("seed");
    const r = specRoutingNote("seed", emitted, "D4 仅进入结构化 params。", "D4 only enters structured params.");
    addSpec("随机种子 (seed)", "Seed (seed)", r.destination, r.noteZh, r.noteEn);
  }
  if (specs.audio_track_spec !== undefined) {
    const emitted = paramsHas("audio") || paramsHas("audio_track") || paramsHas("audioTrack");
    const r = specRoutingNote("audio", emitted, "D4 仅进入结构化 params。", "D4 only enters structured params.");
    addSpec("音轨规格 (audio_track_spec)", "Audio track spec (audio_track_spec)", r.destination, r.noteZh, r.noteEn);
  }
  if (specs.rights_and_compliance !== undefined) {
    addSpec("版权合规 (rights_and_compliance)", "Rights & compliance (rights_and_compliance)", blocked ? "blocked" : "params", "D4 仅进入路由/校验/元数据。", "D4 only enters routing/validation/metadata.");
  }
  if (specs.model_compatibility !== undefined) {
    addSpec("模型兼容路由 (model_compatibility)", "Model routing (model_compatibility)", blocked ? "blocked" : "params", "D4 仅进入路由/校验。", "D4 only enters routing/validation.");
  }
  for (const ref of references) {
    const roleZh = ROLE_LABELS[ref.role];
    const roleEn = ROLE_LABELS_EN[ref.role] ?? ref.role;
    out.push({
      label: `${roleZh}${ref.label ? ` · ${ref.label}` : ""}`,
      labelEn: `${roleEn}${ref.label ? ` · ${ref.label}` : ""}`,
      destination: blocked ? "blocked" : "reference_assets",
      ...(blocked
        ? { note: "主编译被阻断，参考素材不产生生产请求。", noteEn: "Main compile blocked; references produce no production request." }
        : { note: "参考素材按模型适配器映射到结构化 params 或正文指代。", noteEn: "References map to structured params or prompt references per adapter." }),
    });
  }
  for (const map of options.controlMaps ?? []) {
    out.push({
      label: `控制图 (${map.kind})`,
      labelEn: `Control map (${map.kind})`,
      destination: "control_map",
      note: map.uri ? `控制图 URI: ${map.uri}` : "控制图仅进入预演/控制包。",
      noteEn: map.uri ? `Control map URI: ${map.uri}` : "Control maps only enter preview/control pack.",
    });
  }
  for (const post of options.postProduction ?? []) {
    out.push({
      label: `后期处理 (${post.kind})`,
      labelEn: `Post production (${post.kind})`,
      destination: "post_production",
      ...(post.note !== undefined ? { note: post.note, noteEn: post.note } : {}),
    });
  }
  if (mode === "v2v" || mode === "edit") {
    out.push({
      label: "原视频/时间范围/保留项",
      labelEn: "Source video / time range / keep items",
      destination: "preview_only",
      note: "当前端无 v2v 执行通道，仅保留用户意图与文本方案，不自动抽帧转 i2v。",
      noteEn: "No local v2v execution channel; user intent and text plan are preserved, never auto-converted to frame-extracted i2v.",
    });
  }
  if (compileResult.negative !== undefined) {
    out.push({
      label: "负向约束 (negative_prompt)",
      labelEn: "Negative constraints (negative_prompt)",
      destination: "negative",
      note: "负向约束按模型 negativePolicy 进入 negative 字段或正向改写。",
      noteEn: "Negative constraints enter the negative field or are rewritten positively per model policy.",
    });
  }
  return out;
}

function buildExports(
  compileStatus: "compiled" | "blocked",
  mode: InputMode,
  blockedReasons: readonly string[],
): PreflightExportType[] {
  const reason = blockedReasons.length > 0 ? blockedReasons.join("; ") : undefined;
  const productionAvailable = compileStatus === "compiled";
  return [
    {
      id: "zsx-manifest-json",
      label: "生产清单 JSON (.zsx-manifest.json)",
      available: productionAvailable,
      ...(reason !== undefined ? { reason } : {}),
    },
    {
      id: "markdown-shot-sheet",
      label: "导演分镜表 Markdown (.md)",
      available: productionAvailable,
      ...(reason !== undefined ? { reason } : {}),
    },
    {
      id: "csv-shot-sheet",
      label: "导演分镜表 CSV (.csv)",
      available: productionAvailable,
      ...(reason !== undefined ? { reason } : {}),
    },
    {
      id: "comfyui-control-pack",
      label: "ComfyUI 控制包 (.comfyui-control-pack.json)",
      available: productionAvailable,
      ...(reason !== undefined ? { reason } : {}),
    },
    {
      id: "fcpxml",
      label: "FCPXML 时间线 (.fcpxml)",
      available: productionAvailable,
      ...(reason !== undefined ? { reason } : {}),
    },
    {
      id: "batch-prompts-txt",
      label: "批量提示词文本 (.txt)",
      available: productionAvailable,
      ...(reason !== undefined ? { reason } : {}),
    },
    {
      id: "zsx-project-archive",
      label: "工程归档 (.zsx.json)",
      available: true,
      note: "草稿归档始终可保存以便继续编辑。",
    } as PreflightExportType,
    {
      id: "single-prompt-text",
      label: "单镜提示词文本",
      available: productionAvailable,
      ...(reason !== undefined ? { reason } : {}),
    },
    {
      id: "single-params-json",
      label: "单镜结构化参数 JSON",
      available: productionAvailable,
      ...(reason !== undefined ? { reason } : {}),
    },
  ];
}

function resolveMeasured(
  input: AnalyzeModePreflightInput,
  model: string,
  version: string,
  mode: InputMode,
): { readonly status: MeasuredStatus; readonly reason: string; readonly reasonEn: string } {
  const key = `${model}@${version}:${mode}`;
  const evidence = input.measured?.[key] ?? input.capabilities?.evidence?.[key];
  if (evidence) {
    return {
      status: evidence.status,
      reason:
        evidence.note ??
        (evidence.observedAt !== undefined
          ? `显式实测证据 (${evidence.status})，观测时间 ${evidence.observedAt}。`
          : `显式实测证据 (${evidence.status})。`),
      reasonEn:
        evidence.note ??
        (evidence.observedAt !== undefined
          ? `Explicit measured evidence (${evidence.status}), observed at ${evidence.observedAt}.`
          : `Explicit measured evidence (${evidence.status}).`),
    };
  }
  return {
    status: "unverified",
    reason: "未提供该模型/版本/模式在运营商侧的真实调用实测证据；不得声称已通过。",
    reasonEn:
      "No live provider-side measured evidence for this model/version/mode; must not be claimed as verified.",
  };
}

export function resolvePreflightVersion(registry: LexiconRegistry, model: TargetModelId, requested?: string): string {
  return resolveModelVersion(registry, model, requested);
}

/**
 * Analyzes one shot/task preflight without mutating caller input or triggering side effects.
 */
export function analyzeModePreflight(input: AnalyzeModePreflightInput): ModePreflightResult {
  const requestedMode = input.requestedMode ?? input.mode ?? input.specs.input_mode ?? "t2v";
  const mode = input.mode ?? input.specs.input_mode ?? "t2v";
  const family = MODE_FAMILY[mode];
  const references = input.references ?? [];
  const recipeIds = input.recipeIds ?? [];
  const specsForCompile = {
    ...input.specs,
    input_mode: mode,
  } as Spec;
  let compiled: CompileResult;
  if (input.compileResult) {
    // R07: reuse the authoritative compile result the user actually sees (same final route,
    // prompt, params, warnings and blocked list) instead of running a divergent second compile.
    compiled = input.compileResult;
  } else {
    const compiler = createCompiler(input.registry);
    const compileInput = {
      elementIds: [...input.elementIds],
      recipeIds: [...recipeIds],
      specs: specsForCompile,
      targetModel: input.targetModel,
      ...(input.modelVersion !== undefined ? { modelVersion: input.modelVersion } : {}),
      ...(input.language !== undefined ? { language: input.language } : {}),
      ...(input.subjectGroups && input.subjectGroups.length > 0
        ? { subjectGroups: input.subjectGroups.map((g) => ({ ...g })) }
        : {}),
      ...(input.dialogue && input.dialogue.length > 0 ? { dialogue: input.dialogue } : {}),
      ...(input.freeText !== undefined
        ? {
            canonicalOverrides: {
              ...(references.length > 0 ? { references: [...references] } : {}),
              freeText: { ...input.freeText },
            },
          }
        : references.length > 0
          ? { canonicalOverrides: { references: [...references] } }
          : {}),
      ...(input.hasReferenceAssets !== undefined
        ? { hasReferenceAssets: input.hasReferenceAssets }
        : references.length > 0
          ? { hasReferenceAssets: true }
          : {}),
    } as Parameters<ReturnType<typeof createCompiler>["compile"]>[0];
    compiled = compiler.compile(compileInput);
  }
  const effectiveVersion = compiled.modelVersion ?? resolvePreflightVersion(input.registry, compiled.model, compiled.routedFromModel === undefined ? input.modelVersion : undefined);
  const profile = input.registry.getModelProfile(compiled.model);
  const compileStatus: "compiled" | "blocked" = compiled.blocked.length > 0 ? "blocked" : "compiled";
  const warnings = [...compiled.warnings];
  const warningsEn = compiled.warnings.map((w) => ({ code: w.code, message: w.message }));
  const modeNotes: ModeNote[] = [];
  const supportSummary = compiled.supportSummary ?? {};
  const support = modelSupportsMode(profile, mode, references);
  modeNotes.push({
    code: "MODEL_MODE_CAPABILITY",
    severity: support.supported ? "info" : "warning",
    message: support.note,
    messageEn: profile
      ? support.supported
        ? `${profile.id} supports ${MODE_LABELS_EN[mode]}.`
        : `${profile.id} does not declare support for ${MODE_LABELS_EN[mode]}.`
      : support.note,
  });
  const modality: ModePreflightResult["modality"] = profile?.modality ?? "unknown";
  const isImageModel = profile?.modality === "image";
  if (family === "t2i" && profile && !isImageModel) {
    modeNotes.push({
      code: "MODE_MODALITY_MISMATCH",
      severity: "warning",
      message: `T2I 目标模型 ${profile.id} 为 ${profile.modality} 模型，模态不匹配。`,
      messageEn: `T2I target model ${profile.id} is a ${profile.modality} model; modality mismatch.`,
    });
  }
  if (family === "i2i") {
    if (references.length === 0 && !input.hasReferenceAssets) {
      modeNotes.push({
        code: "I2I_MISSING_BASE_IMAGE",
        severity: "warning",
        message: "I2I 缺少底图参考；请补充 reference_image 后再生成。",
        messageEn: "I2I is missing a base image reference; add a reference_image before generating.",
      });
    }
    modeNotes.push({
      code: "I2I_NO_MASK_CHANNEL",
      severity: "info",
      message: "编译器无蒙版参数通道，I2I 仅支持整图重做，不能承诺蒙版外不变。",
      messageEn: "The compiler has no mask parameter channel; I2I redoes the whole image and cannot promise unmasked areas stay unchanged.",
    });
  }
  if (family === "v2v") {
    modeNotes.push({
      code: "V2V_NO_LOCAL_EXECUTION",
      severity: "warning",
      message:
        "当前端无 v2v 视频生视频执行通道；保留原视频/时间范围/保留项意图，不会静默转成抽帧后 i2v。",
      messageEn:
        "No local v2v execution channel; source video/time range/keep-item intent is preserved and never silently converted to frame-extracted i2v.",
    });
  }
  if (input.freeText) {
    const leakZh = detectD4LeakInFreeText(input.freeText.zh);
    const leakEn = detectD4LeakInFreeText(input.freeText.en);
    if (leakZh || leakEn) {
      modeNotes.push({
        code: "D4_FREETEXT_LEAK_DETECTED",
        severity: "warning",
        message: `自由文本含 D4 规格泄漏：${leakZh ?? leakEn}`,
        messageEn: `Free text contains D4 spec leakage: ${leakZh ?? leakEn}`,
      });
    }
  }
  if (compiled.routedFromModel !== undefined) {
    modeNotes.push({
      code: "MODEL_ROUTED_FALLBACK",
      severity: "info",
      message: `目标模型 ${compiled.routedFromModel} 已路由至 ${compiled.model}@${effectiveVersion}。`,
      messageEn: `Target model ${compiled.routedFromModel} was routed to ${compiled.model}@${effectiveVersion}.`,
    });
  }
  if (requestedMode !== mode) {
    modeNotes.push({
      code: "MODE_OVERRIDDEN_BY_LOCK",
      severity: "info",
      message: `配方/有效规格锁定将模式由 ${MODE_LABELS[requestedMode]} 调整为 ${MODE_LABELS[mode]}。`,
      messageEn: `Recipe/effective spec lock changed the mode from ${MODE_LABELS_EN[requestedMode]} to ${MODE_LABELS_EN[mode]}.`,
    });
  }
  const checklist = buildModeRequirementChecklist(mode, references);
  for (let i = 0; i < checklist.warnings.length; i += 1) {
    const w = checklist.warnings[i]!;
    const wEn = checklist.warningsEn?.[i] ?? w;
    modeNotes.push({ code: "MODE_REQUIREMENT_WARNING", severity: "warning", message: w, messageEn: wEn });
  }
  const capabilities = input.capabilities ?? resolvePreflightCapabilities("web");
  const blockedReasons = compiled.blocked.map((b) => `${b.ruleId}: ${b.message}`);
  const exports = buildExports(compileStatus, mode, blockedReasons);
  const canDispatchByCompiler =
    compileStatus === "compiled" && compiled.prompt.trim().length > 0;
  const executable =
    canDispatchByCompiler &&
    capabilities.runtime === "desktop" &&
    capabilities.nativeBridge &&
    capabilities.dispatchEnabled &&
    capabilities.allowPaidApiDispatch === true;
  const localExecution: LocalExecutionState = {
    executable,
    path: executable ? "desktop-native" : "none",
    reason: executable
      ? "桌面端已启用原生桥接与付费派发，且编译器无阻断。"
      : compileStatus === "blocked"
        ? "编译被防呆规则阻断，禁止派发。"
        : family === "v2v"
          ? "当前端无 v2v 视频生视频执行通道；保留用户意图，不会自动转成抽帧后 i2v。"
          : capabilities.runtime !== "desktop" || !capabilities.nativeBridge
            ? "当前端未接入原生生成派发（Web 仅可导出交接）；不会自动调用付费服务。"
            : "桌面端付费派发未启用（allowPaidApiDispatch=false），仅可导出交接。",
    reasonEn: executable
      ? "Desktop native bridge and paid dispatch are enabled and the compiler is not blocked."
      : compileStatus === "blocked"
        ? "Compile is blocked by guardrails; dispatch is forbidden."
        : family === "v2v"
          ? "No local v2v execution channel; user intent is preserved and never auto-converted to frame-extracted i2v."
          : capabilities.runtime !== "desktop" || !capabilities.nativeBridge
            ? "This runtime has no native generation dispatch (Web can only export for handoff); no paid service is called automatically."
            : "Desktop paid dispatch is disabled (allowPaidApiDispatch=false); export for handoff only.",
    fallback: executable ? "none" : "offline-handoff",
  };
  const measured = resolveMeasured(input, compiled.model, effectiveVersion, mode);
  const requirementDispositions = buildRequirementDispositions(
    input.registry,
    input.elementIds,
    references,
    specsForCompile,
    compiled,
    supportSummary,
    mode,
    input,
  );
  const preservedIntent: PreservedIntent = {
    requestedModel: String(input.targetModel),
    ...(input.modelVersion !== undefined ? { requestedVersion: input.modelVersion } : {}),
    mode,
    ...(input.preservedIntent?.sourceVideoUri !== undefined
      ? { sourceVideoUri: input.preservedIntent.sourceVideoUri }
      : {}),
    ...(input.preservedIntent?.keepMotion !== undefined
      ? { keepMotion: input.preservedIntent.keepMotion }
      : {}),
    ...(input.preservedIntent?.keepSubject !== undefined
      ? { keepSubject: input.preservedIntent.keepSubject }
      : {}),
    ...(input.preservedIntent?.changePart !== undefined
      ? { changePart: input.preservedIntent.changePart }
      : {}),
    ...(input.preservedIntent?.keepOriginalAudio !== undefined
      ? { keepOriginalAudio: input.preservedIntent.keepOriginalAudio }
      : {}),
    rawSpecs: specsForCompile,
  };
  return {
    requestedModel: String(input.targetModel),
    ...(input.modelVersion !== undefined ? { requestedVersion: input.modelVersion } : {}),
    effectiveModel: compiled.model,
    effectiveVersion,
    ...(compiled.routedFromModel !== undefined ? { routedFromModel: compiled.routedFromModel } : {}),
    requestedMode,
    mode,
    family,
    modality,
    compileStatus,
    compiled,
    supportSummary,
    requirementDispositions,
    exports,
    localExecution,
    measuredStatus: measured.status,
    measuredReason: measured.reason,
    measuredReasonEn: measured.reasonEn,
    warnings,
    warningsEn,
    blocked: compiled.blocked,
    ...(compiled.lockedSlots !== undefined ? { lockedSlots: compiled.lockedSlots } : {}),
    modeNotes,
    preservedIntent,
    recipeIds,
    elementIds: input.elementIds,
  };
}

/** Derives fail-closed action gates from a preflight result. */
export function resolvePreflightActions(result: ModePreflightResult): PreflightActions {
  const blockedReason =
    result.blocked.length > 0
      ? `Blocked by compiler guardrails: ${result.blocked.map((b) => b.ruleId).join(", ")}`
      : undefined;
  const emptyPromptReason =
    result.compiled.prompt.trim().length === 0 ? "Compiled prompt is empty." : undefined;
  const productionReason = blockedReason ?? emptyPromptReason ?? productionFailure(result.compiled);
  const dispatchReason =
    productionReason ??
    (!result.localExecution.executable ? result.localExecution.reason : undefined);
  return {
    canCopy: productionReason === undefined,
    canAdopt: productionReason === undefined,
    canExportProduction: productionReason === undefined,
    canDispatch: dispatchReason === undefined,
    canEditDraft: true,
    reasons: {
      copy: productionReason,
      adopt: productionReason,
      exportProduction: productionReason,
      dispatch: dispatchReason,
    },
  };
}

/** Side-effect-free gate for UI actions; returns the deterministic decision before invoking anything. */
export function applyPreflightActionGate(
  result: ModePreflightResult,
  action: PreflightActionKind,
): PreflightActionGate {
  const actions = resolvePreflightActions(result);
  if (action === "copy") {
    return actions.canCopy
      ? { allowed: true, sideEffect: false }
      : { allowed: false, reason: actions.reasons.copy, sideEffect: false };
  }
  if (action === "adopt") {
    return actions.canAdopt
      ? { allowed: true, sideEffect: false }
      : { allowed: false, reason: actions.reasons.adopt, sideEffect: false };
  }
  if (action === "exportProduction") {
    return actions.canExportProduction
      ? { allowed: true, sideEffect: false }
      : { allowed: false, reason: actions.reasons.exportProduction, sideEffect: false };
  }
  return actions.canDispatch
    ? { allowed: true, sideEffect: false }
    : { allowed: false, reason: actions.reasons.dispatch, sideEffect: false };
}

/** Lists only the derived differences when switching target model/version; caller inputs stay untouched. */
export function compareModelPreflight(
  a: ModePreflightResult,
  b: ModePreflightResult,
): { readonly same: boolean; readonly changes: readonly { field: string; from: string; to: string }[] } {
  const changes: Array<{ field: string; from: string; to: string }> = [];
  const add = (field: string, from: unknown, to: unknown) => {
    const left = typeof from === "string" ? from : JSON.stringify(from ?? null);
    const right = typeof to === "string" ? to : JSON.stringify(to ?? null);
    if (left !== right) {
      changes.push({ field, from: left, to: right });
    }
  };
  add("effectiveModel", a.effectiveModel, b.effectiveModel);
  add("effectiveVersion", a.effectiveVersion, b.effectiveVersion);
  add("compileStatus", a.compileStatus, b.compileStatus);
  add("measuredStatus", a.measuredStatus, b.measuredStatus);
  add("localExecution.executable", a.localExecution.executable, b.localExecution.executable);
  add("prompt", a.compiled.prompt, b.compiled.prompt);
  add("params", a.compiled.params, b.compiled.params);
  add("warnings", a.warnings.map((w) => w.code), b.warnings.map((w) => w.code));
  add("blocked", a.blocked.map((x) => x.ruleId), b.blocked.map((x) => x.ruleId));
  return { same: changes.length === 0, changes };
}

/** Checks required reference roles for a mode and reports missing roles/conflicts. */
export function buildModeRequirementChecklist(
  mode: InputMode,
  references: readonly CanonicalReference[],
): ModeRequirementChecklist {
  const requiredRoles = MODE_REQUIRED_ROLES[mode] ?? [];
  const required = requiredRoles.map((role) => ({
    role,
    present: references.some((r) => r.role === role),
    label: ROLE_LABELS[role],
  }));
  const warnings: string[] = [];
  const warningsEn: string[] = [];
  const conflicts: Array<{ ruleId: string; message: string; userDecisionRequired: boolean }> = [];
  for (const req of required) {
    if (!req.present) {
      warnings.push(`${MODE_LABELS[mode]} 缺少必需输入：${req.label}。`);
      warningsEn.push(`${MODE_LABELS_EN[mode]} is missing required input: ${ROLE_LABELS_EN[req.role]}.`);
    }
  }
  const hasRefImage = references.some((r) => r.role === "reference_image");
  if (mode === "flf2v" && hasRefImage) {
    conflicts.push({
      ruleId: "FLF2V_REFERENCE_MIX",
      message: "首尾帧模式同时携带参考图：Wan/Hailuo 等模型会硬拦截，请确认是否移除参考图或改用 r2v。",
      userDecisionRequired: true,
    });
  }
  if (mode === "i2i" && references.some((r) => r.role === "first_frame" || r.role === "last_frame")) {
    conflicts.push({
      ruleId: "I2I_FRAME_ROLE_CONFLICT",
      message: "I2I 底图应使用 reference_image；首帧/尾帧角色不适用于图片模型。",
      userDecisionRequired: true,
    });
  }
  return { required, warnings, warningsEn, conflicts };
}

/** Re-exported helper for callers that already have a Spec and want the resolved effective specs. */
export function resolveModePreflightSpecs(
  project: { readonly defaultSpecs?: Spec | undefined; readonly timeline: { readonly fps: number; readonly aspectRatio: string } },
  shot: { readonly specs?: Partial<Spec> | undefined; readonly durationSec: number },
): { readonly specs: Spec; readonly inputMode: InputMode } {
  return resolveEffectiveShotSpecs(
    { defaultSpecs: project.defaultSpecs, timeline: project.timeline } as Parameters<typeof resolveEffectiveShotSpecs>[0],
    { specs: shot.specs, durationSec: shot.durationSec } as Parameters<typeof resolveEffectiveShotSpecs>[1],
  );
}
