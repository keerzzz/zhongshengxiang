import type {
  CameraPath,
  SpatialBodyHeading,
  SpatialDepthLayer,
  SpatialGazeIntent,
  SpatialScreenZone,
  SpatialSubjectDirective,
  StageBlockingActor,
} from "@zsx/spec";
import {
  clamp,
  computeCameraBasis,
  degToRad,
  dot3,
  interpolateCameraPath,
  length3,
  normalize3,
  radToDeg,
  sanitizeFinite,
  sanitizeKeyframe,
  sanitizeVec3,
  sortKeyframes,
  sub3,
} from "./math.js";
import type { CameraKeyframe, CameraPathInterpolation, Vec3 } from "./types.js";

/** Minimum positive forward distance (meters) in front of the camera before near-plane clipping. */
export const NEAR_CLIP_METERS = 0.05;

/**
 * Shared default stage camera path (push-in) used as the single source of truth
 * when a shot has explicit `stageBlocking` without a persisted `cameraPath`, and
 * as the initial preset (`CAMERA_PATH_PRESETS[0]`) in `@zsx/stage3d`.
 */
export const DEFAULT_STAGE_CAMERA_PATH_KEYFRAMES: readonly CameraKeyframe[] = [
  { timeSec: 0, position: [0, 1.42, 4.2], target: [0, 1.35, 0], fovDeg: 45, rollDeg: 0 },
  { timeSec: 3, position: [0, 1.4, 1.8], target: [0, 1.35, 0], fovDeg: 45, rollDeg: 0 },
];

/** Result of projecting a 3D world point onto a 2D camera viewport. */
export interface ProjectedPoint {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
  readonly visible: boolean;
  /** Unclamped normalized device coordinate X (`-1` left edge, `+1` right edge). */
  readonly ndcX: number;
  /** Unclamped normalized device coordinate Y (`-1` bottom edge, `+1` top edge). */
  readonly ndcY: number;
  /** Unclamped screen coordinate U (`0` left edge, `1` right edge). */
  readonly u: number;
  /** Unclamped screen coordinate V (`0` top edge, `1` bottom edge). */
  readonly v: number;
}

/** Screen-space line segment after near-plane clipping. */
export interface ProjectedSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface EffectiveCameraPathResolution {
  readonly keyframes: CameraKeyframe[];
  readonly isDefault: boolean;
  readonly interpolation: CameraPathInterpolation;
  readonly closed: boolean;
}

export interface SampledCameraStartEnd {
  readonly first: CameraKeyframe;
  readonly last: CameraKeyframe;
  readonly isDefault: boolean;
  readonly keyframes: CameraKeyframe[];
}

export type ActorVisibleBodyPart = "head" | "chest" | "hip" | "feet";

export interface ProjectedActorSpatialResult {
  readonly actorId: string;
  readonly characterPackId?: string | undefined;
  readonly directive: SpatialSubjectDirective;
  readonly u: number;
  readonly v: number;
  readonly depthMeters: number;
  readonly headingAngleDeg: number;
  readonly visibleBodyParts: readonly ActorVisibleBodyPart[];
}

export interface ProjectShotSpatialInput {
  readonly stageBlocking?: readonly StageBlockingActor[] | undefined;
  readonly cameraPath?: Pick<CameraPath, "keyframes" | "interpolation" | "closed"> | undefined;
  /** Effective aspect ratio resolved AFTER recipe expansion (e.g. `"16:9"`, `"9:16"`, `"adaptive"`). */
  readonly aspectRatio?: string | undefined;
  /** Actual media dimensions used only when `aspectRatio === "adaptive"`. */
  readonly mediaDimensions?: { readonly width: number; readonly height: number } | undefined;
  /** Which camera frame to sample (`"first"` default, `"last"`, or explicit `timeSec`). */
  readonly sampleAt?: "first" | "last" | { readonly timeSec: number } | undefined;
  /** Optional explicit per-actor gaze intents (never inferred from body heading). */
  readonly explicitGazeIntentByActorId?: Readonly<Record<string, SpatialGazeIntent>> | undefined;
}

export interface ShotSpatialProjectionResult {
  readonly directives: SpatialSubjectDirective[];
  readonly actorProjections: ProjectedActorSpatialResult[];
  readonly sampledCamera: CameraKeyframe;
  readonly usedDefaultCameraPath: boolean;
  readonly aspectRatioResolved: number | null;
  readonly skippedReason?: "no_blocking" | "adaptive_aspect_unresolved" | undefined;
}

