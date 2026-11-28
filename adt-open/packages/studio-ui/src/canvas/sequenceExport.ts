import { build16BitDepthExport, buildMultiChannelControlExport, decodeDepth16Pixels } from "@adt/canvas-engine";
import {
  buildCatalogCsv,
  buildCompileShotScript,
  buildSkillMarkdown,
  compileStagePrompt,
  evaluateStage,
  exportRealEstate10k,
  runPreflight,
  type SkillShotSummary,
} from "@adt/core";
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
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return { ok: false, mode: "single_stage", error: err instanceof Error ? err.message : "无效 JSON 文件" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, mode: "single_stage", error: "JSON 根节点必须为对象" };
  }
  const obj = parsed as Record<string, unknown>;

  if (obj.project_type === "adt_storyboard" && Array.isArray(obj.shots)) {
    const validatedShots: StoryboardShotItem[] = [];
    for (let i = 0; i < obj.shots.length; i++) {
      const item = obj.shots[i] as Record<string, unknown>;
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
      typeof obj.active_shot_id === "string" && validIds.has(obj.active_shot_id)
        ? obj.active_shot_id
        : validatedShots[0].id;
    const timelineIds = Array.isArray(obj.timeline_ids)
      ? obj.timeline_ids.filter((id): id is string => typeof id === "string" && validIds.has(id))
      : validatedShots.map((s) => s.id);
    return {
      ok: true,
      mode: "project",
      shots: validatedShots,
      activeShotId,
      timelineIds: timelineIds.length > 0 ? timelineIds : validatedShots.map((s) => s.id),
    };
  }

  const check = validateStageFn(obj.stage ?? obj);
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

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Zero-dependency deterministic Store (method 0) PKZIP archive builder for browser & Node.
 */
export function createStoreZip(entries: ReadonlyArray<{ path: string; data: string | Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path.replace(/^\/+/, ""));
    const payload = typeof entry.data === "string" ? encoder.encode(entry.data) : entry.data;
    const crc = crc32Bytes(payload);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Store (no compression)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, payload.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, payload.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, payload);
    centralParts.push(central);
    offset += local.length + payload.length;
  }

  const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const archive = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of localParts) {
    archive.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    archive.set(part, cursor);
    cursor += part.length;
  }
  archive.set(eocd, cursor);
  return archive;
}

export interface StudioSkillPackBundle {
  skillName: string;
  clipCount: number;
  cardCount: number;
  files: Record<string, string>;
  zipBytes: Uint8Array;
}

/**
 * Package timeline shots + referenced LOCK-code catalog + compiled prompts + compile_shot.mjs
 * into a ready-to-unzip Agent Skill directory (`<skillName>.zip`).
 */
