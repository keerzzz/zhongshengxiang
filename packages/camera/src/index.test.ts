import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLexiconRegistry, type LexiconBundleInput } from "@zsx/lexicon";
import type { Element } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_STAGE_CAMERA_PATH_KEYFRAMES,
  REGISTERED_CAMERA_D3_IDS,
  analyzeCameraPath,
  buildControlPackManifest,
  computeCameraBasis,
  createCameraGeometryCompiler,
  interpolateCameraPath,
  normalize3,
  parseAspectRatio,
  projectActorSpatialDirective,
  projectPointToScreen,
  projectShotSpatialDirectives,
  sampleCameraStartEnd,
  sanitizeFinite,
  type CameraAnalysisResult,
  type CameraKeyframe,
  type SubjectBounds,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_LEXICON_PATH = path.resolve(
  __dirname,
  "..",
  "..",
  "lexicon",
  "fixtures",
  "sample-lexicon.json",
);

const DEFAULT_SUBJECT: SubjectBounds = {
  center: [0, 0.85, 0],
  heightMeters: 1.7,
  headPosition: [0, 1.6, 0],
};

function makeCircleOrbitKeyframes(
  radius: number,
  totalDeg: number,
  steps: number,
  durationSec: number,
  y = 1.6,
  targetY = 1.6,
): CameraKeyframe[] {
  const frames: CameraKeyframe[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const frac = i / steps;
    const rad = ((totalDeg * frac) * Math.PI) / 180;
    frames.push({
      timeSec: durationSec * frac,
      position: [radius * Math.sin(rad), y, radius * Math.cos(rad)],
      target: [0, targetY, 0],
      fovDeg: 50,
    });
  }
  return frames;
}

function makeMockElement(id: string): Element {
  return {
    id,
    field: "3.1_shot_and_motion",
    path: ["镜头", id],
    name: { zh: id, en: id },
    lifecycle: "active",
    version: "0.1.0",
    layer: "element",
    dimension: "D3",
    prompt: { zh: id, en: id },
    prompt_injection_allowed: true,
  };
}

function assertNoNaNInResult(res: CameraAnalysisResult): void {
  expect(Number.isNaN(res.distanceMeters ?? 0)).toBe(false);
  expect(Number.isNaN(res.displacementCm ?? 0)).toBe(false);
  expect(Number.isNaN(res.fovDeltaDeg ?? 0)).toBe(false);
  expect(Number.isNaN(res.rotationDeg ?? 0)).toBe(false);
  expect(Number.isFinite(res.distanceMeters ?? 0)).toBe(true);
  expect(Number.isFinite(res.displacementCm ?? 0)).toBe(true);
  expect(Number.isFinite(res.fovDeltaDeg ?? 0)).toBe(true);
  expect(Number.isFinite(res.rotationDeg ?? 0)).toBe(true);
  for (const id of res.moveElementIds) {
    expect(REGISTERED_CAMERA_D3_IDS.has(id)).toBe(true);
  }
  if (res.shotSizeElementId) {
    expect(REGISTERED_CAMERA_D3_IDS.has(res.shotSizeElementId)).toBe(true);
  }
  if (res.angleElementId) {
    expect(REGISTERED_CAMERA_D3_IDS.has(res.angleElementId)).toBe(true);
  }
  for (const id of res.angleElementIds ?? []) {
    expect(REGISTERED_CAMERA_D3_IDS.has(id)).toBe(true);
  }
}

