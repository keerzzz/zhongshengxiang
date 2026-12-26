import {
  resolveTimebase,
  secondsToFrames,
  secondsToTicks,
  type Project,
  type ResolvedTimebase,
  type Shot,
} from "@zsx/spec";
import {
  resolveProjectTimebase,
} from "@zsx/compiler";
import { compileProjectSequenceWithSpatial } from "./shot-spatial-compile.js";
import type { LexiconRegistry } from "@zsx/lexicon";

export interface VideoReverseSamplePoint {
  readonly timeSec: number;
  readonly source: "auto" | "manual";
}

export interface VideoReverseAnalysis {
  readonly cutPoints: number[];
  readonly keyframes: VideoReverseSamplePoint[];
  readonly sourceDurationSec: number;
  readonly sourceInSec: number;
  readonly sourceOutSec: number;
  readonly manualSupplements: number[];
  readonly fps: number;
  readonly timebase: ResolvedTimebase;
  readonly decodeFailed: boolean;
  readonly decodeError?: string;
  readonly fallbackMode: "none" | "manual_frame_pick" | "original_file_review";
  readonly originalEditAborted: boolean;
  readonly originalFileRetained: true;
}

export interface DecoupledVideoIntent {
  readonly keepOriginalClip: boolean;
  readonly borrowMotion: boolean;
  readonly borrowCamera: boolean;
  readonly changeStyle: boolean;
  readonly targetStyleNote?: string;
  readonly motionNote?: string;
  readonly cameraNote?: string;
}

/** Deterministic fixed fixture for T18: a 6s 24fps clip with cuts at 2.5s and 4.0s. */
export const VIDEO_REVERSE_FIXTURE = {
  durationSec: 6,
  fps: 24,
  width: 640,
  height: 360,
  hasAudio: true,
  cutPoints: [2.5, 4.0],
  keyframes: [0, 0.5, 1.25, 2.0, 3.0, 4.5, 5.5],
} as const;

