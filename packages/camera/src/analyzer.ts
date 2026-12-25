import type { LexiconRegistry } from "@zsx/lexicon";
import type { Element } from "@zsx/spec";
import {
  clamp,
  computeCameraBasis,
  distance3,
  dot3,
  length3,
  normalize3,
  radToDeg,
  sanitizeFinite,
  sanitizeVec3,
  sortKeyframes,
  sub3,
} from "./math.js";
import type {
  CameraAnalysisResult,
  CameraGeometryCompiler,
  CameraKeyframe,
  CameraSpeedTier,
  ControlPackExportSpec,
  ControlPackManifest,
  SubjectBounds,
  Vec3,
} from "./types.js";

/** Whitelist of all 42 verified D3 camera move, shot size, and angle element IDs. */
export const REGISTERED_CAMERA_D3_IDS: ReadonlySet<string> = new Set([
  // Moves (26)
  "D3.MOVE.STATIC.locked",
  "D3.MOVE.DOLLY.push_in",
  "D3.MOVE.DOLLY.pull_out",
  "D3.MOVE.TRUCK.truck_left",
  "D3.MOVE.TRUCK.truck_right",
  "D3.MOVE.VERT.ped_up",
  "D3.MOVE.VERT.ped_down",
  "D3.MOVE.VERT.crane_up",
  "D3.MOVE.VERT.crane_down",
  "D3.MOVE.ROTATE.pan_left",
  "D3.MOVE.ROTATE.pan_right",
  "D3.MOVE.ROTATE.tilt_up",
  "D3.MOVE.ROTATE.tilt_down",
  "D3.MOVE.ROTATE.whip_pan",
  "D3.MOVE.ROTATE.roll_left",
  "D3.MOVE.ROTATE.roll_right",
  "D3.MOVE.ORBIT.arc_left",
  "D3.MOVE.ORBIT.arc_right",
  "D3.MOVE.ORBIT.orbit_180",
  "D3.MOVE.ORBIT.orbit_360",
  "D3.MOVE.ZOOM.zoom_in",
  "D3.MOVE.ZOOM.zoom_out",
  "D3.MOVE.ZOOM.crash_in",
  "D3.MOVE.ZOOM.crash_out",
  "D3.MOVE.ZOOM.dolly_zoom_in",
  "D3.MOVE.ZOOM.dolly_zoom_out",
  // Shot sizes (9)
  "D3.SHOT.STD.extreme_close",
  "D3.SHOT.STD.close_up",
  "D3.SHOT.STD.close_near",
  "D3.SHOT.STD.medium_close",
  "D3.SHOT.STD.medium",
  "D3.SHOT.STD.medium_long",
  "D3.SHOT.STD.full",
  "D3.SHOT.STD.long",
  "D3.SHOT.STD.extreme_long",
  // Vertical angles & dutch tilt (7)
  "D3.ANGLE.VERT.overhead",
  "D3.ANGLE.VERT.extreme_high",
  "D3.ANGLE.VERT.high",
  "D3.ANGLE.VERT.eye_level",
  "D3.ANGLE.VERT.low",
  "D3.ANGLE.VERT.extreme_low",
  "D3.ANGLE.TILT.dutch",
]);

const DEFAULT_HUMAN_HEIGHT_METERS = 1.7;
const EPSILON = 1e-6;

/**
 * Signed yaw angle in degrees around `+Y` (CCW when viewed from above `+Y`)
 * from XZ vector `from` to XZ vector `to`.
 *
 * Convention in Three.js Y-up right-handed coordinates:
 * - For camera position vectors around an anchor: `+Y` CCW moves camera toward its `+right` (`arc_right`),
 *   and `-Y` CW moves camera toward its `-right` (`arc_left`).
 * - For camera `forward` vectors: `+Y` CCW turns gaze toward the left (`pan_left`),
 *   and `-Y` CW turns gaze toward the right (`pan_right`).
 */