describe("@zsx/camera math & path interpolation", () => {
  it("computes right-handed Y-up basis and falls back cleanly on collinear up vector", () => {
    const standard = computeCameraBasis([0, 1.6, 5], [0, 1.6, 0]);
    expect(standard.forward).toEqual([0, 0, -1]);
    expect(standard.right).toEqual([1, 0, 0]);
    expect(standard.up).toEqual([0, 1, 0]);

    const overhead = computeCameraBasis([0, 10, 0], [0, 0, 0]);
    expect(overhead.forward).toEqual([0, -1, 0]);
    expect(overhead.right).toEqual([1, 0, 0]);
    expect(overhead.up).toEqual([0, 0, -1]);

    expect(normalize3([0, 0, 0], [1, 0, 0])).toEqual([1, 0, 0]);
    expect(sanitizeFinite(Number.NaN, 42)).toBe(42);
  });

  it("interpolates unsorted and duplicate-timestamp keyframes without NaN", () => {
    const empty = interpolateCameraPath([], 1.5);
    expect(empty.position).toEqual([0, 0, 5]);
    expect(Number.isFinite(empty.fovDeg)).toBe(true);

    const unsorted: CameraKeyframe[] = [
      { timeSec: 2, position: [2, 1.6, 4], target: [0, 1.6, 0], fovDeg: 40, rollDeg: 10 },
      { timeSec: 0, position: [0, 1.6, 4], target: [0, 1.6, 0], fovDeg: 60, rollDeg: 0 },
      { timeSec: 2, position: [2, 1.6, 4], target: [0, 1.6, 0], fovDeg: 40, rollDeg: 10 },
    ];
    const mid = interpolateCameraPath(unsorted, 1);
    expect(mid.position[0]).toBeCloseTo(1, 5);
    expect(mid.fovDeg).toBeCloseTo(50, 5);
    expect(mid.rollDeg).toBeCloseTo(5, 5);

    const atDuplicate = interpolateCameraPath(unsorted, 2);
    expect(atDuplicate.position).toEqual([2, 1.6, 4]);
    expect(Number.isFinite(atDuplicate.fovDeg)).toBe(true);
  });

  it("supports catmull_rom and bezier interpolation with 2-keyframe fallback to linear", () => {
    const twoFrames: CameraKeyframe[] = [
      { timeSec: 0, position: [0, 0, 4], target: [0, 0, 0], fovDeg: 50 },
      { timeSec: 2, position: [4, 2, 4], target: [2, 0, 0], fovDeg: 40 },
    ];
    const catmullTwo = interpolateCameraPath(twoFrames, 1, { interpolation: "catmull_rom" });
    const linearTwo = interpolateCameraPath(twoFrames, 1, { interpolation: "linear" });
    expect(catmullTwo.position).toEqual(linearTwo.position);
    expect(catmullTwo.target).toEqual(linearTwo.target);

    // 4-keyframe L/arc corner path where Catmull-Rom smoothly curves past the linear chord
    const fourFrames: CameraKeyframe[] = [
      { timeSec: 0, position: [0, 0, 4], target: [0, 0, 0], fovDeg: 50 },
      { timeSec: 1, position: [2, 0, 4], target: [1, 0, 0], fovDeg: 50 },
      { timeSec: 2, position: [2, 0, 0], target: [1, 0, -1], fovDeg: 45 },
      { timeSec: 3, position: [0, 0, 0], target: [0, 0, -1], fovDeg: 40 },
    ];

    // Exact keyframe hits
    const atK1 = interpolateCameraPath(fourFrames, 1, { interpolation: "catmull_rom" });
    expect(atK1.position[0]).toBeCloseTo(2, 6);
    expect(atK1.position[2]).toBeCloseTo(4, 6);
    expect(atK1.target[0]).toBeCloseTo(1, 6);

    // Midpoint between k1 (2,0,4) and k2 (2,0,0) bows outward (+X > 2) due to Catmull-Rom tangents
    const midSpline = interpolateCameraPath(fourFrames, 1.5, { interpolation: "catmull_rom" });
    const midLinear = interpolateCameraPath(fourFrames, 1.5, { interpolation: "linear" });
    expect(midLinear.position[0]).toBeCloseTo(2, 6);
    expect(midSpline.position[0]).toBeGreaterThan(2.1);
    expect(midSpline.position[2]).toBeCloseTo(2, 6);
    expect(midSpline.target[0]).toBeGreaterThan(1.05);
    expect(midSpline.target[2]).toBeCloseTo(-0.5, 6);

    // Bezier mode evaluates smoothly and hits endpoints
    const midBezier = interpolateCameraPath(fourFrames, 1.5, { interpolation: "bezier" });
    expect(midBezier.position[0]).toBeGreaterThan(2.1);
    expect(Number.isFinite(midBezier.fovDeg)).toBe(true);
    const bezierTwo = interpolateCameraPath(twoFrames, 0.5, { interpolation: "bezier" });
    expect(bezierTwo.position[0]).toBeGreaterThan(0);
    expect(bezierTwo.position[0]).toBeLessThan(2);
  });

  it("supports closed: true loop wraparound for linear and catmull_rom paths", () => {
    // 4-point square loop at t=0,1,2,3 -> closing segment [3,4] wraps back to k0
    const squareLoop: CameraKeyframe[] = [
      { timeSec: 0, position: [2, 1.6, 2], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 1, position: [-2, 1.6, 2], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 2, position: [-2, 1.6, -2], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 3, position: [2, 1.6, -2], target: [0, 1.6, 0], fovDeg: 50 },
    ];

    // Halfway along closing segment (t = 3.5) should be between [2, 1.6, -2] and [2, 1.6, 2]
    const closingLinear = interpolateCameraPath(squareLoop, 3.5, {
      interpolation: "linear",
      closed: true,
    });
    expect(closingLinear.position[0]).toBeCloseTo(2, 6);
    expect(closingLinear.position[2]).toBeCloseTo(0, 6);

    // Wraparound at t = 4.0 and negative t = -0.5
    const atLoopEnd = interpolateCameraPath(squareLoop, 4, {
      interpolation: "catmull_rom",
      closed: true,
    });
    expect(atLoopEnd.position[0]).toBeCloseTo(2, 6);
    expect(atLoopEnd.position[2]).toBeCloseTo(2, 6);

    const beforeStart = interpolateCameraPath(squareLoop, -0.5, {
      interpolation: "catmull_rom",
      closed: true,
    });
    expect(beforeStart.position[0]).toBeGreaterThan(2); // bows outward on closed catmull_rom loop
    expect(beforeStart.position[2]).toBeCloseTo(0, 6);

    // Closed Catmull-Rom bows symmetrically on segment 0..1 (with wraparound P0 = k3)
    const seg0Mid = interpolateCameraPath(squareLoop, 0.5, {
      interpolation: "catmull_rom",
      closed: true,
    });
    expect(seg0Mid.position[0]).toBeCloseTo(0, 6);
    expect(seg0Mid.position[2]).toBeGreaterThan(2.2);

    // Explicit coincident closing keyframe (kLast === k0) wraps over period = 3
    const coincidentLoop: CameraKeyframe[] = [
      { timeSec: 0, position: [1, 0, 0], target: [0, 0, 0], fovDeg: 50 },
      { timeSec: 1, position: [0, 0, 1], target: [0, 0, 0], fovDeg: 50 },
      { timeSec: 2, position: [-1, 0, 0], target: [0, 0, 0], fovDeg: 50 },
      { timeSec: 3, position: [1, 0, 0], target: [0, 0, 0], fovDeg: 50 },
    ];
    const wrappedCoincident = interpolateCameraPath(coincidentLoop, 3.5, {
      interpolation: "linear",
      closed: true,
    });
    expect(wrappedCoincident.position[0]).toBeCloseTo(0.5, 6);
    expect(wrappedCoincident.position[2]).toBeCloseTo(0.5, 6);
  });
});

