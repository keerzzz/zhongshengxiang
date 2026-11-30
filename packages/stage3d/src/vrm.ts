import { VRM, VRMLoaderPlugin } from "@pixiv/three-vrm";
import {
  clamp,
  degToRad,
  sanitizeFinite,
  sanitizeVec3,
  type SubjectBounds,
  type Vec3,
} from "@zsx/camera";
import { VrmBodyParamsSchema } from "@zsx/spec";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/** Supported developmental age stages for parametric VRM 1.0 avatars. */
export type VrmAgeStage = "child" | "teen" | "adult" | "elder";

/**
 * Parametric body proportions compatible with `@zsx/spec` `VrmBodyParamsSchema`.
 */
export interface VrmBodyParams {
  readonly ageStage: VrmAgeStage;
  readonly heightMeters: number;
  readonly shoulderRatio: number;
  readonly bodyMassRatio: number;
  readonly vrmUrl?: string | undefined;
}

/** Supported built-in procedural actor pose presets. */
export type StageActorPose = "idle" | "walk" | "sit" | "reach";

/** Actor placement and parametric avatar configuration on the 3D stage. */
export interface StageActor {
  readonly id: string;
  readonly name?: string | undefined;
  readonly vrmUrl: string;
  readonly bodyParams: VrmBodyParams;
  readonly position: Vec3;
  readonly rotationYDeg: number;
  readonly poseId?: string | undefined;
}

/** Parametric bone scale output used by procedural rigs and loaded VRM 1.0 humanoids. */
export interface VrmBoneScales {
  readonly ageStage: VrmAgeStage;
  readonly headToBodyRatio: number;
  readonly heightMeters: number;
  readonly headRadius: number;
  readonly neckLength: number;
  readonly torsoHeight: number;
  readonly torsoWidth: number;
  readonly torsoDepth: number;
  readonly shoulderWidth: number;
  readonly legLength: number;
  readonly armLength: number;
  readonly limbThickness: number;
  readonly overallScale: number;
  readonly headScale: number;
  readonly shoulderWidthScale: number;
  readonly spineWidthScale: number;
}

/** Standard 18-keypoint OpenPose joint in 3D world meters and optional 2D screen projection. */
export interface OpenPoseJoint2DOr3D {
  readonly index: number;
  readonly name: string;
  readonly position: Vec3;
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly depth?: number | undefined;
  readonly visible?: boolean | undefined;
}

/** Safe result union returned by `loadVrmFromUrl`. */
export type VrmLoadResult =
  | { readonly ok: true; readonly vrm: VRM }
  | { readonly ok: false; readonly error: string };

const HEIGHT_MIN_METERS = 0.4;
const HEIGHT_MAX_METERS = 2.6;
const SHOULDER_MIN_RATIO = 0.5;
const SHOULDER_MAX_RATIO = 2.0;
const MASS_MIN_RATIO = 0.5;
const MASS_MAX_RATIO = 2.5;
const BASE_ADULT_HEIGHT_METERS = 1.72;

const HEAD_TO_BODY_RATIO_BY_STAGE: Record<VrmAgeStage, number> = {
  child: 5.0,
  teen: 6.5,
  adult: 7.5,
  elder: 7.5,
};

const TORSO_FRACTION_BY_STAGE: Record<VrmAgeStage, number> = {
  child: 0.3,
  teen: 0.31,
  adult: 0.32,
  elder: 0.315,
};

/** Standard all-age baseline body proportions per developmental stage. */
export const AGE_STAGE_PRESETS: Record<VrmAgeStage, VrmBodyParams> = {
  child: {
    ageStage: "child",
    heightMeters: 1.25,
    shoulderRatio: 0.85,
    bodyMassRatio: 0.82,
  },
  teen: {
    ageStage: "teen",
    heightMeters: 1.58,
    shoulderRatio: 0.94,
    bodyMassRatio: 0.92,
  },
  adult: {
    ageStage: "adult",
    heightMeters: 1.72,
    shoulderRatio: 1.0,
    bodyMassRatio: 1.0,
  },
  elder: {
    ageStage: "elder",
    heightMeters: 1.66,
    shoulderRatio: 0.95,
    bodyMassRatio: 0.96,
  },
};

