import { hasVersionedDurationRule, resolveEffectiveShotSpecs, type CompileResult } from "@zsx/compiler";
import type { Project, Shot, TargetModelId, TimelineClip } from "@zsx/spec";

export type StudioStageMode = "canvas2d" | "stage3d" | "split";

export function isPixVerseOrPika(model: TargetModelId): boolean {
  return model === "pixverse" || model === "pika";
}

export function isViduRunwayOrLuma(model: TargetModelId): boolean {
  return model === "vidu" || model === "runway" || model === "luma";
}

export function usesCompiledDuration(model: TargetModelId): boolean {
  return model === "veo" || isViduRunwayOrLuma(model) || hasVersionedDurationRule(model);
}

/** Reads the duration from a rendered payload without changing its provider-specific shape. */
export function readCompiledDuration(result: CompileResult): number | undefined {
  if (result.blocked.length > 0 || !usesCompiledDuration(result.model)) return undefined;
  if (result.model === "luma") {
    const video = result.params["video"];
    if (!video || typeof video !== "object" || !("duration" in video)) return undefined;
    const match = typeof video.duration === "string" && /^([1-9]\d*)s$/.exec(video.duration);
    return match ? Number(match[1]) : undefined;
  }
  if (result.model === "kling") {
    const settings = result.params["settings"];
    if (settings && typeof settings === "object" && "duration" in settings && typeof settings.duration === "number") {
      return settings.duration;
    }
  }
  const duration = result.params[result.model === "veo" ? "durationSeconds" : "duration"];
  return typeof duration === "number" ? duration : undefined;
}

/** Implicit placements follow the shot. An explicit placement must be unique and uncut. */
export function canFollowShotDuration(project: Project, shot: Shot): boolean {
  if (shot.finalized || shot.videoIntent?.keepOriginalClip) return false;
  const generationSec = resolveEffectiveShotSpecs(project, shot).specs.duration_and_fps?.duration_sec;
  if (shot.durationSec !== generationSec) return false;
  const { clips } = project.timeline;
  if (!clips.length) return true;
  const matches = clips.filter((clip) => clip.shotId === shot.id);
  const clip = matches[0];
  return matches.length === 1 && !!clip && !clip.localVideoRetake &&
    clip.durationSec === shot.durationSec && clip.inSec === undefined &&
    clip.outSec === undefined && (clip.speed ?? 1) === 1;
}

export function followShotDuration(project: Project, shot: Shot, durationSec: number): TimelineClip[] {
  const { clips } = project.timeline;
  if (shot.videoIntent?.keepOriginalClip) {
    // Capture implicit placements before the edited shot changes their length and start times.
    return durationSec === shot.durationSec ? clips : resolveTimelineClips(project);
  }
  if (!clips.length || !canFollowShotDuration(project, shot)) return clips;
  return updateFirstTimelineClip(clips, shot.id, (current) => ({ ...current, durationSec }));
}

/** An empty timeline uses all shots in order, up to the first explicit edit. */
export function resolveTimelineClips(project: Project): TimelineClip[] {
  return project.timeline.clips.length ? project.timeline.clips : alignProjectTimeline(project).timeline.clips;
}

/** Shot-based controls display the first matching placement in archive order. */
export function updateFirstTimelineClip(
  clips: TimelineClip[],
  shotId: string,
  update: (clip: TimelineClip) => TimelineClip,
): TimelineClip[] {
  const index = clips.findIndex((clip) => clip.shotId === shotId);
  if (index < 0) return clips;
  const next = [...clips];
  next[index] = update(clips[index]!);
  return next;
}

/**
 * Aligns `project.timeline.clips` with `project.shots` without pulling heavy canvas/timeline
 * UI bundles into the initial `/` workbench entry chunk.
 *
 * Preserves explicit clip positions (`startSec`), source in/out, speed, interpolation,
 * volume, transitions, colorGrade, track indices and timeline timebase/resolution for
 * normal edits. Only a one-to-one shot order defines a sequential re-layout.
 * Appending a shot to an explicit timeline leaves all previous placements in place.
 */
export function alignProjectTimeline(project: Project, mode: "align" | "append" = "align"): Project {
  const existingByShotId = new Map(project.timeline.clips.map((c) => [c.shotId, c]));
  const shotIndexById = new Map(project.shots.map((s, idx) => [s.id, idx]));
  const append = mode === "append" && project.timeline.clips.length > 0;
  if (append || existingByShotId.size < project.timeline.clips.length) {
    // Appending and repeated shots both preserve the existing layout, including reversed order.
    const clips = project.timeline.clips.filter((c) => shotIndexById.has(c.shotId));
    let end = clips.reduce((max, c) => Math.max(max, c.startSec + c.durationSec), 0);
    for (const shot of append ? project.shots.slice(-1) : project.shots) {
      if (existingByShotId.has(shot.id)) continue;
      clips.push({ shotId: shot.id, startSec: end, durationSec: shot.durationSec, trackIndex: 0 });
      end += shot.durationSec;
    }
    return { ...project, timeline: { ...project.timeline, clips } };
  }
  const existingOrder = project.timeline.clips
    .map((c) => shotIndexById.get(c.shotId) ?? -1)
    .filter((idx) => idx >= 0);
  const orderMatchesShots = existingOrder.every((idx, i) => i === 0 || idx > existingOrder[i - 1]!);

  let cursor = 0;
  const clips = project.shots.map((shot) => {
    const prevClip = existingByShotId.get(shot.id);
    if (prevClip && orderMatchesShots) {
      cursor = Math.max(cursor, prevClip.startSec + prevClip.durationSec);
      return { ...prevClip };
    }
    const startSec = cursor;
    cursor += prevClip?.durationSec ?? shot.durationSec;
    return prevClip
      ? { ...prevClip, startSec }
      : { shotId: shot.id, startSec, durationSec: shot.durationSec, trackIndex: 0 };
  });
  return {
    ...project,
    timeline: {
      ...project.timeline,
      clips,
    },
  };
}
