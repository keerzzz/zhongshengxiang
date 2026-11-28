import type { StageActor } from "@adt/schema";
import type { Vec3 } from "../math/mat4.js";

export type LandmarkKey = "top" | "eye" | "shoulder" | "chest" | "waist" | "knee" | "foot";
export type ActorLandmarks = Record<LandmarkKey, Vec3>;

export function defaultLandmarksForActor(
  actor: StageActor,
  heightM = 1.7,
  headToBody = 7.5,
  posture: "standing" | "sitting" = "standing",
): ActorLandmarks {
  const s = actor.transform.scale ?? 1.0;
  const h = heightM * s;
  const headH = h / Math.max(2.0, headToBody);
  const [x, y, z] = actor.transform.pos;

  if (posture === "sitting") {
    // Sitting proportions calibrated for child/adult bench poses
    return {
      foot: [x, y + 0.0, z],
      knee: [x, y + h * 0.25, z],
      waist: [x, y + h * 0.46, z],
      chest: [x, y + h * 0.60, z],
      shoulder: [x, y + h * 0.69, z],
      eye: [x, y + h * 0.76, z],
      top: [x, y + h * 0.88, z],
    };
  }

  const neckY = h - headH;
  return {
    foot: [x, y + 0.0, z],
    knee: [x, y + neckY * 0.32, z],
    waist: [x, y + neckY * 0.69, z],
    chest: [x, y + neckY * 0.83, z],
    shoulder: [x, y + neckY * 0.945, z],
    eye: [x, y + h - headH * 0.45, z],
    top: [x, y + h, z],
  };
}
