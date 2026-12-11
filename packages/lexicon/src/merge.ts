import {
  ElementSchema,
  ModelProfileSchema,
  RecipeSchema,
  SpecItemSchema,
  validateLayerIsolation,
  type AspectRatio,
  type Element,
  type ModelOverride,
  type ModelProfile,
  type NativeTemplateBinding,
  type Recipe,
  type SpecItem,
  type SupportLevel,
  type TargetModelId,
} from "@zsx/spec";
import { mergeBuiltinDialogueElements } from "./builtin-elements.js";
import { parseCoreResearchMarkdown, type CoreParsedElement, type CoreRecipeLockRule } from "./core-parser.js";
import { parseCsvObjects } from "./csv.js";
import { ensureUniqueId, mapLegacyId, sanitizeSemanticSegment, toSemanticSlug } from "./id-mapper.js";
import { inheritDefaultConflictRules, mergeConflictRules } from "./inheritance.js";

export interface LexiconRawSources {
  readonly perRoleCsv: string;
  readonly perActCsv: string;
  readonly worldStyleCsv: string;
  readonly avCameraCsv: string;
  readonly elemPermodelLongCsv?: string;
  readonly cameraMappingCsv?: string;
  readonly styleMappingCsv?: string;
  readonly recipesCsv?: string;
  readonly recipesPermodelCsv?: string;
  readonly modelProfilesCsv?: string;
  readonly coreResearchMd?: string;
}

export interface ReviewQueueItem {
  readonly extended_id: string;
  readonly raw_id: string;
  readonly extended_name_zh: string;
  readonly extended_name_en: string;
  readonly core_id: string;
  readonly core_name_zh: string;
  readonly core_name_en: string;
  readonly dimension: string;
  readonly field: string;
  readonly similarity: number;
  readonly match_basis: string;
  readonly status: "needs_review";
}

export interface MergeReport {
  readonly version: string;
  readonly generatedAt: string;
  readonly inputCounts: {
    readonly rawElementCsvRows: number;
    readonly strippedRatioCount: number;
    readonly extendedElementsInput: number;
    readonly coreElementsInput: number;
    readonly coreSpecsInput: number;
    readonly recipesInput: number;
    readonly recipesPermodelRows: number;
    readonly elemPermodelRows: number;
    readonly cameraMappingRows: number;
    readonly styleMappingRows: number;
    readonly modelProfileRows: number;
  };
  readonly mergeCounts: {
    readonly tier1ExactMerged: number;
    readonly tier2FuzzyReviewQueued: number;
    readonly tier3ExtendedInherited: number;
    readonly tier3CoreOnlyRetained: number;
  };
  readonly outputCounts: {
    readonly elementsTotal: number;
    readonly elementsCore: number;
    readonly elementsExtended: number;
    readonly specsTotal: number;
    readonly specsRatioStripped: number;
    readonly recipesTotal: number;
    readonly modelsTotal: number;
  };
  readonly inheritedRuleCounts: Record<string, number>;
  readonly disambiguatedIds: Array<{ originalCandidate: string; assignedId: string }>;
}

export interface MergedLexiconBundle {
  readonly elements: Element[];
  readonly specs: SpecItem[];
  readonly recipes: Recipe[];
  readonly models: ModelProfile[];
  readonly reviewQueue: ReviewQueueItem[];
  readonly report: MergeReport;
}

const DEFAULT_VERSION = "0.1.0";

const VIDEO_MODELS: readonly TargetModelId[] = [
  "kling",
  "seedance",
  "hailuo",
  "vidu",
  "wan",
  "pixverse",
  "veo",
  "runway",
  "luma",
  "pika",
];

const MODEL_VENDOR_META: Record<string, { vendor: string; nameZh: string; nameEn: string; modality: "video" | "multimodal" }> = {
  kling: { vendor: "Kuaishou", nameZh: "可灵 Kling", nameEn: "Kling", modality: "multimodal" },
  seedance: { vendor: "ByteDance", nameZh: "即梦 Seedance", nameEn: "Seedance", modality: "multimodal" },
  hailuo: { vendor: "MiniMax", nameZh: "海螺 Hailuo", nameEn: "Hailuo", modality: "video" },
  vidu: { vendor: "Shengshu", nameZh: "Vidu", nameEn: "Vidu", modality: "multimodal" },
  wan: { vendor: "Alibaba", nameZh: "通义万相 Wan", nameEn: "Wan", modality: "video" },
  pixverse: { vendor: "PixVerse", nameZh: "PixVerse 拍我AI", nameEn: "PixVerse", modality: "video" },
  veo: { vendor: "Google", nameZh: "Google Veo", nameEn: "Google Veo", modality: "video" },
  runway: { vendor: "Runway", nameZh: "Runway Gen-4", nameEn: "Runway", modality: "video" },
  luma: { vendor: "Luma AI", nameZh: "Luma Ray", nameEn: "Luma Ray", modality: "video" },
  pika: { vendor: "Pika", nameZh: "Pika", nameEn: "Pika", modality: "video" },
};

const EN_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "with",
  "in",
  "on",
  "to",
  "for",
  "by",
  "as",
  "is",
  "are",
  "at",
  "from",
]);

function normalizeZh(text: string): string {
  return text
    .toLowerCase()
    .replace(/（[^）]*）|\([^)]*\)/g, "")
    .replace(/[\s\-_/·、，,。.：:;；!！?？"'`~]+/g, "")
    .replace(/[的与和及]/g, "");
}

function normalizeEnTokens(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/\([^)]*\)|（[^）]*）/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!cleaned) {
    return [];
  }
  return cleaned
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !EN_STOPWORDS.has(tok));
}

function normalizeEnTokenSetKey(text: string): string {
  const unique = Array.from(new Set(normalizeEnTokens(text))).sort();
  return unique.join(" ");
}

function getEnMatchKeys(text: string): string[] {
  const keys = new Set<string>();
  const full = normalizeEnString(text);
  if (full) {
    keys.add(full);
  }
  const fullSet = normalizeEnTokenSetKey(text);
  if (fullSet) {
    keys.add(`set:${fullSet}`);
  }
  for (const variant of text.split("/")) {
    const vNorm = normalizeEnString(variant);
    if (vNorm) {
      keys.add(vNorm);
    }
    const vSet = normalizeEnTokenSetKey(variant);
    if (vSet) {
      keys.add(`set:${vSet}`);
    }
  }
  return Array.from(keys);
}

function getZhMatchKeys(text: string): string[] {
  const keys = new Set<string>();
  const full = normalizeZh(text);
  if (full) {
    keys.add(full);
  }
  for (const variant of text.split("/")) {
    const vNorm = normalizeZh(variant);
    if (vNorm) {
      keys.add(vNorm);
    }
  }
  return Array.from(keys);
}

function normalizeEnString(text: string): string {
  return normalizeEnTokens(text).join(" ");
}

function diceBigrams(a: string, b: string): number {
  if (!a || !b) {
    return 0;
  }
  if (a === b) {
    return 1;
  }
  if (a.length < 2 || b.length < 2) {
    const setA = new Set(a.split(""));
    const setB = new Set(b.split(""));
    let inter = 0;
    for (const ch of setA) {
      if (setB.has(ch)) {
        inter += 1;
      }
    }
    return (2 * inter) / (setA.size + setB.size);
  }

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      intersection += 1;
      bigramsA.set(bg, count - 1);
    }
  }
  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

function tokenJaccard(tokensA: readonly string[], tokensB: readonly string[]): number {
  if (tokensA.length === 0 || tokensB.length === 0) {
    return 0;
  }
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) {
      inter += 1;
    }
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

function computeSimilarity(
  extZh: string,
  extEn: string,
  coreZh: string,
  coreEn: string,
): { similarity: number; basis: string } {
  const nExtZh = normalizeZh(extZh);
  const nCoreZh = normalizeZh(coreZh);
  const zhSim = diceBigrams(nExtZh, nCoreZh);

  const extVariants = extEn.split("/").map((v) => normalizeEnTokens(v));
  const coreVariants = coreEn.split("/").map((v) => normalizeEnTokens(v));
  let enSim = tokenJaccard(normalizeEnTokens(extEn), normalizeEnTokens(coreEn));
  for (const ev of extVariants) {
    for (const cv of coreVariants) {
      const s = tokenJaccard(ev, cv);
      if (s > enSim) {
        enSim = s;
      }
    }
  }
  const enCharSim = diceBigrams(normalizeEnString(extEn), normalizeEnString(coreEn));
  const bestEn = Math.max(enSim, enCharSim * 0.94);

  if (zhSim >= bestEn) {
    return { similarity: zhSim, basis: "zh_bigram" };
  }
  return { similarity: bestEn, basis: "en_token_bigram" };
}

