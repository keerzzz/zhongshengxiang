import { resolveTimebase, secondsToFrames, secondsToTicks, type Project, type Shot, type TaskStatus } from "@zsx/spec";
import {
  buildShotMediaTiming,
  hasExplicitMediaTimingMetadata,
  resolveProjectTimebase,
  resolveShotMediaTiming,
  resolveShotMediaTimingParams,
} from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import { resolveTimelineClips } from "./project-timeline.js";

/* -------------------------------------------------------------------------- */
/* C3/T18 multi-track timeline validation & track compilation                 */
/* -------------------------------------------------------------------------- */

export const MULTI_TRACK_KINDS = ["clip", "action", "camera", "audio", "subtitle"] as const;
export type MultiTrackKind = (typeof MULTI_TRACK_KINDS)[number];

export const MULTI_TRACK_LABELS: Record<MultiTrackKind, { readonly zh: string; readonly en: string }> = {
  clip: { zh: "片段", en: "Clip" },
  action: { zh: "动作", en: "Action" },
  camera: { zh: "相机", en: "Camera" },
  audio: { zh: "声音", en: "Audio" },
  subtitle: { zh: "字幕", en: "Subtitle" },
};

export const DEFAULT_MULTI_TRACK_INDICES: Record<MultiTrackKind, number> = {
  clip: 0,
  action: 1,
  camera: 2,
  audio: 3,
  subtitle: 4,
};

export interface CompiledMultiTrack {
  readonly kind: MultiTrackKind;
  readonly index: number;
  readonly label: string;
  readonly clips: readonly {
    readonly shotId: string;
    readonly clipId?: string;
    readonly trackIndex: number;
    readonly startSec: number;
    readonly endSec: number;
    readonly startFrame: number;
    readonly endFrame: number;
    readonly startTicks: number;
    readonly endTicks: number;
    readonly sourceInSec?: number;
    readonly sourceOutSec?: number;
    readonly speed?: number;
    readonly interpolation?: string;
    readonly volume?: number;
    readonly transitionIn?: string;
    readonly transitionOut?: string;
    readonly colorGrade?: string;
  }[];
}

export interface MultiTrackCompileIssue {
  readonly shotId?: string;
  readonly code: string;
  readonly message: string;
}

export interface MultiTrackCompileResult {
  readonly timebase: { readonly fps: number; readonly ticksPerSecond: number };
  readonly aspectRatio?: string | undefined;
  readonly resolution?: { readonly width: number; readonly height: number; readonly label?: string } | undefined;
  readonly tracks: readonly CompiledMultiTrack[];
  readonly issues: readonly MultiTrackCompileIssue[];
  readonly valid: boolean;
}