describe("@zsx/camera trajectory classification (all moves)", () => {
  it("detects 10cm slow push-in (Rule R2: slow 10 cm push) and pull-out", () => {
    const slowPush = analyzeCameraPath(
      [
        { timeSec: 0, position: [0, 1.6, 2.0], target: [0, 1.6, 0], fovDeg: 50 },
        { timeSec: 2, position: [0, 1.6, 1.9], target: [0, 1.6, 0], fovDeg: 50 },
      ],
      DEFAULT_SUBJECT,
    );
    assertNoNaNInResult(slowPush);
    expect(slowPush.moveElementIds).toEqual(["D3.MOVE.DOLLY.push_in"]);
    expect(slowPush.speed).toBe("slow");
    expect(slowPush.displacementCm).toBe(10);
    expect(slowPush.notes?.[0]).toBe("slow 10 cm push");

    const pullOut = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 2.0], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 2, position: [0, 1.6, 4.0], target: [0, 1.6, 0], fovDeg: 50 },
    ]);
    assertNoNaNInResult(pullOut);
    expect(pullOut.moveElementIds).toEqual(["D3.MOVE.DOLLY.pull_out"]);
    expect(pullOut.speed).toBe("medium");
  });

  it("detects truck_left and truck_right without misclassifying as orbit", () => {
    const truckRight = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 4], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 2, position: [3, 1.6, 4], target: [3, 1.6, 0], fovDeg: 50 },
    ]);
    assertNoNaNInResult(truckRight);
    expect(truckRight.moveElementIds).toEqual(["D3.MOVE.TRUCK.truck_right"]);

    const truckLeft = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 4], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 2, position: [-1.5, 1.6, 4], target: [-1.5, 1.6, 0], fovDeg: 50 },
    ]);
    assertNoNaNInResult(truckLeft);
    expect(truckLeft.moveElementIds).toEqual(["D3.MOVE.TRUCK.truck_left"]);
  });

  it("detects vertical moves (ped_up, ped_down, crane_up, crane_down)", () => {
    const pedUp = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.2, 4], target: [0, 1.2, 0], fovDeg: 50 },
      { timeSec: 2, position: [0, 1.8, 4], target: [0, 1.8, 0], fovDeg: 50 },
    ]);
    expect(pedUp.moveElementIds).toEqual(["D3.MOVE.VERT.ped_up"]);

    const pedDown = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.8, 4], target: [0, 1.8, 0], fovDeg: 50 },
      { timeSec: 2, position: [0, 1.2, 4], target: [0, 1.2, 0], fovDeg: 50 },
    ]);
    expect(pedDown.moveElementIds).toEqual(["D3.MOVE.VERT.ped_down"]);

    const craneUp = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.5, 5], target: [0, 1.5, 0], fovDeg: 50 },
      { timeSec: 2, position: [0, 3.8, 5], target: [0, 1.5, 0], fovDeg: 50 },
    ]);
    expect(craneUp.moveElementIds).toEqual(["D3.MOVE.VERT.crane_up"]);

    const craneDown = analyzeCameraPath([
      { timeSec: 0, position: [0, 3.8, 5], target: [0, 1.5, 0], fovDeg: 50 },
      { timeSec: 2, position: [0, 1.5, 5], target: [0, 1.5, 0], fovDeg: 50 },
    ]);
    expect(craneDown.moveElementIds).toEqual(["D3.MOVE.VERT.crane_down"]);
  });

  it("detects in-place rotations (pan_left, pan_right, whip_pan, tilt_up, tilt_down, roll_left, roll_right)", () => {
    const panLeft = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 2, position: [0, 1.6, 5], target: [-3, 1.6, 0], fovDeg: 50 },
    ]);
    expect(panLeft.moveElementIds).toEqual(["D3.MOVE.ROTATE.pan_left"]);

    const panRight = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 2, position: [0, 1.6, 5], target: [3, 1.6, 0], fovDeg: 50 },
    ]);
    expect(panRight.moveElementIds).toEqual(["D3.MOVE.ROTATE.pan_right"]);

    const whipPan = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 0.4, position: [0, 1.6, 5], target: [10, 1.6, 0], fovDeg: 50 },
    ]);
    expect(whipPan.moveElementIds).toEqual(["D3.MOVE.ROTATE.whip_pan"]);
    expect(whipPan.speed).toBe("crash");

    const tiltUp = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 2, position: [0, 1.6, 5], target: [0, 4.0, 0], fovDeg: 50 },
    ]);
    expect(tiltUp.moveElementIds).toEqual(["D3.MOVE.ROTATE.tilt_up"]);

    const tiltDown = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 2, position: [0, 1.6, 5], target: [0, -0.5, 0], fovDeg: 50 },
    ]);
    expect(tiltDown.moveElementIds).toEqual(["D3.MOVE.ROTATE.tilt_down"]);

    const rollRight = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50, rollDeg: 0 },
      { timeSec: 2, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50, rollDeg: 25 },
    ]);
    expect(rollRight.moveElementIds).toEqual(["D3.MOVE.ROTATE.roll_right"]);

    const rollLeft = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50, rollDeg: 0 },
      { timeSec: 2, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50, rollDeg: -25 },
    ]);
    expect(rollLeft.moveElementIds).toEqual(["D3.MOVE.ROTATE.roll_left"]);
  });

  it("detects orbit moves (arc_right, arc_left, orbit_180, orbit_360) with +Y CCW convention", () => {
    const arcRight = analyzeCameraPath(makeCircleOrbitKeyframes(4, 60, 6, 3), DEFAULT_SUBJECT);
    assertNoNaNInResult(arcRight);
    expect(arcRight.moveElementIds).toEqual(["D3.MOVE.ORBIT.arc_right"]);

    const arcLeft = analyzeCameraPath(makeCircleOrbitKeyframes(4, -60, 6, 3), DEFAULT_SUBJECT);
    assertNoNaNInResult(arcLeft);
    expect(arcLeft.moveElementIds).toEqual(["D3.MOVE.ORBIT.arc_left"]);

    const orbit180 = analyzeCameraPath(makeCircleOrbitKeyframes(4, 180, 12, 4), DEFAULT_SUBJECT);
    assertNoNaNInResult(orbit180);
    expect(orbit180.moveElementIds).toEqual(["D3.MOVE.ORBIT.orbit_180"]);

    const orbit360 = analyzeCameraPath(makeCircleOrbitKeyframes(4, 360, 24, 6), DEFAULT_SUBJECT);
    assertNoNaNInResult(orbit360);
    expect(orbit360.moveElementIds).toEqual(["D3.MOVE.ORBIT.orbit_360"]);
  });

  it("detects dolly_zoom_in/out, zoom_in/out, crash_in/out, and static locked", () => {
    const dollyZoomIn = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 6], target: [0, 1.6, 0], fovDeg: 35 },
      { timeSec: 2, position: [0, 1.6, 3], target: [0, 1.6, 0], fovDeg: 65 },
    ]);
    expect(dollyZoomIn.moveElementIds).toEqual(["D3.MOVE.ZOOM.dolly_zoom_in"]);

    const dollyZoomOut = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 3], target: [0, 1.6, 0], fovDeg: 65 },
      { timeSec: 2, position: [0, 1.6, 6], target: [0, 1.6, 0], fovDeg: 35 },
    ]);
    expect(dollyZoomOut.moveElementIds).toEqual(["D3.MOVE.ZOOM.dolly_zoom_out"]);

    const zoomIn = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 60 },
      { timeSec: 2, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 35 },
    ]);
    expect(zoomIn.moveElementIds).toEqual(["D3.MOVE.ZOOM.zoom_in"]);

    const zoomOut = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 35 },
      { timeSec: 2, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 60 },
    ]);
    expect(zoomOut.moveElementIds).toEqual(["D3.MOVE.ZOOM.zoom_out"]);

    const crashIn = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 70 },
      { timeSec: 0.4, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 25 },
    ]);
    expect(crashIn.moveElementIds).toEqual(["D3.MOVE.ZOOM.crash_in"]);
    expect(crashIn.speed).toBe("crash");

    const crashOut = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 25 },
      { timeSec: 0.4, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 70 },
    ]);
    expect(crashOut.moveElementIds).toEqual(["D3.MOVE.ZOOM.crash_out"]);
    expect(crashOut.speed).toBe("crash");

    const locked = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 2, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50 },
    ]);
    expect(locked.moveElementIds).toEqual(["D3.MOVE.STATIC.locked"]);
    expect(locked.speed).toBe("slow");
  });
});