function roundSec(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Analyzes cut points and keyframe times for a source video. When a decoder is unavailable
 * (decodeFailed=true), the original editing path is aborted, the original file is retained
 * for review, and manual frame picking is offered as fallback.
 */
export function analyzeVideoCutsAndKeyframes(input: {
  readonly durationSec: number;
  readonly fps: number;
  readonly cutPoints?: readonly number[];
  readonly keyframes?: readonly number[];
  readonly decodeFailed?: boolean;
  readonly decodeError?: string;
  readonly manualSupplements?: readonly number[];
}): VideoReverseAnalysis {
  const timebase = resolveTimebase({ fps: input.fps > 0 ? input.fps : 24 });
  const durationSec = Number.isFinite(input.durationSec) && input.durationSec > 0 ? input.durationSec : 0;
  const decodeFailed = Boolean(input.decodeFailed);
  const clampTime = (t: number): number => Math.min(Math.max(0, roundSec(t)), roundSec(durationSec));
  const cuts = [...new Set((input.cutPoints ?? []).map(clampTime).filter((t) => t > 0 && t < durationSec))].sort((a, b) => a - b);
  const autoKeyframes = (input.keyframes ?? [])
    .map(clampTime)
    .filter((t, index, arr) => arr.indexOf(t) === index)
    .map((timeSec) => ({ timeSec, source: "auto" as const }));
  const manual = [...new Set((input.manualSupplements ?? []).map(clampTime).filter((t) => t >= 0))].sort((a, b) => a - b);
  const keyframes: VideoReverseSamplePoint[] = [...autoKeyframes];
  for (const t of manual) {
    if (!keyframes.some((k) => k.timeSec === t)) {
      keyframes.push({ timeSec: t, source: "manual" });
    }
  }
  keyframes.sort((a, b) => a.timeSec - b.timeSec);
  return {
    cutPoints: cuts,
    keyframes,
    sourceDurationSec: roundSec(durationSec),
    sourceInSec: 0,
    sourceOutSec: roundSec(durationSec),
    manualSupplements: manual,
    fps: timebase.fps,
    timebase,
    decodeFailed,
    ...(input.decodeError !== undefined ? { decodeError: input.decodeError } : {}),
    fallbackMode: decodeFailed ? "manual_frame_pick" : "none",
    originalEditAborted: decodeFailed,
    originalFileRetained: true,
  };
}

/** Adds a manual cut/keyframe supplement (for fast-action scenes where auto cuts are insufficient). */
export function addManualSupplement(
  analysis: VideoReverseAnalysis,
  timeSec: number,
): VideoReverseAnalysis {
  const clamped = Math.min(Math.max(0, roundSec(timeSec)), analysis.sourceDurationSec);
  const manualSupplements = [...new Set([...analysis.manualSupplements, clamped])].sort((a, b) => a - b);
  const keyframes = analysis.keyframes.some((k) => k.timeSec === clamped)
    ? analysis.keyframes
    : [...analysis.keyframes, { timeSec: clamped, source: "manual" as const }].sort((a, b) => a.timeSec - b.timeSec);
  return { ...analysis, manualSupplements, keyframes };
}

/** Handles a decode failure: aborts original editing path, keeps the original file, allows manual frame pick. */
export function handleVideoDecodeFailure(
  analysis: VideoReverseAnalysis,
  decodeError: string,
): VideoReverseAnalysis {
  return {
    ...analysis,
    decodeFailed: true,
    decodeError,
    fallbackMode: "manual_frame_pick",
    originalEditAborted: true,
    originalFileRetained: true,
  };
}

/** Decoupled edit intents: each dimension is chosen independently (never conflated). */
export const VIDEO_INTENT_PRESETS = {
  keepOriginal: { keepOriginalClip: true, borrowMotion: false, borrowCamera: false, changeStyle: false },
  borrowMotionOnly: { keepOriginalClip: false, borrowMotion: true, borrowCamera: false, changeStyle: false },
  borrowCameraOnly: { keepOriginalClip: false, borrowMotion: false, borrowCamera: true, changeStyle: false },
  changeStyleOnly: { keepOriginalClip: false, borrowMotion: false, borrowCamera: false, changeStyle: true },
} as const;

/** T18 fixed flow: borrow only slow push-in camera movement and change to a rain-night scene. */
export function buildBorrowCameraRainNightIntent(styleNote = "雨夜场景"): DecoupledVideoIntent {
  return {
    keepOriginalClip: false,
    borrowMotion: false,
    borrowCamera: true,
    changeStyle: true,
    targetStyleNote: styleNote,
    cameraNote: "慢推镜头",
  };
}

export function updateVideoIntent(
  current: DecoupledVideoIntent,
  patch: Partial<DecoupledVideoIntent>,
): DecoupledVideoIntent {
  return { ...current, ...patch };
}

export interface ShotMultiTrackTiming {
  readonly shotId: string;
  readonly fps: number;
  readonly timebase: ResolvedTimebase;
  readonly sourceInSec: number;
  readonly sourceOutSec: number;
  readonly sourceInFrame: number;
  readonly sourceOutFrame: number;
  readonly timelineStartSec: number;
  readonly timelineEndSec: number;
  readonly timelineStartFrame: number;
  readonly timelineEndFrame: number;
  readonly timelineStartTicks: number;
  readonly timelineEndTicks: number;
  readonly speed: number;
  readonly interpolation: string;
  readonly volume: number;
  readonly colorGrade: string;
  readonly transitionIn?: string;
  readonly transitionOut?: string;
  readonly tracks: {
    readonly clip: number;
    readonly action: number;
    readonly camera: number;
    readonly audio: number;
    readonly subtitle: number;
  };
  readonly cutPoints: readonly number[];
  readonly keyframeFrames: readonly number[];
  readonly manualSupplements: readonly number[];
}

/** Computes the shared media timing for a shot on the project timebase (same math as compiler). */
export function computeShotMultiTrackTiming(project: Project, shot: Shot): ShotMultiTrackTiming {
  const timebase = resolveProjectTimebase(project);
  const clip = project.timeline.clips.find((c) => c.shotId === shot.id);
  const startSec = clip?.startSec ?? 0;
  const durationSec = clip?.durationSec ?? shot.durationSec;
  const endSec = roundSec(startSec + durationSec);
  const speed = clip?.speed !== undefined && clip.speed > 0 ? clip.speed : 1;
  const sourceInSec = clip?.inSec ?? 0;
  const sourceOutSec = clip?.outSec ?? roundSec(sourceInSec + durationSec * speed);
  const keyframeFrames = [
    ...new Set([
      ...(shot.videoAnalysis?.keyframes ?? []).map((kf) => secondsToFrames(kf.timeSec, timebase)),
      ...shot.keyframes.map((kf) => secondsToFrames(kf.timeSec, timebase)),
    ]),
  ].sort((a, b) => a - b);
  return {
    shotId: shot.id,
    fps: timebase.fps,
    timebase,
    sourceInSec,
    sourceOutSec,
    sourceInFrame: secondsToFrames(sourceInSec, timebase),
    sourceOutFrame: secondsToFrames(sourceOutSec, timebase),
    timelineStartSec: startSec,
    timelineEndSec: endSec,
    timelineStartFrame: secondsToFrames(startSec, timebase),
    timelineEndFrame: secondsToFrames(endSec, timebase),
    timelineStartTicks: secondsToTicks(startSec, timebase),
    timelineEndTicks: secondsToTicks(endSec, timebase),
    speed,
    interpolation: clip?.interpolation ?? "linear",
    volume: clip?.volume ?? 1,
    colorGrade: clip?.colorGrade ?? "none",
    ...(clip?.transitionIn !== undefined ? { transitionIn: clip.transitionIn } : {}),
    ...(clip?.transitionOut !== undefined ? { transitionOut: clip.transitionOut } : {}),
    tracks: {
      clip: clip?.clipTrackIndex ?? clip?.trackIndex ?? 0,
      action: clip?.actionTrackIndex ?? 1,
      camera: clip?.cameraTrackIndex ?? 2,
      audio: clip?.audioTrackIndex ?? 3,
      subtitle: clip?.subtitleTrackIndex ?? 4,
    },
    cutPoints: shot.videoAnalysis?.cutPoints ?? [],
    keyframeFrames,
    manualSupplements: shot.videoAnalysis?.manualSupplements ?? [],
  };
}

export interface ShotTimelinePatch {
  readonly startSec?: number;
  readonly durationSec?: number;
  readonly inSec?: number;
  readonly outSec?: number;
  readonly speed?: number;
  readonly interpolation?: "linear" | "smooth" | "ease_in" | "ease_out" | "step";
  readonly volume?: number;
  readonly transitionIn?: string;
  readonly transitionOut?: string;
  readonly colorGrade?: string;
  readonly clipTrackIndex?: number;
  readonly actionTrackIndex?: number;
  readonly cameraTrackIndex?: number;
  readonly audioTrackIndex?: number;
  readonly subtitleTrackIndex?: number;
}

/** Validates and persists source in/out, timeline position and multi-track fields on the clip. */
export function patchShotTimelineClip(
  project: Project,
  shotId: string,
  patch: ShotTimelinePatch,
): { readonly project: Project; readonly errors: string[] } {
  const errors: string[] = [];
  const timebase = resolveProjectTimebase(project);
  const shot = project.shots.find((s) => s.id === shotId);
  if (!shot) {
    return { project, errors: [`Unknown shot: ${shotId}`] };
  }
  const existing = project.timeline.clips.find((c) => c.shotId === shotId);
  const next = {
    ...existing,
    shotId,
    startSec: patch.startSec ?? existing?.startSec ?? 0,
    durationSec: patch.durationSec ?? existing?.durationSec ?? shot.durationSec,
    ...(patch.inSec !== undefined ? { inSec: patch.inSec } : {}),
    ...(patch.outSec !== undefined ? { outSec: patch.outSec } : {}),
    ...(patch.speed !== undefined ? { speed: patch.speed } : {}),
    ...(patch.interpolation !== undefined ? { interpolation: patch.interpolation } : {}),
    ...(patch.volume !== undefined ? { volume: patch.volume } : {}),
    ...(patch.transitionIn !== undefined ? { transitionIn: patch.transitionIn } : {}),
    ...(patch.transitionOut !== undefined ? { transitionOut: patch.transitionOut } : {}),
    ...(patch.colorGrade !== undefined ? { colorGrade: patch.colorGrade } : {}),
    ...(patch.clipTrackIndex !== undefined ? { clipTrackIndex: patch.clipTrackIndex } : {}),
    ...(patch.actionTrackIndex !== undefined ? { actionTrackIndex: patch.actionTrackIndex } : {}),
    ...(patch.cameraTrackIndex !== undefined ? { cameraTrackIndex: patch.cameraTrackIndex } : {}),
    ...(patch.audioTrackIndex !== undefined ? { audioTrackIndex: patch.audioTrackIndex } : {}),
    ...(patch.subtitleTrackIndex !== undefined ? { subtitleTrackIndex: patch.subtitleTrackIndex } : {}),
  };
  if (next.startSec < 0) errors.push("startSec must be >= 0");
  if (next.durationSec <= 0) errors.push("durationSec must be > 0");
  if (next.inSec !== undefined && next.inSec < 0) errors.push("inSec must be >= 0");
  if (next.inSec !== undefined && next.outSec !== undefined && next.outSec <= next.inSec) {
    errors.push("outSec must be strictly greater than inSec");
  }
  if (next.speed !== undefined && next.speed <= 0) errors.push("speed must be > 0");
  if (next.volume !== undefined && (next.volume < 0 || next.volume > 2)) errors.push("volume must be within [0, 2]");
  if (errors.length > 0) {
    return { project, errors };
  }
  const clips = existing
    ? project.timeline.clips.map((c) => (c.shotId === shotId ? next : c))
    : [...project.timeline.clips, next];
  const tracks = project.timeline.tracks ?? [
    { index: 0, kind: "clip" as const, label: "片段" },
    { index: 1, kind: "action" as const, label: "动作" },
    { index: 2, kind: "camera" as const, label: "相机" },
    { index: 3, kind: "audio" as const, label: "声音" },
    { index: 4, kind: "subtitle" as const, label: "字幕" },
  ];
  return {
    project: {
      ...project,
      timeline: {
        ...project.timeline,
        fps: project.timeline.fps ?? timebase.fps,
        timebase: project.timeline.timebase ?? { fps: timebase.fps, unit: "rational", ticksPerSecond: timebase.ticksPerSecond },
        tracks,
        clips,
      },
    },
    errors: [],
  };
}

/** Persists a decoded/reverse analysis and decoupled intent onto the shot. */
export function applyVideoReverseToShot(
  project: Project,
  shotId: string,
  input: { readonly analysis?: VideoReverseAnalysis | undefined; readonly intent?: DecoupledVideoIntent | undefined },
): Project {
  const shot = project.shots.find((s) => s.id === shotId);
  if (!shot) return project;
  const nextShot: Shot = {
    ...shot,
    ...(input.analysis !== undefined
      ? {
          videoAnalysis: {
            cutPoints: [...input.analysis.cutPoints],
            keyframes: input.analysis.keyframes.map((kf) => ({
              timeSec: kf.timeSec,
              source: kf.source,
            })),
            sourceDurationSec: input.analysis.sourceDurationSec,
            sourceInSec: input.analysis.sourceInSec,
            sourceOutSec: input.analysis.sourceOutSec,
            manualSupplements: [...input.analysis.manualSupplements],
            decodeFailed: input.analysis.decodeFailed,
            ...(input.analysis.decodeError !== undefined ? { decodeError: input.analysis.decodeError } : {}),
            originalFileRetained: true,
            originalEditAborted: input.analysis.originalEditAborted,
            fallbackMode: input.analysis.fallbackMode,
            fps: input.analysis.fps,
            timebase: { fps: input.analysis.timebase.fps, unit: "rational", ticksPerSecond: input.analysis.timebase.ticksPerSecond },
          },
        }
      : {}),
    ...(input.intent !== undefined
      ? {
          videoIntent: {
            keepOriginalClip: input.intent.keepOriginalClip,
            borrowMotion: input.intent.borrowMotion,
            borrowCamera: input.intent.borrowCamera,
            changeStyle: input.intent.changeStyle,
            ...(input.intent.targetStyleNote !== undefined ? { targetStyleNote: input.intent.targetStyleNote } : {}),
            ...(input.intent.motionNote !== undefined ? { motionNote: input.intent.motionNote } : {}),
            ...(input.intent.cameraNote !== undefined ? { cameraNote: input.intent.cameraNote } : {}),
          },
        }
      : {}),
  };
  return { ...project, shots: project.shots.map((s) => (s.id === shotId ? nextShot : s)) };
}

/** Verifies Web and Desktop share the same timebase math for compiled timing params. */
export function verifyTimebaseParity(
  project: Project,
  registry: LexiconRegistry,
): { readonly consistent: boolean; readonly mismatches: string[] } {
  const sequence = compileProjectSequenceWithSpatial(project, registry);
  const mismatches: string[] = [];
  for (const compiled of sequence.shots) {
    const shot = project.shots.find((s) => s.id === compiled.shotId);
    if (!shot) continue;
    const local = computeShotMultiTrackTiming(project, shot);
    const timing = compiled.mediaTiming;
    if (!timing) {
      mismatches.push(`${shot.id}:missing-mediaTiming`);
      continue;
    }
    if (timing.timelineStartFrame !== local.timelineStartFrame) mismatches.push(`${shot.id}:startFrame`);
    if (timing.timelineEndFrame !== local.timelineEndFrame) mismatches.push(`${shot.id}:endFrame`);
    if (timing.sourceInFrame !== local.sourceInFrame) mismatches.push(`${shot.id}:sourceInFrame`);
    if (timing.sourceOutFrame !== local.sourceOutFrame) mismatches.push(`${shot.id}:sourceOutFrame`);
  }
  return { consistent: mismatches.length === 0, mismatches };
}
