import type {
  BilingualText,
  ConflictRules,
  ElementDimension,
  LifecycleState,
  SpecMetadata,
} from "@zsx/spec";
import { parseCsvObjects } from "./csv.js";
import { ensureUniqueId, sanitizeSemanticSegment, toSemanticSlug } from "./id-mapper.js";

export interface CoreParsedElement {
  readonly id: string;
  readonly aliasIds: string[];
  readonly dimension: ElementDimension;
  readonly field: string;
  readonly path: string[];
  readonly name: BilingualText;
  readonly prompt: BilingualText;
  readonly examples: string;
  readonly apiParamBindings?: Record<string, unknown>;
  readonly conflictRules?: ConflictRules;
  readonly lifecycle: LifecycleState;
}

export interface CoreParsedSpec {
  readonly id: string;
  readonly aliasIds: string[];
  readonly field: string;
  readonly path: string[];
  readonly name: BilingualText;
  readonly examples?: string;
  readonly apiParamBindings?: Record<string, unknown>;
  readonly conflictRules?: ConflictRules;
  readonly lifecycle: LifecycleState;
  readonly metadata?: SpecMetadata;
}

export interface CoreRecipeLockRule {
  readonly key: string;
  readonly nameZh: string;
  readonly nameEn: string;
  readonly forceLockRaw: string;
  readonly forbidRaw: string;
  readonly reason: string;
  readonly conflictRules: ConflictRules;
}

export interface CoreCsvDictEntry {
  readonly fieldId: string;
  readonly layerType: "Element" | "Spec" | "Recipe";
  readonly dimensionText: string;
  readonly l1: string;
  readonly l2: string;
  readonly l3: string;
  readonly l4: string;
  readonly cnTerm: string;
  readonly enCanonicalTerm: string;
  readonly promptInjectionAllowed: boolean;
  readonly apiParamBindings: Record<string, unknown>;
  readonly conflictRules: ConflictRules;
  readonly lifecycleStatus: LifecycleState;
  readonly exampleUsage: string;
}

export interface CoreLexiconData {
  readonly elements: CoreParsedElement[];
  readonly specs: CoreParsedSpec[];
  readonly recipeLockRules: CoreRecipeLockRule[];
  readonly csvDictionaryEntries: CoreCsvDictEntry[];
}

interface FieldHeadingMeta {
  readonly dimension: ElementDimension;
  readonly field: string;
  readonly prefix: string;
  readonly l1Zh: string;
}

const KNOWN_CONFLICT_KEYS = new Set([
  "FORCE_LOCK",
  "FORBID",
  "RECOMMEND_LOCK",
  "LIFECYCLE_FALLBACK",
  "FORBID_MODELS",
  "FORBID_RECIPES",
]);

function unescapeMarkdown(raw: string): string {
  return raw.replace(/\\([_[\]\-+=.])/g, "$1").trim();
}

function cleanLabel(raw: string): string {
  return unescapeMarkdown(raw)
    .replace(/\*\*/g, "")
    .replace(/[（(][^（）()]*[）)]$/g, "")
    .trim();
}

export const CORE_META_POLLUTION_REGEX =
  /支持\s*(?:kling|veo|seedance|wan|hailuo|vidu|runway|luma|pika|pixverse|多语种|高准确)|适配\s*(?:veo|kling|seedance|wan)|适用于|适合(?:夜店|街头|都市|悬疑|二次元|宠物|美食|广告)|最具传播力|教程中|播客|口型同步|母语级|对白口音控制/i;

const CORE_ATMOSPHERE_LOCATION_REGEX =
  /滑雪场|写字楼|操场|片场|海滩|沙漠|山坡|茶坊|柏油路|古街石阶|林荫小径/u;

function stripTrailingParen(text: string): string {
  return text.replace(/[（(][^（）()]*[）)]$/g, "").trim();
}

/**
 * Cleans `core` element Chinese prompt text when research-doc `examples` contain
 * platform/marketing meta-notes or scenario-locked descriptions (`1.1_role` / `2.3_atmosphere`).
 * Preserves the original `examples` field untouched for reference inspection.
 */