describe("@zsx/camera shot sizes, angles, and edge-case resilience", () => {
  it("classifies shot sizes from extreme_close to extreme_long", () => {
    const makeFrame = (dist: number): CameraKeyframe[] => [
      { timeSec: 0, position: [0, 1.6, dist], target: [0, 1.6, 0], fovDeg: 50 },
    ];
    expect(analyzeCameraPath(makeFrame(0.25), DEFAULT_SUBJECT).shotSizeElementId).toBe(
      "D3.SHOT.STD.extreme_close",
    );
    expect(analyzeCameraPath(makeFrame(0.5), DEFAULT_SUBJECT).shotSizeElementId).toBe(
      "D3.SHOT.STD.close_up",
    );
    expect(analyzeCameraPath(makeFrame(1.4), DEFAULT_SUBJECT).shotSizeElementId).toBe(
      "D3.SHOT.STD.medium",
    );
    expect(analyzeCameraPath(makeFrame(2.5), DEFAULT_SUBJECT).shotSizeElementId).toBe(
      "D3.SHOT.STD.full",
    );
    expect(analyzeCameraPath(makeFrame(5.5), DEFAULT_SUBJECT).shotSizeElementId).toBe(
      "D3.SHOT.STD.long",
    );
    expect(analyzeCameraPath(makeFrame(15), DEFAULT_SUBJECT).shotSizeElementId).toBe(
      "D3.SHOT.STD.extreme_long",
    );
  });

  it("classifies vertical angles (overhead, high, eye_level, low, extreme_low) and dutch tilt", () => {
    const overhead = analyzeCameraPath(
      [{ timeSec: 0, position: [0, 6.0, 0.2], target: [0, 1.0, 0], fovDeg: 50 }],
      DEFAULT_SUBJECT,
    );
    expect(overhead.angleElementId).toBe("D3.ANGLE.VERT.overhead");

    const high = analyzeCameraPath(
      [{ timeSec: 0, position: [0, 3.0, 3.0], target: [0, 1.6, 0], fovDeg: 50 }],
      DEFAULT_SUBJECT,
    );
    expect(high.angleElementId).toBe("D3.ANGLE.VERT.high");
    expect(high.angleElementIds).toEqual(["D3.ANGLE.VERT.high"]);

    const eyeLevel = analyzeCameraPath(
      [{ timeSec: 0, position: [0, 1.6, 3.0], target: [0, 1.6, 0], fovDeg: 50 }],
      DEFAULT_SUBJECT,
    );
    expect(eyeLevel.angleElementId).toBe("D3.ANGLE.VERT.eye_level");
    expect(eyeLevel.angleElementIds).toEqual(["D3.ANGLE.VERT.eye_level"]);

    const low = analyzeCameraPath(
      [{ timeSec: 0, position: [0, 0.5, 3.0], target: [0, 1.6, 0], fovDeg: 50 }],
      DEFAULT_SUBJECT,
    );
    expect(low.angleElementId).toBe("D3.ANGLE.VERT.low");

    const extremeLow = analyzeCameraPath(
      [{ timeSec: 0, position: [0, -1.0, 2.0], target: [0, 1.6, 0], fovDeg: 50 }],
      DEFAULT_SUBJECT,
    );
    expect(extremeLow.angleElementId).toBe("D3.ANGLE.VERT.extreme_low");

    const dutch = analyzeCameraPath(
      [{ timeSec: 0, position: [0, 1.6, 3.0], target: [0, 1.6, 0], fovDeg: 50, rollDeg: 18 }],
      DEFAULT_SUBJECT,
    );
    expect(dutch.angleElementId).toBe("D3.ANGLE.TILT.dutch");
    expect(dutch.angleElementIds).toEqual(["D3.ANGLE.TILT.dutch", "D3.ANGLE.VERT.eye_level"]);

    const highDutch = analyzeCameraPath(
      [
        { timeSec: 0, position: [0, 3.0, 3.0], target: [0, 1.6, 0], fovDeg: 50, rollDeg: 0 },
        { timeSec: 2, position: [0, 3.0, 2.5], target: [0, 1.6, 0], fovDeg: 50, rollDeg: -15 },
      ],
      DEFAULT_SUBJECT,
    );
    expect(highDutch.angleElementId).toBe("D3.ANGLE.VERT.high");
    expect(highDutch.angleElementIds).toEqual(["D3.ANGLE.VERT.high", "D3.ANGLE.TILT.dutch"]);
  });

  it("guards against empty array, single frame, zero duration, NaN coordinates, and overlapping points", () => {
    const emptyRes = analyzeCameraPath([]);
    assertNoNaNInResult(emptyRes);
    expect(emptyRes.moveElementIds).toEqual(["D3.MOVE.STATIC.locked"]);
    expect(emptyRes.speed).toBe("slow");

    const singleRes = analyzeCameraPath(
      [{ timeSec: 0, position: [0, 1.6, 2.5], target: [0, 1.6, 0], fovDeg: 50 }],
      DEFAULT_SUBJECT,
    );
    assertNoNaNInResult(singleRes);
    expect(singleRes.moveElementIds).toEqual(["D3.MOVE.STATIC.locked"]);
    expect(singleRes.speed).toBe("slow");
    expect(singleRes.shotSizeElementId).toBe("D3.SHOT.STD.full");

    const zeroDtRes = analyzeCameraPath([
      { timeSec: 1, position: [0, 1.6, 4], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 1, position: [0, 1.6, 2], target: [0, 1.6, 0], fovDeg: 50 },
    ]);
    assertNoNaNInResult(zeroDtRes);
    expect(zeroDtRes.moveElementIds).toEqual(["D3.MOVE.STATIC.locked"]);

    const nanRes = analyzeCameraPath([
      {
        timeSec: Number.NaN,
        position: [Number.NaN, Number.POSITIVE_INFINITY, 0],
        target: [0, Number.NaN, 0],
        fovDeg: Number.NaN,
        rollDeg: Number.NaN,
      },
      {
        timeSec: 2,
        position: [0, 0, 0],
        target: [0, 0, 0],
        fovDeg: 0,
      },
    ]);
    assertNoNaNInResult(nanRes);
  });
});

