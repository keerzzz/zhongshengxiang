import type { StagePayload } from "@adt/schema";
import { buildCameraBasis } from "../math/mat4.js";
import type { DerivedMove } from "./camera-motion.js";
import { decomposeCameraMotion } from "./camera-motion.js";
import type { CameraAngleEnum, FramingEnum, LensBandEnum } from "./framing-angle-lens.js";
import { classifyAngle, classifyFraming, classifyLens, resolveEffectiveGateMm } from "./framing-angle-lens.js";
import type { ActorLandmarks, LandmarkKey } from "./landmarks.js";
import { defaultLandmarksForActor } from "./landmarks.js";
import type { ShotSizeEnum } from "./shot-size.js";
import { classifyShotSize } from "./shot-size.js";

export * from "./landmarks.js";
export * from "./shot-size.js";
export * from "./framing-angle-lens.js";
export * from "./camera-motion.js";

export interface CameraDerived {
  rule_version: "adt-shot-rules@0.2";
  shot_size_start: ShotSizeEnum;
  shot_size_end: ShotSizeEnum;
  framing: FramingEnum;
  angle_start: CameraAngleEnum;
  angle_end: CameraAngleEnum;
  dutch: boolean;
  lens_band: LensBandEnum;
  moves: DerivedMove[];
  metrics: {
    lowest_visible_landmark: [LandmarkKey | "head" | null, LandmarkKey | "head" | null];
    subject_height_in_frame: [number | null, number | null];
    elevation_deg: [number, number];
    eq_focal_ff_mm: [number, number];
    vfov_deg: [number, number];
    roll_deg: [number, number];
  };
}

export function evaluateStage(
  stage: StagePayload,
  landmarksBySlot?: Record<string, ActorLandmarks>,
): CameraDerived {
  const resolvedLandmarks: Record<string, ActorLandmarks> = { ...landmarksBySlot };
  for (const actor of stage.actors) {
    if (!resolvedLandmarks[actor.slot]) {
      resolvedLandmarks[actor.slot] = defaultLandmarksForActor(actor);
    }
  }
  const subjLm = resolvedLandmarks[stage.subject_slot];
  if (!subjLm) {
    throw new Error(`Subject slot '${stage.subject_slot}' not found in stage actors`);
  }

  const k0 = stage.camera.keyframes[0];
  const k1 = stage.camera.keyframes[stage.camera.keyframes.length - 1];
  const effectiveMm = resolveEffectiveGateMm(
    stage.camera.gate.sensor_mm,
    stage.camera.gate.fit,
    stage.camera.gate.effective_mm,
  );

  const basis0 = buildCameraBasis(k0.pos, k0.look_at, k0.roll_deg);
  const basis1 = buildCameraBasis(k1.pos, k1.look_at, k1.roll_deg);

  const s0 = classifyShotSize(subjLm, basis0, k0.focal_mm, effectiveMm);
  const s1 = classifyShotSize(subjLm, basis1, k1.focal_mm, effectiveMm);
  const framing = classifyFraming(stage.actors, resolvedLandmarks, stage.subject_slot, basis0, k0.focal_mm, effectiveMm);
  const a0 = classifyAngle(subjLm, basis0, k0.roll_deg);
  const a1 = classifyAngle(subjLm, basis1, k1.roll_deg);
  const l0 = classifyLens(k0.focal_mm, effectiveMm);
  const l1 = classifyLens(k1.focal_mm, effectiveMm);
  const moves = decomposeCameraMotion(stage.camera.keyframes, subjLm, effectiveMm);

  return {
    rule_version: "adt-shot-rules@0.2",
    shot_size_start: s0.shot_size,
    shot_size_end: s1.shot_size,
    framing,
    angle_start: a0.angle,
    angle_end: a1.angle,
    dutch: a0.dutch || a1.dutch,
    lens_band: l0.lens_band,
    moves,
    metrics: {
      lowest_visible_landmark: [s0.lowest_visible_landmark, s1.lowest_visible_landmark],
      subject_height_in_frame: [s0.subject_height_in_frame, s1.subject_height_in_frame],
      elevation_deg: [a0.elevation_deg, a1.elevation_deg],
      eq_focal_ff_mm: [l0.eq_focal_ff_mm, l1.eq_focal_ff_mm],
      vfov_deg: [l0.vfov_deg, l1.vfov_deg],
      roll_deg: [k0.roll_deg, k1.roll_deg],
    },
  };
}