export const META_ANNOTATION_PATTERN =
  /camera_control|or prompt|4\.0 prompt:|h3 prompt:|legacy:|template '|verify via|config\.|type=|手调映射|…|\.\.\.|=|prompt:|^-camera\b|\bverify\b|\(combined|\(note:|\[[^\]]+\]/i;

export function isMetaAnnotationText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return false;
  }
  return META_ANNOTATION_PATTERN.test(trimmed);
}

function parseMappingCell(cell: string): {
  support?: SupportLevel;
  binding?: unknown;
  prompt?: string;
} {
  const trimmed = cell.trim();
  if (!trimmed) {
    return {};
  }
  if (trimmed.startsWith("native")) {
    const colonIdx = trimmed.indexOf(":");
    const body = colonIdx >= 0 ? trimmed.slice(colonIdx + 1).trim() : trimmed;
    return { support: "native", binding: body || trimmed, prompt: body || trimmed };
  }
  if (trimmed.startsWith("prompt-weak:")) {
    const body = trimmed.slice("prompt-weak:".length).trim();
    return { support: "prompt-weak", prompt: body || trimmed };
  }
  if (trimmed.startsWith("prompt:")) {
    const body = trimmed.slice("prompt:".length).trim();
    return { support: "prompt", prompt: body || trimmed };
  }
  return { prompt: trimmed };
}

function tryParseJsonValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function buildSupportAndOverrides(
  permodelRows: Map<string, Array<Record<string, string>>>,
  mappingRow: Record<string, string> | undefined,
  rawId: string,
): {
  support?: Record<string, SupportLevel>;
  overrides?: Record<string, ModelOverride>;
  apiParamBindings?: Record<string, unknown>;
} {
  const support: Record<string, SupportLevel> = {};
  const overrides: Record<string, ModelOverride> = {};
  const apiParamBindings: Record<string, unknown> = {};

  const rows = permodelRows.get(rawId) ?? [];
  for (const r of rows) {
    const model = (r["model"] ?? "").trim();
    if (!model) {
      continue;
    }
    const rawSup = (r["support"] ?? "").trim();
    if (
      rawSup === "native" ||
      rawSup === "prompt" ||
      rawSup === "prompt-weak" ||
      rawSup === "unsupported"
    ) {
      support[model] = rawSup;
    }
    const prompt = (r["prompt"] ?? "").trim();
    const notes = (r["notes"] ?? "").trim();
    if (prompt.length > 0 && !isMetaAnnotationText(prompt)) {
      overrides[model] = {
        prompt,
        ...(notes ? { notes } : {}),
      };
    }
    const nativeParam = tryParseJsonValue(r["native_param"] ?? "");
    if (nativeParam !== undefined) {
      apiParamBindings[model] = nativeParam;
    }
  }

  if (mappingRow) {
    for (const model of VIDEO_MODELS) {
      const cell = mappingRow[model] ?? "";
      const parsed = parseMappingCell(cell);
      if (parsed.support && !support[model]) {
        support[model] = parsed.support;
      }
      if (parsed.binding !== undefined && apiParamBindings[model] === undefined) {
        apiParamBindings[model] = parsed.binding;
      }
      if (parsed.prompt && !overrides[model]) {
        const cleanPrompt = parsed.prompt.trim();
        if (cleanPrompt.length > 0 && !isMetaAnnotationText(cleanPrompt)) {
          overrides[model] = { prompt: cleanPrompt };
        }
      }
    }
  }

  return {
    ...(Object.keys(support).length > 0 ? { support } : {}),
    ...(Object.keys(overrides).length > 0 ? { overrides } : {}),
    ...(Object.keys(apiParamBindings).length > 0 ? { apiParamBindings } : {}),
  };
}

function parseAspectRatiosFromText(text: string): AspectRatio[] {
  const matches = text.match(/(?:\d+:\d+|adaptive)/g) ?? [];
  const valid = matches.filter((m): m is AspectRatio => /^(?:\d+:\d+|adaptive)$/.test(m));
  return Array.from(new Set(valid));
}

function sanitizePublicSources(sources: readonly string[] | undefined): string[] | undefined {
  if (!sources || sources.length === 0) {
    return undefined;
  }
  const cleaned = sources
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length > 0 &&
        !s.includes("AI视频提示词中台架构调研") &&
        !s.startsWith("research/") &&
        !s.startsWith("docs/PRD") &&
        !s.startsWith("docs/CONTEXT_SUMMARY") &&
        !s.startsWith("docs/ARCHITECTURE"),
    );
  return cleaned.length > 0 ? cleaned : undefined;
}

const IMAGE_MODEL_PROFILES: readonly ModelProfile[] = [
  {
    id: "midjourney",
    modality: "image",
    vendor: "Midjourney",
    name: { zh: "Midjourney", en: "Midjourney" },
    lifecycle: "active",
    versions: [{ version: "v7", lifecycle: "active", isDefault: true }],
    language: { preferred: "en", supported: ["en"] },
    maxLength: { unit: "chars", limit: 1500 },
    negativePolicy: { mode: "cli_flag_no", cliFlag: "--no" },
    nativeCapabilities: {
      cliParameters: true,
      seed: true,
      referenceAssets: true,
    },
    constraints: {
      aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9", "3:2", "2:3"],
      supportsAdaptiveRatio: false,
    },
    sources: ["https://docs.midjourney.com/hc/en-us/articles/32023408776205-Parameter-List"],
  },
  {
    id: "seedream",
    modality: "image",
    vendor: "ByteDance",
    name: { zh: "即梦图片 Seedream", en: "Seedream" },
    lifecycle: "active",
    versions: [{ version: "4.0", lifecycle: "active", isDefault: true }],
    language: { preferred: "bilingual", supported: ["zh", "en"] },
    maxLength: { unit: "chars", limit: 2000 },
    negativePolicy: { mode: "dedicated_field", fieldName: "negative_prompt" },
    nativeCapabilities: {
      seed: true,
      referenceAssets: true,
    },
    constraints: {
      aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9", "3:2", "2:3"],
      resolutions: ["1080p", "2k", "4k"],
      supportsAdaptiveRatio: false,
    },
    sources: ["https://www.volcengine.com/docs/82379/1541523"],
  },
  {
    id: "nano_banana",
    modality: "image",
    vendor: "Google",
    name: { zh: "Nano Banana (Gemini Image)", en: "Nano Banana" },
    lifecycle: "active",
    versions: [{ version: "gemini-2.5-flash-image", lifecycle: "active", isDefault: true }],
    language: { preferred: "en", supported: ["en", "zh"] },
    maxLength: { unit: "chars", limit: 2500 },
    negativePolicy: { mode: "positive_rewrite" },
    nativeCapabilities: {
      referenceAssets: true,
      seed: true,
    },
    constraints: {
      aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsAdaptiveRatio: false,
    },
    sources: ["https://ai.google.dev/gemini-api/docs/image-generation"],
  },
  {
    id: "gpt_image",
    modality: "image",
    vendor: "OpenAI",
    name: { zh: "GPT Image", en: "GPT Image" },
    lifecycle: "active",
    versions: [{ version: "gpt-image-1", lifecycle: "active", isDefault: true }],
    language: { preferred: "bilingual", supported: ["en", "zh"] },
    maxLength: { unit: "chars", limit: 4000 },
    negativePolicy: { mode: "positive_rewrite" },
    nativeCapabilities: {
      referenceAssets: true,
    },
    constraints: {
      aspectRatios: ["1:1", "16:9", "9:16", "3:2", "2:3"],
      resolutions: ["1080p"],
      supportsAdaptiveRatio: false,
    },
    sources: ["https://platform.openai.com/docs/guides/image-generation"],
  },
  {
    id: "flux",
    modality: "image",
    vendor: "Black Forest Labs",
    name: { zh: "FLUX", en: "FLUX" },
    lifecycle: "active",
    versions: [{ version: "flux-1.1-pro", lifecycle: "active", isDefault: true }],
    language: { preferred: "en", supported: ["en"] },
    maxLength: { unit: "chars", limit: 2500 },
    negativePolicy: { mode: "positive_rewrite" },
    nativeCapabilities: {
      seed: true,
      referenceAssets: true,
    },
    constraints: {
      aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9", "9:21"],
      resolutions: ["1080p", "2k"],
      supportsAdaptiveRatio: false,
    },
    sources: ["https://docs.bfl.ml/"],
  },
  {
    id: "qwen_image",
    modality: "image",
    vendor: "Alibaba",
    name: { zh: "千问图像 Qwen-Image", en: "Qwen-Image" },
    lifecycle: "active",
    versions: [{ version: "qwen-image-plus", lifecycle: "active", isDefault: true }],
    language: { preferred: "bilingual", supported: ["zh", "en"] },
    maxLength: { unit: "chars", limit: 2000 },
    negativePolicy: { mode: "dedicated_field", fieldName: "negative_prompt" },
    nativeCapabilities: {
      seed: true,
      referenceAssets: true,
    },
    constraints: {
      aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      resolutions: ["1080p", "2k"],
      supportsAdaptiveRatio: false,
    },
    sources: ["https://help.aliyun.com/zh/model-studio/text-to-image"],
  },
];