/** COCO/OpenPose 18-keypoint names ordered by canonical index `0..17`. */
export const OPENPOSE_KEYPOINT_NAMES: readonly string[] = [
  "Nose",
  "Neck",
  "RShoulder",
  "RElbow",
  "RWrist",
  "LShoulder",
  "LElbow",
  "LWrist",
  "RHip",
  "RKnee",
  "RAnkle",
  "LHip",
  "LKnee",
  "LAnkle",
  "REye",
  "LEye",
  "REar",
  "LEar",
];

/** Canonical OpenPose 18-keypoint bone connection pairs `[jointA, jointB]`. */
export const OPENPOSE_LIMBS: readonly (readonly [number, number])[] = [
  [1, 2],
  [1, 5],
  [2, 3],
  [3, 4],
  [5, 6],
  [6, 7],
  [1, 8],
  [8, 9],
  [9, 10],
  [1, 11],
  [11, 12],
  [12, 13],
  [1, 0],
  [0, 14],
  [14, 16],
  [0, 15],
  [15, 17],
];

function isValidAgeStage(stage: unknown): stage is VrmAgeStage {
  return stage === "child" || stage === "teen" || stage === "adult" || stage === "elder";
}

function clampFiniteWithPreset(
  raw: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const finite = sanitizeFinite(raw ?? fallback, fallback);
  return Number(clamp(finite, min, max).toFixed(4));
}

/**
 * Clamps and validates partial VRM body parameters against strict domain bounds,
 * falling back to stage baselines when values are missing or non-finite, and verifying
 * schema compliance via `@zsx/spec` `VrmBodyParamsSchema.parse`.
 */
export function clampVrmBodyParams(params: Partial<VrmBodyParams>): VrmBodyParams {
  const ageStage: VrmAgeStage = isValidAgeStage(params.ageStage) ? params.ageStage : "adult";
  const preset = AGE_STAGE_PRESETS[ageStage];

  const heightMeters = clampFiniteWithPreset(
    params.heightMeters,
    preset.heightMeters,
    HEIGHT_MIN_METERS,
    HEIGHT_MAX_METERS,
  );
  const shoulderRatio = clampFiniteWithPreset(
    params.shoulderRatio,
    preset.shoulderRatio,
    SHOULDER_MIN_RATIO,
    SHOULDER_MAX_RATIO,
  );
  const bodyMassRatio = clampFiniteWithPreset(
    params.bodyMassRatio,
    preset.bodyMassRatio,
    MASS_MIN_RATIO,
    MASS_MAX_RATIO,
  );

  const trimmedUrl =
    typeof params.vrmUrl === "string" && params.vrmUrl.trim().length > 0
      ? params.vrmUrl.trim()
      : undefined;

  const candidate = {
    ageStage,
    heightMeters,
    shoulderRatio,
    bodyMassRatio,
    ...(trimmedUrl !== undefined ? { vrmUrl: trimmedUrl } : {}),
  };

  const parsed = VrmBodyParamsSchema.parse(candidate);
  return {
    ageStage: parsed.ageStage,
    heightMeters: parsed.heightMeters,
    shoulderRatio: parsed.shoulderRatio ?? preset.shoulderRatio,
    bodyMassRatio: parsed.bodyMassRatio ?? preset.bodyMassRatio,
    ...(parsed.vrmUrl !== undefined ? { vrmUrl: parsed.vrmUrl } : {}),
  };
}

/**
 * Computes normalized bone proportions and scale factors for both procedural avatars
 * and loaded VRM 1.0 humanoid rigs.
 */