/** Validates and compiles all five track kinds with frame-accurate timing on the shared timebase. */
export function compileMultiTrackTimeline(project: Project): MultiTrackCompileResult {
  const tb = resolveProjectTimebase(project);
  const issues: MultiTrackCompileIssue[] = [];
  const shotsById = new Map(project.shots.map((shot) => [shot.id, shot]));
  const placements = resolveTimelineClips(project).map((clip) => {
    const shot = shotsById.get(clip.shotId);
    const endSec = clip.startSec + clip.durationSec;
    const timing = shot ? buildShotMediaTiming({ ...clip, shot, endSec }, tb) : undefined;
    return { clip, endSec, timing };
  });
  const tracks = MULTI_TRACK_KINDS.map((kind): CompiledMultiTrack => {
    const index = DEFAULT_MULTI_TRACK_INDICES[kind];
    const label = `${MULTI_TRACK_LABELS[kind].zh} / ${MULTI_TRACK_LABELS[kind].en}`;
    const clips = placements.map(({ clip, endSec, timing }) => {
      if (!timing) {
        issues.push({ shotId: clip.shotId, code: "UNKNOWN_SHOT", message: `Timeline clip references unknown shot ${clip.shotId}` });
      }
      const startSec = clip.startSec;
      const sourceOutSec = timing?.sourceOutSec ?? clip.outSec;
      const sourceInSec = timing?.sourceInSec ?? clip.inSec ?? 0;
      if (clip.outSec !== undefined && clip.outSec <= sourceInSec) {
        issues.push({ shotId: clip.shotId, code: "INVALID_SOURCE_RANGE", message: `outSec (${clip.outSec}) must be greater than inSec (${sourceInSec})` });
      }
      if (clip.speed !== undefined && clip.speed <= 0) {
        issues.push({ shotId: clip.shotId, code: "INVALID_SPEED", message: `speed must be > 0 (got ${clip.speed})` });
      }
      if (clip.volume !== undefined && (clip.volume < 0 || clip.volume > 2)) {
        issues.push({ shotId: clip.shotId, code: "INVALID_VOLUME", message: `volume must be within [0, 2] (got ${clip.volume})` });
      }
      const trackIndexForKind =
        kind === "clip" ? (clip.clipTrackIndex ?? clip.trackIndex ?? index) :
        kind === "action" ? (clip.actionTrackIndex ?? index) :
        kind === "camera" ? (clip.cameraTrackIndex ?? index) :
        kind === "audio" ? (clip.audioTrackIndex ?? index) :
        (clip.subtitleTrackIndex ?? index);
      return {
        shotId: clip.shotId,
        ...(clip.clipId ? { clipId: clip.clipId } : {}),
        startSec,
        endSec,
        startFrame: timing?.timelineStartFrame ?? secondsToFrames(startSec, tb),
        endFrame: timing?.timelineEndFrame ?? secondsToFrames(endSec, tb),
        startTicks: timing?.timelineStartTicks ?? secondsToTicks(startSec, tb),
        endTicks: timing?.timelineEndTicks ?? secondsToTicks(endSec, tb),
        sourceInSec,
        ...(sourceOutSec !== undefined ? { sourceOutSec } : {}),
        ...(clip.speed !== undefined ? { speed: clip.speed } : {}),
        ...(clip.interpolation !== undefined ? { interpolation: clip.interpolation } : {}),
        ...(clip.volume !== undefined ? { volume: clip.volume } : {}),
        ...(clip.transitionIn !== undefined ? { transitionIn: clip.transitionIn } : {}),
        ...(clip.transitionOut !== undefined ? { transitionOut: clip.transitionOut } : {}),
        ...(clip.colorGrade !== undefined ? { colorGrade: clip.colorGrade } : {}),
        trackIndex: trackIndexForKind,
      };
    });
    return { kind, index, label, clips };
  });
  // Verify each clip's source in/out and timeline position stay consistent with the shot.
  for (const clip of project.timeline.clips) {
    if (clip.durationSec <= 0) {
      issues.push({ shotId: clip.shotId, code: "INVALID_DURATION", message: `durationSec must be > 0 (got ${clip.durationSec})` });
    }
  }
  return {
    timebase: { fps: tb.fps, ticksPerSecond: tb.ticksPerSecond },
    aspectRatio: project.timeline.aspectRatio,
    ...(project.timeline.resolution
      ? {
          resolution: {
            width: project.timeline.resolution.width,
            height: project.timeline.resolution.height,
            ...(project.timeline.resolution.label !== undefined ? { label: project.timeline.resolution.label } : {}),
          },
        }
      : {}),
    tracks,
    issues,
    valid: issues.length === 0,
  };
}