export function buildSkillPackBundle(
  shots: StoryboardShotItem[],
  timelineIds: string[],
  cards: readonly AdtCardEnvelope[],
  options: {
    skillName?: string;
    description?: string;
    assetsById?: Record<string, AdtCardEnvelope | undefined>;
    compileShotPrompt?: (shot: StoryboardShotItem) => { zh: string; en: string };
  } = {},
): StudioSkillPackBundle {
  const skillName = options.skillName ?? "adt-storyboard-skill";
  const description =
    options.description ??
    "ADT storyboard Agent Skill bundle with character continuity locks, compliant stages, bilingual prompts, and deterministic camera scripts.";
  const { segments } = buildTimelineSegments(timelineIds, shots);
  const cardsMap = (options.assetsById ?? Object.fromEntries(cards.map((c) => [c.id, c]))) as Record<
    string,
    AdtCardEnvelope
  >;

  const referencedIds = new Set<string>();
  const hasMinorShot = segments.some((seg) =>
    seg.shot.stage.actors.some((a) => {
      const c = a.character ? cardsMap[a.character] : undefined;
      return Boolean(c && (c.subject.age_band === "infant" || c.subject.age_band === "child" || c.subject.age_band === "teen"));
    }),
  );

  const shotSummaries: SkillShotSummary[] = [];
  const stageEntries: Array<{
    clipIndex: number;
    id: string;
    code: string;
    durationSec: number;
    transitionOut: string;
    note: string;
    stage: StagePayload;
  }> = [];
  const promptEntries: Array<{ code: string; id: string; zh: string; en: string }> = [];
  const trajectoryBlocks: string[] = [];
  const creditSet = new Set<string>();

  segments.forEach((seg, idx) => {
    const rawStage = structuredClone(seg.shot.stage);
    if (rawStage.camera && "derived" in rawStage.camera) {
      delete (rawStage.camera as { derived?: unknown }).derived;
    }
    referencedIds.add(rawStage.scene.id);
    if (rawStage.style) referencedIds.add(rawStage.style);
    rawStage.props?.forEach((p) => referencedIds.add(p.id));
    rawStage.actors.forEach((a) => {
      if (a.character) referencedIds.add(a.character);
      if (a.body) referencedIds.add(a.body);
      if (a.outfit) referencedIds.add(a.outfit);
      if (a.pose) referencedIds.add(a.pose);
      if (a.motion?.id) referencedIds.add(a.motion.id);
      if (a.expression) referencedIds.add(a.expression);
    });

    const derived = evaluateStage(seg.shot.stage);
    const pf = runPreflight(seg.shot.stage, cardsMap);
    pf.license_resolved.credit_texts.forEach((txt) => creditSet.add(txt));
    const prompt = options.compileShotPrompt
      ? options.compileShotPrompt(seg.shot)
      : compileStagePrompt(seg.shot.stage, derived, cardsMap, { platform: "general", note: seg.shot.note });

    shotSummaries.push({
      code: seg.shot.code,
      durationSec: Number(seg.durationSec.toFixed(2)),
      shotSize: derived.shot_size_start,
      transitionOut: seg.shot.transitionLabel ?? "cut",
      note: seg.shot.note ?? "",
      promptZh: prompt.zh,
      promptEn: prompt.en,
    });
    stageEntries.push({
      clipIndex: idx + 1,
      id: seg.shot.id,
      code: seg.shot.code,
      durationSec: Number(seg.durationSec.toFixed(2)),
      transitionOut: seg.shot.transitionLabel ?? "cut",
      note: seg.shot.note ?? "",
      stage: rawStage,
    });
    promptEntries.push({
      code: seg.shot.code,
      id: seg.shot.id,
      zh: prompt.zh,
      en: prompt.en,
    });
    trajectoryBlocks.push(
      `# CLIP ${idx + 1} ${seg.shot.code} (${seg.durationSec.toFixed(2)}s)\n${exportRealEstate10k(seg.shot.stage.camera, { target: "wan_fun" })}`,
    );
  });

  // Keep referenced cards plus minor-safe catalog entries so agents can swap shots cleanly without RSK-MIN-01 violations
  const exportCards = cards.filter((c) => {
    if (referencedIds.has(c.id)) return true;
    if (!hasMinorShot) return true;
    const conflict = Boolean((c.motion as { conflict_flag?: boolean } | undefined)?.conflict_flag);
    return c.rating.minor_safe && c.rating.content_rating === "general" && c.rating.violence === "none" && !conflict;
  });

  const manifest = {
    adt_version: "0.2",
    bundle_format: "skill",
    skill_name: skillName,
    generated_at: new Date().toISOString(),
    clip_count: stageEntries.length,
    card_count: exportCards.length,
    credit_texts: Array.from(creditSet),
    gb45438_notice: "显式右下角 AI生成 水印 >=5% 短边；Agent 不得手写 stage.camera.derived。",
  };

  const files: Record<string, string> = {
    [`${skillName}/SKILL.md`]: buildSkillMarkdown(skillName, description, shotSummaries),
    [`${skillName}/catalog.csv`]: buildCatalogCsv(exportCards),
    [`${skillName}/stages.json`]: JSON.stringify(stageEntries, null, 2) + "\n",
    [`${skillName}/prompts.json`]: JSON.stringify(promptEntries, null, 2) + "\n",
    [`${skillName}/camera_trajectory_wan_fun.txt`]: trajectoryBlocks.join("\n\n") + "\n",
    [`${skillName}/scripts/compile_shot.mjs`]: buildCompileShotScript(),
    [`${skillName}/adt-manifest.json`]: JSON.stringify(manifest, null, 2) + "\n",
  };

  const zipBytes = createStoreZip(Object.entries(files).map(([path, data]) => ({ path, data })));

  return {
    skillName,
    clipCount: stageEntries.length,
    cardCount: exportCards.length,
    files,
    zipBytes,
  };
}

