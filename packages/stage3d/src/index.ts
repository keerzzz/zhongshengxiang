export {
  AGE_STAGE_PRESETS,
  OPENPOSE_KEYPOINT_NAMES,
  OPENPOSE_LIMBS,
  clampVrmBodyParams,
  computeActorOpenPoseJoints,
  computeActorSubjectBounds,
  computeVrmBoneScales,
  loadVrmFromUrl,
  type OpenPoseJoint2DOr3D,
  type StageActor,
  type StageActorPose,
  type VrmAgeStage,
  type VrmBodyParams,
  type VrmBoneScales,
  type VrmLoadResult,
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

export { Stage3DScene, type Stage3DSceneProps } from "./components/Stage3DScene.js";
export { Stage3DViewport, type Stage3DViewportProps } from "./components/Stage3DViewport.js";