export function computeVrmBoneScales(params: VrmBodyParams): VrmBoneScales {
  const safe = clampVrmBodyParams(params);
  const headToBodyRatio = HEAD_TO_BODY_RATIO_BY_STAGE[safe.ageStage];
  const headDiameter = safe.heightMeters / headToBodyRatio;
  const headRadius = headDiameter * 0.5;
  const neckLength = safe.heightMeters * 0.04;
  const torsoHeight = safe.heightMeters * TORSO_FRACTION_BY_STAGE[safe.ageStage];
  const legLength = Math.max(0.12, safe.heightMeters - headDiameter - neckLength - torsoHeight);

  const shoulderWidth = safe.heightMeters * 0.24 * safe.shoulderRatio;
  const torsoWidth = safe.heightMeters * 0.17 * (0.65 * safe.bodyMassRatio + 0.35 * safe.shoulderRatio);
  const torsoDepth = safe.heightMeters * 0.12 * safe.bodyMassRatio;
  const armLength = safe.heightMeters * 0.38;
  const limbThickness = safe.heightMeters * 0.042 * Math.sqrt(safe.bodyMassRatio);

  const overallScale = safe.heightMeters / BASE_ADULT_HEIGHT_METERS;
  const headScale = HEAD_TO_BODY_RATIO_BY_STAGE.adult / headToBodyRatio;

  return {
    ageStage: safe.ageStage,
    headToBodyRatio,
    heightMeters: safe.heightMeters,
    headRadius,
    neckLength,
    torsoHeight,
    torsoWidth,
    torsoDepth,
    shoulderWidth,
    legLength,
    armLength,
    limbThickness,
    overallScale,
    headScale,
    shoulderWidthScale: safe.shoulderRatio,
    spineWidthScale: safe.bodyMassRatio,
  };
}

/**
 * Converts a `StageActor` into `@zsx/camera`-compatible `SubjectBounds` in world meters.
 */
export function computeActorSubjectBounds(actor: StageActor): SubjectBounds {
  const safe = clampVrmBodyParams(actor.bodyParams);
  const scales = computeVrmBoneScales(safe);
  const pos = sanitizeVec3(actor.position);

  return {
    center: [pos[0], pos[1] + safe.heightMeters * 0.5, pos[2]],
    heightMeters: safe.heightMeters,
    headPosition: [pos[0], pos[1] + safe.heightMeters - scales.headRadius, pos[2]],
  };
}

function normalizePoseId(poseId: string | undefined): StageActorPose {
  if (poseId === "walk" || poseId === "sit" || poseId === "reach" || poseId === "idle") {
    return poseId;
  }
  return "idle";
}

function rotateLocalToWorld(local: Vec3, origin: Vec3, rotationYDeg: number): Vec3 {
  const rad = degToRad(sanitizeFinite(rotationYDeg, 0));
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const wx = local[0] * cos + local[2] * sin + origin[0];
  const wy = local[1] + origin[1];
  const wz = -local[0] * sin + local[2] * cos + origin[2];
  return [wx, wy, wz];
}

/**
 * Generates 18 standard OpenPose world-space 3D joints for a `StageActor`,
 * reflecting age/height proportions, pose preset, position, and Y-axis heading.
 */