describe("@zsx/camera manifest & LexiconRegistry compiler integration", () => {
  it("contains all 42 whitelisted D3 IDs and maps real elements from sample-lexicon.json", () => {
    expect(REGISTERED_CAMERA_D3_IDS.size).toBe(42);

    const sampleBundle = JSON.parse(
      readFileSync(SAMPLE_LEXICON_PATH, "utf8"),
    ) as LexiconBundleInput;
    const sampleRegistry = createLexiconRegistry(sampleBundle);
    const compiler = createCameraGeometryCompiler(sampleRegistry);

    const pushAnalysis = compiler.analyzePath(
      [
        { timeSec: 0, position: [0, 1.6, 0.5], target: [0, 1.6, 0], fovDeg: 50 },
        { timeSec: 2, position: [0, 1.6, 0.4], target: [0, 1.6, 0], fovDeg: 50 },
      ],
      DEFAULT_SUBJECT,
    );
    expect(pushAnalysis.moveElementIds).toEqual(["D3.MOVE.DOLLY.push_in"]);
    expect(pushAnalysis.shotSizeElementId).toBe("D3.SHOT.STD.close_up");

    const mapped = compiler.mapToElements(pushAnalysis);
    expect(mapped.map((el) => el.id)).toEqual([
      "D3.MOVE.DOLLY.push_in",
      "D3.SHOT.STD.close_up",
    ]);

    // Verify full 42-ID mock registry deduplication and whitelist enforcement
    const fullRegistry = createLexiconRegistry({
      elements: [...REGISTERED_CAMERA_D3_IDS].map(makeMockElement),
      specs: [],
      recipes: [],
      models: [],
    });
    const fullCompiler = createCameraGeometryCompiler();
    const mappedWithInjectedBogus = fullCompiler.mapToElements(
      {
        moveElementIds: ["D3.MOVE.DOLLY.push_in", "D3.MOVE.FAKE.invented", "D3.MOVE.DOLLY.push_in"],
        shotSizeElementId: "D3.SHOT.STD.full",
        angleElementId: "D3.ANGLE.TILT.dutch",
        angleElementIds: ["D3.ANGLE.TILT.dutch", "D3.ANGLE.VERT.eye_level"],
        speed: "slow",
      },
      fullRegistry,
    );
    expect(mappedWithInjectedBogus.map((el) => el.id)).toEqual([
      "D3.MOVE.DOLLY.push_in",
      "D3.SHOT.STD.full",
      "D3.ANGLE.TILT.dutch",
      "D3.ANGLE.VERT.eye_level",
    ]);
  });

  it("builds normalized ControlPackManifest with GCD aspect ratio and sorted keyframes", () => {
    const manifest = buildControlPackManifest(
      [
        { timeSec: 2, position: [0, 1.6, 3], target: [0, 1.6, 0], fovDeg: 50 },
        { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50 },
        { timeSec: 1, position: [0, 1.6, 4], target: [0, 1.6, 0], fovDeg: 50 },
      ],
      {
        includeFirstFrame: true,
        includeLastFrame: false,
        includeOpenPose: true,
        includeDepthMap: true,
        width: 1920,
        height: 1080,
      },
    );

    expect(manifest.width).toBe(1920);
    expect(manifest.height).toBe(1080);
    expect(manifest.aspectRatio).toBe("16:9");
    expect(manifest.durationSec).toBe(2);
    expect(manifest.keyframeCount).toBe(3);
    expect(manifest.sampleRateFps).toBe(1);
    expect(manifest.firstFrame?.timeSec).toBe(0);
    expect(manifest.lastFrame).toBeUndefined();
    expect(manifest.channels).toEqual({
      firstFrame: true,
      lastFrame: false,
      openPose: true,
      depthMap: true,
    });
  });

  it("detects round-trip closed excursions instead of misclassifying as STATIC.locked and avoids collinear Y double-counting", () => {
    // Round-trip dolly push-in & return to origin
    const roundTrip = analyzeCameraPath([
      { timeSec: 0, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 1.5, position: [0, 1.6, 2], target: [0, 1.6, 0], fovDeg: 50 },
      { timeSec: 3, position: [0, 1.6, 5], target: [0, 1.6, 0], fovDeg: 50 },
    ]);
    expect(roundTrip.moveElementIds).toContain("D3.MOVE.DOLLY.push_in");
    expect(roundTrip.moveElementIds).not.toContain("D3.MOVE.STATIC.locked");

    // Straight top-down descent along -Y should classify purely as push_in without duplicate crane_down
    const topDownPush = analyzeCameraPath([
      { timeSec: 0, position: [0, 6, 0], target: [0, 0, 0], fovDeg: 50 },
      { timeSec: 2, position: [0, 3, 0], target: [0, 0, 0], fovDeg: 50 },
    ]);
    expect(topDownPush.moveElementIds).toEqual(["D3.MOVE.DOLLY.push_in"]);
  });
});

