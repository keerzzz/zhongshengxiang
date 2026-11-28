import { build16BitDepthExport, decodeDepth16Pixels } from "@adt/canvas-engine";
import { compileStagePrompt, evaluateStage, exportRealEstate10k } from "@adt/core";
import type { AdtCardEnvelope, StagePayload } from "@adt/schema";
import type { StoryboardShotItem } from "./InfiniteStoryboardCanvas.js";
import { buildTimelineSegments } from "./StoryboardTimeline.js";

export const SHOT_TRANSITION_CYCLE = ["cut", "dissolve", "match_cut"] as const;
export type ShotTransitionType = (typeof SHOT_TRANSITION_CYCLE)[number];

/** Cycle outgoing transition mode on a shot node: cut -> dissolve -> match_cut -> cut. */
export function cycleShotTransition(
  shots: StoryboardShotItem[],
  sourceId: string,
): StoryboardShotItem[] {
  return shots.map((shot) => {
    if (shot.id !== sourceId) return shot;
    const currentIdx = SHOT_TRANSITION_CYCLE.indexOf(
      (shot.transitionLabel ?? "cut") as ShotTransitionType,
    );
    const nextLabel = SHOT_TRANSITION_CYCLE[(currentIdx + 1) % SHOT_TRANSITION_CYCLE.length];
    return { ...shot, transitionLabel: nextLabel };
  });
}

/** Update per-shot story / dialogue director note stored on a storyboard card. */
export function updateShotNote(
  shots: StoryboardShotItem[],
  shotId: string,
  note: string,
): StoryboardShotItem[] {
  return shots.map((shot) => (shot.id === shotId ? { ...shot, note } : shot));
}

export interface SerializedStoryboardProject {
  adt_version: "0.2";
  project_type: "adt_storyboard";
  exported_at: string;
  active_shot_id: string;
  timeline_ids: string[];
  shots: Array<{
    id: string;
    code: string;
    position?: { x: number; y: number };
    transitionLabel?: string;
    note?: string;
    stage: StagePayload;
  }>;
}

/** Serialize full multi-shot storyboard graph + timeline order + notes to `.adt.json`. */
export function serializeStoryboardProject(
  shots: StoryboardShotItem[],
  activeShotId: string,
  timelineIds: string[],
): SerializedStoryboardProject {
  return {
    adt_version: "0.2",
    project_type: "adt_storyboard",
    exported_at: new Date().toISOString(),
    active_shot_id: activeShotId,
    timeline_ids: [...timelineIds],
    shots: shots.map((s) => ({
      id: s.id,
      code: s.code,
      position: s.position,
      transitionLabel: s.transitionLabel ?? "cut",
      note: s.note ?? "",
      stage: s.stage,
    })),
  };
}

export interface ParsedStoryboardImport {
  ok: boolean;
  mode: "project" | "single_stage";
  shots?: StoryboardShotItem[];
  activeShotId?: string;
  timelineIds?: string[];
  stage?: StagePayload;
  error?: string;
}

/** Parse either a multi-shot `.adt.json` storyboard project or legacy single-stage `.adt.json`. */
export function parseStoryboardProjectJson(
  rawText: string,
  validateStageFn: (payload: unknown) => {
    ok: boolean;
    data?: StagePayload;
    errors: Array<{ path: string; message: string }>;
  },
): ParsedStoryboardImport {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch (err) {
    return { ok: false, mode: "single_stage", error: err instanceof Error ? err.message : "无效 JSON 文件" };
  }

  if (parsed && parsed.project_type === "adt_storyboard" && Array.isArray(parsed.shots)) {
    const validatedShots: StoryboardShotItem[] = [];
    for (let i = 0; i < parsed.shots.length; i++) {
      const item = parsed.shots[i] as Record<string, unknown>;
      const check = validateStageFn(item?.stage);
      if (!check.ok || !check.data) {
        const msg = check.errors.map((e) => `${e.path}: ${e.message}`).join("; ");
        return { ok: false, mode: "project", error: `分镜 #${i + 1} Stage 校验失败: ${msg}` };
      }
      const id = typeof item.id === "string" && item.id ? item.id : `shot_${String(i + 1).padStart(2, "0")}`;
      const code = typeof item.code === "string" && item.code ? item.code : `S${String(i + 1).padStart(2, "0")}`;
      const rawPos = item.position as { x?: unknown; y?: unknown } | undefined;
      const position =
        rawPos && typeof rawPos.x === "number" && typeof rawPos.y === "number"
          ? { x: rawPos.x, y: rawPos.y }
          : { x: 40 + i * 295, y: 120 };
      validatedShots.push({
        id,
        code,
        position,
        transitionLabel: typeof item.transitionLabel === "string" ? item.transitionLabel : "cut",
        note: typeof item.note === "string" ? item.note : undefined,
        stage: check.data,
      });
    }
    if (validatedShots.length === 0) {
      return { ok: false, mode: "project", error: "工程文件中至少需要包含 1 个分镜节点" };
    }
    const validIds = new Set(validatedShots.map((s) => s.id));
    const activeShotId =
      typeof parsed.active_shot_id === "string" && validIds.has(parsed.active_shot_id)
        ? parsed.active_shot_id
        : validatedShots[0].id;
    const timelineIds = Array.isArray(parsed.timeline_ids)
      ? parsed.timeline_ids.filter((id): id is string => typeof id === "string" && validIds.has(id))
      : validatedShots.map((s) => s.id);
    return {
      ok: true,
      mode: "project",
      shots: validatedShots,
      activeShotId,
      timelineIds: timelineIds.length > 0 ? timelineIds : validatedShots.map((s) => s.id),
    };
  }

  const check = validateStageFn(parsed.stage ?? parsed);
  if (!check.ok || !check.data) {
    return {
      ok: false,
      mode: "single_stage",
      error: check.errors.map((e) => `${e.path}: ${e.message}`).join("; "),
    };
  }
  return { ok: true, mode: "single_stage", stage: check.data };
}

