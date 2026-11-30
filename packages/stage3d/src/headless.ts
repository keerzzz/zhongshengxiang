export {
  AGE_STAGE_PRESETS,
  OPENPOSE_KEYPOINT_NAMES,
  OPENPOSE_LIMBS,
  clampVrmBodyParams,
  computeActorOpenPoseJoints,
  computeActorSubjectBounds,
  computeVrmBoneScales,
  type OpenPoseJoint2DOr3D,
  type StageActor,
  type StageActorPose,
  type VrmAgeStage,
  type VrmBodyParams,
  type VrmBoneScales,
} from "./vrm.js";

export {
  decodeDataUrlDimensions,
  exportControlPack,
  projectPointToScreen,
  type ProjectedPoint,
  type StageExportResult,
} from "./control-pack.js";

export {
  CAMERA_PATH_PRESETS,
  createStage3DStore,
  type CameraPathPreset,
  type CreateStage3DStoreOptions,
  type Stage3DState,
} from "./store.js";
