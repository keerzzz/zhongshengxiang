import type { RefineAdoption } from "@zsx/spec";
import { detectImageMetadataFromUri, type DetectedImageMetadata } from "./media-intake.js";

export type StructuredChange = NonNullable<RefineAdoption["structuredChanges"]>[number];
export type RegionAnalysis = NonNullable<RefineAdoption["regionAnalysis"]>;
export type RegionAnalysisRegion = RegionAnalysis["regions"][number];

export type StructuredChangeStatus = StructuredChange["status"];

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

function stringArray(value: unknown): string[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item): item is string => typeof item === "string"))
    return undefined;
  return value.map((item) => item.trim()).filter(Boolean);
}

/**
 * Builds a deterministic, fixture-based region analysis for an image/video frame.
 * Raw record evidence (detected metadata, timecode) is kept separate from model inference.
 */
export function buildFixtureRegionAnalysis(input: {
  readonly uri?: string | undefined;
  readonly metadata?: DetectedImageMetadata | undefined;
  readonly timecodeSec?: number | undefined;
  readonly userGoal?: string | undefined;
  readonly language?: "zh" | "en" | undefined;
}): RegionAnalysis {
  const language = input.language ?? "zh";
  const isEn = language === "en";
  const metadata =
    input.metadata ?? (input.uri ? detectImageMetadataFromUri(input.uri) : undefined);
  const isVideo =
    input.timecodeSec !== undefined ||
    (input.uri !== undefined &&
      /^(?:data:video\/|\.(?:mp4|webm|mov)(?:[?#]|$))/i.test(input.uri.trim()));
  const goal = input.userGoal?.trim() ? [input.userGoal.trim()] : [];
  if (!metadata && !input.uri && !isVideo) {
    // The text-only example has one group so no line is offered twice for confirmation.
    return {
      imageKind: "unknown",
      source: "fixture",
      evidence: [],
      inference: [],
      goals: [],
      regions: [
        {
          id: "region-center",
          label: isEn ? "Center subject" : "中央主体",
          box: { x: 0.2, y: 0.08, width: 0.6, height: 0.84 },
          evidence: [
            isEn ? "The example places the subject in the center." : "示例文字将主体放在画面中央。",
          ],
          inference: [isEn ? "Side lighting could clarify the outline." : "侧光可能让轮廓更清楚。"],
          goal,
        },
      ],
    };
  }
  const evidence: string[] = [];
  if (metadata) {
    evidence.push(`detected_format=${metadata.format}`);
    evidence.push(`detected_mime=${metadata.mimeType}`);
    if (metadata.width !== undefined && metadata.height !== undefined) {
      evidence.push(`detected_dimensions=${metadata.width}x${metadata.height}`);
    }
    evidence.push(`has_metadata=${String(metadata.hasMetadata)}`);
    if (metadata.metadataKinds.length > 0) {
      evidence.push(`metadata_chunks=${metadata.metadataKinds.join(",")}`);
    }
  } else {
    evidence.push(
      isEn ? "no embedded metadata detected in record" : "记录中未检测到内嵌图片元数据",
    );
  }
  if (input.timecodeSec !== undefined) {
    evidence.push(`timecode_sec=${input.timecodeSec}`);
  }
  if (isVideo) {
    evidence.push(isEn ? "source_kind=video" : "来源类型=视频");
  }
  const inference: string[] = isEn
    ? [
        "The primary subject likely occupies the central region; pixel content was not decoded by this fixture.",
        "Background/environment likely fills the outer border region.",
      ]
    : [
        "主体大概率位于画面中央区域；本固定数据未解码像素内容。",
        "背景/环境大概率位于画面外围区域。",
      ];
  const regionGoal = goal.length > 0 ? [...goal] : [];
  const regions: RegionAnalysisRegion[] = [
    {
      id: "region-center",
      label: isEn ? "Center subject" : "中央主体",
      box: { x: 0.2, y: 0.08, width: 0.6, height: 0.84 },
      evidence: [...evidence],
      inference: [inference[0] ?? ""],
      goal: regionGoal,
      ...(input.timecodeSec !== undefined ? { timecodeSec: input.timecodeSec } : {}),
    },
    {
      id: "region-outer",
      label: isEn ? "Outer environment" : "外围环境",
      box: { x: 0, y: 0, width: 1, height: 1 },
      evidence: [...evidence],
      inference: [inference[1] ?? ""],
      goal: regionGoal,
      ...(input.timecodeSec !== undefined ? { timecodeSec: input.timecodeSec } : {}),
    },
  ];
  return {
    imageKind: isVideo ? "video" : metadata ? "image" : "unknown",
    ...(metadata ? { hasMetadata: metadata.hasMetadata } : {}),
    regions,
    evidence,
    inference,
    goals: goal,
    source: "fixture",
  };
}

function normalizeRegion(
  raw: unknown,
  index: number,
  defaultTimecode?: number,
): RegionAnalysisRegion | string {
  const obj = asRecord(raw);
  if (!obj) return `regions[${index}] must be an object`;
  const id = typeof obj["id"] === "string" ? obj["id"].trim() : "";
  if (!id) return `regions[${index}].id is required`;
  const label = typeof obj["label"] === "string" && obj["label"].trim() ? obj["label"].trim() : id;
  const box = asRecord(obj["box"]);
  if (!box) return `regions[${index}].box is required`;
  const { x, y, width, height } = box;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    ![x, y, width, height].every(Number.isFinite)
  ) {
    return `regions[${index}].box must have numeric x/y/width/height`;
  }
  if (x < 0 || x > 1 || y < 0 || y > 1 || width <= 0 || width > 1 || height <= 0 || height > 1) {
    return `regions[${index}].box must be normalized within 0..1`;
  }
  const evidence = stringArray(obj["evidence"]);
  const inference = stringArray(obj["inference"]);
  const goal = stringArray(obj["goal"] ?? obj["goals"]);
  if (!evidence || !inference || !goal) return `regions[${index}] requires text arrays`;
  const tc = obj["timecodeSec"];
  const timecodeSec =
    typeof tc === "number" && Number.isFinite(tc) && tc >= 0
      ? tc
      : defaultTimecode !== undefined
        ? defaultTimecode
        : undefined;
  return {
    id,
    label,
    box: { x, y, width, height },
    evidence,
    inference,
    goal,
    ...(timecodeSec !== undefined ? { timecodeSec } : {}),
  };
}

/** Parses/validates LLM or manual region analysis JSON into the persisted schema shape. */
export function parseRegionAnalysisJson(
  raw: unknown,
  options: {
    readonly source?: RegionAnalysis["source"] | undefined;
    readonly timecodeSec?: number | undefined;
  } = {},
):
  | { readonly ok: true; readonly analysis: RegionAnalysis }
  | { readonly ok: false; readonly error: string; readonly repair?: RegionAnalysis } {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { ok: false, error: "Invalid JSON." };
    }
  }
  const obj = asRecord(value);
  if (!obj) return { ok: false, error: "Region analysis must be a JSON object." };
  const rawRegions = obj["regions"];
  if (!Array.isArray(rawRegions))
    return { ok: false, error: "Region analysis requires a regions array." };
  const regions: RegionAnalysisRegion[] = [];
  for (let i = 0; i < rawRegions.length; i += 1) {
    const normalized = normalizeRegion(rawRegions[i], i, options.timecodeSec);
    if (typeof normalized === "string") return { ok: false, error: normalized };
    regions.push(normalized);
  }
  const imageKindRaw = obj["imageKind"];
  const imageKind =
    imageKindRaw === "image" || imageKindRaw === "video" || imageKindRaw === "unknown"
      ? imageKindRaw
      : undefined;
  const evidence = stringArray(obj["evidence"]);
  const inference = stringArray(obj["inference"]);
  const goals = stringArray(obj["goals"] ?? obj["goal"]);
  if (!evidence || !inference || !goals) return { ok: false, error: "Expected text arrays." };
  const analysis: RegionAnalysis = {
    ...(imageKind !== undefined ? { imageKind } : {}),
    ...(typeof obj["hasMetadata"] === "boolean" ? { hasMetadata: obj["hasMetadata"] } : {}),
    regions,
    evidence,
    inference,
    goals,
    source: options.source ?? "llm",
  };
  if (!uniqueRegionIds(analysis)) {
    // Keep the rows separate until a person fixes the ambiguous identifiers.
    return { ok: false, error: "Region IDs must be unique.", repair: analysis };
  }
  return { ok: true, analysis };
}

export function uniqueRegionIds(analysis: RegionAnalysis): boolean {
  const ids = analysis.regions.map((region) => region.id.trim());
  return ids.every(Boolean) && new Set(ids).size === ids.length;
}

export interface StructuredChangeParseResult {
  readonly ok: boolean;
  readonly changes: StructuredChange[];
  readonly error?: string | undefined;
}

function inferChangeKind(before: string, after: string): StructuredChange["kind"] {
  if (!before.trim() && after.trim()) return "add";
  if (before.trim() && !after.trim()) return "remove";
  return "replace";
}

/**
 * Parses LLM structured field-level modification JSON. All returned items start as
 * `pending`; only explicit user accept/reject/lock actions change their status.
 */
export function parseStructuredChangesJson(raw: unknown): StructuredChangeParseResult {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { ok: false, changes: [], error: "Invalid JSON." };
    }
  }
  const list = Array.isArray(value) ? value : asRecord(value)?.["changes"];
  if (!Array.isArray(list)) {
    return { ok: false, changes: [], error: "Expected an array of changes or { changes: [...] }." };
  }
  const changes: StructuredChange[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < list.length; i += 1) {
    const obj = asRecord(list[i]);
    if (!obj) return { ok: false, changes: [], error: `changes[${i}] must be an object.` };
    const field = typeof obj["field"] === "string" ? obj["field"].trim() : "";
    if (!field) return { ok: false, changes: [], error: `changes[${i}].field is required.` };
    if (
      ["before", "after", "kind", "regionId", "id"].some(
        (key) => obj[key] !== undefined && typeof obj[key] !== "string",
      )
    ) {
      return { ok: false, changes: [], error: `changes[${i}] contains an invalid field.` };
    }
    if (typeof obj["regionId"] === "string" && !obj["regionId"].trim()) {
      return { ok: false, changes: [], error: `changes[${i}] requires a nonempty region ID.` };
    }
    const before = typeof obj["before"] === "string" ? obj["before"] : "";
    const after = typeof obj["after"] === "string" ? obj["after"] : "";
    if (!before && !after) {
      return { ok: false, changes: [], error: `changes[${i}] requires before or after text.` };
    }
    const id =
      typeof obj["id"] === "string" && obj["id"].trim() ? obj["id"].trim() : `change-${i + 1}`;
    if (seenIds.has(id)) return { ok: false, changes: [], error: "Duplicate change ID." };
    seenIds.add(id);
    const kind = obj["kind"] ?? inferChangeKind(before, after);
    if (
      (kind !== "add" && kind !== "remove" && kind !== "replace") ||
      (kind === "remove" && after) ||
      (kind !== "remove" && !after.trim())
    ) {
      return { ok: false, changes: [], error: `changes[${i}] has an invalid kind or value.` };
    }
    changes.push({
      id,
      field,
      before,
      after,
      kind,
      status: "pending",
      ...(typeof obj["evidence"] === "string" ? { evidence: obj["evidence"] } : {}),
      ...(typeof obj["inference"] === "string" ? { inference: obj["inference"] } : {}),
      ...(typeof obj["goal"] === "string" ? { goal: obj["goal"] } : {}),
      ...(typeof obj["regionId"] === "string" && obj["regionId"].trim()
        ? { regionId: obj["regionId"].trim() }
        : {}),
    });
  }
  return { ok: true, changes };
}