function parseDurationsFromText(text: string): {
  durationsSec?: number[];
  minDurationSec?: number;
  maxDurationSec?: number;
} {
  const rangeMatches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*s\b/gi)];
  if (rangeMatches.length > 0) {
    let minDurationSec = Infinity;
    let maxDurationSec = 0;
    for (const m of rangeMatches) {
      const lo = Number(m[1]);
      const hi = Number(m[2]);
      if (Number.isFinite(lo) && lo > 0) minDurationSec = Math.min(minDurationSec, lo);
      if (Number.isFinite(hi) && hi > 0) maxDurationSec = Math.max(maxDurationSec, hi);
    }
    const upToMatches = [...text.matchAll(/up\s+to\s+(\d+(?:\.\d+)?)\s*s\b/gi)];
    for (const m of upToMatches) {
      const hi = Number(m[1]);
      if (Number.isFinite(hi) && hi > maxDurationSec) maxDurationSec = hi;
    }
    if (Number.isFinite(minDurationSec) && maxDurationSec >= minDurationSec) {
      return { minDurationSec, maxDurationSec };
    }
  }

  // Match discrete duration lists explicitly followed by "s" (e.g. "4/6/8s", "5s/10s", "6/10s")
  const discreteNums: number[] = [];
  for (const m of text.matchAll(/(\d+(?:(?:\s*\/\s*|\s*,\s*)\d+)*)\s*s\b/gi)) {
    const group = m[1] ?? "";
    for (const part of group.split(/[/,]/)) {
      const val = Number(part.trim());
      if (Number.isFinite(val) && val > 0 && val <= 120) {
        discreteNums.push(val);
      }
    }
  }
  if (discreteNums.length > 0) {
    return { durationsSec: Array.from(new Set(discreteNums)).slice(0, 8) };
  }
  return {};
}