export function sanitizeCorePromptZh(
  nameZh: string,
  examples: string,
  dimension: ElementDimension,
  field: string,
): string {
  const cleanName = stripTrailingParen(nameZh) || nameZh.trim();
  const cleanExamples = examples.trim();
  if (!cleanExamples) {
    return cleanName;
  }
  if (CORE_META_POLLUTION_REGEX.test(cleanExamples)) {
    return cleanName;
  }
  if (dimension === "D1" && field === "1.1_role") {
    return cleanName;
  }
  if (dimension === "D2" && field === "2.3_atmosphere" && CORE_ATMOSPHERE_LOCATION_REGEX.test(cleanExamples)) {
    return cleanName;
  }
  return cleanExamples;
}

function matchFieldHeading(line: string): FieldHeadingMeta | undefined {
  if (line.includes("角色主体")) {
    return { dimension: "D1", field: "1.1_role", prefix: "D1.ROLE", l1Zh: "角色主体" };
  }
  if (line.includes("服化道造型")) {
    return { dimension: "D1", field: "1.2_look", prefix: "D1.LOOK", l1Zh: "服化道造型" };
  }
  if (line.includes("动作与表演")) {
    return { dimension: "D1", field: "1.3_action", prefix: "D1.ACT", l1Zh: "动作与表演" };
  }
  if (line.includes("场景空间")) {
    return { dimension: "D2", field: "2.1_scene", prefix: "D2.SCENE", l1Zh: "场景空间" };
  }
  if (line.includes("时代背景")) {
    return { dimension: "D2", field: "2.2_era", prefix: "D2.ERA", l1Zh: "时代背景" };
  }
  if (line.includes("时间、气候与自然现象")) {
    return { dimension: "D2", field: "2.3_atmosphere", prefix: "D2.TIME", l1Zh: "时间与气候" };
  }
  if (line.includes("物理与特效元素")) {
    return { dimension: "D2", field: "2.4_vfx", prefix: "D2.FX", l1Zh: "物理与特效" };
  }
  if (line.includes("字段 3.1")) {
    return { dimension: "D3", field: "3.1_art_style", prefix: "D3.ART", l1Zh: "美术风格" };
  }
  if (line.includes("字段 3.2")) {
    return { dimension: "D3", field: "3.2_genre", prefix: "D3.GENRE", l1Zh: "类型题材" };
  }
  if (line.includes("字段 3.3")) {
    return { dimension: "D3", field: "3.3_lighting", prefix: "D3.LIGHT", l1Zh: "光影设计" };
  }
  if (line.includes("字段 3.4")) {
    return { dimension: "D3", field: "3.4_color", prefix: "D3.COLOR", l1Zh: "色彩与调色" };
  }
  if (line.includes("字段 3.5")) {
    return { dimension: "D3", field: "3.5_camera", prefix: "D3.CAM", l1Zh: "摄影与运镜" };
  }
  if (line.includes("字段 3.6")) {
    return { dimension: "D3", field: "3.6_texture", prefix: "D3.LOOK", l1Zh: "画质与介质质感" };
  }
  if (line.includes("A.1 背景音乐")) {
    return { dimension: "SND", field: "A.1_bgm", prefix: "SND.MUSIC", l1Zh: "背景音乐风格" };
  }
  if (line.includes("A.2 环境音与拟音")) {
    return { dimension: "SND", field: "A.2_sfx", prefix: "SND.SFX", l1Zh: "环境音与拟音" };
  }
  if (line.includes("A.3 人声与对白")) {
    return { dimension: "SND", field: "A.3_voice", prefix: "SND.VOICE", l1Zh: "人声与对白" };
  }
  if (line.includes("A.4 ASMR")) {
    return { dimension: "SND", field: "A.4_asmr", prefix: "SND.ASMR", l1Zh: "ASMR与白噪音" };
  }
  return undefined;
}

/**
 * Normalizes conflict rules from raw external JSON into strict `@zsx/spec` `ConflictRules` shape.
 */
