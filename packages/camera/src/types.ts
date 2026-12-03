import type { LexiconRegistry } from "@zsx/lexicon";
import type { Element } from "@zsx/spec";

/** 3D vector `[x, y, z]` in Three.js Y-up right-handed meters. */
export type Vec3 = [number, number, number];

/** Single camera pose keyframe along a trajectory. */
export interface CameraKeyframe {
  readonly timeSec: number;
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fovDeg: number;
  readonly rollDeg?: number;
}

/** Target subject spatial bounds in world meters. */
export interface SubjectBounds {
  readonly center: Vec3;
  readonly heightMeters: number;
  readonly headPosition?: Vec3;
}

/** R2 speed tier classification for camera motion. */
export type CameraSpeedTier = "very_slow" | "slow" | "medium" | "fast" | "crash";

/** Supported trajectory interpolation modes for `interpolateCameraPath`. */
export type CameraPathInterpolation = "linear" | "catmull_rom" | "bezier";

/** Options for `interpolateCameraPath`. */
export interface InterpolateCameraPathOptions {
  readonly interpolation?: CameraPathInterpolation;
  readonly closed?: boolean;
}

/** Pure geometric analysis result mapped to registered D3 element IDs. */
export interface CameraAnalysisResult {
  readonly moveElementIds: string[];
  readonly shotSizeElementId?: string;
  readonly angleElementId?: string;
  readonly angleElementIds?: string[];
  readonly speed: CameraSpeedTier;
  readonly distanceMeters?: number;
  readonly displacementCm?: number;
  readonly fovDeltaDeg?: number;
  readonly rotationDeg?: number;
  readonly notes?: string[];
}

/** Control pack export specification for `@zsx/stage3d` / external renderers. */
export interface ControlPackExportSpec {
  readonly includeFirstFrame: boolean;
  readonly includeLastFrame: boolean;
  readonly includeOpenPose: boolean;
  readonly includeDepthMap: boolean;
  readonly width: number;
  readonly height: number;
}

/** Normalized channel flags inside a control pack manifest. */
export interface ControlPackChannelFlags {
  readonly firstFrame: boolean;
  readonly lastFrame: boolean;
  readonly openPose: boolean;
  readonly depthMap: boolean;
}

/** Normalized control pack export manifest metadata. */
export interface ControlPackManifest {
  readonly width: number;
  readonly height: number;
  readonly aspectRatio: string;
  readonly durationSec: number;
  readonly keyframeCount: number;
  readonly sampleRateFps: number;
  readonly channels: ControlPackChannelFlags;
  readonly firstFrame?: CameraKeyframe;
  readonly lastFrame?: CameraKeyframe;
  readonly keyframes: readonly CameraKeyframe[];
}

/** Headless pure-math camera trajectory compiler interface. */
export interface CameraGeometryCompiler {
  analyzePath(keyframes: readonly CameraKeyframe[], subject?: SubjectBounds): CameraAnalysisResult;
  mapToElements(analysis: CameraAnalysisResult, registry?: LexiconRegistry): Element[];
}