function signedYawDegXZ(fromX: number, fromZ: number, toX: number, toZ: number): number {
  const crossY = fromZ * toX - fromX * toZ;
  const dot = fromX * toX + fromZ * toZ;
  if (Math.hypot(fromX, fromZ) <= EPSILON || Math.hypot(toX, toZ) <= EPSILON) {
    return 0;
  }
  return radToDeg(Math.atan2(crossY, dot));
}

function classifyShotSize(
  frame: CameraKeyframe,
  subject?: SubjectBounds,
): { readonly shotSizeElementId: string; readonly distanceMeters: number } {
  const targetOffsetLen = length3(sub3(frame.target, frame.position));
  const rawDist =
    targetOffsetLen > EPSILON
      ? distance3(frame.position, frame.target)
      : subject
        ? distance3(frame.position, sanitizeVec3(subject.center))
        : 0;
  const dist = Math.max(0, sanitizeFinite(rawDist, 0));
  const subjectHeight =
    subject && Number.isFinite(subject.heightMeters) && subject.heightMeters > 0.05
      ? subject.heightMeters
      : DEFAULT_HUMAN_HEIGHT_METERS;

  const halfFovRad = (clamp(frame.fovDeg, 1, 179) * Math.PI) / 360;
  const visibleHeight = 2 * dist * Math.tan(halfFovRad);
  const ratio = sanitizeFinite(visibleHeight / subjectHeight, 0);

  let shotSizeElementId: string;
  if (ratio < 0.18) {
    shotSizeElementId = "D3.SHOT.STD.extreme_close";
  } else if (ratio < 0.32) {
    shotSizeElementId = "D3.SHOT.STD.close_up";
  } else if (ratio < 0.45) {
    shotSizeElementId = "D3.SHOT.STD.close_near";
  } else if (ratio < 0.65) {
    shotSizeElementId = "D3.SHOT.STD.medium_close";
  } else if (ratio < 0.88) {
    shotSizeElementId = "D3.SHOT.STD.medium";
  } else if (ratio < 1.1) {
    shotSizeElementId = "D3.SHOT.STD.medium_long";
  } else if (ratio < 1.85) {
    shotSizeElementId = "D3.SHOT.STD.full";
  } else if (ratio < 4.5) {
    shotSizeElementId = "D3.SHOT.STD.long";
  } else {
    shotSizeElementId = "D3.SHOT.STD.extreme_long";
  }

  return {
    shotSizeElementId,
    distanceMeters: Number(dist.toFixed(4)),
  };
}

function classifyAngles(
  frame: CameraKeyframe,
  maxAbsRollDeg: number,
  subject?: SubjectBounds,
): { readonly angleElementId: string; readonly angleElementIds: string[] } {
  const refPoint: Vec3 = subject?.headPosition
    ? sanitizeVec3(subject.headPosition)
    : length3(sub3(frame.target, frame.position)) > EPSILON
      ? frame.target
      : subject
        ? sanitizeVec3(subject.center)
        : frame.target;

  const toCam = sub3(frame.position, refPoint);
  const horiz = Math.hypot(toCam[0], toCam[2]);
  const elevDeg = radToDeg(Math.atan2(toCam[1], horiz));

  let vertAngleId: string;
  if (elevDeg >= 70) {
    vertAngleId = "D3.ANGLE.VERT.overhead";
  } else if (elevDeg >= 35) {
    vertAngleId = "D3.ANGLE.VERT.extreme_high";
  } else if (elevDeg >= 10) {
    vertAngleId = "D3.ANGLE.VERT.high";
  } else if (elevDeg > -10) {
    vertAngleId = "D3.ANGLE.VERT.eye_level";
  } else if (elevDeg > -35) {
    vertAngleId = "D3.ANGLE.VERT.low";
  } else {
    vertAngleId = "D3.ANGLE.VERT.extreme_low";
  }

  if (maxAbsRollDeg >= 10) {
    if (vertAngleId === "D3.ANGLE.VERT.eye_level") {
      return {
        angleElementId: "D3.ANGLE.TILT.dutch",
        angleElementIds: ["D3.ANGLE.TILT.dutch", vertAngleId],
      };
    }
    return {
      angleElementId: vertAngleId,
      angleElementIds: [vertAngleId, "D3.ANGLE.TILT.dutch"],
    };
  }

  return {
    angleElementId: vertAngleId,
    angleElementIds: [vertAngleId],
  };
}