export interface SequenceClipExportArtifact {
  clipIndex: number;
  shotId: string;
  code: string;
  durationSec: number;
  frames4kPlus1: number;
  transitionOut: string;
  shotSizeStart: string;
  angleStart: string;
  note: string;
  promptZh: string;
  promptEn: string;
  depthPngBytes: number;
  depthBitDepth: number;
  aigcChunkJson: string;
  cameraTrajectoryTxt: string;
}

export interface SequenceExportBundle {
  adt_version: "0.2";
  package_type: "adt_sequence_export";
  generated_at: string;
  gb45438_notice: string;
  clip_count: number;
  total_duration_s: number;
  total_frames_4k1: number;
  clips: SequenceClipExportArtifact[];
  firstClipPng: Uint8Array;
  combinedCameraTxt: string;
  combinedScriptText: string;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  if (typeof btoa === "function") return btoa(bin);
  return "";
}

/**
 * Package the active timeline sequence into GB 45438 compliant 16-bit depth control frames,
 * Wan-Fun (4k+1) RealEstate10k camera trajectories, and merged bilingual scripts.
 */
export function buildSequenceExportBundle(
  shots: StoryboardShotItem[],
  timelineIds: string[],
  options: {
    capsuleMode?: boolean;
    assetsById?: Record<string, AdtCardEnvelope | undefined>;
    compileShotPrompt?: (shot: StoryboardShotItem) => { zh: string; en: string };
  } = {},
): SequenceExportBundle {
  const { segments, totalSec } = buildTimelineSegments(timelineIds, shots);
  const capsuleMode = options.capsuleMode ?? false;
  const fallbackAssets = (options.assetsById ?? {}) as Record<string, AdtCardEnvelope>;

  const clips: SequenceClipExportArtifact[] = [];
  let firstClipPng: Uint8Array = new Uint8Array(0);
  let totalFrames = 0;

  segments.forEach((seg, idx) => {
    const derived = evaluateStage(seg.shot.stage);
    const exported = build16BitDepthExport(seg.shot.stage, { capsuleMode });
    const check = decodeDepth16Pixels(exported.png);
    if (idx === 0) firstClipPng = exported.png;
    const cameraTrajectoryTxt = exportRealEstate10k(seg.shot.stage.camera, { target: "wan_fun" });
    const prompt = options.compileShotPrompt
      ? options.compileShotPrompt(seg.shot)
      : compileStagePrompt(seg.shot.stage, derived, fallbackAssets, { platform: "general" });

    const frames4kPlus1 = seg.shot.stage.camera.frames;
    totalFrames += frames4kPlus1;

    clips.push({
      clipIndex: idx + 1,
      shotId: seg.shot.id,
      code: seg.shot.code,
      durationSec: Number(seg.durationSec.toFixed(2)),
      frames4kPlus1,
      transitionOut: seg.shot.transitionLabel ?? "cut",
      shotSizeStart: derived.shot_size_start,
      angleStart: derived.angle_start,
      note: seg.shot.note ?? "",
      promptZh: prompt.zh,
      promptEn: prompt.en,
      depthPngBytes: exported.png.byteLength,
      depthBitDepth: check.meta.bitDepth,
      aigcChunkJson: check.meta.aigcChunks[0] ?? "",
      cameraTrajectoryTxt,
    });
  });

  const combinedCameraTxt = clips
    .map((c) => `# CLIP ${c.clipIndex} ${c.code} (${c.durationSec}s, transition=${c.transitionOut})\n${c.cameraTrajectoryTxt}`)
    .join("\n\n");

  const combinedScriptText = clips
    .map(
      (c) =>
        `[${c.code} · ${c.durationSec.toFixed(1)}s · ${c.shotSizeStart} · -> ${c.transitionOut}]${
          c.note ? ` 备注: ${c.note}` : ""
        }\nZH: ${c.promptZh}\nEN: ${c.promptEn}`,
    )
    .join("\n\n");

  return {
    adt_version: "0.2",
    package_type: "adt_sequence_export",
    generated_at: new Date().toISOString(),
    gb45438_notice: "显式右下角 AI生成 水印 >=5% 短边；每帧 16-bit PNG 嵌入唯一 AIGC JSON 元数据块（GB 45438-2025）",
    clip_count: clips.length,
    total_duration_s: Number(totalSec.toFixed(2)),
    total_frames_4k1: totalFrames,
    clips,
    firstClipPng,
    combinedCameraTxt,
    combinedScriptText,
  };
}

export function triggerSequencePackageDownload(bundle: SequenceExportBundle, projectTitle = "adt-sequence"): void {
  if (typeof document === "undefined") return;
  const manifest = {
    adt_version: bundle.adt_version,
    package_type: bundle.package_type,
    generated_at: bundle.generated_at,
    gb45438_notice: bundle.gb45438_notice,
    clip_count: bundle.clip_count,
    total_duration_s: bundle.total_duration_s,
    total_frames_4k1: bundle.total_frames_4k1,
    first_clip_depth16_base64: bundle.firstClipPng.byteLength > 0 ? uint8ToBase64(bundle.firstClipPng) : "",
    combined_camera_txt: bundle.combinedCameraTxt,
    combined_script: bundle.combinedScriptText,
    clips: bundle.clips,
  };
  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${projectTitle}.adt-sequence-pack.json`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