export function triggerBinaryDownload(bytes: Uint8Array | string, filename: string, mimeType: string): void {
  if (typeof document === "undefined") return;
  const blob =
    typeof bytes === "string"
      ? new Blob([bytes], { type: mimeType })
      : new Blob([new Uint8Array(bytes)], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function triggerSkillPackDownload(zipBytes: Uint8Array, skillName = "adt-storyboard-skill"): void {
  triggerBinaryDownload(zipBytes, `${skillName}.zip`, "application/zip");
}

/**
 * Builds an OpenTimelineIO (.otio) Timeline.1 JSON document with zero AGPL dependencies.
 */
export function buildOtioTimelineJson(
  shots: StoryboardShotItem[],
  timelineIds: string[],
  projectTitle = "adt-storyboard",
): string {
  const { segments } = buildTimelineSegments(timelineIds, shots);
  const fps = segments[0]?.shot.stage.camera.fps || 16;
  const otioClips = segments.map((seg) => {
    const durationFrames = Math.max(1, Math.round(seg.durationSec * fps));
    const derived = evaluateStage(seg.shot.stage);
    return {
      OTIO_SCHEMA: "Clip.2",
      name: seg.shot.code,
      source_range: {
        OTIO_SCHEMA: "TimeRange.1",
        start_time: { OTIO_SCHEMA: "RationalTime.1", value: 0.0, rate: fps },
        duration: { OTIO_SCHEMA: "RationalTime.1", value: durationFrames, rate: fps },
      },
      media_reference: {
        OTIO_SCHEMA: "ExternalReference.1",
        target_url: `controls/${seg.shot.code}/first_frame.png`,
      },
      metadata: {
        adt: {
          shot_id: seg.shot.id,
          shot_size: derived.shot_size_start,
          transition_out: seg.shot.transitionLabel ?? "cut",
          note: seg.shot.note ?? "",
        },
      },
    };
  });

  const doc = {
    OTIO_SCHEMA: "Timeline.1",
    name: projectTitle,
    tracks: {
      OTIO_SCHEMA: "Stack.1",
      name: "tracks",
      children: [
        {
          OTIO_SCHEMA: "Track.1",
          name: "V1-ControlWhitebox",
          kind: "Video",
          children: otioClips,
        },
      ],
    },
  };
  return JSON.stringify(doc, null, 2) + "\n";
}

export interface MultiChannelZipResult {
  zipBytes: Uint8Array;
  clipCount: number;
  filePaths: string[];
}

/**
 * Packages 5-channel control maps (16-bit depth, ScanNet normal, OpenPose, lineart, clay/capsule)
 * + RealEstate10k trajectories + `.otio` timeline + compiled prompts into a single `.zip`.
 */
export function buildMultiChannelControlZip(
  shots: StoryboardShotItem[],
  timelineIds: string[],
  options: {
    projectTitle?: string;
    capsuleMode?: boolean;
    assetsById?: Record<string, AdtCardEnvelope | undefined>;
    compileShotPrompt?: (shot: StoryboardShotItem) => { zh: string; en: string };
  } = {},
): MultiChannelZipResult {
  const projectTitle = options.projectTitle ?? "adt-controls";
  const { segments } = buildTimelineSegments(timelineIds, shots);
  const fallbackAssets = (options.assetsById ?? {}) as Record<string, AdtCardEnvelope>;
  const entries: Array<{ path: string; data: string | Uint8Array }> = [];
  const trajBlocks: string[] = [];
  const promptsCompiled: Array<{ code: string; id: string; zh: string; en: string }> = [];

  segments.forEach((seg, idx) => {
    const code = seg.shot.code;
    const mc = buildMultiChannelControlExport(seg.shot.stage, { capsuleMode: options.capsuleMode });
    entries.push(
      { path: `${projectTitle}/controls/${code}/depth_16bit.png`, data: mc.depth16Png },
      { path: `${projectTitle}/controls/${code}/depth_meta.json`, data: mc.depthMetaJson + "\n" },
      { path: `${projectTitle}/controls/${code}/normal_scannet.png`, data: mc.normalPng },
      { path: `${projectTitle}/controls/${code}/openpose.png`, data: mc.openposePng },
      { path: `${projectTitle}/controls/${code}/lineart.png`, data: mc.lineartPng },
      { path: `${projectTitle}/controls/${code}/first_frame.png`, data: mc.clayPng },
    );

    const traj = exportRealEstate10k(seg.shot.stage.camera, { target: "wan_fun" });
    trajBlocks.push(`# CLIP ${idx + 1} ${code}\n${traj}`);

    const prompt = options.compileShotPrompt
      ? options.compileShotPrompt(seg.shot)
      : compileStagePrompt(seg.shot.stage, mc.derived, fallbackAssets, { platform: "general", note: seg.shot.note });
    promptsCompiled.push({ code, id: seg.shot.id, zh: prompt.zh, en: prompt.en });
  });

  entries.push(
    { path: `${projectTitle}/camera_realestate10k.txt`, data: trajBlocks.join("\n\n") + "\n" },
    { path: `${projectTitle}/timeline.otio`, data: buildOtioTimelineJson(shots, timelineIds, projectTitle) },
    { path: `${projectTitle}/prompts_compiled.json`, data: JSON.stringify(promptsCompiled, null, 2) + "\n" },
    {
      path: `${projectTitle}/adt-manifest.json`,
      data:
        JSON.stringify(
          {
            adt_version: "0.2",
            bundle_format: "stage_controls",
            capsule_mode: Boolean(options.capsuleMode),
            clip_count: segments.length,
            generated_at: new Date().toISOString(),
            gb45438_notice: "全部控制图已烙印右下角 >=5% 短边 AI生成 角标与唯一 AIGC 元数据块（GB 45438-2025）",
          },
          null,
          2,
        ) + "\n",
    },
  );

  const zipBytes = createStoreZip(entries);
  return {
    zipBytes,
    clipCount: segments.length,
    filePaths: entries.map((e) => e.path),
  };
}