/** Deterministic fixture structured changes grounded in the baseline text (no D4 tokens). */
export function buildFixtureStructuredChanges(
  baselinePrompt: string,
  analysis?: RegionAnalysis | undefined,
  language: "zh" | "en" = "zh",
): StructuredChange[] {
  const baseline = baselinePrompt.trim();
  const changes: StructuredChange[] = [];
  const region = analysis?.regions[0];
  const regionId = region?.id;
  const goal = region?.goal[0] ?? analysis?.goals[0];
  const evidence = region?.evidence[0] ?? analysis?.evidence[0];
  const inference = region?.inference[0] ?? analysis?.inference[0];
  const isEn = language === "en";
  const subjectDetail = isEn
    ? ", with a natural expression and fluid movement"
    : "，神态自然，动作衔接连贯";
  if (baseline.length > 0) {
    const segments = baseline
      .split(/[；;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const first = segments[0] ?? baseline;
    changes.push({
      id: "fixture-change-1",
      field: "subject.detail",
      before: first,
      after: first + subjectDetail,
      kind: "replace",
      status: "pending",
      evidence: evidence ?? (isEn ? "Baseline prompt text" : "基线文字"),
      inference:
        inference ?? (isEn ? "Subject detail can be more concrete." : "主体细节可以更具体。"),
      ...(goal ? { goal } : {}),
      ...(regionId ? { regionId } : {}),
    });
  }
  changes.push({
    id: "fixture-change-2",
    field: "lighting",
    before: "",
    after: isEn ? "Soft rim light outlines the subject" : "柔和侧逆光勾勒主体轮廓",
    kind: "add",
    status: "pending",
    ...(evidence ? { evidence } : {}),
    inference: isEn ? "Soft rim lighting clarifies the outline." : "柔和侧逆光可以突出轮廓。",
    ...(goal ? { goal } : {}),
    ...(regionId ? { regionId } : {}),
  });
  return changes;
}

export function updateStructuredChangeStatus(
  changes: readonly StructuredChange[],
  changeId: string,
  status: StructuredChangeStatus,
): StructuredChange[] {
  return changes.map((change) => (change.id === changeId ? { ...change, status } : change));
}

/** Undo resets a per-item decision back to pending (not yet applied). */
export function undoStructuredChange(
  changes: readonly StructuredChange[],
  changeId: string,
): StructuredChange[] {
  return updateStructuredChangeStatus(changes, changeId, "pending");
}

export interface ApplyStructuredChangesResult {
  readonly prompt: string;
  readonly appliedChangeIds: readonly string[];
  readonly skippedChangeIds: readonly string[];
  readonly unresolvedChangeIds: readonly string[];
}

/**
 * Applies only explicitly `accepted` structured changes to the baseline prompt in order.
 * `rejected`, `locked` and `pending` items leave the baseline untouched.
 */
export function applyStructuredChangesToBaseline(
  baselinePrompt: string,
  changes: readonly StructuredChange[],
): ApplyStructuredChangesResult {
  const applied: string[] = [];
  const skipped: string[] = [];
  const unresolved: string[] = [];
  const edits: { id: string; start: number; end: number; text: string }[] = [];
  const occurrences = (text: string): number[] => {
    const positions: number[] = [];
    if (!text.trim()) return positions;
    let index = baselinePrompt.indexOf(text);
    while (index >= 0) {
      positions.push(index);
      index = baselinePrompt.indexOf(text, index + 1);
    }
    return positions;
  };
  const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) =>
    a.start < b.end && b.start < a.end;
  for (const change of changes) {
    if (change.status !== "accepted") {
      skipped.push(change.id);
      continue;
    }
    // Additions without a semantic anchor require explicit manual placement.
    const positions = occurrences(change.before);
    const start = positions[0];
    if (change.kind === "add" || positions.length !== 1 || start === undefined) {
      unresolved.push(change.id);
      continue;
    }
    const edit = {
      id: change.id,
      start,
      end: start + change.before.length,
      text: change.kind === "remove" ? "" : change.after,
    };
    const protectedChange = changes.some((other) => {
      if (other.status === "accepted") return false;
      const anchors = occurrences(other.before);
      const related =
        other.field === change.field ||
        other.field.startsWith(change.field + ".") ||
        change.field.startsWith(other.field + ".");
      // A shared label alone cannot bind two distinct, unambiguous positions together.
      // Keep the field protection if the other position cannot be proven independent.
      return (
        (related && anchors.length !== 1) ||
        anchors.some((position) =>
          overlaps(edit, { start: position, end: position + other.before.length }),
        )
      );
    });
    if (protectedChange) {
      unresolved.push(change.id);
      continue;
    }
    edits.push(edit);
  }
  // Original positions prevent earlier edits from shifting or creating later anchors.
  const conflicting = new Set(
    edits
      .filter((edit) => edits.some((other) => other !== edit && overlaps(edit, other)))
      .map((edit) => edit.id),
  );
  let prompt = baselinePrompt;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    if (conflicting.has(edit.id)) continue;
    prompt = prompt.slice(0, edit.start) + edit.text + prompt.slice(edit.end);
  }
  for (const edit of edits) {
    if (conflicting.has(edit.id)) unresolved.push(edit.id);
    else applied.push(edit.id);
  }
  return {
    prompt,
    appliedChangeIds: applied,
    skippedChangeIds: skipped,
    unresolvedChangeIds: unresolved,
  };
}

/** Check both sides of an edit or undo. Matching text alone cannot prove every change was applied. */
export function isExactStructuredReplay(
  changes: readonly StructuredChange[],
  result: ApplyStructuredChangesResult,
): boolean {
  const applied = new Set(result.appliedChangeIds);
  const accepted = changes.filter((change) => change.status === "accepted");
  return (
    result.unresolvedChangeIds.length === 0 &&
    new Set(changes.map((change) => change.id)).size === changes.length &&
    applied.size === result.appliedChangeIds.length &&
    applied.size === accepted.length &&
    accepted.every((change) => applied.has(change.id))
  );
}