/** Rolled axes shared by the pure projection and its viewport renderers. */
export function computeRolledCameraAxes(
  camera: Pick<CameraKeyframe, "position" | "target" | "rollDeg">,
): {
  readonly camPos: Vec3;
  readonly forward: Vec3;
  readonly rightRolled: Vec3;
  readonly upRolled: Vec3;
} {
  const camPos = sanitizeVec3(camera.position, [0, 1.4, 4]);
  const camTarget = sanitizeVec3(camera.target, [0, 1.2, 0]);
  const basis = computeCameraBasis(camPos, camTarget);

  const rollRad = degToRad(sanitizeFinite(camera.rollDeg ?? 0, 0));
  const cosR = Math.cos(rollRad);
  const sinR = Math.sin(rollRad);

  const rightRolled: Vec3 = [
    basis.right[0] * cosR - basis.up[0] * sinR,
    basis.right[1] * cosR - basis.up[1] * sinR,
    basis.right[2] * cosR - basis.up[2] * sinR,
  ];
  const upRolled: Vec3 = [
    basis.up[0] * cosR + basis.right[0] * sinR,
    basis.up[1] * cosR + basis.right[1] * sinR,
    basis.up[2] * cosR + basis.right[2] * sinR,
  ];

  return { camPos, forward: basis.forward, rightRolled, upRolled };
}

// Saturate overflowing coordinates on their original side of the viewport.
function finiteScreenCoordinate(value: number): number {
  return sanitizeFinite(value, Math.sign(value) * Number.MAX_VALUE);
}

/**
 * Projects a 3D world-space point into 2D pixel and normalized screen coordinates using
 * Y-up right-handed pinhole perspective projection with full `rollDeg` and near-plane checks.
 * Coordinates are never pre-clamped into the viewport.
 */
export function projectPointToScreen(
  point: Vec3,
  camera: CameraKeyframe,
  width: number,
  height: number,
): ProjectedPoint {
  const w = Math.max(1, sanitizeFinite(width, 1280));
  const h = Math.max(1, sanitizeFinite(height, 720));
  const safePoint = sanitizeVec3(point);
  const { camPos, forward, rightRolled, upRolled } = computeRolledCameraAxes(camera);

  const rel = sub3(safePoint, camPos);
  const depth = dot3(rel, forward);
  const camX = dot3(rel, rightRolled);
  const camY = dot3(rel, upRolled);

  const safeDepth = Math.max(sanitizeFinite(depth, 0), NEAR_CLIP_METERS);
  const aspect = w / h;
  const halfFovRad = degToRad(clamp(sanitizeFinite(camera.fovDeg, 50), 1, 179)) * 0.5;
  const tanHalfFov = Math.max(1e-4, Math.tan(halfFovRad));

  const rawX = camX / (safeDepth * tanHalfFov * aspect);
  const rawY = camY / (safeDepth * tanHalfFov);
  const ndcX = finiteScreenCoordinate(rawX);
  const ndcY = finiteScreenCoordinate(rawY);
  const u = ndcX * 0.5 + 0.5;
  const v = 0.5 - ndcY * 0.5;
  const x = Number(finiteScreenCoordinate(u * w).toFixed(2));
  const y = Number(finiteScreenCoordinate(v * h).toFixed(2));
  const safeDepthOut = Number(sanitizeFinite(depth, 0).toFixed(4));
  const visible =
    rel.every(Number.isFinite) &&
    Number.isFinite(depth) &&
    depth > NEAR_CLIP_METERS &&
    Math.abs(rawX) <= 1 &&
    Math.abs(rawY) <= 1;

  return {
    x,
    y,
    depth: safeDepthOut,
    visible,
    ndcX: Number(ndcX.toFixed(6)),
    ndcY: Number(ndcY.toFixed(6)),
    u: Number(u.toFixed(6)),
    v: Number(v.toFixed(6)),
  };
}

/**
 * Clips a 3D world-space line segment against the camera near plane (`NEAR_CLIP_METERS`)
 * before projecting both endpoints to 2D screen coordinates.
 */
