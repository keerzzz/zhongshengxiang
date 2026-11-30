export type {
  CameraAnalysisResult,
  CameraGeometryCompiler,
  CameraKeyframe,
  CameraSpeedTier,
  ControlPackChannelFlags,
  ControlPackExportSpec,
  ControlPackManifest,
  SubjectBounds,
  Vec3,
} from "./types.js";

export {
  DEFAULT_FORWARD,
  DEFAULT_RIGHT,
  WORLD_UP,
  add3,
  clamp,
  computeCameraBasis,
  cross3,
  degToRad,
  distance3,
  dot3,
  interpolateCameraPath,
  length3,
  lerp3,
  normalize3,
  radToDeg,
  sanitizeFinite,
  sanitizeKeyframe,
  sanitizeVec3,
  scale3,
  sortKeyframes,
  sub3,
  type CameraBasis,
} from "./math.js";

export {
  REGISTERED_CAMERA_D3_IDS,
  analyzeCameraPath,
  buildControlPackManifest,
  createCameraGeometryCompiler,
} from "./analyzer.js";