export function normalizeConflictRules(raw: Record<string, unknown>): ConflictRules | undefined {
  const result: Record<string, unknown> = {};

  const forceLockRaw = raw["FORCE_LOCK"];
  if (Array.isArray(forceLockRaw)) {
    const lockMap: Record<string, unknown> = {};
    for (const item of forceLockRaw) {
      const s = String(item).trim();
      if (s.length > 0) {
        lockMap[s] = true;
      }
    }
    if (Object.keys(lockMap).length > 0) {
      result["FORCE_LOCK"] = lockMap;
    }
  } else if (forceLockRaw && typeof forceLockRaw === "object" && !Array.isArray(forceLockRaw)) {
    if (Object.keys(forceLockRaw).length > 0) {
      result["FORCE_LOCK"] = forceLockRaw;
    }
  }

  for (const arrayKey of ["FORBID", "FORBID_MODELS", "FORBID_RECIPES"] as const) {
    const val = raw[arrayKey];
    if (Array.isArray(val)) {
      const cleaned = val.map((v) => String(v).trim()).filter((v) => v.length > 0);
      if (cleaned.length > 0) {
        result[arrayKey] = cleaned;
      }
    }
  }

  const recommendRaw = raw["RECOMMEND_LOCK"];
  if (Array.isArray(recommendRaw)) {
    const cleaned = recommendRaw.map((v) => String(v).trim()).filter((v) => v.length > 0);
    if (cleaned.length > 0) {
      result["RECOMMEND_LOCK"] = cleaned;
    }
  } else if (recommendRaw && typeof recommendRaw === "object") {
    const cloned = { ...(recommendRaw as Record<string, unknown>) };
    if (Object.keys(cloned).length > 0) {
      result["RECOMMEND_LOCK"] = cloned;
    }
  }

  const fallbackPrimary = raw["LIFECYCLE_FALLBACK"];
  const altFallback = raw["ALT_FALLBACK"];
  if (fallbackPrimary !== undefined || altFallback !== undefined) {
    if (typeof fallbackPrimary === "string" && typeof altFallback === "string") {
      result["LIFECYCLE_FALLBACK"] = [fallbackPrimary.trim(), altFallback.trim()];
    } else if (fallbackPrimary !== undefined) {
      result["LIFECYCLE_FALLBACK"] = fallbackPrimary;
    } else if (typeof altFallback === "string") {
      result["LIFECYCLE_FALLBACK"] = altFallback.trim();
    }
  }

  for (const [k, v] of Object.entries(raw)) {
    if (k.startsWith("REPLACE_FOR_") && v !== undefined) {
      result[k] = v;
    } else if (!KNOWN_CONFLICT_KEYS.has(k) && k !== "ALT_FALLBACK") {
      // Preserve extra metadata cleanly under RECOMMEND_LOCK without mutating input
      const existingRec = result["RECOMMEND_LOCK"];
      if (!existingRec) {
        result["RECOMMEND_LOCK"] = { [k]: v };
      } else if (Array.isArray(existingRec)) {
        result["RECOMMEND_LOCK"] = { items: existingRec, [k]: v };
      } else if (typeof existingRec === "object") {
        result["RECOMMEND_LOCK"] = { ...(existingRec as Record<string, unknown>), [k]: v };
      }
    }
  }

  return Object.keys(result).length > 0 ? (result as ConflictRules) : undefined;
}

function parseJsonRecord(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  if (!trimmed || trimmed === "{}") {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed inline JSON
  }
  return {};
}

function parseLifecycle(raw: string): LifecycleState {
  const upper = raw.trim().toUpperCase();
  if (upper === "RETIRED") {
    return "retired";
  }
  if (upper === "DEPRECATED") {
    return "deprecated";
  }
  return "active";
}

