import type { StageKeyframe } from "@adt/schema";
import { buildCameraBasis, dot, norm, projectPointToNDC, sub } from "../math/mat4.js";
import type { ActorLandmarks } from "./landmarks.js";

export type MovePrimitiveEnum =
  | "push_in"
  | "pull_out"
  | "truck_left"
  | "truck_right"
  | "pedestal_up"
  | "pedestal_down"
  | "pan_left"
  | "pan_right"
  | "tilt_up"
  | "tilt_down"
  | "roll_cw"
  | "roll_ccw"
  | "zoom_in"
  | "zoom_out"
  | "dolly_zoom"
  | "arc_left"
  | "arc_right"
  | "follow"
  | "static";

export type MoveSpeedEnum = "slow" | "medium" | "fast";

export interface DerivedMove {
  primitive: MovePrimitiveEnum;
  speed: MoveSpeedEnum;
  magnitude: number;
}

function speedFromRate(rate: number, slowMax: number, medMax: number): MoveSpeedEnum {
  if (rate < slowMax) return "slow";
  if (rate < medMax) return "medium";
  return "fast";
}

export function decomposeCameraMotion(
  keyframes: StageKeyframe[],
  subjectLandmarksStart: ActorLandmarks,
  effectiveMm: [number, number],
  subjectLandmarksEnd?: ActorLandmarks,
): DerivedMove[] {
  if (keyframes.length < 2) {
    return [{ primitive: "static", speed: "slow", magnitude: 0 }];
  }

  const k0 = keyframes[0];
  const k1 = keyframes[keyframes.length - 1];
  const dt = Math.max(0.1, k1.t_s - k0.t_s);
  const basis0 = buildCameraBasis(k0.pos, k0.look_at, k0.roll_deg);
  const basis1 = buildCameraBasis(k1.pos, k1.look_at, k1.roll_deg);

  const dPos = sub(k1.pos, k0.pos);
  const dist0 = Math.max(0.3, norm(sub(subjectLandmarksStart.chest, k0.pos)));

  // Translation in camera0 frame
  const dForward = dot(dPos, basis0.fwd);
  const dRight = dot(dPos, basis0.right);
  const dUp = dot(dPos, basis0.up);

  // Rotation deltas (degrees)
  const panRad = Math.atan2(dot(basis1.fwd, basis0.right), dot(basis1.fwd, basis0.fwd));
  const panDeg = (panRad * 180) / Math.PI;
  const tiltRad = Math.atan2(dot(basis1.fwd, basis0.up), dot(basis1.fwd, basis0.fwd));
  const tiltDeg = (tiltRad * 180) / Math.PI;
  const dRoll = k1.roll_deg - k0.roll_deg;

  // Intrinsic focal zoom ratio
  const zoomRatio = Math.log(k1.focal_mm / k0.focal_mm);

  // Follow check if subject moved in world space
  if (subjectLandmarksEnd) {
    const subjShift = sub(subjectLandmarksEnd.chest, subjectLandmarksStart.chest);
    const subjDist = norm(subjShift);
    if (subjDist > 0.3 && norm(dPos) > 0.3 && dot(subjShift, dPos) / (subjDist * norm(dPos)) > 0.7) {
      const p0 = projectPointToNDC(subjectLandmarksStart.chest, basis0, k0.focal_mm, effectiveMm);
      const p1 = projectPointToNDC(subjectLandmarksEnd.chest, basis1, k1.focal_mm, effectiveMm);
      if (Math.hypot(p1.nx - p0.nx, p1.ny - p0.ny) < 0.2) {
        const mag = Number((subjDist / dist0).toFixed(2));
        return [{ primitive: "follow", speed: speedFromRate(mag / dt, 0.12, 0.35), magnitude: mag }];
      }
    }
  }

  // Dolly zoom (push_in + zoom_out or pull_out + zoom_in)
  if (
    (dForward > 0.2 && zoomRatio < -0.15) ||
    (dForward < -0.2 && zoomRatio > 0.15)
  ) {
    const mag = Number((Math.abs(dForward) / dist0 + Math.abs(zoomRatio)).toFixed(2));
    return [{ primitive: "dolly_zoom", speed: speedFromRate(mag / dt, 0.15, 0.4), magnitude: mag }];
  }

  // Orbit / Arc check: lateral truck + counter-pan keeping subject centered
  if (Math.abs(dRight) / dist0 > 0.15 && Math.abs(panDeg) > 8 && Math.sign(dRight) !== Math.sign(panDeg)) {
    const p0 = projectPointToNDC(subjectLandmarksStart.chest, basis0, k0.focal_mm, effectiveMm);
    const p1 = projectPointToNDC(subjectLandmarksStart.chest, basis1, k1.focal_mm, effectiveMm);
    if (Math.abs(p1.nx - p0.nx) < 0.2) {
      const mag = Number((Math.abs(panDeg) / 90).toFixed(2));
      return [{
        primitive: dRight > 0 ? "arc_right" : "arc_left",
        speed: speedFromRate(Math.abs(panDeg) / dt, 10, 28),
        magnitude: mag,
      }];
    }
  }

  const moves: DerivedMove[] = [];
  if (Math.abs(dForward) > 0.1) {
    const mag = Number((Math.abs(dForward) / dist0).toFixed(2));
    moves.push({
      primitive: dForward > 0 ? "push_in" : "pull_out",
      speed: speedFromRate(mag / dt, 0.12, 0.35),
      magnitude: mag,
    });
  }
  if (Math.abs(dRight) > 0.1) {
    const mag = Number((Math.abs(dRight) / dist0).toFixed(2));
    moves.push({
      primitive: dRight > 0 ? "truck_right" : "truck_left",
      speed: speedFromRate(mag / dt, 0.12, 0.35),
      magnitude: mag,
    });
  }
  if (Math.abs(dUp) > 0.1) {
    const mag = Number((Math.abs(dUp) / dist0).toFixed(2));
    moves.push({
      primitive: dUp > 0 ? "pedestal_up" : "pedestal_down",
      speed: speedFromRate(mag / dt, 0.1, 0.3),
      magnitude: mag,
    });
  }
  if (Math.abs(panDeg) > 3) {
    const mag = Number((Math.abs(panDeg) / 90).toFixed(2));
    moves.push({
      primitive: panDeg > 0 ? "pan_right" : "pan_left",
      speed: speedFromRate(Math.abs(panDeg) / dt, 10, 28),
      magnitude: mag,
    });
  }
  if (Math.abs(tiltDeg) > 3) {
    const mag = Number((Math.abs(tiltDeg) / 45).toFixed(2));
    moves.push({
      primitive: tiltDeg > 0 ? "tilt_up" : "tilt_down",
      speed: speedFromRate(Math.abs(tiltDeg) / dt, 8, 22),
      magnitude: mag,
    });
  }
  if (Math.abs(dRoll) > 3) {
    const mag = Number((Math.abs(dRoll) / 30).toFixed(2));
    moves.push({
      primitive: dRoll > 0 ? "roll_ccw" : "roll_cw",
      speed: speedFromRate(Math.abs(dRoll) / dt, 6, 18),
      magnitude: mag,
    });
  }
  if (Math.abs(zoomRatio) > 0.05) {
    const mag = Number(Math.abs(zoomRatio).toFixed(2));
    moves.push({
      primitive: zoomRatio > 0 ? "zoom_in" : "zoom_out",
      speed: speedFromRate(mag / dt, 0.08, 0.25),
      magnitude: mag,
    });
  }

  if (moves.length === 0) {
    return [{ primitive: "static", speed: "slow", magnitude: 0 }];
  }
  moves.sort((a, b) => b.magnitude - a.magnitude);
  return moves;
}