export function computeActorOpenPoseJoints(actor: StageActor): OpenPoseJoint2DOr3D[] {
  const safe = clampVrmBodyParams(actor.bodyParams);
  const scales = computeVrmBoneScales(safe);
  const pose = normalizePoseId(actor.poseId);
  const origin = sanitizeVec3(actor.position);

  const halfShoulder = scales.shoulderWidth * 0.5;
  const halfHip = scales.torsoWidth * 0.36;
  const upperArm = scales.armLength * 0.48;
  const foreArm = scales.armLength * 0.46;
  const thigh = scales.legLength * 0.52;
  const shin = scales.legLength * 0.48;

  // Vertical landmarks in standing posture
  const sitDrop = pose === "sit" ? thigh * 0.72 : 0;
  const hipY = scales.legLength - sitDrop;
  const neckY = hipY + scales.torsoHeight;
  const headCenterY = neckY + scales.neckLength + scales.headRadius;
  const forwardTiltZ = pose === "walk" ? 0.06 : pose === "reach" ? 0.1 : 0;

  const noseLocal: Vec3 = [0, headCenterY - scales.headRadius * 0.1, scales.headRadius * 0.85 + forwardTiltZ];
  const neckLocal: Vec3 = [0, neckY, forwardTiltZ * 0.5];

  // Arms based on pose
  let rElbowLocal: Vec3;
  let rWristLocal: Vec3;
  let lElbowLocal: Vec3;
  let lWristLocal: Vec3;

  if (pose === "reach") {
    rElbowLocal = [-halfShoulder - 0.04, neckY + 0.08, upperArm * 0.75];
    rWristLocal = [-halfShoulder - 0.02, neckY + 0.22, upperArm * 0.75 + foreArm * 0.8];
    lElbowLocal = [halfShoulder + 0.06, neckY - upperArm * 0.7, 0.08];
    lWristLocal = [halfShoulder + 0.08, neckY - upperArm * 0.7 - foreArm * 0.65, 0.2];
  } else if (pose === "walk") {
    rElbowLocal = [-halfShoulder - 0.05, neckY - upperArm * 0.82, -upperArm * 0.35];
    rWristLocal = [-halfShoulder - 0.05, neckY - upperArm * 0.82 - foreArm * 0.78, -upperArm * 0.35 + foreArm * 0.25];
    lElbowLocal = [halfShoulder + 0.05, neckY - upperArm * 0.82, upperArm * 0.35];
    lWristLocal = [halfShoulder + 0.05, neckY - upperArm * 0.82 - foreArm * 0.72, upperArm * 0.35 + foreArm * 0.45];
  } else if (pose === "sit") {
    rElbowLocal = [-halfShoulder - 0.06, neckY - upperArm * 0.85, 0.08];
    rWristLocal = [-halfHip - 0.04, hipY + 0.06, thigh * 0.65];
    lElbowLocal = [halfShoulder + 0.06, neckY - upperArm * 0.85, 0.08];
    lWristLocal = [halfHip + 0.04, hipY + 0.06, thigh * 0.65];
  } else {
    rElbowLocal = [-halfShoulder - 0.05, neckY - upperArm * 0.92, 0.02];
    rWristLocal = [-halfShoulder - 0.07, neckY - upperArm * 0.92 - foreArm * 0.92, 0.07];
    lElbowLocal = [halfShoulder + 0.05, neckY - upperArm * 0.92, 0.02];
    lWristLocal = [halfShoulder + 0.07, neckY - upperArm * 0.92 - foreArm * 0.92, 0.07];
  }

  // Legs based on pose
  let rKneeLocal: Vec3;
  let rAnkleLocal: Vec3;
  let lKneeLocal: Vec3;
  let lAnkleLocal: Vec3;

  if (pose === "sit") {
    rKneeLocal = [-halfHip - 0.02, hipY, thigh * 0.9];
    rAnkleLocal = [-halfHip - 0.02, Math.max(0.04, hipY - shin * 0.92), thigh * 0.95];
    lKneeLocal = [halfHip + 0.02, hipY, thigh * 0.9];
    lAnkleLocal = [halfHip + 0.02, Math.max(0.04, hipY - shin * 0.92), thigh * 0.95];
  } else if (pose === "walk") {
    rKneeLocal = [-halfHip, shin + 0.03, thigh * 0.42];
    rAnkleLocal = [-halfHip, 0.04, thigh * 0.42 + shin * 0.16];
    lKneeLocal = [halfHip, shin + 0.02, -thigh * 0.35];
    lAnkleLocal = [halfHip, 0.05, -thigh * 0.35 - shin * 0.25];
  } else {
    rKneeLocal = [-halfHip, shin, 0.02];
    rAnkleLocal = [-halfHip, 0.03, 0];
    lKneeLocal = [halfHip, shin, 0.02];
    lAnkleLocal = [halfHip, 0.03, 0];
  }

  const eyeOffsetY = headCenterY + scales.headRadius * 0.18;
  const eyeOffsetX = scales.headRadius * 0.36;
  const eyeOffsetZ = scales.headRadius * 0.72 + forwardTiltZ;
  const earOffsetX = scales.headRadius * 0.88;
  const earOffsetZ = scales.headRadius * 0.05 + forwardTiltZ;

  // Note: Right/Left anatomical convention matches facing +Z (subject's right is -X, left is +X)
  const localCoords: readonly Vec3[] = [
    noseLocal, // 0 Nose
    neckLocal, // 1 Neck
    [-halfShoulder, neckY - 0.03, forwardTiltZ * 0.4], // 2 RShoulder
    rElbowLocal, // 3 RElbow
    rWristLocal, // 4 RWrist
    [halfShoulder, neckY - 0.03, forwardTiltZ * 0.4], // 5 LShoulder
    lElbowLocal, // 6 LElbow
    lWristLocal, // 7 LWrist
    [-halfHip, hipY, 0], // 8 RHip
    rKneeLocal, // 9 RKnee
    rAnkleLocal, // 10 RAnkle
    [halfHip, hipY, 0], // 11 LHip
    lKneeLocal, // 12 LKnee
    lAnkleLocal, // 13 LAnkle
    [-eyeOffsetX, eyeOffsetY, eyeOffsetZ], // 14 REye
    [eyeOffsetX, eyeOffsetY, eyeOffsetZ], // 15 LEye
    [-earOffsetX, headCenterY, earOffsetZ], // 16 REar
    [earOffsetX, headCenterY, earOffsetZ], // 17 LEar
  ];

  return localCoords.map((local, index) => ({
    index,
    name: OPENPOSE_KEYPOINT_NAMES[index] ?? `Joint${index}`,
    position: rotateLocalToWorld(local, origin, actor.rotationYDeg),
  }));
}

function validateSafeVrmUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // Allow safe relative paths without protocol prefixes or path-traversal escapes
  if (trimmed.startsWith("/") || trimmed.startsWith("./")) {
    if (trimmed.includes("..")) {
      return null;
    }
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === "https:" || protocol === "http:" || protocol === "blob:") {
      return parsed.href;
    }
    if (protocol === "data:") {
      const lower = trimmed.toLowerCase();
      if (
        lower.startsWith("data:model/gltf-binary") ||
        lower.startsWith("data:application/octet-stream")
      ) {
        return trimmed;
      }
      return null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Safely loads an external VRM 1.0 asset using `GLTFLoader` + `@pixiv/three-vrm`.
 * Rejects empty or unsafe URLs and traps SSR/jsdom loader failures without throwing.
 */
export async function loadVrmFromUrl(url: string): Promise<VrmLoadResult> {
  const safeUrl = validateSafeVrmUrl(url);
  if (!safeUrl) {
    return {
      ok: false,
      error: "Invalid or unsupported VRM URL. Only http(s), blob, glTF data URI, or relative paths are permitted.",
    };
  }

  if (typeof fetch !== "function") {
    return {
      ok: false,
      error: "VRM loading requires a runtime with global fetch support.",
    };
  }

  try {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(safeUrl);
    const userData = gltf.userData as { vrm?: VRM } | undefined;
    if (!userData?.vrm) {
      return {
        ok: false,
        error: "Loaded glTF asset does not contain a valid VRM 1.0 extension payload.",
      };
    }
    return { ok: true, vrm: userData.vrm };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: `Failed to load VRM asset: ${message}`,
    };
  }
}