function classifySpeedTier(
  moveElementIds: readonly string[],
  pathSpeedMps: number,
  angularSpeedDegPerSec: number,
  fovSpeedDegPerSec: number,
): CameraSpeedTier {
  if (moveElementIds.includes("D3.MOVE.STATIC.locked") && moveElementIds.length === 1) {
    return "slow";
  }
  if (
    moveElementIds.includes("D3.MOVE.ROTATE.whip_pan") ||
    moveElementIds.includes("D3.MOVE.ZOOM.crash_in") ||
    moveElementIds.includes("D3.MOVE.ZOOM.crash_out") ||
    pathSpeedMps >= 3.0 ||
    angularSpeedDegPerSec >= 90 ||
    fovSpeedDegPerSec >= 40
  ) {
    return "crash";
  }
  if (pathSpeedMps >= 1.2 || angularSpeedDegPerSec >= 45 || fovSpeedDegPerSec >= 25) {
    return "fast";
  }
  if (pathSpeedMps >= 0.35 || angularSpeedDegPerSec >= 15 || fovSpeedDegPerSec >= 12) {
    return "medium";
  }
  if (pathSpeedMps >= 0.03 || angularSpeedDegPerSec >= 3 || fovSpeedDegPerSec >= 3) {
    return "slow";
  }
  return "very_slow";
}

function buildMotionNote(
  moveElementIds: readonly string[],
  speed: CameraSpeedTier,
  displacementCm: number,
  orbitYawDeg: number,
  fovDeltaDeg: number,
  rotationDeg: number,
): string {
  const primary = moveElementIds[0] ?? "D3.MOVE.STATIC.locked";
  switch (primary) {
    case "D3.MOVE.DOLLY.push_in":
      return `${speed} ${displacementCm} cm push`;
    case "D3.MOVE.DOLLY.pull_out":
      return `${speed} ${displacementCm} cm pull`;
    case "D3.MOVE.TRUCK.truck_left":
      return `${speed} ${displacementCm} cm truck left`;
    case "D3.MOVE.TRUCK.truck_right":
      return `${speed} ${displacementCm} cm truck right`;
    case "D3.MOVE.VERT.ped_up":
      return `${speed} ${displacementCm} cm pedestal up`;
    case "D3.MOVE.VERT.ped_down":
      return `${speed} ${displacementCm} cm pedestal down`;
    case "D3.MOVE.VERT.crane_up":
      return `${speed} ${displacementCm} cm crane up`;
    case "D3.MOVE.VERT.crane_down":
      return `${speed} ${displacementCm} cm crane down`;
    case "D3.MOVE.ZOOM.dolly_zoom_in":
    case "D3.MOVE.ZOOM.dolly_zoom_out":
      return `${speed} ${displacementCm} cm dolly zoom (${Math.round(Math.abs(fovDeltaDeg))} deg fov)`;
    case "D3.MOVE.ORBIT.arc_left":
    case "D3.MOVE.ORBIT.arc_right":
    case "D3.MOVE.ORBIT.orbit_180":
    case "D3.MOVE.ORBIT.orbit_360":
      return `${speed} ${Math.round(Math.abs(orbitYawDeg))} deg orbit (${displacementCm} cm arc)`;
    case "D3.MOVE.ZOOM.zoom_in":
    case "D3.MOVE.ZOOM.zoom_out":
    case "D3.MOVE.ZOOM.crash_in":
    case "D3.MOVE.ZOOM.crash_out":
      return `${speed} ${Math.round(Math.abs(fovDeltaDeg))} deg zoom`;
    case "D3.MOVE.ROTATE.pan_left":
    case "D3.MOVE.ROTATE.pan_right":
    case "D3.MOVE.ROTATE.tilt_up":
    case "D3.MOVE.ROTATE.tilt_down":
    case "D3.MOVE.ROTATE.whip_pan":
    case "D3.MOVE.ROTATE.roll_left":
    case "D3.MOVE.ROTATE.roll_right":
      return `${speed} ${Math.round(rotationDeg)} deg rotation`;
    default:
      return "static locked camera";
  }
}