function parseModelProfiles(csvText: string): { models: ModelProfile[]; rowCount: number } {
  const rows = parseCsvObjects(csvText);
  const grouped = new Map<string, Record<string, { value: string; source: string }>>();

  for (const row of rows) {
    const model = (row["model"] ?? "").trim();
    const field = (row["field"] ?? "").trim();
    const value = (row["value"] ?? "").trim();
    const source = (row["source"] ?? "").trim();
    if (!model || !field) {
      continue;
    }
    let map = grouped.get(model);
    if (!map) {
      map = {};
      grouped.set(model, map);
    }
    map[field] = { value, source };
  }

  const models: ModelProfile[] = [];
  for (const modelId of VIDEO_MODELS) {
    const fields = grouped.get(modelId);
    if (!fields) {
      continue;
    }

    const meta = MODEL_VENDOR_META[modelId] ?? {
      vendor: modelId,
      nameZh: modelId,
      nameEn: modelId,
      modality: "video" as const,
    };

    const versionRaw = fields["version"]?.value ?? `${modelId}-latest`;
    const versionParts = versionRaw.split(";").map((s) => s.trim()).filter(Boolean);
    const versions = versionParts.map((vp, idx) => {
      const lifecycle: "active" | "deprecated" | "retired" =
        idx > 0 && /shut\s*down|sunset|retired/i.test(vp)
          ? "retired"
          : idx > 0 && /legacy|deprecated/i.test(vp)
            ? "deprecated"
            : "active";
      return {
        version: vp.slice(0, 80),
        lifecycle,
        ...(idx === 0 ? { isDefault: true } : {}),
      };
    });

    const langRaw = fields["language"]?.value ?? "en";
    const supportsZh = /zh|中文/i.test(langRaw);
    const supportsEn = /en|English/i.test(langRaw) || !supportsZh;
    const preferred: "zh" | "en" | "bilingual" =
      supportsZh && supportsEn ? "bilingual" : supportsZh ? "zh" : "en";
    const supportedLangs = [
      ...(supportsZh ? ["zh"] : []),
      ...(supportsEn ? ["en"] : []),
    ];

    const maxLenRaw = fields["max_length"]?.value ?? "2000 chars";
    const unitMatch = maxLenRaw.match(/(\d[\d,]*)\s*(tokens?|chars?|characters?|words?)/i);
    const isTokens = unitMatch ? /token/i.test(unitMatch[2] ?? "") : /token/i.test(maxLenRaw);
    const isWords = unitMatch ? /word/i.test(unitMatch[2] ?? "") : false;
    const limitNum = unitMatch?.[1]
      ? Number(unitMatch[1].replace(/,/g, ""))
      : 2000;

    const negRaw = fields["negative_prompt"]?.value ?? "";
    let negMode: "dedicated_field" | "positive_rewrite" | "inline_selective" | "cli_flag_no" =
      "positive_rewrite";
    if (/NOT supported|^none\b|no field/i.test(negRaw)) {
      negMode = /only\s+subtitle|in[- ]text/i.test(negRaw)
        ? "inline_selective"
        : "positive_rewrite";
    } else if (/4\.0:\s*positive phrasing|in[- ]text\s*'|only\s*'no/i.test(negRaw)) {
      negMode = "inline_selective";
    } else if (/YES|negativePrompt|\bnegative_prompt\b/i.test(negRaw)) {
      negMode = "dedicated_field";
    } else if (/only|in text|in-text/i.test(negRaw)) {
      negMode = "inline_selective";
    }

    const camRaw = fields["camera_native"]?.value ?? "";
    const styleRaw = fields["style_native"]?.value ?? "";
    const audioRaw = fields["audio"]?.value ?? "";
    const multishotRaw = fields["multishot_syntax"]?.value ?? "";
    const refRaw = fields["reference_inputs"]?.value ?? "";
    const tplRaw = fields["template_ids"]?.value ?? "";
    const seedRaw = fields["seed_cfg"]?.value ?? "";

    const aspectRatios = parseAspectRatiosFromText(fields["aspect_ratio"]?.value ?? "");
    const durParsed = parseDurationsFromText(fields["duration"]?.value ?? "");
    const resMatches = (fields["resolution"]?.value ?? "").match(/\b(?:360p|480p|512p|540p|720p|768p|1080p|2k|4k)\b/gi) ?? [];
    const resolutions = Array.from(new Set(resMatches.map((r) => r.toLowerCase())));

    const sourcesSet = new Set<string>();
    for (const entry of Object.values(fields)) {
      for (const s of entry.source.split(";")) {
        const trimmed = s.trim();
        if (trimmed) {
          sourcesSet.add(trimmed);
        }
      }
    }

    const weaknesses = (fields["weaknesses"]?.value ?? "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);

    const profileCandidate: ModelProfile = {
      id: modelId,
      modality: meta.modality,
      vendor: meta.vendor,
      name: { zh: meta.nameZh, en: meta.nameEn },
      lifecycle: "active",
      versions,
      language: {
        preferred,
        supported: supportedLangs.length > 0 ? supportedLangs : ["en"],
      },
      maxLength: {
        unit: isTokens ? "tokens" : isWords ? "words" : "chars",
        limit: limitNum > 0 ? limitNum : 2000,
      },
      negativePolicy: {
        mode: negMode,
        ...(negMode === "dedicated_field" ? { fieldName: modelId === "veo" ? "negativePrompt" : "negative_prompt" } : {}),
        ...(negRaw ? { notes: negRaw } : {}),
      },
      nativeCapabilities: {
        cameraControl: !/^none\b/i.test(camRaw),
        styleEnum: !/^none\b/i.test(styleRaw),
        audioSync: !/^none\b|^no audio/i.test(audioRaw),
        multiShot: !/^not recommended|^single shot/i.test(multishotRaw),
        firstLastFrame: /first|last|start_frame|end_frame/i.test(refRaw),
        referenceAssets: refRaw.length > 0 && !/^none$/i.test(refRaw),
        templates: !/^none\b/i.test(tplRaw),
        seed: /seed/i.test(seedRaw),
      },
      constraints: {
        ...durParsed,
        ...(aspectRatios.length > 0 ? { aspectRatios } : {}),
        ...(resolutions.length > 0 ? { resolutions } : {}),
        supportsAdaptiveRatio: /adaptive/i.test(fields["aspect_ratio"]?.value ?? ""),
      },
      ...(fields["structure"]?.value ? { promptStructure: fields["structure"].value } : {}),
      ...(fields["special_syntax"]?.value ? { referenceSyntax: fields["special_syntax"].value } : {}),
      ...(multishotRaw ? { multishotSyntax: multishotRaw } : {}),
      ...(weaknesses.length > 0 ? { knownTraps: weaknesses } : {}),
      ...(sourcesSet.size > 0 ? { sources: Array.from(sourcesSet) } : {}),
    };

    models.push(ModelProfileSchema.parse(profileCandidate));
  }

  for (const imgProfile of IMAGE_MODEL_PROFILES) {
    models.push(ModelProfileSchema.parse(imgProfile));
  }

  return { models, rowCount: rows.length };
}

function buildElementLookupIndex(elements: readonly Element[]): Map<string, string> {
  const idx = new Map<string, string>();
  for (const el of elements) {
    idx.set(normalizeZh(el.name.zh), el.id);
    const enNorm = normalizeEnString(el.name.en);
    if (enNorm) {
      idx.set(enNorm, el.id);
    }
  }
  return idx;
}

function resolveRecipeSlotElements(
  row: Record<string, string>,
  elementLookup: ReadonlyMap<string, string>,
): Record<string, string[]> {
  const slotColumns: Array<[string, string]> = [
    ["role", "subject"],
    ["look", "subject_look"],
    ["act", "action"],
    ["scene_world", "world"],
    ["style", "style"],
    ["material", "texture"],
    ["light_color", "lighting"],
    ["fx", "vfx"],
    ["shot_angle", "framing"],
    ["camera_move", "camera"],
    ["speed", "speed"],
    ["sound", "sound"],
  ];

  const bindings: Record<string, string[]> = {};
  for (const [col, slotKey] of slotColumns) {
    const raw = (row[col] ?? "").trim();
    if (!raw) {
      continue;
    }
    const parts = raw
      .split(/[;；、,，/]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const matchedIds: string[] = [];
    for (const part of parts) {
      const id = elementLookup.get(normalizeZh(part)) ?? elementLookup.get(normalizeEnString(part));
      if (id && !matchedIds.includes(id)) {
        matchedIds.push(id);
      }
    }
    if (matchedIds.length > 0) {
      bindings[slotKey] = matchedIds;
    }
  }
  return bindings;
}

function inferRecipeInputTypes(inputTypeText: string): string[] {
  const types: string[] = [];
  if (inputTypeText.includes("双图") || inputTypeText.includes("多图")) {
    types.push("r2v");
  }
  if (inputTypeText.includes("单图") || inputTypeText.includes("首帧") || inputTypeText.includes("合照")) {
    types.push("i2v");
  }
  if (inputTypeText.includes("文生") || inputTypeText.includes("T2V")) {
    types.push("t2v");
  }
  if (inputTypeText.includes("音频") || inputTypeText.includes("口型")) {
    types.push("i2v");
  }
  return Array.from(new Set(types.length > 0 ? types : ["i2v"]));
}

function findMatchingSection62Rule(
  nameZh: string,
  nameEn: string,
  rules: readonly CoreRecipeLockRule[],
): CoreRecipeLockRule | undefined {
  for (const rule of rules) {
    if (rule.key === "squish_it" && (nameZh.includes("捏捏") || /squish/i.test(nameEn))) {
      return rule;
    }
    if (
      rule.key === "plushify_figurine" &&
      (nameZh.includes("毛绒") || nameZh.includes("手办") || /plush|figurine/i.test(nameEn))
    ) {
      return rule;
    }
    if (rule.key === "old_photo_revival" && (nameZh.includes("老照片") || /old photo/i.test(nameEn))) {
      return rule;
    }
    if (rule.key === "ai_baby_podcast" && (nameZh.includes("萌娃播客") || /podcast/i.test(nameEn))) {
      return rule;
    }
    if (rule.key === "miniature_world" && (nameZh.includes("微观") || /miniature/i.test(nameEn))) {
      return rule;
    }
  }
  return undefined;
}

/**
 * Strips D4 spec headers, aspect-ratio/duration prefixes, and CSV meta-notes
 * from raw recipe prompt text so `fallback_prompt` stays strictly semantic.
 */
export function sanitizeRecipePromptText(raw: string): string {
  if (!raw) {
    return "";
  }
  let out = raw.replace(/\r\n/g, "\n");
  out = out.replace(/^\[(?:整体设定|Overall Settings)\][^\n]*\n?/gm, "");
  out = out.replace(/\[(?:画面|Visual|Sequence of Events)\]\s*/gi, "");
  out = out.replace(/\n?\[(?:音频|Audio)\]\s*[^\n]*(?:无字幕|no subtitles)[^\n]*/gi, "");
  out = out.replace(/\b\d+\s*(?:秒|s)[，,]\s*(?:\d+:\d+(?:竖屏|横屏)?|adaptive)[。.]?\s*/gi, "");
  out = out.replace(/\n?overall_soundscape:\s*\(见声音列[^)]*\)\n?/gi, "");
  out = out.replace(/\n?non_diegetic_music:\s*N\/A\n?/gi, "");
  out = out.replace(/\n?integrated_multimodal_description:\s*/gi, "");
  out = out.replace(/\(见声音列[^)]*\)/gi, "");
  out = out.replace(/\n?No subtitles\.\s*(?:No other text\.?)?/gi, "");
  return out.replace(/\n{2,}/g, "\n").trim();
}

function resolveElementLifecycle(
  id: string,
  baseLifecycle: Element["lifecycle"] = "active",
): Element["lifecycle"] {
  // SND.SYNTAX.* rows are model-specific syntax hints superseded by @zsx/compiler adapters;
  // preserve IDs per AGENTS.md Red Line 2 while marking them deprecated.
  if (id.startsWith("SND.SYNTAX.")) {
    return "deprecated";
  }
  return baseLifecycle;
}

function convertCoreElementToSpecElement(
  coreEl: CoreParsedElement,
  usedIds: Set<string>,
  disambiguatedLog: Array<{ originalCandidate: string; assignedId: string }>,
  inheritedRuleCounts: Record<string, number>,
): Element {
  const id = ensureUniqueId(coreEl.id, usedIds, disambiguatedLog);
  const inherited = inheritDefaultConflictRules({
    id,
    dimension: coreEl.dimension,
    field: coreEl.field,
    path: coreEl.path,
    nameZh: coreEl.name.zh,
    nameEn: coreEl.name.en,
  });
  const conflictRules = mergeConflictRules(coreEl.conflictRules, inherited?.conflictRules);
  if (inherited && !coreEl.conflictRules) {
    inheritedRuleCounts[inherited.ruleName] = (inheritedRuleCounts[inherited.ruleName] ?? 0) + 1;
  }

  const candidate: Element = {
    id,
    ...(coreEl.aliasIds.length > 0 ? { alias_ids: coreEl.aliasIds } : {}),
    layer: "element",
    dimension: coreEl.dimension,
    field: coreEl.field,
    path: coreEl.path.length > 0 ? coreEl.path : [coreEl.field, coreEl.name.zh],
    name: coreEl.name,
    prompt: coreEl.prompt,
    prompt_injection_allowed: true,
    ...(coreEl.apiParamBindings && Object.keys(coreEl.apiParamBindings).length > 0
      ? { api_param_bindings: coreEl.apiParamBindings }
      : {}),
    ...(conflictRules ? { conflict_rules: conflictRules } : {}),
    tier: "core",
    lifecycle: resolveElementLifecycle(id, coreEl.lifecycle),
    examples: coreEl.examples,
    sources: ["AI视频提示词中台架构调研.md"],
    version: DEFAULT_VERSION,
  };

  return ElementSchema.parse(candidate);
}

