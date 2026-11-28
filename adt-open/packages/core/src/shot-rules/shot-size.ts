import type { CameraBasis } from "../math/mat4.js";
import { projectPointToNDC } from "../math/mat4.js";
import type { ActorLandmarks, LandmarkKey } from "./landmarks.js";

export type ShotSizeEnum = "ECU" | "CU" | "MCU" | "MS" | "MWS" | "FS" | "LS" | "ELS" | "OUT_OF_FRAME";

export interface ShotSizeOutcome {
  shot_size: ShotSizeEnum;
  lowest_visible_landmark: LandmarkKey | "head" | null;
  subject_height_in_frame: number | null;
}

const CROP_ORDER: Array<[LandmarkKey, ShotSizeEnum]> = [
  ["foot", "FS"],
  ["knee", "MWS"],
  ["waist", "MS"],
  ["chest", "MCU"],
  ["shoulder", "CU"],
];

export function classifyShotSize(
  landmarks: ActorLandmarks,
  basis: CameraBasis,
  focalMm: number,
  effectiveMm: [number, number],
): ShotSizeOutcome {
  const projected = {
    top: projectPointToNDC(landmarks.top, basis, focalMm, effectiveMm),
    eye: projectPointToNDC(landmarks.eye, basis, focalMm, effectiveMm),
    shoulder: projectPointToNDC(landmarks.shoulder, basis, focalMm, effectiveMm),
    chest: projectPointToNDC(landmarks.chest, basis, focalMm, effectiveMm),
    waist: projectPointToNDC(landmarks.waist, basis, focalMm, effectiveMm),
    knee: projectPointToNDC(landmarks.knee, basis, focalMm, effectiveMm),
    foot: projectPointToNDC(landmarks.foot, basis, focalMm, effectiveMm),
  };

  if (projected.top.inside && projected.foot.inside) {
    const ratio = (projected.top.ny - projected.foot.ny) / 2;
    const shot_size: ShotSizeEnum = ratio >= 0.5 ? "FS" : ratio >= 0.2 ? "LS" : "ELS";
    return {
      shot_size,
      lowest_visible_landmark: "foot",
      subject_height_in_frame: Number(ratio.toFixed(4)),
    };
  }

  for (const [key, shot] of CROP_ORDER) {
    if (projected[key].inside) {
      const approxHeight = projected.top.zCam > 0.05 && projected.foot.zCam > 0.05
        ? Number(((projected.top.ny - projected.foot.ny) / 2).toFixed(4))
        : null;
      return {
        shot_size: shot,
        lowest_visible_landmark: key,
        subject_height_in_frame: approxHeight,
      };
    }
  }

  if (projected.eye.inside || projected.top.inside) {
    return { shot_size: "ECU", lowest_visible_landmark: "head", subject_height_in_frame: null };
  }

  return { shot_size: "OUT_OF_FRAME", lowest_visible_landmark: null, subject_height_in_frame: null };
}
