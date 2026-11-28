import type { StageActor } from "@adt/schema";
import type { CameraBasis } from "../math/mat4.js";
import { dot, norm, projectPointToNDC, sub } from "../math/mat4.js";
import type { ActorLandmarks } from "./landmarks.js";

export type FramingEnum = "single" | "two_shot" | "three_shot" | "group" | "ots";
export type CameraAngleEnum = "eye_level" | "high" | "low" | "overhead" | "aerial" | "worm";
export type LensBandEnum = "ultra_wide" | "wide" | "medium" | "long";

export function resolveEffectiveGateMm(
  sensorMm: [number, number],
  fit: "vertical_crop_9x16" | "horizontal_16x9",
  explicit?: [number, number],
): [number, number] {
  if (explicit) return explicit;
  if (fit === "vertical_crop_9x16") {
    const h = sensorMm[1];
    const w = (h * 9) / 16;
    return [w, h];
  }
  return sensorMm;
}

export function classifyAngle(landmarks: ActorLandmarks, basis: CameraBasis, rollDeg: number): {
  angle: CameraAngleEnum;
  elevation_deg: number;
  dutch: boolean;
} {
  const eye = landmarks.eye;
  const dxz = Math.hypot(basis.pos[0] - eye[0], basis.pos[2] - eye[2]);
  const elevDeg = (Math.atan2(basis.pos[1] - eye[1], Math.max(1e-6, dxz)) * 180) / Math.PI;

  let angle: CameraAngleEnum = "eye_level";
  if (basis.pos[1] > 10 && elevDeg > 25) angle = "aerial";
  else if (elevDeg > 60) angle = "overhead";
  else if (elevDeg > 10) angle = "high";
  else if (elevDeg < -60) angle = "worm";
  else if (elevDeg < -10) angle = "low";

  return {
    angle,
    elevation_deg: Number(elevDeg.toFixed(2)),
    dutch: Math.abs(rollDeg) > 8,
  };
}

export function classifyLens(focalMm: number, effectiveMm: [number, number]): {
  lens_band: LensBandEnum;
  eq_focal_ff_mm: number;
  vfov_deg: number;
} {
  const ffDiag = Math.hypot(36, 24);
  const gateDiag = Math.hypot(effectiveMm[0], effectiveMm[1]);
  const eqFocal = focalMm * (ffDiag / gateDiag);
  const vfovDeg = (2 * Math.atan(effectiveMm[1] / (2 * focalMm)) * 180) / Math.PI;

  let lens_band: LensBandEnum = "medium";
  if (eqFocal < 18) lens_band = "ultra_wide";
  else if (eqFocal < 35) lens_band = "wide";
  else if (eqFocal > 70) lens_band = "long";

  return {
    lens_band,
    eq_focal_ff_mm: Number(eqFocal.toFixed(1)),
    vfov_deg: Number(vfovDeg.toFixed(2)),
  };
}

export function classifyFraming(
  actors: StageActor[],
  landmarksBySlot: Record<string, ActorLandmarks>,
  subjectSlot: string,
  basis: CameraBasis,
  focalMm: number,
  effectiveMm: [number, number],
): FramingEnum {
  let visibleCount = 0;
  let hasOtsForeground = false;

  for (const actor of actors) {
    const lm = landmarksBySlot[actor.slot];
    if (!lm) continue;
    const visPts = [lm.eye, lm.chest, lm.waist, lm.shoulder].filter((p) => {
      const pr = projectPointToNDC(p, basis, focalMm, effectiveMm);
      return pr.inside;
    });
    if (visPts.length >= 2) {
      visibleCount++;
      if (actor.slot !== subjectSlot) {
        const subjLm = landmarksBySlot[subjectSlot];
        if (subjLm) {
          const distActor = norm(sub(lm.chest, basis.pos));
          const distSubj = norm(sub(subjLm.chest, basis.pos));
          const rad = (actor.transform.rot_y_deg * Math.PI) / 180;
          const actorFwd: [number, number, number] = [Math.sin(rad), 0, Math.cos(rad)];
          const facingCos = dot(actorFwd, basis.fwd);
          const prChest = projectPointToNDC(lm.chest, basis, focalMm, effectiveMm);
          if (distActor < distSubj * 0.75 && facingCos > 0.7 && Math.abs(prChest.nx) > 0.35) {
            hasOtsForeground = true;
          }
        }
      }
    }
  }

  if (hasOtsForeground) return "ots";
  if (visibleCount <= 1) return "single";
  if (visibleCount === 2) return "two_shot";
  if (visibleCount === 3) return "three_shot";
  return "group";
}