describe("@zsx/camera G1 spatial projection, aspect ratio framing, roll & timeSec sampling", () => {
  it("frames the exact same actor at [1.4, 0, 0] (chest [1.4, ~1.0, 0]) as in-frame in 16:9 and offscreen in 9:16", () => {
    const cam: CameraKeyframe = {
      timeSec: 0,
      position: [0, 1, 4],
      target: [0, 1, 0],
      fovDeg: 45,
      rollDeg: 0,
    };
    const actor = {
      actorId: "actor-edge",
      characterPackId: "pack-edge",
      position: [1.4, 0, 0] as [number, number, number],
      rotationYDeg: 0,
      bodyParams: { ageStage: "adult" as const, heightMeters: 1.4 },
    };

    const proj16x9 = projectShotSpatialDirectives({
      stageBlocking: [actor],
      cameraPath: { keyframes: [cam] },
      aspectRatio: "16:9",
    });
    expect(proj16x9.directives).toHaveLength(1);
    expect(proj16x9.directives[0]?.screenZone).toBe("right");
    expect(proj16x9.actorProjections[0]?.visibleBodyParts).toContain("chest");

    const proj9x16 = projectShotSpatialDirectives({
      stageBlocking: [actor],
      cameraPath: { keyframes: [cam] },
      aspectRatio: "9:16",
    });
    expect(proj9x16.directives).toHaveLength(1);
    expect(proj9x16.directives[0]?.screenZone).toBe("offscreen");
    expect(proj9x16.actorProjections[0]?.visibleBodyParts).toHaveLength(0);
    // Unclamped normalized coordinate U exceeds 1.0 in 9:16
    expect(proj9x16.actorProjections[0]?.u).toBeGreaterThan(1.0);
  });

  it("samples first and last camera keyframes strictly by ascending timeSec even when input is unsorted [3, 0]", () => {
    const kf0: CameraKeyframe = {
      timeSec: 0,
      position: [0, 1.4, 4.2],
      target: [0, 1.35, 0],
      fovDeg: 45,
      rollDeg: 0,
    };
    const kf3: CameraKeyframe = {
      timeSec: 3,
      position: [0, 1.4, 1.8],
      target: [0, 1.35, 0],
      fovDeg: 45,
      rollDeg: 0,
    };

    const sortedSample = sampleCameraStartEnd({ keyframes: [kf0, kf3] });
    const unsortedSample = sampleCameraStartEnd({ keyframes: [kf3, kf0] });
    expect(unsortedSample.first).toEqual(sortedSample.first);
    expect(unsortedSample.last).toEqual(sortedSample.last);
    expect(unsortedSample.first.timeSec).toBe(0);
    expect(unsortedSample.last.timeSec).toBe(3);

    const blocking = [
      {
        actorId: "actor-a",
        position: [-0.9, 0, 0] as [number, number, number],
        rotationYDeg: 45,
      },
    ];
    const fromSorted = projectShotSpatialDirectives({
      stageBlocking: blocking,
      cameraPath: { keyframes: [kf0, kf3] },
      aspectRatio: "16:9",
      sampleAt: "first",
    });
    const fromUnsorted = projectShotSpatialDirectives({
      stageBlocking: blocking,
      cameraPath: { keyframes: [kf3, kf0] },
      aspectRatio: "16:9",
      sampleAt: "first",
    });
    expect(fromUnsorted.sampledCamera).toEqual(fromSorted.sampledCamera);
    expect(fromUnsorted.directives).toEqual(fromSorted.directives);
  });

  it("handles vertical out-of-frame, near-clip, rollDeg inversion, multi-part visibility, adaptive ratio, and default camera fallback", () => {
    const cam: CameraKeyframe = {
      timeSec: 0,
      position: [0, 1.2, 4],
      target: [0, 1.2, 0],
      fovDeg: 45,
      rollDeg: 0,
    };

    // Vertical out-of-frame (actor far above frustum)
    const highActor = projectActorSpatialDirective(
      { actorId: "actor-high", position: [0, 6, 0], rotationYDeg: 0 },
      cam,
      16 / 9,
    );
    expect(highActor.directive.screenZone).toBe("offscreen");
    expect(highActor.v).toBeLessThan(0);

    // Behind near-clip plane (actor behind camera at z = 5 while camera at z = 4 looks toward -Z)
    const behindCam = projectActorSpatialDirective(
      { actorId: "actor-behind", position: [0, 0, 5], rotationYDeg: 0 },
      cam,
      16 / 9,
    );
    expect(behindCam.directive.screenZone).toBe("offscreen");
    expect(behindCam.depthMeters).toBeLessThan(0);

    // Close-up where feet are below bottom edge but chest/head are visible -> still in frame
    const closeUpCam: CameraKeyframe = {
      timeSec: 0,
      position: [0, 1.5, 1.2],
      target: [0, 1.5, 0],
      fovDeg: 40,
      rollDeg: 0,
    };
    const closeUpActor = projectActorSpatialDirective(
      { actorId: "actor-cu", position: [0, 0, 0], rotationYDeg: 0 },
      closeUpCam,
      16 / 9,
    );
    expect(closeUpActor.directive.screenZone).toBe("center");
    expect(closeUpActor.visibleBodyParts).toContain("head");
    expect(closeUpActor.visibleBodyParts).not.toContain("feet");

    // 180-degree camera roll flips screen left/right & profile heading
    const rolledCam: CameraKeyframe = { ...cam, rollDeg: 180 };
    const normalRight = projectActorSpatialDirective(
      { actorId: "actor-r", position: [1.0, 0, 0], rotationYDeg: 90 },
      cam,
      16 / 9,
    );
    const rolledRight = projectActorSpatialDirective(
      { actorId: "actor-r", position: [1.0, 0, 0], rotationYDeg: 90 },
      rolledCam,
      16 / 9,
    );
    expect(normalRight.directive.screenZone).toBe("right");
    expect(normalRight.directive.bodyHeading).toBe("profile_right");
    expect(rolledRight.directive.screenZone).toBe("left");
    expect(rolledRight.directive.bodyHeading).toBe("profile_left");

    // Verify all 8 bodyHeading octants and that gazeIntent is NEVER inferred from bodyHeading
    const headingCases: ReadonlyArray<readonly [number, string]> = [
      [0, "facing_camera"],
      [45, "three_quarter_right"],
      [90, "profile_right"],
      [135, "back_three_quarter_right"],
      [180, "back_to_camera"],
      [-135, "back_three_quarter_left"],
      [-90, "profile_left"],
      [-45, "three_quarter_left"],
    ];
    for (const [rotY, expectedHeading] of headingCases) {
      const res = projectActorSpatialDirective(
        { actorId: `a-${rotY}`, position: [0, 0, 0], rotationYDeg: rotY },
        cam,
        16 / 9,
      );
      expect(res.directive.bodyHeading).toBe(expectedHeading);
      expect(res.directive.gazeIntent).toBeUndefined();
    }

    // Adaptive aspect ratio requires concrete mediaDimensions
    expect(parseAspectRatio("adaptive")).toBeNull();
    expect(parseAspectRatio("adaptive", { width: 720, height: 1280 })).toBeCloseTo(9 / 16, 4);
    const adaptiveUnresolved = projectShotSpatialDirectives({
      stageBlocking: [{ actorId: "a1", position: [0, 0, 0], rotationYDeg: 0 }],
      aspectRatio: "adaptive",
    });
    expect(adaptiveUnresolved.directives).toEqual([]);
    expect(adaptiveUnresolved.skippedReason).toBe("adaptive_aspect_unresolved");

    // Blocking without cameraPath uses shared DEFAULT_STAGE_CAMERA_PATH_KEYFRAMES; no blocking skips
    const defaultFallback = projectShotSpatialDirectives({
      stageBlocking: [{ actorId: "a1", position: [-1.2, 0, 0], rotationYDeg: 45 }],
      aspectRatio: "16:9",
    });
    expect(defaultFallback.usedDefaultCameraPath).toBe(true);
    expect(defaultFallback.sampledCamera).toEqual(DEFAULT_STAGE_CAMERA_PATH_KEYFRAMES[0]);
    expect(defaultFallback.directives[0]?.screenZone).toBe("left");

    const noBlocking = projectShotSpatialDirectives({
      stageBlocking: [],
      aspectRatio: "16:9",
    });
    expect(noBlocking.directives).toEqual([]);
    expect(noBlocking.skippedReason).toBe("no_blocking");

    // Verify unclamped projectPointToScreen preserves exact coordinates
    const offPt = projectPointToScreen([5, 1.2, 0], cam, 1280, 720);
    expect(offPt.visible).toBe(false);
    expect(offPt.u).toBeGreaterThan(1);
  });
});