/**
 * Pure mathematical 6-DoF camera trajectory analyzer.
 * Maps a sequence of `CameraKeyframe` poses (and optional `SubjectBounds`) to verified D3 IDs.
 */
export function analyzeCameraPath(
  keyframes: readonly CameraKeyframe[],
  subject?: SubjectBounds,
): CameraAnalysisResult {
  if (keyframes.length === 0) {
    return {
      moveElementIds: ["D3.MOVE.STATIC.locked"],
      speed: "slow",
      distanceMeters: 0,
      displacementCm: 0,
      fovDeltaDeg: 0,
      rotationDeg: 0,
      notes: ["empty keyframe path"],
    };
  }

  const sorted = sortKeyframes(keyframes);
  const k0 = sorted[0]!;
  const kLast = sorted[sorted.length - 1]!;
  const durationSec = kLast.timeSec - k0.timeSec;

  const maxAbsRollDeg = sorted.reduce(
    (maxVal, kf) => Math.max(maxVal, Math.abs(sanitizeFinite(kf.rollDeg ?? 0, 0))),
    0,
  );
  const { shotSizeElementId, distanceMeters } = classifyShotSize(k0, subject);
  const { angleElementId, angleElementIds } = classifyAngles(k0, maxAbsRollDeg, subject);

  if (sorted.length === 1 || durationSec <= EPSILON) {
    return {
      moveElementIds: ["D3.MOVE.STATIC.locked"],
      shotSizeElementId,
      angleElementId,
      angleElementIds,
      speed: "slow",
      distanceMeters,
      displacementCm: 0,
      fovDeltaDeg: 0,
      rotationDeg: 0,
      notes: [
        sorted.length === 1
          ? "single keyframe static locked camera"
          : "zero duration static locked camera",
      ],
    };
  }

  const basis0 = computeCameraBasis(k0.position, k0.target);
  const netDelta = sub3(kLast.position, k0.position);
  const isVerticalCollinear = Math.hypot(basis0.forward[0], basis0.forward[2]) <= EPSILON;
  const forwardXZ = !isVerticalCollinear
    ? normalize3([basis0.forward[0], 0, basis0.forward[2]], basis0.forward)
    : basis0.forward;
  const axialDelta = dot3(netDelta, forwardXZ);
  const lateralDelta = dot3(netDelta, basis0.right);
  // Avoid double-counting Y displacement as both DOLLY and CRANE when camera points straight down/up
  const verticalDelta = isVerticalCollinear ? 0 : netDelta[1];

  const anchor: Vec3 = subject ? sanitizeVec3(subject.center) : k0.target;

  let totalPathMeters = 0;
  let peakAxialExcursion = 0;
  let peakLateralExcursion = 0;
  let peakVerticalExcursion = 0;
  let peakPanExcursionDeg = 0;
  let peakTiltExcursionDeg = 0;
  let orbitArcLength = 0;
  let orbitYawDeg = 0;
  let panDeltaDeg = 0;
  let peakPanSpeedDegPerSec = 0;
  let minRadius = Infinity;
  let maxRadius = 0;
  let radiusSum = 0;

  let prevRadiusXZ = Math.hypot(k0.position[0] - anchor[0], k0.position[2] - anchor[2]);
  minRadius = Math.min(minRadius, prevRadiusXZ);
  maxRadius = Math.max(maxRadius, prevRadiusXZ);
  radiusSum += prevRadiusXZ;

  let prevForward = basis0.forward;
  const pitch0 = radToDeg(Math.asin(clamp(basis0.forward[1], -1, 1)));
  const pitchLast = radToDeg(
    Math.asin(clamp(computeCameraBasis(kLast.position, kLast.target).forward[1], -1, 1)),
  );
  const tiltDeltaDeg = pitchLast - pitch0;

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    totalPathMeters += distance3(prev.position, curr.position);

    const stepDeltaFromStart = sub3(curr.position, k0.position);
    const stepAxial = dot3(stepDeltaFromStart, forwardXZ);
    const stepLateral = dot3(stepDeltaFromStart, basis0.right);
    const stepVert = isVerticalCollinear ? 0 : stepDeltaFromStart[1];
    if (Math.abs(stepAxial) > Math.abs(peakAxialExcursion)) peakAxialExcursion = stepAxial;
    if (Math.abs(stepLateral) > Math.abs(peakLateralExcursion)) peakLateralExcursion = stepLateral;
    if (Math.abs(stepVert) > Math.abs(peakVerticalExcursion)) peakVerticalExcursion = stepVert;

    const prevRelX = prev.position[0] - anchor[0];
    const prevRelZ = prev.position[2] - anchor[2];
    const currRelX = curr.position[0] - anchor[0];
    const currRelZ = curr.position[2] - anchor[2];
    const currRadiusXZ = Math.hypot(currRelX, currRelZ);

    minRadius = Math.min(minRadius, currRadiusXZ);
    maxRadius = Math.max(maxRadius, currRadiusXZ);
    radiusSum += currRadiusXZ;

    orbitArcLength += Math.hypot(currRelX - prevRelX, currRelZ - prevRelZ);
    orbitYawDeg += signedYawDegXZ(prevRelX, prevRelZ, currRelX, currRelZ);

    const currForward = computeCameraBasis(curr.position, curr.target).forward;
    const stepPanDeg = signedYawDegXZ(
      prevForward[0],
      prevForward[2],
      currForward[0],
      currForward[2],
    );
    panDeltaDeg += stepPanDeg;
    if (Math.abs(panDeltaDeg) > Math.abs(peakPanExcursionDeg)) {
      peakPanExcursionDeg = panDeltaDeg;
    }
    const currPitch = radToDeg(Math.asin(clamp(currForward[1], -1, 1)));
    const currTiltFromStart = currPitch - pitch0;
    if (Math.abs(currTiltFromStart) > Math.abs(peakTiltExcursionDeg)) {
      peakTiltExcursionDeg = currTiltFromStart;
    }
    const stepDt = curr.timeSec - prev.timeSec;
    if (stepDt > EPSILON) {
      peakPanSpeedDegPerSec = Math.max(peakPanSpeedDegPerSec, Math.abs(stepPanDeg) / stepDt);
    }
    prevForward = currForward;
  }

  const avgRadius = radiusSum / sorted.length;
  const radiusSpreadRatio = avgRadius > EPSILON ? (maxRadius - minRadius) / avgRadius : Infinity;

  const rollDeltaDeg = sanitizeFinite(kLast.rollDeg ?? 0, 0) - sanitizeFinite(k0.rollDeg ?? 0, 0);
  const fovDeltaDeg = kLast.fovDeg - k0.fovDeg;

  const moveElementIds: string[] = [];

  // 1. Dolly Zoom (Vertigo effect): opposing axial movement & FOV compensation
  if (Math.abs(axialDelta) >= 0.4 && Math.abs(fovDeltaDeg) >= 10 && axialDelta * fovDeltaDeg > 0) {
    moveElementIds.push(
      axialDelta > 0 ? "D3.MOVE.ZOOM.dolly_zoom_in" : "D3.MOVE.ZOOM.dolly_zoom_out",
    );
  }
  // 2. Orbit / Arc: significant signed azimuth sweep around anchor at nearly constant radius with tracking gaze
  else if (
    Math.abs(orbitYawDeg) >= 30 &&
    avgRadius >= 0.2 &&
    radiusSpreadRatio <= 0.45 &&
    orbitArcLength >= 0.3 &&
    (Math.abs(panDeltaDeg) >= 15 ||
      distance3(kLast.target, anchor) <= Math.max(0.5, 0.5 * avgRadius))
  ) {
    const absOrbit = Math.abs(orbitYawDeg);
    if (absOrbit >= 300) {
      moveElementIds.push("D3.MOVE.ORBIT.orbit_360");
    } else if (absOrbit >= 150) {
      moveElementIds.push("D3.MOVE.ORBIT.orbit_180");
    } else {
      moveElementIds.push(orbitYawDeg > 0 ? "D3.MOVE.ORBIT.arc_right" : "D3.MOVE.ORBIT.arc_left");
    }
  }
  // 3. Linear Translations: Dolly / Truck / Pedestal / Crane
  else {
    const effAxial = Math.abs(axialDelta) >= 0.05 ? axialDelta : peakAxialExcursion;
    const effLateral = Math.abs(lateralDelta) >= 0.05 ? lateralDelta : peakLateralExcursion;
    const effVertical = Math.abs(verticalDelta) >= 0.1 ? verticalDelta : peakVerticalExcursion;

    const translationCandidates: Array<{ readonly id: string; readonly magnitude: number }> = [];
    if (Math.abs(effAxial) >= 0.05) {
      translationCandidates.push({
        id: effAxial > 0 ? "D3.MOVE.DOLLY.push_in" : "D3.MOVE.DOLLY.pull_out",
        magnitude: Math.abs(effAxial),
      });
    }
    if (Math.abs(effLateral) >= 0.05) {
      translationCandidates.push({
        id: effLateral > 0 ? "D3.MOVE.TRUCK.truck_right" : "D3.MOVE.TRUCK.truck_left",
        magnitude: Math.abs(effLateral),
      });
    }
    if (Math.abs(effVertical) >= 0.1) {
      const id =
        effVertical >= 1.2
          ? "D3.MOVE.VERT.crane_up"
          : effVertical <= -1.2
            ? "D3.MOVE.VERT.crane_down"
            : effVertical > 0
              ? "D3.MOVE.VERT.ped_up"
              : "D3.MOVE.VERT.ped_down";
      translationCandidates.push({
        id,
        magnitude: Math.abs(effVertical),
      });
    }

    if (translationCandidates.length > 0) {
      translationCandidates.sort((a, b) => b.magnitude - a.magnitude);
      const dominantMag = translationCandidates[0]!.magnitude;
      for (const candidate of translationCandidates) {
        if (candidate.magnitude >= dominantMag * 0.35) {
          moveElementIds.push(candidate.id);
        }
      }
    }
  }

  // 4. In-place Rotation / Lens Zoom (when no dominant translation/orbit/dolly-zoom was triggered)
  if (moveElementIds.length === 0) {
    const effPanDeg = Math.abs(panDeltaDeg) >= 5 ? panDeltaDeg : peakPanExcursionDeg;
    const effTiltDeg = Math.abs(tiltDeltaDeg) >= 5 ? tiltDeltaDeg : peakTiltExcursionDeg;
    const panSpeed = Math.max(Math.abs(effPanDeg) / durationSec, peakPanSpeedDegPerSec);
    if (Math.abs(effPanDeg) >= 5) {
      if (Math.abs(effPanDeg) >= 45 && panSpeed >= 90) {
        moveElementIds.push("D3.MOVE.ROTATE.whip_pan");
      } else {
        moveElementIds.push(effPanDeg > 0 ? "D3.MOVE.ROTATE.pan_left" : "D3.MOVE.ROTATE.pan_right");
      }
    }
    if (Math.abs(effTiltDeg) >= 5) {
      moveElementIds.push(effTiltDeg > 0 ? "D3.MOVE.ROTATE.tilt_up" : "D3.MOVE.ROTATE.tilt_down");
    }
    if (Math.abs(rollDeltaDeg) >= 5) {
      moveElementIds.push(
        rollDeltaDeg > 0 ? "D3.MOVE.ROTATE.roll_right" : "D3.MOVE.ROTATE.roll_left",
      );
    }
    if (Math.abs(fovDeltaDeg) >= 5) {
      const fovSpeed = Math.abs(fovDeltaDeg) / durationSec;
      if (Math.abs(fovDeltaDeg) >= 20 && fovSpeed >= 40) {
        moveElementIds.push(fovDeltaDeg < 0 ? "D3.MOVE.ZOOM.crash_in" : "D3.MOVE.ZOOM.crash_out");
      } else {
        moveElementIds.push(fovDeltaDeg < 0 ? "D3.MOVE.ZOOM.zoom_in" : "D3.MOVE.ZOOM.zoom_out");
      }
    }
  }

  // 5. Static Locked fallback
  if (moveElementIds.length === 0) {
    moveElementIds.push("D3.MOVE.STATIC.locked");
  }

  const rawRotationDeg = Math.max(
    Math.abs(panDeltaDeg),
    Math.abs(tiltDeltaDeg),
    Math.abs(rollDeltaDeg),
    Math.abs(orbitYawDeg),
  );
  const pathSpeedMps = totalPathMeters / durationSec;
  const angularSpeedDegPerSec = rawRotationDeg / durationSec;
  const fovSpeedDegPerSec = Math.abs(fovDeltaDeg) / durationSec;

  const speed = classifySpeedTier(
    moveElementIds,
    pathSpeedMps,
    angularSpeedDegPerSec,
    fovSpeedDegPerSec,
  );
  const displacementCm = Math.round(sanitizeFinite(totalPathMeters * 100, 0));
  const finiteFovDeltaDeg = Number(sanitizeFinite(fovDeltaDeg, 0).toFixed(3));
  const finiteRotationDeg = Number(sanitizeFinite(rawRotationDeg, 0).toFixed(3));
  const note = buildMotionNote(
    moveElementIds,
    speed,
    displacementCm,
    sanitizeFinite(orbitYawDeg, 0),
    finiteFovDeltaDeg,
    finiteRotationDeg,
  );

  return {
    moveElementIds,
    shotSizeElementId,
    angleElementId,
    angleElementIds,
    speed,
    distanceMeters,
    displacementCm,
    fovDeltaDeg: finiteFovDeltaDeg,
    rotationDeg: finiteRotationDeg,
    notes: [note],
  };
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

