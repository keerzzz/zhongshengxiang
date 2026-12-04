import type { Project } from "@zsx/spec";

export type StudioStageMode = "canvas2d" | "stage3d" | "split";

/**
 * Aligns `project.timeline.clips` sequentially from `project.shots` without pulling
 * heavy canvas/timeline UI bundles into the initial `/` workbench entry chunk.
 */
export function alignProjectTimeline(project: Project): Project {
  const existingByShotId = new Map(project.timeline.clips.map((c) => [c.shotId, c]));
  let cursor = 0;
  const clips = project.shots.map((shot) => {
    const startSec = Math.round(cursor * 100) / 100;
    cursor += shot.durationSec;
    const prevClip = existingByShotId.get(shot.id);
    return {
      shotId: shot.id,
      startSec,
      durationSec: shot.durationSec,
      trackIndex: prevClip?.trackIndex ?? 0,
      ...(prevClip?.transitionIn !== undefined ? { transitionIn: prevClip.transitionIn } : {}),
      ...(prevClip?.transitionOut !== undefined ? { transitionOut: prevClip.transitionOut } : {}),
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
