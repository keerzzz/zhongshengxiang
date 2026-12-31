import { NEAR_CLIP_METERS, type CameraKeyframe } from "@zsx/camera";
import { describe, expect, it } from "vitest";
import {
  AGE_STAGE_PRESETS,
  computeActorOpenPoseJoints,
  exportControlPack,
  projectPointToScreen,
  type StageActor,
} from "./headless.js";

const spec = {
  width: 640,
  height: 360,
  includeFirstFrame: true,
  includeLastFrame: true,
  includeDepthMap: true,
  includeOpenPose: true,
};
const cat: StageActor = {
  id: "cat",
  nonHuman: true,
  vrmUrl: "",
  bodyParams: AGE_STAGE_PRESETS.adult,
  position: [0, 0, 0],
  rotationYDeg: 0,
};
const person: StageActor = { ...cat, id: "person", nonHuman: false, position: [0, 0, -4] };
const y = cat.bodyParams.heightMeters * 0.9;
const camera = (z: number, timeSec = 0): CameraKeyframe => ({
  timeSec,
  position: [0, y, z],
  target: [0, y, z - 1],
  fovDeg: 45,
  rollDeg: 30,
});

describe("non-human control pack silhouettes", () => {
  it.each([
    [-1, -1, false, false],
    [0, 0, false, false],
    // Both sides of the near plane round to the same public ProjectedPoint.depth.
    [NEAR_CLIP_METERS - 0.00001, NEAR_CLIP_METERS + 0.00001, false, true],
    [NEAR_CLIP_METERS + 0.00001, NEAR_CLIP_METERS - 0.00001, true, false],
    [NEAR_CLIP_METERS, NEAR_CLIP_METERS, false, false],
    [3, -1, true, false],
    [-1, 3, false, true],
  ] as const)(
    "clips each camera independently at depths %s → %s",
    async (start, end, first, last) => {
      const path = [camera(start), camera(end, 3)];
      for (const background of [[], [person]]) {
        const reference = await exportControlPack(background, path, spec);
        const result = await exportControlPack([...background, cat], path, spec);
        expect(result.firstFrameDataUrl !== reference.firstFrameDataUrl).toBe(first);
        expect(result.lastFrameDataUrl !== reference.lastFrameDataUrl).toBe(last);
        expect(result.depthMapDataUrl !== reference.depthMapDataUrl).toBe(first);
        expect(result.openPoseDataUrl).toBe(reference.openPoseDataUrl);
        expect(result.manifest).toEqual(reference.manifest);
        expect(result.humanoidSkeletonAvailable).toBe(false);
        expect(result.nonHumanDegradations).toEqual([
          {
            actorId: cat.id,
            reason: "non_human_subject",
            fallback: "silhouette_depth_only",
            jointsGenerated: 0,
          },
        ]);
      }
    },
  );

  it("keeps the visible edge of a silhouette whose center is outside a side-facing camera", async () => {
    const side: CameraKeyframe = {
      ...camera(0),
      position: [-3, y, 0],
      target: [0, y, 0],
      rollDeg: 0,
    };
    const edge: StageActor = { ...cat, position: [0, 0, 2.25] };
    const center = projectPointToScreen([0, y, 2.25], side, spec.width, spec.height);
    expect(center.x).toBeGreaterThan(spec.width);
    const result = await exportControlPack([edge], [side], spec);
    for (const url of [result.firstFrameDataUrl, result.depthMapDataUrl]) {
      const radius = decodeURIComponent(url!).match(/<ellipse [^>]*rx="([^"]+)"/)?.[1];
      expect(Number(radius)).toBeGreaterThan(center.x - spec.width);
    }
  });

  it("clips the silhouette anchor even when the actor origin is in front of a tilted camera", async () => {
    const tilted: CameraKeyframe = {
      ...camera(0),
      position: [0, y - 0.1, -0.1],
      target: [0, 0, -1],
    };
    const empty = await exportControlPack([], [tilted], spec);
    const result = await exportControlPack([cat], [tilted], spec);
    expect(result.firstFrameDataUrl).toBe(empty.firstFrameDataUrl);
    expect(result.depthMapDataUrl).toBe(empty.depthMapDataUrl);
  });

  it("keeps human limbs crossing the near plane when the nose is behind it", async () => {
    const actor: StageActor = { ...person, position: [0, 0, 0] };
    const joints = computeActorOpenPoseJoints(actor);
    const view = camera(0.075);
    const [nose, neck] = joints.map(({ position }) =>
      projectPointToScreen(position, view, spec.width, spec.height),
    );
    expect(nose!.depth).toBeLessThan(NEAR_CLIP_METERS);
    expect(neck!.depth).toBeGreaterThan(NEAR_CLIP_METERS);
    const result = await exportControlPack([actor], [view], spec);
    expect(decodeURIComponent(result.openPoseDataUrl!)).toContain("<line");
    expect(decodeURIComponent(result.depthMapDataUrl!)).toContain("<line");
  });
});