/** Reads the effective multi-track indices for a single shot. */
export function resolveShotTrackIndices(project: Project, shotId: string, clipId?: string): Record<MultiTrackKind, number> {
  const placements = project.timeline.clips.filter(c => clipId ? c.clipId === clipId : c.shotId === shotId);
  const clip = placements[0];
  if (placements.length > 1 || (clipId && clip?.shotId !== shotId)) {
    throw new Error("Select one matching timeline clip.");
  }
  return {
    clip: clip?.clipTrackIndex ?? clip?.trackIndex ?? 0,
    action: clip?.actionTrackIndex ?? 1,
    camera: clip?.cameraTrackIndex ?? 2,
    audio: clip?.audioTrackIndex ?? 3,
    subtitle: clip?.subtitleTrackIndex ?? 4,
  };
}

/** Converts a shot's timing to frame-accurate positions using the shared timebase. */
export function shotFrameRange(project: Project, shot: Shot): { readonly startFrame: number; readonly endFrame: number; readonly fps: number } {
  const timing = resolveShotMediaTiming(project, shot);
  return { startFrame: timing.timelineStartFrame, endFrame: timing.timelineEndFrame, fps: timing.fps };
}

/** Compiles a shot's clip metadata using the shared D4 mapping. */
export function compileShotClipParams(project: Project, shotId: string): Record<string, unknown> {
  const shot = project.shots.find((s) => s.id === shotId);
  if (!shot) return {};
  const { clips } = project.timeline;
  const hasTiming = clips.length > 0
    ? clips.some((c) => c.shotId === shotId)
    : hasExplicitMediaTimingMetadata(project, shot);
  if (!hasTiming) return {};
  return resolveShotMediaTimingParams(project, shot);
}

/* -------------------------------------------------------------------------- */
/* Shared task status types (re-exported for timeline/track UI consumers)     */
/* -------------------------------------------------------------------------- */

export type SharedTaskStatus = TaskStatus;

/* -------------------------------------------------------------------------- */
/* Frame and tick positions for a frame rate without an explicit timebase     */
/* -------------------------------------------------------------------------- */

/** Converts seconds with the default tick rate for the supplied fps. */
export function toFramePositions(secondsList: readonly number[], fps: number): { readonly frames: number[]; readonly ticks: number[] } {
  const timebase = resolveTimebase({ fps: Number.isFinite(fps) ? fps : undefined });
  return {
    frames: secondsList.map((s) => secondsToFrames(s, timebase)),
    ticks: secondsList.map((s) => secondsToTicks(s, timebase)),
  };
}

/* -------------------------------------------------------------------------- */
/* Offline delivery manifest + task queue for ExportView                      */
/* -------------------------------------------------------------------------- */

export interface ExportTaskSummary {
  readonly total: number;
  readonly active: number;
  readonly archived: number;
  readonly failed: number;
  readonly offlineShots: number;
  readonly manualBackfillCount: number;
}

/** Summarizes queue + offline delivery state for the Export view. */
export function summarizeExportTaskState(
  tasks: readonly { readonly status: TaskStatus }[],
  manifestItems: readonly { readonly externalBackfillEntry?: { readonly mediaUri?: string } | undefined }[],
): ExportTaskSummary {
  const active = tasks.filter((t) => t.status === "accepted" || t.status === "running" || t.status === "cancel_pending").length;
  const archived = tasks.filter((t) => t.status === "archived").length;
  const failed = tasks.filter((t) => t.status === "failed" || t.status === "canceled" || t.status === "expired").length;
  const manualBackfillCount = manifestItems.filter((i) => Boolean(i.externalBackfillEntry?.mediaUri)).length;
  return { total: tasks.length, active, archived, failed, offlineShots: manifestItems.length, manualBackfillCount };
}

/* -------------------------------------------------------------------------- */
/* Lexicon/registry compile hook (ensures sequence compiler import stays live) */
/* -------------------------------------------------------------------------- */

/** Compiles a project sequence for timeline verification (delegates to shared compiler). */
export async function compileTimelineSequence(project: Project, registry: LexiconRegistry) {
  const { compileProjectSequenceWithSpatial } = await import("./shot-spatial-compile.js");
  return compileProjectSequenceWithSpatial(project, registry, { language: "zh" });
}