/**
 * Three-tier funnel merge engine (`docs/STANDARD.md` §6):
 * 1. Parse extended CSVs (`per_role`, `per_act`, `world_style`, `av_camera`), stripping `AV.RATIO.*` into `specs[]`.
 * 2. Enrich with `elem_permodel_long`, `camera_mapping`, and `style_mapping`.
 * 3. Merge with `core` baseline from `AI视频提示词中台架构调研.md`:
 *    - Tier 1: exact `alias_ids` or normalized zh/en exact match -> `tier: "core"` (`core` rules/bindings + `extended` prompt/overrides).
 *    - Tier 2: similarity `0.80–0.95` -> queued in `reviewQueue` without overwriting either item.
 *    - Tier 3: unmatched `extended` inherit tree-based default conflict rules; unmatched `core` retained as `tier: "core"`.
 * 4. Build specs (`SPC.*`), recipes (`RCP.*`), and 10 video `ModelProfile` records.
 */
export function mergeLexiconSources(sources: LexiconRawSources): MergedLexiconBundle {
  const rawRows = [
    ...parseCsvObjects(sources.perRoleCsv),
    ...parseCsvObjects(sources.perActCsv),
    ...parseCsvObjects(sources.worldStyleCsv),
    ...parseCsvObjects(sources.avCameraCsv),
  ];

  // Index per-model overrides & mappings
  const permodelRows = new Map<string, Array<Record<string, string>>>();
  const elemPermodelParsed = sources.elemPermodelLongCsv
    ? parseCsvObjects(sources.elemPermodelLongCsv)
    : [];
  for (const row of elemPermodelParsed) {
    const origId = (row["original_id"] ?? "").trim();
    if (!origId) {
      continue;
    }
    const arr = permodelRows.get(origId);
    if (arr) {
      arr.push(row);
    } else {
      permodelRows.set(origId, [row]);
    }
  }

  const cameraMappings = sources.cameraMappingCsv
    ? parseCsvObjects(sources.cameraMappingCsv)
    : [];
  const styleMappings = sources.styleMappingCsv
    ? parseCsvObjects(sources.styleMappingCsv)
    : [];

  const mappingByIdOrName = new Map<string, Record<string, string>>();
  for (const row of [...cameraMappings, ...styleMappings]) {
    const cid = (row["canonical_id"] ?? "").trim();
    if (cid) {
      mappingByIdOrName.set(cid, row);
    }
    const nZh = normalizeZh(row["name_zh"] ?? "");
    if (nZh) {
      mappingByIdOrName.set(`zh:${nZh}`, row);
    }
    const nEn = normalizeEnString(row["name_en"] ?? "");
    if (nEn) {
      mappingByIdOrName.set(`en:${nEn}`, row);
    }
  }

  // Parse core baseline
  const coreData = sources.coreResearchMd
    ? parseCoreResearchMarkdown(sources.coreResearchMd)
    : { elements: [], specs: [], recipeLockRules: [], csvDictionaryEntries: [] };

  const usedIds = new Set<string>();
  const disambiguatedIds: Array<{ originalCandidate: string; assignedId: string }> = [];
  const inheritedRuleCounts: Record<string, number> = {};

  const specs: SpecItem[] = [];
  const extendedRows: Array<{
    rawId: string;
    mapped: ReturnType<typeof mapLegacyId>;
    path: string[];
    nameZh: string;
    nameEn: string;
    promptZh: string;
    promptEn: string;
    notes: string;
    sourcesList: string[];
    permodel: ReturnType<typeof buildSupportAndOverrides>;
  }> = [];

  let strippedRatioCount = 0;

  for (const row of rawRows) {
    const rawId = (row["id"] ?? "").trim();
    if (!rawId) {
      continue;
    }
    const mapped = mapLegacyId(rawId);
    const path = [row["L1"] ?? "", row["L2"] ?? "", row["L3"] ?? "", row["L4"] ?? ""]
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    const nameZh = (row["name_zh"] ?? "").trim() || rawId;
    const nameEn = (row["name_en"] ?? "").trim() || nameZh;
    const promptZh = (row["prompt_zh"] ?? "").trim() || nameZh;
    const promptEn = (row["prompt_en"] ?? "").trim() || nameEn;
    const notes = (row["notes"] ?? "").trim();
    const sourcesList = (row["source"] ?? "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);

    const mappingRow =
      mappingByIdOrName.get(rawId) ??
      mappingByIdOrName.get(`zh:${normalizeZh(nameZh)}`) ??
      mappingByIdOrName.get(`en:${normalizeEnString(nameEn)}`);
    const permodel = buildSupportAndOverrides(permodelRows, mappingRow, rawId);

    if (mapped.layer === "spec") {
      strippedRatioCount += 1;
      const specId = ensureUniqueId(mapped.id, usedIds, disambiguatedIds);
      const ratioMatch = nameEn.match(/^(\d+:\d+|adaptive)\b/);
      const publicSources = sanitizePublicSources(sourcesList);
      const specCandidate: SpecItem = {
        id: specId,
        alias_ids: mapped.aliasIds,
        layer: "spec",
        dimension: "D4",
        field: mapped.field,
        path: path.length > 0 ? path : ["资产规格", "画幅比例", nameZh],
        name: { zh: nameZh, en: nameEn },
        prompt_injection_allowed: false,
        ...(permodel.support ? { support: permodel.support } : {}),
        ...(permodel.apiParamBindings ? { api_param_bindings: permodel.apiParamBindings } : {}),
        tier: "extended",
        lifecycle: "active",
        ...(notes ? { examples: notes } : {}),
        ...(publicSources ? { sources: publicSources } : {}),
        version: DEFAULT_VERSION,
        ...(ratioMatch?.[1] ? { metadata: { aspect_ratio: ratioMatch[1] } } : {}),
      };
      specs.push(SpecItemSchema.parse(specCandidate));
      continue;
    }

    extendedRows.push({
      rawId,
      mapped,
      path: path.length > 0 ? path : [mapped.field, nameZh],
      nameZh,
      nameEn,
      promptZh,
      promptEn,
      notes,
      sourcesList,
      permodel,
    });
  }

  // Merge core specs into specs[] (avoiding duplicate IDs)
  for (const coreSpec of coreData.specs) {
    const specId = ensureUniqueId(coreSpec.id, usedIds, disambiguatedIds);
    const candidate: SpecItem = {
      id: specId,
      ...(coreSpec.aliasIds.length > 0 ? { alias_ids: coreSpec.aliasIds } : {}),
      layer: "spec",
      dimension: "D4",
      field: coreSpec.field,
      path: coreSpec.path,
      name: coreSpec.name,
      prompt_injection_allowed: false,
      ...(coreSpec.apiParamBindings ? { api_param_bindings: coreSpec.apiParamBindings } : {}),
      ...(coreSpec.conflictRules ? { conflict_rules: coreSpec.conflictRules } : {}),
      tier: "core",
      lifecycle: coreSpec.lifecycle,
      ...(coreSpec.examples ? { examples: coreSpec.examples } : {}),
      sources: ["AI视频提示词中台架构调研.md"],
      version: DEFAULT_VERSION,
      ...(coreSpec.metadata ? { metadata: coreSpec.metadata } : {}),
    };
    specs.push(SpecItemSchema.parse(candidate));
  }

  // Prepare core indices by dimension for Tier 1 & Tier 2 matching
  const coreByDimension = new Map<string, number[]>();
  const coreAliasLookup = new Map<string, number>();
  const coreZhLookup = new Map<string, number[]>();
  const coreEnLookup = new Map<string, number[]>();

  coreData.elements.forEach((ce, idx) => {
    const dimArr = coreByDimension.get(ce.dimension) ?? [];
    dimArr.push(idx);
    coreByDimension.set(ce.dimension, dimArr);

    for (const a of ce.aliasIds) {
      coreAliasLookup.set(a, idx);
    }

    for (const zNorm of getZhMatchKeys(ce.name.zh)) {
      const zKey = `${ce.dimension}::${zNorm}`;
      const zArr = coreZhLookup.get(zKey) ?? [];
      zArr.push(idx);
      coreZhLookup.set(zKey, zArr);
    }

    for (const eNorm of getEnMatchKeys(ce.name.en)) {
      const eKey = `${ce.dimension}::${eNorm}`;
      const eArr = coreEnLookup.get(eKey) ?? [];
      eArr.push(idx);
      coreEnLookup.set(eKey, eArr);
    }
  });

  const matchedCoreIndices = new Set<number>();
  const unmatchedExtIndices: number[] = [];
  const elements: Element[] = [];
  let tier1ExactMerged = 0;

  // Pass 1: Tier 1 exact matches (alias_ids -> exact en -> exact zh)
  extendedRows.forEach((ext, extIdx) => {
    let matchedCoreIdx: number | undefined;

    for (const alias of ext.mapped.aliasIds) {
      const hit = coreAliasLookup.get(alias);
      if (hit !== undefined && !matchedCoreIndices.has(hit)) {
        matchedCoreIdx = hit;
        break;
      }
    }

    if (matchedCoreIdx === undefined) {
      for (const eNorm of getEnMatchKeys(ext.nameEn)) {
        const eKey = `${ext.mapped.dimension}::${eNorm}`;
        const candidates = coreEnLookup.get(eKey) ?? [];
        const hit = candidates.find((cIdx) => !matchedCoreIndices.has(cIdx));
        if (hit !== undefined) {
          matchedCoreIdx = hit;
          break;
        }
      }
    }

    if (matchedCoreIdx === undefined) {
      for (const zNorm of getZhMatchKeys(ext.nameZh)) {
        const zKey = `${ext.mapped.dimension}::${zNorm}`;
        const candidates = coreZhLookup.get(zKey) ?? [];
        const hit = candidates.find((cIdx) => !matchedCoreIndices.has(cIdx));
        if (hit !== undefined) {
          matchedCoreIdx = hit;
          break;
        }
      }
    }

    if (matchedCoreIdx === undefined) {
      unmatchedExtIndices.push(extIdx);
      return;
    }

    matchedCoreIndices.add(matchedCoreIdx);
    tier1ExactMerged += 1;
    const coreEl = coreData.elements[matchedCoreIdx]!;

    const elId = ensureUniqueId(ext.mapped.id, usedIds, disambiguatedIds);
    const aliasIds = Array.from(
      new Set([
        ...ext.mapped.aliasIds,
        ...coreEl.aliasIds,
        ...(coreEl.id !== elId ? [coreEl.id] : []),
      ]),
    );

    const inherited = inheritDefaultConflictRules({
      id: elId,
      dimension: ext.mapped.dimension as Element["dimension"],
      field: ext.mapped.field,
      path: ext.path,
      nameZh: ext.nameZh,
      nameEn: ext.nameEn,
    });
    const conflictRules = mergeConflictRules(coreEl.conflictRules, inherited?.conflictRules);
    if (inherited && !coreEl.conflictRules) {
      inheritedRuleCounts[inherited.ruleName] = (inheritedRuleCounts[inherited.ruleName] ?? 0) + 1;
    }

    const mergedApiBindings = {
      ...ext.permodel.apiParamBindings,
      ...coreEl.apiParamBindings,
    };

    const mergedSources = Array.from(
      new Set([...ext.sourcesList, "AI视频提示词中台架构调研.md"]),
    );

    const elementCandidate: Element = {
      id: elId,
      ...(aliasIds.length > 0 ? { alias_ids: aliasIds } : {}),
      layer: "element",
      dimension: ext.mapped.dimension as Element["dimension"],
      field: ext.mapped.field,
      path: ext.path,
      name: { zh: ext.nameZh, en: ext.nameEn },
      prompt: { zh: ext.promptZh, en: ext.promptEn },
      prompt_injection_allowed: true,
      ...(ext.permodel.support ? { support: ext.permodel.support } : {}),
      ...(Object.keys(mergedApiBindings).length > 0
        ? { api_param_bindings: mergedApiBindings }
        : {}),
      ...(ext.permodel.overrides ? { overrides: ext.permodel.overrides } : {}),
      ...(conflictRules ? { conflict_rules: conflictRules } : {}),
      tier: "core",
      lifecycle: resolveElementLifecycle(elId, coreEl.lifecycle),
      ...(ext.notes || coreEl.examples ? { examples: ext.notes || coreEl.examples } : {}),
      ...(mergedSources.length > 0 ? { sources: mergedSources } : {}),
      version: DEFAULT_VERSION,
    };

    elements.push(ElementSchema.parse(elementCandidate));
  });

  // Pass 2 & 3: Tier 2 fuzzy candidates (0.80–0.95) -> reviewQueue; Tier 3 -> inherit tree rules
  const reviewQueue: ReviewQueueItem[] = [];
  let tier3ExtendedInherited = 0;

  for (const extIdx of unmatchedExtIndices) {
    const ext = extendedRows[extIdx]!;
    const dimCandidates = coreByDimension.get(ext.mapped.dimension) ?? [];

    let bestSim = 0;
    let bestBasis = "";
    let bestCore: CoreParsedElement | undefined;

    for (const cIdx of dimCandidates) {
      if (matchedCoreIndices.has(cIdx)) {
        continue;
      }
      const ce = coreData.elements[cIdx]!;
      const { similarity, basis } = computeSimilarity(ext.nameZh, ext.nameEn, ce.name.zh, ce.name.en);
      if (similarity > bestSim) {
        bestSim = similarity;
        bestBasis = basis;
        bestCore = ce;
      }
    }

    if (bestCore && bestSim >= 0.8 && bestSim <= 0.95) {
      reviewQueue.push({
        extended_id: ext.mapped.id,
        raw_id: ext.rawId,
        extended_name_zh: ext.nameZh,
        extended_name_en: ext.nameEn,
        core_id: bestCore.id,
        core_name_zh: bestCore.name.zh,
        core_name_en: bestCore.name.en,
        dimension: ext.mapped.dimension,
        field: ext.mapped.field,
        similarity: Number(bestSim.toFixed(4)),
        match_basis: bestBasis,
        status: "needs_review",
      });
    }

    const elId = ensureUniqueId(ext.mapped.id, usedIds, disambiguatedIds);
    const inherited = inheritDefaultConflictRules({
      id: elId,
      dimension: ext.mapped.dimension as Element["dimension"],
      field: ext.mapped.field,
      path: ext.path,
      nameZh: ext.nameZh,
      nameEn: ext.nameEn,
    });
    if (inherited) {
      tier3ExtendedInherited += 1;
      inheritedRuleCounts[inherited.ruleName] = (inheritedRuleCounts[inherited.ruleName] ?? 0) + 1;
    }

    const elementCandidate: Element = {
      id: elId,
      ...(ext.mapped.aliasIds.length > 0 ? { alias_ids: ext.mapped.aliasIds } : {}),
      layer: "element",
      dimension: ext.mapped.dimension as Element["dimension"],
      field: ext.mapped.field,
      path: ext.path,
      name: { zh: ext.nameZh, en: ext.nameEn },
      prompt: { zh: ext.promptZh, en: ext.promptEn },
      prompt_injection_allowed: true,
      ...(ext.permodel.support ? { support: ext.permodel.support } : {}),
      ...(ext.permodel.apiParamBindings
        ? { api_param_bindings: ext.permodel.apiParamBindings }
        : {}),
      ...(ext.permodel.overrides ? { overrides: ext.permodel.overrides } : {}),
      ...(inherited ? { conflict_rules: inherited.conflictRules } : {}),
      tier: "extended",
      lifecycle: resolveElementLifecycle(elId, "active"),
      ...(ext.notes ? { examples: ext.notes } : {}),
      ...(ext.sourcesList.length > 0 ? { sources: ext.sourcesList } : {}),
      version: DEFAULT_VERSION,
    };

    elements.push(ElementSchema.parse(elementCandidate));
  }

  // Pass 3b: Retain unmatched core-only elements
  let tier3CoreOnlyRetained = 0;
  coreData.elements.forEach((ce, idx) => {
    if (matchedCoreIndices.has(idx)) {
      return;
    }
    tier3CoreOnlyRetained += 1;
    elements.push(
      convertCoreElementToSpecElement(ce, usedIds, disambiguatedIds, inheritedRuleCounts),
    );
  });

  // Build recipes
  const elementLookup = buildElementLookupIndex(elements);
  const recipesCsvRows = sources.recipesCsv ? parseCsvObjects(sources.recipesCsv) : [];
  const recipesPermodelParsed = sources.recipesPermodelCsv
    ? parseCsvObjects(sources.recipesPermodelCsv)
    : [];

  const recipePermodelMap = new Map<string, Array<Record<string, string>>>();
  for (const r of recipesPermodelParsed) {
    const rid = (r["recipe_id"] ?? "").trim();
    if (!rid) {
      continue;
    }
    const list = recipePermodelMap.get(rid);
    if (list) {
      list.push(r);
    } else {
      recipePermodelMap.set(rid, [r]);
    }
  }

  const recipes: Recipe[] = [];
  const matchedRuleKeys = new Set<string>();
  const rcpCsvEntry = coreData.csvDictionaryEntries.find((e) => e.fieldId === "RCP_R1_001");

  for (const row of recipesCsvRows) {
    const rawRecipeId = (row["recipe_id"] ?? "").trim();
    if (!rawRecipeId) {
      continue;
    }
    const recipeId = ensureUniqueId(rawRecipeId, usedIds, disambiguatedIds);
    const nameZh = (row["name_zh"] ?? "").trim() || rawRecipeId;
    const nameEn = (row["name_en"] ?? "").trim() || nameZh;
    const category = (row["category"] ?? "").trim() || "特效玩法";
    const inputTypeRaw = (row["input_type"] ?? "").trim();
    const trendNote = (row["trend_note"] ?? "").trim();
    const basePromptZh = sanitizeRecipePromptText(row["prompt_zh"] ?? "");
    const basePromptEn = sanitizeRecipePromptText(row["prompt_en"] ?? "");
    const sourcesList = (row["source"] ?? "")
      .split(/[|;]/)
      .map((s) => s.trim())
      .filter(Boolean);

    const permodelList = recipePermodelMap.get(rawRecipeId) ?? [];
    const nativeTemplates: Record<string, NativeTemplateBinding> = {};
    const support: Record<string, SupportLevel> = {};

    for (const pm of permodelList) {
      const model = (pm["model"] ?? "").trim();
      if (!model) {
        continue;
      }
      const modeRaw = (pm["mode"] ?? "").trim();
      const mode: "native_template" | "native_template+prompt" | "prompt" =
        modeRaw === "native_template" || modeRaw === "native_template+prompt"
          ? modeRaw
          : "prompt";
      const tplName = (pm["native_template"] ?? "").trim();
      const rawPmPrompt = sanitizeRecipePromptText(pm["prompt"] ?? "");
      const hasCjk = /[\u4e00-\u9fff]/.test(rawPmPrompt);
      const fallbackZh = basePromptZh || (hasCjk ? rawPmPrompt : "") || nameZh;
      const fallbackEn = basePromptEn || (!hasCjk && rawPmPrompt ? rawPmPrompt : "") || nameEn;
      const hasFallbackPrompt = Boolean(rawPmPrompt || basePromptZh || basePromptEn);
      const parsedParams = tryParseJsonValue(pm["params_json"] ?? "");

      support[model] = mode === "prompt" ? "prompt" : "native";
      nativeTemplates[model] = {
        mode,
        ...(tplName ? { template_name: tplName } : {}),
        ...(parsedParams && typeof parsedParams === "object" && !Array.isArray(parsedParams)
          ? { params: parsedParams as Record<string, unknown> }
          : {}),
        ...(hasFallbackPrompt ? { fallback_prompt: { zh: fallbackZh, en: fallbackEn } } : {}),
      };
    }

    if ((basePromptZh || basePromptEn) && !nativeTemplates["default"]) {
      nativeTemplates["default"] = {
        mode: "prompt",
        fallback_prompt: {
          zh: basePromptZh || nameZh,
          en: basePromptEn || nameEn,
        },
      };
    }

    const sec62Match = findMatchingSection62Rule(nameZh, nameEn, coreData.recipeLockRules);
    if (sec62Match) {
      matchedRuleKeys.add(sec62Match.key);
    }

    const isSquish = sec62Match?.key === "squish_it";
    const aliasIds: string[] = [];
    if (isSquish && rcpCsvEntry) {
      aliasIds.push(rcpCsvEntry.fieldId, "RCP.squish_it");
    }

    const conflictRules = mergeConflictRules(
      isSquish ? rcpCsvEntry?.conflictRules : undefined,
      sec62Match?.conflictRules,
    );

    const slotBindings = resolveRecipeSlotElements(row, elementLookup);
    const inputTypes = inferRecipeInputTypes(inputTypeRaw);

    const recipeCandidate: Recipe = {
      id: recipeId,
      ...(aliasIds.length > 0 ? { alias_ids: aliasIds } : {}),
      layer: "recipe",
      dimension: "RCP",
      field: `R.${sanitizeSemanticSegment(category.split(/\s+/)[0] ?? "0", false)}`,
      path: ["配方层", category, nameZh],
      name: { zh: nameZh, en: nameEn },
      prompt_injection_allowed: false,
      ...(Object.keys(support).length > 0 ? { support } : {}),
      ...(isSquish && rcpCsvEntry && Object.keys(rcpCsvEntry.apiParamBindings).length > 0
        ? { api_param_bindings: rcpCsvEntry.apiParamBindings }
        : {}),
      ...(conflictRules ? { conflict_rules: conflictRules } : {}),
      tier: sec62Match ? "core" : "extended",
      lifecycle: "active",
      ...(trendNote ? { examples: trendNote } : {}),
      ...(sourcesList.length > 0 ? { sources: sourcesList } : {}),
      version: DEFAULT_VERSION,
      elements: Object.keys(slotBindings).length > 0 ? slotBindings : [],
      ...(Object.keys(nativeTemplates).length > 0 ? { native_templates: nativeTemplates } : {}),
      input_types: inputTypes,
    };

    recipes.push(RecipeSchema.parse(recipeCandidate));
  }

  const coreRecipeDefaults: Record<
    string,
    {
      readonly slots: Record<string, readonly string[]>;
      readonly inputTypes: string[];
      readonly fallbackPrompt: { readonly zh: string; readonly en: string };
    }
  > = {
    ai_baby_podcast: {
      slots: {
        framing: ["D3.SHOT.STD.medium_close"],
        camera: ["D3.MOVE.STATIC.locked"],
        action: ["D1.ACT.VOICE.SPEAK.talk_camera"],
        sound: ["SND.VOICE.dialogue"],
      },
      inputTypes: ["i2v"],
      fallbackPrompt: {
        zh: "{subject}化身为戴着超大头戴式耳机的萌娃主播，在温馨专业的播客录音棚中近景固定机位下坐在电容麦克风前，神情生动地看着镜头侃侃而谈，口型清晰自然同步",
        en: "Medium close-up in a cozy podcast studio with a static locked-off camera, {subject} styled as an adorable toddler podcast host wearing oversized studio headphones in front of a condenser microphone, speaking expressively to the lens with crisp lip-sync",
      },
    },
    miniature_world: {
      slots: {
        framing: ["D3.SHOT.STD.macro"],
        camera: ["D3.CAM.GROUP.tilt_shift_miniature_lens_effect", "D3.LENS.DOF.shallow"],
        world: ["D2.SCENE.MICRO.miniature_city"],
      },
      inputTypes: ["t2v", "i2v"],
      fallbackPrompt: {
        zh: "移轴微距摄影视角，极浅景深与柔和散景下的微缩玩具比例小人国世界，微缩化的{subject}在精细模型场景中忙碌穿梭，画面呈现逼真的微缩景观尺度感",
        en: "Tilt-shift extreme macro photography with ultra-shallow depth of field and soft bokeh, a miniature toy-scale diorama world where tiny {subject} bustles through intricate scale-model scenery",
      },
    },
  };

  // Ensure any unmatched §6.2 core recipe (e.g. AI Baby Podcast, Miniature World) is also included
  for (const rule of coreData.recipeLockRules) {
    if (matchedRuleKeys.has(rule.key)) {
      continue;
    }
    const rcpId = ensureUniqueId(`RCP.${toSemanticSlug(rule.key, "core")}`, usedIds, disambiguatedIds);
    const defaults = coreRecipeDefaults[rule.key];
    const resolvedBindings: Record<string, string[]> = {};
    if (defaults) {
      for (const [slotKey, ids] of Object.entries(defaults.slots)) {
        const presentIds = ids.filter((id) => usedIds.has(id));
        if (presentIds.length > 0) {
          resolvedBindings[slotKey] = presentIds;
        }
      }
    }

    const candidate: Recipe = {
      id: rcpId,
      layer: "recipe",
      dimension: "RCP",
      field: "R.0_core_macro",
      path: ["配方层", "核心防呆配方", rule.nameZh],
      name: { zh: rule.nameZh, en: rule.nameEn },
      prompt_injection_allowed: false,
      conflict_rules: rule.conflictRules,
      tier: "core",
      lifecycle: "active",
      ...(rule.reason ? { examples: rule.reason } : {}),
      sources: ["AI视频提示词中台架构调研.md"],
      version: DEFAULT_VERSION,
      elements: Object.keys(resolvedBindings).length > 0 ? resolvedBindings : [],
      ...(defaults
        ? {
            input_types: defaults.inputTypes,
            native_templates: {
              default: {
                mode: "prompt",
                fallback_prompt: defaults.fallbackPrompt,
              },
            },
          }
        : {}),
    };
    recipes.push(RecipeSchema.parse(candidate));
  }

  // Built-in narrative short-drama recipes (Phase 1C) using verified element IDs
  const narrativeRecipes: Array<{
    readonly id: string;
    readonly nameZh: string;
    readonly nameEn: string;
    readonly slots: Record<string, readonly string[]>;
    readonly inputTypes: string[];
    readonly conflictRules: NonNullable<Recipe["conflict_rules"]>;
    readonly fallbackPrompt: { readonly zh: string; readonly en: string };
  }> = [
    {
      id: "RCP.establishing_wide",
      nameZh: "定场建立镜",
      nameEn: "Establishing Wide Shot",
      slots: {
        framing: ["D3.SHOT.STD.extreme_long"],
        lens: ["D3.LENS.FOCAL.wide"],
        camera_move: ["D3.MOVE.VERT.crane_up"],
      },
      inputTypes: ["t2v", "i2v"],
      conflictRules: {
        FORCE_LOCK: { framing: "D3.SHOT.STD.extreme_long" },
        FORBID: ["D3.SHOT.STD.extreme_close", "D3.SHOT.STD.close_up"],
      },
      fallbackPrompt: {
        zh: "大远景广角定场建立镜头，摇臂缓缓升起展现宏大环境全貌，{subject}置于广阔空间格局之中，交代清晰的空间关系与氛围基调",
        en: "Extreme long establishing wide shot with a slow crane-up reveal, placing {subject} within the expansive environment to establish spatial geography and mood",
      },
    },
    {
      id: "RCP.two_shot_dialogue",
      nameZh: "双人对话正反打",
      nameEn: "Two-Shot Dialogue & Shot-Reverse-Shot",
      slots: {
        framing: ["D3.SHOT.FRAMING.ots"],
        edit: ["D3.EDIT.CUT.shot_reverse"],
        action: ["D1.ACT.VOICE.SPEAK.two_conversation"],
        sound: ["SND.VOICE.dialogue"],
      },
      inputTypes: ["t2v", "i2v", "r2v"],
      conflictRules: {
        FORCE_LOCK: { framing: "D3.SHOT.STD.medium" },
        FORBID: ["D3.SHOT.STD.extreme_long", "D3.MOVE.ROTATE.whip_pan"],
      },
      fallbackPrompt: {
        zh: "中景过肩正反打对话镜头，{subject}与对手角色面对面自然交流，口型与情绪清晰可辨，视线轴线稳定连贯",
        en: "Medium over-the-shoulder shot-reverse-shot dialogue framing, {subject} conversing naturally with clear facial expressions, crisp lip-sync, and consistent eyeline",
      },
    },
    {
      id: "RCP.character_reveal_push",
      nameZh: "角色登场推镜",
      nameEn: "Character Reveal Push-In",
      slots: {
        framing: ["D3.SHOT.STD.medium_close"],
        camera_move: ["D3.MOVE.DOLLY.push_in"],
        angle: ["D3.ANGLE.VERT.eye_level"],
      },
      inputTypes: ["t2v", "i2v"],
      conflictRules: {
        FORCE_LOCK: { camera_move: "D3.MOVE.DOLLY.push_in" },
        FORBID: ["D3.MOVE.DOLLY.pull_out", "D3.MOVE.STATIC.locked"],
      },
      fallbackPrompt: {
        zh: "平视中近景缓慢推进镜头，稳定推近至{subject}面部与神情，逐步聚焦角色气场与情绪张力完成戏剧性登场",
        en: "Eye-level medium close-up with a smooth dolly push-in toward {subject}, gradually tightening focus on facial expression and presence for a dramatic character reveal",
      },
    },
    {
      id: "RCP.flashback_transition",
      nameZh: "回忆闪回转场",
      nameEn: "Flashback Transition",
      slots: {
        edit: ["D3.EDIT.MONTAGE.flashback", "D3.EDIT.TRANS.dissolve"],
        color: ["D3.COLOR.TONE.sepia"],
      },
      inputTypes: ["t2v", "i2v", "flf2v"],
      conflictRules: {
        FORCE_LOCK: { edit: "D3.EDIT.MONTAGE.flashback" },
        FORBID: ["D3.EDIT.CUT.hard_cut"],
      },
      fallbackPrompt: {
        zh: "柔和叠化溶解转场进入棕褐怀旧色调的回忆闪回段落，{subject}置身于记忆滤镜般的柔光氛围中，画面呈现细腻的时间回溯质感",
        en: "Soft dissolve transition into a warm sepia-toned nostalgic flashback sequence, {subject} bathed in dreamlike memory lighting with gentle temporal drift",
      },
    },
  ];

  for (const spec of narrativeRecipes) {
    if (usedIds.has(spec.id)) {
      continue;
    }
    usedIds.add(spec.id);
    const resolvedBindings: Record<string, string[]> = {};
    for (const [slotKey, ids] of Object.entries(spec.slots)) {
      const presentIds = ids.filter((id) => usedIds.has(id));
      if (presentIds.length > 0) {
        resolvedBindings[slotKey] = presentIds;
      }
    }
    recipes.push(
      RecipeSchema.parse({
        id: spec.id,
        layer: "recipe",
        dimension: "RCP",
        field: "R.1_narrative_macro",
        path: ["配方层", "短剧叙事配方", spec.nameZh],
        name: { zh: spec.nameZh, en: spec.nameEn },
        prompt_injection_allowed: false,
        conflict_rules: spec.conflictRules,
        tier: "core",
        lifecycle: "active",
        sources: ["zsx-phase-1c"],
        version: DEFAULT_VERSION,
        elements: Object.keys(resolvedBindings).length > 0 ? resolvedBindings : [],
        input_types: spec.inputTypes,
        native_templates: {
          default: {
            mode: "prompt",
            fallback_prompt: spec.fallbackPrompt,
          },
        },
      }),
    );
  }

  // Parse 10 video model profiles
  const { models, rowCount: modelProfileRows } = sources.modelProfilesCsv
    ? parseModelProfiles(sources.modelProfilesCsv)
    : { models: [], rowCount: 0 };

  // Ensure shared public spatial-dialogue base elements are present (deduplicated by primary ID/alias)
  const mergedElements = mergeBuiltinDialogueElements(elements);
  elements.length = 0;
  elements.push(...mergedElements);

  // Final strict layer isolation assertion across all assets
  for (const asset of [...elements, ...specs, ...recipes]) {
    const iso = validateLayerIsolation(asset);
    if (!iso.valid) {
      throw new Error(`Layer isolation failed for "${asset.id}": ${iso.errors.join("; ")}`);
    }
  }

  const elementsCore = elements.filter((e) => e.tier === "core").length;
  const elementsExtended = elements.length - elementsCore;
  const specsRatioStripped = specs.filter((s) => s.id.startsWith("SPC.RATIO.")).length;

  const report: MergeReport = {
    version: DEFAULT_VERSION,
    generatedAt: new Date().toISOString(),
    inputCounts: {
      rawElementCsvRows: rawRows.length,
      strippedRatioCount,
      extendedElementsInput: extendedRows.length,
      coreElementsInput: coreData.elements.length,
      coreSpecsInput: coreData.specs.length,
      recipesInput: recipesCsvRows.length,
      recipesPermodelRows: recipesPermodelParsed.length,
      elemPermodelRows: elemPermodelParsed.length,
      cameraMappingRows: cameraMappings.length,
      styleMappingRows: styleMappings.length,
      modelProfileRows,
    },
    mergeCounts: {
      tier1ExactMerged,
      tier2FuzzyReviewQueued: reviewQueue.length,
      tier3ExtendedInherited,
      tier3CoreOnlyRetained,
    },
    outputCounts: {
      elementsTotal: elements.length,
      elementsCore,
      elementsExtended,
      specsTotal: specs.length,
      specsRatioStripped,
      recipesTotal: recipes.length,
      modelsTotal: models.length,
    },
    inheritedRuleCounts,
    disambiguatedIds,
  };

  return {
    elements,
    specs,
    recipes,
    models,
    reviewQueue,
    report,
  };
}