export function projectSegmentToScreen(
  pointA: Vec3,
  pointB: Vec3,
  camera: CameraKeyframe,
  width: number,
  height: number,
): ProjectedSegment | null {
  const safeA = sanitizeVec3(pointA);
  const safeB = sanitizeVec3(pointB);
  const camPos = sanitizeVec3(camera.position, [0, 1.4, 4]);
  const camTarget = sanitizeVec3(camera.target, [0, 1.2, 0]);
  const basis = computeCameraBasis(camPos, camTarget);

  const dA = dot3(sub3(safeA, camPos), basis.forward);
  const dB = dot3(sub3(safeB, camPos), basis.forward);

  if (dA <= NEAR_CLIP_METERS && dB <= NEAR_CLIP_METERS) {
    return null;
  }

  let clippedA = safeA;
  let clippedB = safeB;
  if (dA < NEAR_CLIP_METERS) {
    const t = clamp((NEAR_CLIP_METERS - dA) / (dB - dA), 0, 1);
    clippedA = [
      safeA[0] + (safeB[0] - safeA[0]) * t,
      safeA[1] + (safeB[1] - safeA[1]) * t,
      safeA[2] + (safeB[2] - safeA[2]) * t,
    ];
  } else if (dB < NEAR_CLIP_METERS) {
    const t = clamp((NEAR_CLIP_METERS - dA) / (dB - dA), 0, 1);
    clippedB = [
      safeA[0] + (safeB[0] - safeA[0]) * t,
      safeA[1] + (safeB[1] - safeA[1]) * t,
      safeA[2] + (safeB[2] - safeA[2]) * t,
    ];
  }

  const pA = projectPointToScreen(clippedA, camera, width, height);
  const pB = projectPointToScreen(clippedB, camera, width, height);
  return { x1: pA.x, y1: pA.y, x2: pB.x, y2: pB.y };
}

/**
 * Parses an effective aspect ratio string (e.g. `"16:9"`, `"9:16"`, `"21:9"`, `"adaptive"`)
 * into a positive `width / height` ratio. For `"adaptive"`, requires explicit positive
 * `mediaDimensions`; returns `null` if framing cannot be deterministically resolved.
 */
export function parseAspectRatio(
  aspectRatio: string | undefined,
  mediaDimensions?: { readonly width: number; readonly height: number } | undefined,
): number | null {
  if (aspectRatio === undefined || aspectRatio.trim().length === 0) {
    return 16 / 9;
  }
  const trimmed = aspectRatio.trim().toLowerCase();
  if (trimmed === "adaptive") {
    if (
      mediaDimensions &&
      Number.isFinite(mediaDimensions.width) &&
      Number.isFinite(mediaDimensions.height) &&
      mediaDimensions.width > 0 &&
      mediaDimensions.height > 0
    ) {
      const ratio = mediaDimensions.width / mediaDimensions.height;
      return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
    }
    return null;
  }
  const match = /^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return null;
  }
  // Reject ratios whose division overflows to Infinity (e.g. huge width with tiny height).
  const ratio = w / h;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

/**
 * Resolves the effective camera path for a shot, sorting keyframes by ascending `timeSec`
 * and falling back to `DEFAULT_STAGE_CAMERA_PATH_KEYFRAMES` when no path is persisted.
 */
export function resolveEffectiveCameraPath(
  cameraPath?: Pick<CameraPath, "keyframes" | "interpolation" | "closed"> | undefined,
): EffectiveCameraPathResolution {
  if (cameraPath?.keyframes && cameraPath.keyframes.length > 0) {
    const normalized: CameraKeyframe[] = cameraPath.keyframes.map((kf) => ({
      timeSec: kf.timeSec,
      position: [kf.position[0], kf.position[1], kf.position[2]],
      target: [kf.target[0], kf.target[1], kf.target[2]],
      fovDeg: kf.fovDeg,
      ...(kf.rollDeg !== undefined ? { rollDeg: kf.rollDeg } : {}),
    }));
    return {
      keyframes: sortKeyframes(normalized),
      isDefault: false,
      interpolation: cameraPath.interpolation ?? "linear",
      closed: cameraPath.closed ?? false,
    };
  }
  return {
    keyframes: DEFAULT_STAGE_CAMERA_PATH_KEYFRAMES.map(sanitizeKeyframe),
    isDefault: true,
    interpolation: "linear",
    closed: false,
  };
}

/**
 * Samples the canonical first and last camera keyframes strictly by ascending `timeSec`
 * (matching `sortKeyframes` / `interpolateCameraPath`). Unsorted `[3, 0]` always resolves
 * `first` at `0s` and `last` at `3s`.
 */
export function sampleCameraStartEnd(
  cameraPath?: Pick<CameraPath, "keyframes" | "interpolation" | "closed"> | undefined,
): SampledCameraStartEnd {
  const resolved = resolveEffectiveCameraPath(cameraPath);
  const first = resolved.keyframes[0]!;
  const last = resolved.keyframes[resolved.keyframes.length - 1]!;
  return {
    first,
    last,
    isDefault: resolved.isDefault,
    keyframes: resolved.keyframes,
  };
}