/**
 * Builds a normalized `ControlPackManifest` for first/last frame, OpenPose, and depth exports.
 */
export function buildControlPackManifest(
  keyframes: readonly CameraKeyframe[],
  spec: ControlPackExportSpec,
): ControlPackManifest {
  const width = Math.max(1, Math.round(sanitizeFinite(spec.width, 1280)));
  const height = Math.max(1, Math.round(sanitizeFinite(spec.height, 720)));
  const divisor = gcd(width, height);
  const aspectRatio = `${width / divisor}:${height / divisor}`;

  const sorted = sortKeyframes(keyframes);
  const durationSec =
    sorted.length >= 2 ? Math.max(0, sorted[sorted.length - 1]!.timeSec - sorted[0]!.timeSec) : 0;
  const sampleRateFps =
    durationSec > EPSILON && sorted.length >= 2
      ? Number(((sorted.length - 1) / durationSec).toFixed(4))
      : 0;

  const base: ControlPackManifest = {
    width,
    height,
    aspectRatio,
    durationSec: Number(durationSec.toFixed(4)),
    keyframeCount: sorted.length,
    sampleRateFps,
    channels: {
      firstFrame: Boolean(spec.includeFirstFrame),
      lastFrame: Boolean(spec.includeLastFrame),
      openPose: Boolean(spec.includeOpenPose),
      depthMap: Boolean(spec.includeDepthMap),
    },
    keyframes: sorted,
  };

  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  return {
    ...base,
    ...(spec.includeFirstFrame && first ? { firstFrame: first } : {}),
    ...(spec.includeLastFrame && last ? { lastFrame: last } : {}),
  };
}