function extractCsvDictionaryEntries(markdown: string): CoreCsvDictEntry[] {
  const blockMatch = markdown.match(/Field\\_ID,Layer\\_Type[\s\S]*?(?=\n####|\n###|$)/);
  if (!blockMatch) {
    return [];
  }

  const csvText = unescapeMarkdown(blockMatch[0]);
  const rows = parseCsvObjects(csvText);
  const entries: CoreCsvDictEntry[] = [];

  for (const row of rows) {
    const fieldId = (row["Field_ID"] ?? "").trim();
    if (!fieldId) {
      continue;
    }
    const rawLayer = (row["Layer_Type"] ?? "Element").trim();
    const layerType: "Element" | "Spec" | "Recipe" =
      rawLayer === "Spec" ? "Spec" : rawLayer === "Recipe" ? "Recipe" : "Element";
    const apiParamBindings = parseJsonRecord(row["API_Param_Bindings"] ?? "{}");
    const rawConflict = parseJsonRecord(row["Conflict_Rules"] ?? "{}");
    const conflictRules = normalizeConflictRules(rawConflict) ?? {};

    entries.push({
      fieldId,
      layerType,
      dimensionText: (row["Dimension"] ?? "").trim(),
      l1: (row["L1"] ?? "").trim(),
      l2: (row["L2"] ?? "").trim(),
      l3: (row["L3"] ?? "").trim(),
      l4: (row["L4"] ?? "").trim(),
      cnTerm: (row["CN_Term"] ?? "").trim(),
      enCanonicalTerm: (row["EN_Canonical_Term"] ?? "").trim(),
      promptInjectionAllowed: (row["Prompt_Injection_Allowed"] ?? "").trim().toUpperCase() === "TRUE",
      apiParamBindings,
      conflictRules,
      lifecycleStatus: parseLifecycle(row["Lifecycle_Status"] ?? "ACTIVE"),
      exampleUsage: (row["Example_Usage"] ?? "").trim(),
    });
  }

  return entries;
}

function parseSection2Elements(
  lines: readonly string[],
  csvEntries: readonly CoreCsvDictEntry[],
): CoreParsedElement[] {
  const csvElementIndex = new Map<string, CoreCsvDictEntry>();
  for (const entry of csvEntries) {
    if (entry.layerType === "Element") {
      csvElementIndex.set(entry.cnTerm.toLowerCase(), entry);
      csvElementIndex.set(entry.l4.toLowerCase(), entry);
      csvElementIndex.set(entry.enCanonicalTerm.toLowerCase(), entry);
    }
  }

  let inSec2 = false;
  let currentMeta: FieldHeadingMeta | undefined;
  let currentL2 = "";
  let currentL3 = "";
  const usedIds = new Set<string>();
  const elements: CoreParsedElement[] = [];

  for (const rawLine of lines) {
    if (rawLine.startsWith("## **二、")) {
      inSec2 = true;
      continue;
    }
    if (inSec2 && /^##\s/.test(rawLine)) {
      break;
    }
    if (!inSec2) {
      continue;
    }

    if (/^#{4,5}\s/.test(rawLine)) {
      const matched = matchFieldHeading(rawLine);
      if (matched) {
        currentMeta = matched;
        currentL2 = "";
        currentL3 = "";
      }
      continue;
    }

    const l2Match = rawLine.match(/\*\*L2[：:](.+?)\*\*/);
    if (l2Match?.[1]) {
      currentL2 = cleanLabel(l2Match[1]);
      continue;
    }

    const l3Match = rawLine.match(/\*\*L3[：:](.+?)\*\*/);
    if (l3Match?.[1]) {
      currentL3 = cleanLabel(l3Match[1]);
      continue;
    }

    if (/\*\*L4[：:]/.test(rawLine) && currentMeta) {
      const l4Match = rawLine.match(/\*\*L4[：:](.+?)\*\*\s*[（(](.+)[）)]\s*[：:](.+)$/);
      if (!l4Match) {
        continue;
      }

      const nameZh = unescapeMarkdown(l4Match[1] ?? "");
      const nameEn = unescapeMarkdown(l4Match[2] ?? "");
      const examples = unescapeMarkdown(l4Match[3] ?? "");
      if (!nameZh || !nameEn) {
        continue;
      }

      const l2Seg = sanitizeSemanticSegment(toSemanticSlug(currentL2, "group"), true);
      const leafSeg = sanitizeSemanticSegment(toSemanticSlug(nameEn, "item"), false);
      const candidateId = `${currentMeta.prefix}.${l2Seg}.${leafSeg}`;
      const id = ensureUniqueId(candidateId, usedIds);

      const path = [currentMeta.l1Zh, currentL2, currentL3, nameZh].filter((p) => p.length > 0);
      const csvMatch =
        csvElementIndex.get(nameZh.toLowerCase()) ??
        csvElementIndex.get(nameEn.toLowerCase());

      const aliasIds = csvMatch ? [csvMatch.fieldId] : [];
      const base: CoreParsedElement = {
        id,
        aliasIds,
        dimension: currentMeta.dimension,
        field: currentMeta.field,
        path,
        name: { zh: nameZh, en: nameEn },
        prompt: {
          zh: sanitizeCorePromptZh(nameZh, examples, currentMeta.dimension, currentMeta.field),
          en: nameEn,
        },
        examples: examples || nameZh,
        lifecycle: csvMatch?.lifecycleStatus ?? "active",
      };

      const enriched: CoreParsedElement = {
        ...base,
        ...(csvMatch && Object.keys(csvMatch.apiParamBindings).length > 0
          ? { apiParamBindings: csvMatch.apiParamBindings }
          : {}),
        ...(csvMatch && Object.keys(csvMatch.conflictRules).length > 0
          ? { conflictRules: csvMatch.conflictRules }
          : {}),
      };

      elements.push(enriched);
    }
  }

  return elements;
}

function parseMarkdownTableRow(line: string): string[] | undefined {
  if (!line.trim().startsWith("|")) {
    return undefined;
  }
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells = trimmed.split("|").map((c) => unescapeMarkdown(c));
  if (cells.every((c) => /^:?-{2,}:?$/.test(c))) {
    return undefined;
  }
  return cells;
}

function parseSection3Specs(
  lines: readonly string[],
  csvEntries: readonly CoreCsvDictEntry[],
): CoreParsedSpec[] {
  const csvSpecByTerm = new Map<string, CoreCsvDictEntry>();
  for (const entry of csvEntries) {
    if (entry.layerType === "Spec") {
      csvSpecByTerm.set(entry.enCanonicalTerm.toLowerCase(), entry);
      csvSpecByTerm.set(entry.cnTerm.toLowerCase(), entry);
      csvSpecByTerm.set(entry.l4.toLowerCase(), entry);
    }
  }

  let inSec3 = false;
  let currentField = "";
  let currentSectionTitle = "";
  const usedIds = new Set<string>();
  const specs: CoreParsedSpec[] = [];

  const pushSpec = (
    rawCode: string,
    idPrefix: string,
    field: string,
    path: string[],
    nameZh: string,
    nameEn: string,
    examples?: string,
    lifecycle: LifecycleState = "active",
    metadata?: SpecMetadata,
  ): void => {
    const seg = sanitizeSemanticSegment(rawCode.replace(/[:/]/g, "_"), false);
    const id = ensureUniqueId(`${idPrefix}.${seg}`, usedIds);
    const csvMatch =
      csvSpecByTerm.get(rawCode.toLowerCase()) ??
      csvSpecByTerm.get(nameEn.toLowerCase()) ??
      csvSpecByTerm.get(nameZh.toLowerCase());

    const spec: CoreParsedSpec = {
      id,
      aliasIds: csvMatch ? [csvMatch.fieldId] : [],
      field,
      path,
      name: { zh: nameZh || rawCode, en: nameEn || rawCode },
      lifecycle: csvMatch?.lifecycleStatus ?? lifecycle,
      ...(examples ? { examples } : {}),
      ...(csvMatch && Object.keys(csvMatch.apiParamBindings).length > 0
        ? { apiParamBindings: csvMatch.apiParamBindings }
        : {}),
      ...(csvMatch && Object.keys(csvMatch.conflictRules).length > 0
        ? { conflictRules: csvMatch.conflictRules }
        : {}),
      ...(metadata ? { metadata } : {}),
    };
    specs.push(spec);
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (line.startsWith("## **三、")) {
      inSec3 = true;
      continue;
    }
    if (inSec3 && /^##\s/.test(line)) {
      break;
    }
    if (!inSec3) {
      continue;
    }

    if (line.startsWith("#### ")) {
      currentSectionTitle = cleanLabel(line.replace(/^####\s*/, ""));
      if (line.includes("input_mode") || line.includes("输入方式")) {
        currentField = "4.1_input_mode";
      } else if (line.includes("model_compatibility") || line.includes("模型适配")) {
        currentField = "4.2_model_compatibility";
      } else if (line.includes("aspect_ratio") || line.includes("画幅")) {
        currentField = "4.3_aspect_ratio";
      } else if (line.includes("duration_spec") || line.includes("时长")) {
        currentField = "4.4_duration_and_fps";
      } else if (line.includes("resolution") || line.includes("分辨率")) {
        currentField = "4.5_resolution_and_quality";
      } else if (line.includes("ai_reusability") || line.includes("复用")) {
        currentField = "4.6_reusability";
      } else if (line.includes("audio_track_spec") || line.includes("音频")) {
        currentField = "4.7_audio_track_spec";
      } else if (line.includes("rights_and_compliance") || line.includes("版权")) {
        currentField = "4.8_rights_and_compliance";
      }
      continue;
    }

    // Table rows for 4.1, 4.3, 4.7
    const tableCells = parseMarkdownTableRow(line);
    if (tableCells && tableCells.length >= 3) {
      const col0 = tableCells[0] ?? "";
      if (col0 === "枚举标准值" || col0.includes("枚举标准值")) {
        continue;
      }
      if (currentField === "4.1_input_mode") {
        const enumVal = col0;
        const zh = tableCells[1] ?? enumVal;
        const ex = tableCells[2] ?? "";
        const mappedInput =
          enumVal === "multi_image_r2v"
            ? "r2v"
            : enumVal === "first_last_frame"
              ? "flf2v"
              : enumVal === "v2v_motion_transfer"
                ? "v2v"
                : enumVal === "t2v" || enumVal === "i2v"
                  ? enumVal
                  : undefined;
        pushSpec(
          enumVal,
          "SPC.INPUT",
          currentField,
          ["资产规格", "输入方式", zh],
          zh,
          enumVal,
          ex,
          "active",
          mappedInput ? { input_mode: mappedInput } : undefined,
        );
      } else if (currentField === "4.3_aspect_ratio") {
        const enumVal = col0;
        const zh = tableCells[1] ?? enumVal;
        const ex = tableCells[2] ?? "";
        const singleRatio = enumVal.includes("/") ? undefined : enumVal;
        pushSpec(
          enumVal.replace("/", "_"),
          "SPC.RATIO",
          currentField,
          ["资产规格", "画幅比例", enumVal],
          `${enumVal} ${zh}`.trim(),
          enumVal,
          ex,
          "active",
          singleRatio && /^(?:\d+:\d+|adaptive)$/.test(singleRatio)
            ? { aspect_ratio: singleRatio }
            : undefined,
        );
      } else if (currentField === "4.7_audio_track_spec") {
        const enumVal = col0;
        const zh = tableCells[1] ?? enumVal;
        const ex = tableCells[2] ?? "";
        pushSpec(
          enumVal,
          "SPC.AUDIO",
          currentField,
          ["资产规格", "音频轨道属性", zh],
          zh,
          enumVal,
          ex,
          "active",
          {
            audio_track_spec: {
              enabled: enumVal !== "silent_video",
              mode: enumVal === "silent_video" ? "mute" : enumVal === "native_muxed_audio" ? "native_sync" : "full",
            },
          },
        );
      }
      continue;
    }

    // Bullet enum rows for 4.2, 4.4, 4.5, 4.6, 4.8
    const bulletMatch = line.match(/^\s{2}\*\s+([^：:]+)[：:](.+)$/);
    if (bulletMatch) {
      const rawKey = unescapeMarkdown(bulletMatch[1] ?? "");
      const desc = unescapeMarkdown(bulletMatch[2] ?? "");
      if (!rawKey || rawKey.startsWith("**")) {
        continue;
      }

      if (currentField === "4.2_model_compatibility") {
        const isRetired = /Retired|Archived|关停|退役/i.test(desc);
        const subModels = rawKey
          .split("/")
          .map((s) => s.trim())
          .filter(Boolean);
        for (const label of subModels) {
          pushSpec(
            label,
            "SPC.MODEL",
            currentField,
            ["资产规格", "模型适配度", label],
            label,
            label,
            desc,
            isRetired ? "retired" : "active",
          );
        }
      } else if (currentField === "4.4_duration_and_fps") {
        const prefix = rawKey.includes("fps") ? "SPC.FPS" : "SPC.DURATION";
        const zhMatch = rawKey.match(/[（(]([^）)]+)[）)]/);
        const code = cleanLabel(rawKey);
        pushSpec(
          code,
          prefix,
          currentField,
          ["资产规格", currentSectionTitle || "时长与帧率", code],
          zhMatch?.[1] ?? code,
          code,
          desc,
        );
      } else if (currentField === "4.5_resolution_and_quality") {
        const prefix = /^\d|^[24]k/i.test(rawKey) ? "SPC.RES" : "SPC.ENC";
        const zhMatch = rawKey.match(/[（(]([^）)]+)[）)]/);
        const code = cleanLabel(rawKey);
        pushSpec(
          code.replace(/\s+/g, "_"),
          prefix,
          currentField,
          ["资产规格", "分辨率与画质", code],
          zhMatch?.[1] ?? code,
          code,
          desc,
        );
      } else if (currentField === "4.6_reusability") {
        const zhMatch = rawKey.match(/[（(]([^）)]+)[）)]/);
        const code = cleanLabel(rawKey);
        pushSpec(
          code,
          "SPC.REUSE",
          currentField,
          ["资产规格", "AI工程复用", code],
          zhMatch?.[1] ?? code,
          code,
          desc,
        );
      } else if (currentField === "4.8_rights_and_compliance") {
        const cleaned = cleanLabel(rawKey);
        pushSpec(
          toSemanticSlug(cleaned, "compliance"),
          "SPC.RIGHTS",
          currentField,
          ["资产规格", "版权与合规", cleaned],
          cleaned,
          cleaned,
          desc,
        );
      }
    }
  }

  return specs;
}

function parseSection62RecipeRules(lines: readonly string[]): CoreRecipeLockRule[] {
  const rules: CoreRecipeLockRule[] = [];
  let inTable = false;

  for (const line of lines) {
    if (line.includes("### **6.2")) {
      inTable = true;
      continue;
    }
    if (inTable && (line.includes("#### **2") || /^###?\s/.test(line))) {
      break;
    }
    if (!inTable) {
      continue;
    }

    const cells = parseMarkdownTableRow(line);
    if (!cells || cells.length < 4) {
      continue;
    }
    const titleCell = cells[0] ?? "";
    if (titleCell.includes("选中配方")) {
      continue;
    }

    const forceLockRaw = cells[1] ?? "";
    const forbidRaw = cells[2] ?? "";
    const reason = cells[3] ?? "";

    const enMatch = titleCell.match(/\(([^)]+)\)/);
    const nameEn = enMatch?.[1]?.trim() ?? titleCell;
    const nameZh = titleCell.replace(/\([^)]*\)/g, "").trim();

    const forbidItems = forbidRaw
      .replace(/^禁用\s*/, "")
      .split(/[、,，]/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const forceLockRecord: Record<string, unknown> = {};
    const splitForceLockParts: string[] = [];
    let currentPart = "";
    let parenDepth = 0;
    for (const ch of forceLockRaw) {
      if (ch === "(" || ch === "（") {
        parenDepth += 1;
        currentPart += ch;
      } else if ((ch === ")" || ch === "）") && parenDepth > 0) {
        parenDepth -= 1;
        currentPart += ch;
      } else if ((ch === ";" || ch === "；") && parenDepth === 0) {
        splitForceLockParts.push(currentPart);
        currentPart = "";
      } else {
        currentPart += ch;
      }
    }
    if (currentPart.trim()) {
      splitForceLockParts.push(currentPart);
    }

    for (const part of splitForceLockParts) {
      const trimmed = part.trim();
      if (!trimmed) {
        continue;
      }
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx > 0) {
        const k = trimmed.slice(0, eqIdx).trim();
        const v = trimmed.slice(eqIdx + 1).trim();
        forceLockRecord[k] = v;
      } else {
        forceLockRecord[trimmed] = true;
      }
    }

    let key = toSemanticSlug(nameEn, "recipe");
    if (nameZh.includes("捏捏乐")) {
      key = "squish_it";
    } else if (nameZh.includes("毛绒") || nameZh.includes("手办")) {
      key = "plushify_figurine";
    } else if (nameZh.includes("老照片")) {
      key = "old_photo_revival";
    } else if (nameZh.includes("萌娃播客")) {
      key = "ai_baby_podcast";
    } else if (nameZh.includes("微观小人国")) {
      key = "miniature_world";
    }

    const conflictRules: ConflictRules = {
      ...(Object.keys(forceLockRecord).length > 0 ? { FORCE_LOCK: forceLockRecord } : {}),
      ...(forbidItems.length > 0 ? { FORBID: forbidItems } : {}),
    };

    rules.push({
      key,
      nameZh,
      nameEn,
      forceLockRaw,
      forbidRaw,
      reason,
      conflictRules,
    });
  }

  return rules;
}

/**
 * Parses the local `AI视频提示词中台架构调研.md` research baseline into
 * structured `core` elements (§2), D4 spec enums (§3), §6.2 recipe mutex rules,
 * and §6.4 canonical dictionary CSV rows.
 */
export function parseCoreResearchMarkdown(markdown: string): CoreLexiconData {
  const lines = markdown.split(/\r?\n/);
  const csvDictionaryEntries = extractCsvDictionaryEntries(markdown);
  const elements = parseSection2Elements(lines, csvDictionaryEntries);
  const specs = parseSection3Specs(lines, csvDictionaryEntries);
  const recipeLockRules = parseSection62RecipeRules(lines);

  return {
    elements,
    specs,
    recipeLockRules,
    csvDictionaryEntries,
  };
}