function classifyBodyHeading(angleDeg: number): SpatialBodyHeading {
  const abs = Math.abs(angleDeg);
  if (abs <= 22.5) {
    return "facing_camera";
  }
  if (abs > 157.5) {
    return "back_to_camera";
  }
  if (angleDeg > 0) {
    if (angleDeg <= 67.5) return "three_quarter_right";
    if (angleDeg <= 112.5) return "profile_right";
    return "back_three_quarter_right";
  }
  if (angleDeg >= -67.5) return "three_quarter_left";
  if (angleDeg >= -112.5) return "profile_left";
  return "back_three_quarter_left";
}

function classifyBaseDepthLayer(depthMeters: number): SpatialDepthLayer {
  if (depthMeters < 2.4) {
    return "foreground";
  }
  if (depthMeters <= 5.0) {
    return "midground";
  }
  return "background";
}

/**
 * Projects a single `StageBlockingActor` against a sampled camera pose and numeric aspect ratio.
 * Evaluates head, chest, hip, and feet sample points for horizontal, vertical, and near-clip
 * visibility, and computes body heading relative to the camera using the Y-up / +Z forward
 * actor convention (`[sin(rotY), 0, cos(rotY)]`). Never infers `gazeIntent` from body heading.
 */
export function projectActorSpatialDirective(
  actor: StageBlockingActor,
  camera: CameraKeyframe,
  aspectRatio: number,
  explicitGazeIntent?: SpatialGazeIntent | undefined,
): ProjectedActorSpatialResult {
  const safeAspect = Math.max(0.05, sanitizeFinite(aspectRatio, 16 / 9));
  const virtualHeight = 1000;
  const virtualWidth = safeAspect * virtualHeight;

  const pos = sanitizeVec3(actor.position);
  const heightMeters = clamp(sanitizeFinite(actor.bodyParams?.heightMeters ?? 1.7, 1.7), 0.4, 2.6);

  const samplePoints: ReadonlyArray<{ readonly part: ActorVisibleBodyPart; readonly point: Vec3 }> =
    [
      { part: "head", point: [pos[0], pos[1] + heightMeters * 0.9, pos[2]] },
      { part: "chest", point: [pos[0], pos[1] + heightMeters * 0.72, pos[2]] },
      { part: "hip", point: [pos[0], pos[1] + heightMeters * 0.5, pos[2]] },
      { part: "feet", point: [pos[0], pos[1], pos[2]] },
    ];

  const projectedByPart = new Map<ActorVisibleBodyPart, ProjectedPoint>();
  const visibleBodyParts: ActorVisibleBodyPart[] = [];
  for (const sample of samplePoints) {
    const proj = projectPointToScreen(sample.point, camera, virtualWidth, virtualHeight);
    projectedByPart.set(sample.part, proj);
    if (proj.visible) {
      visibleBodyParts.push(sample.part);
    }
  }

  const refProj =
    (visibleBodyParts.includes("chest") ? projectedByPart.get("chest") : undefined) ??
    (visibleBodyParts.includes("head") ? projectedByPart.get("head") : undefined) ??
    (visibleBodyParts.includes("hip") ? projectedByPart.get("hip") : undefined) ??
    (visibleBodyParts.includes("feet") ? projectedByPart.get("feet") : undefined) ??
    projectedByPart.get("chest")!;

  const isInFrame = visibleBodyParts.length > 0;
  let screenZone: SpatialScreenZone;
  if (!isInFrame) {
    screenZone = "offscreen";
  } else if (refProj.u < 1 / 3) {
    screenZone = "left";
  } else if (refProj.u > 2 / 3) {
    screenZone = "right";
  } else {
    screenZone = "center";
  }

  const { camPos, forward, rightRolled } = computeRolledCameraAxes(camera);
  const chestPos: Vec3 = [pos[0], pos[1] + heightMeters * 0.72, pos[2]];
  const rotRad = degToRad(sanitizeFinite(actor.rotationYDeg, 0));
  // Matches `@zsx/stage3d` `rotateLocalToWorld([0, 0, 1], origin, rotationYDeg)`
  const actorForward: Vec3 = [Math.sin(rotRad), 0, Math.cos(rotRad)];

  const toCamHorizRaw: Vec3 = [camPos[0] - chestPos[0], 0, camPos[2] - chestPos[2]];
  const toCamHoriz =
    length3(toCamHorizRaw) > 1e-5
      ? normalize3(toCamHorizRaw, [0, 0, 1])
      : normalize3([-forward[0], 0, -forward[2]], [0, 0, 1]);

  const facingDot = dot3(actorForward, toCamHoriz);
  const rightDot = dot3(actorForward, rightRolled);
  const headingAngleDeg = Number(radToDeg(Math.atan2(rightDot, facingDot)).toFixed(2));
  const bodyHeading = classifyBodyHeading(headingAngleDeg);
  const depthLayer = classifyBaseDepthLayer(refProj.depth);

  const directive: SpatialSubjectDirective = {
    actorId: actor.actorId,
    ...(actor.characterPackId !== undefined ? { characterPackId: actor.characterPackId } : {}),
    screenZone,
    depthLayer,
    bodyHeading,
    ...(explicitGazeIntent !== undefined ? { gazeIntent: explicitGazeIntent } : {}),
  };

  return {
    actorId: actor.actorId,
    ...(actor.characterPackId !== undefined ? { characterPackId: actor.characterPackId } : {}),
    directive,
    u: refProj.u,
    v: refProj.v,
    depthMeters: refProj.depth,
    headingAngleDeg,
    visibleBodyParts,
  };
}