function filterRegisteredId(
  id: string | undefined,
  registry?: LexiconRegistry,
): string | undefined {
  if (!id || !REGISTERED_CAMERA_D3_IDS.has(id)) {
    return undefined;
  }
  if (registry && !registry.getElement(id)) {
    return undefined;
  }
  return id;
}

/**
 * Factory creating a `CameraGeometryCompiler` optionally bound to a `@zsx/lexicon` registry.
 */
export function createCameraGeometryCompiler(
  boundRegistry?: LexiconRegistry,
): CameraGeometryCompiler {
  return {
    analyzePath(
      keyframes: readonly CameraKeyframe[],
      subject?: SubjectBounds,
    ): CameraAnalysisResult {
      const raw = analyzeCameraPath(keyframes, subject);
      const filteredMoves = raw.moveElementIds.filter(
        (id) =>
          REGISTERED_CAMERA_D3_IDS.has(id) &&
          (!boundRegistry || Boolean(boundRegistry.getElement(id))),
      );

      if (
        filteredMoves.length === 0 &&
        (!boundRegistry || boundRegistry.getElement("D3.MOVE.STATIC.locked"))
      ) {
        filteredMoves.push("D3.MOVE.STATIC.locked");
      }

      const shotSizeElementId = filterRegisteredId(raw.shotSizeElementId, boundRegistry);
      const filteredAngles = (raw.angleElementIds ?? []).filter(
        (id) =>
          REGISTERED_CAMERA_D3_IDS.has(id) &&
          (!boundRegistry || Boolean(boundRegistry.getElement(id))),
      );
      const angleElementId =
        filterRegisteredId(raw.angleElementId, boundRegistry) ?? filteredAngles[0];

      const result: CameraAnalysisResult = {
        moveElementIds: filteredMoves,
        speed: raw.speed,
        ...(shotSizeElementId ? { shotSizeElementId } : {}),
        ...(angleElementId ? { angleElementId } : {}),
        ...(filteredAngles.length > 0 ? { angleElementIds: filteredAngles } : {}),
        ...(raw.distanceMeters !== undefined ? { distanceMeters: raw.distanceMeters } : {}),
        ...(raw.displacementCm !== undefined ? { displacementCm: raw.displacementCm } : {}),
        ...(raw.fovDeltaDeg !== undefined ? { fovDeltaDeg: raw.fovDeltaDeg } : {}),
        ...(raw.rotationDeg !== undefined ? { rotationDeg: raw.rotationDeg } : {}),
        ...(raw.notes !== undefined ? { notes: raw.notes } : {}),
      };

      return result;
    },

    mapToElements(analysis: CameraAnalysisResult, overrideRegistry?: LexiconRegistry): Element[] {
      const registry = overrideRegistry ?? boundRegistry;
      if (!registry) {
        return [];
      }

      const candidateIds: string[] = [...analysis.moveElementIds];
      if (analysis.shotSizeElementId) {
        candidateIds.push(analysis.shotSizeElementId);
      }
      if (analysis.angleElementId) {
        candidateIds.push(analysis.angleElementId);
      }
      if (analysis.angleElementIds) {
        candidateIds.push(...analysis.angleElementIds);
      }

      const seen = new Set<string>();
      const elements: Element[] = [];
      for (const id of candidateIds) {
        if (!REGISTERED_CAMERA_D3_IDS.has(id)) {
          continue;
        }
        const element = registry.getElement(id);
        if (element && !seen.has(element.id)) {
          seen.add(element.id);
          elements.push(element);
        }
      }

      return elements;
    },
  };
}
