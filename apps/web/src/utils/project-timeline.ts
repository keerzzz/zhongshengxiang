import type { Project } from "@zsx/spec";

export type StudioStageMode = "canvas2d" | "stage3d" | "split";

/**
 * Aligns `project.timeline.clips` with `project.shots` without pulling heavy canvas/timeline
 * UI bundles into the initial `/` workbench entry chunk.
 *
 * Preserves explicit clip positions (`startSec`), source in/out, speed, interpolation,
 * volume, transitions, colorGrade, track indices and timeline timebase/resolution for
 * normal edits; re-lays clips sequentially when `shots` order was reordered so timeline
 * order always follows the shot sequence.
 */
export function alignProjectTimeline(project: Project): Project {
  const existingByShotId = new Map(project.timeline.clips.map((c) => [c.shotId, c]));
  const shotIndexById = new Map(project.shots.map((s, idx) => [s.id, idx]));
  const existingOrder = project.timeline.clips
    .map((c) => shotIndexById.get(c.shotId) ?? -1)
    .filter((idx) => idx >= 0);
  const orderMatchesShots = existingOrder.every((idx, i) => i === 0 || idx > existingOrder[i - 1]!);

  let cursor = 0;
  const clips = project.shots.map((shot) => {
    const prevClip = existingByShotId.get(shot.id);
    if (prevClip && orderMatchesShots) {
      cursor = Math.max(cursor, Math.round((prevClip.startSec + prevClip.durationSec) * 1000) / 1000);
      return { ...prevClip };
    }
    const startSec = Math.round(cursor * 1000) / 1000;
    const durationSec = prevClip?.durationSec ?? shot.durationSec;
    cursor = Math.round((startSec + durationSec) * 1000) / 1000;
    return {
      shotId: shot.id,
      startSec,
      durationSec,
      trackIndex: prevClip?.trackIndex ?? 0,
      ...(prevClip?.transitionIn !== undefined ? { transitionIn: prevClip.transitionIn } : {}),
      ...(prevClip?.transitionOut !== undefined ? { transitionOut: prevClip.transitionOut } : {}),
      ...(prevClip?.inSec !== undefined ? { inSec: prevClip.inSec } : {}),
      ...(prevClip?.outSec !== undefined ? { outSec: prevClip.outSec } : {}),
      ...(prevClip?.speed !== undefined ? { speed: prevClip.speed } : {}),
      ...(prevClip?.interpolation !== undefined ? { interpolation: prevClip.interpolation } : {}),
      ...(prevClip?.volume !== undefined ? { volume: prevClip.volume } : {}),
      ...(prevClip?.colorGrade !== undefined ? { colorGrade: prevClip.colorGrade } : {}),
    };
  });
  return {
    ...project,
    timeline: {
      ...project.timeline,
      clips,
    },
  };
}