/**
 * Projects all actors in `stageBlocking` against the shot's effective camera path (sorted by
 * ascending `timeSec`, falling back to `DEFAULT_STAGE_CAMERA_PATH_KEYFRAMES` when `stageBlocking`
 * is present without a saved `cameraPath`) and the already-resolved effective aspect ratio.
 *
 * Returns empty directives when `stageBlocking` is empty (so unblocked legacy shots remain untouched)
 * or when `aspectRatio === "adaptive"` without concrete `mediaDimensions`.
 */
export function projectShotSpatialDirectives(
  input: ProjectShotSpatialInput,
): ShotSpatialProjectionResult {
  const effectivePath = resolveEffectiveCameraPath(input.cameraPath);
  const sampleAt = input.sampleAt ?? "first";

  let sampledCamera: CameraKeyframe;
  if (sampleAt === "first") {
    sampledCamera = effectivePath.keyframes[0]!;
  } else if (sampleAt === "last") {
    sampledCamera = effectivePath.keyframes[effectivePath.keyframes.length - 1]!;
  } else {
    sampledCamera = interpolateCameraPath(effectivePath.keyframes, sampleAt.timeSec, {
      interpolation: effectivePath.interpolation,
      closed: effectivePath.closed,
    });
  }

  const blocking = input.stageBlocking ?? [];
  if (blocking.length === 0) {
    return {
      directives: [],
      actorProjections: [],
      sampledCamera,
      usedDefaultCameraPath: effectivePath.isDefault,
      aspectRatioResolved: parseAspectRatio(input.aspectRatio, input.mediaDimensions),
      skippedReason: "no_blocking",
    };
  }

  const resolvedAspect = parseAspectRatio(input.aspectRatio, input.mediaDimensions);
  if (resolvedAspect === null) {
    return {
      directives: [],
      actorProjections: [],
      sampledCamera,
      usedDefaultCameraPath: effectivePath.isDefault,
      aspectRatioResolved: null,
      skippedReason: "adaptive_aspect_unresolved",
    };
  }

  const rawProjections = blocking.map((actor) =>
    projectActorSpatialDirective(
      actor,
      sampledCamera,
      resolvedAspect,
      input.explicitGazeIntentByActorId?.[actor.actorId],
    ),
  );

  // Refine depthLayer for multi-actor in-frame staging when actors have clear depth separation (>= 0.6m)
  // yet all land in the same absolute band (e.g. both midground).
  const inFrame = rawProjections.filter((p) => p.directive.screenZone !== "offscreen");
  let actorProjections = rawProjections;
  if (inFrame.length >= 2) {
    const uniqueBands = new Set(inFrame.map((p) => p.directive.depthLayer));
    const minDepth = Math.min(...inFrame.map((p) => p.depthMeters));
    const maxDepth = Math.max(...inFrame.map((p) => p.depthMeters));
    const span = maxDepth - minDepth;
    if (uniqueBands.size === 1 && span >= 0.6) {
      actorProjections = rawProjections.map((proj) => {
        if (proj.directive.screenZone === "offscreen") {
          return proj;
        }
        let nextLayer = proj.directive.depthLayer;
        if (proj.depthMeters <= minDepth + span * 0.33 && proj.depthMeters <= 4.5) {
          nextLayer = "foreground";
        } else if (proj.depthMeters >= maxDepth - span * 0.33 && proj.depthMeters >= 3.5) {
          nextLayer = "background";
        }
        if (nextLayer === proj.directive.depthLayer) {
          return proj;
        }
        return {
          ...proj,
          directive: {
            ...proj.directive,
            depthLayer: nextLayer,
          },
        };
      });
    }
  }

  return {
    directives: actorProjections.map((p) => p.directive),
    actorProjections,
    sampledCamera,
    usedDefaultCameraPath: effectivePath.isDefault,
    aspectRatioResolved: resolvedAspect,
  };
}
