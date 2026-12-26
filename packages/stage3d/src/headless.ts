export {
  AGE_STAGE_PRESETS,
  OPENPOSE_KEYPOINT_NAMES,
  OPENPOSE_LIMBS,
  clampVrmBodyParams,
  computeActorOpenPoseJoints,
  computeActorSubjectBounds,
  computeVrmBoneScales,
  mapD1ActionToStagePose,
  type OpenPoseJoint2DOr3D,
  type StageActor,
  type StageActorPose,
  type VrmAgeStage,
  type VrmBodyParams,
  type VrmBoneScales,
} from "./vrm.js";

export {
  computeCanvasFovForSafeFrame,
  computeInscribedFrameRect,
  computePipProjectionSize,
  decodeDataUrlDimensions,
  exportControlPack,
  parseAspectRatio,
  projectPointToScreen,
  projectSegmentToScreen,
  type FrameRectSize,
  type ProjectedPoint,
  type ProjectedSegment,
  type StageExportResult,
} from "./control-pack.js";

export {
  CAMERA_PATH_PRESETS,
  createStage3DStore,
  type CameraPathPreset,
  type CreateStage3DStoreOptions,
  type Stage3DState,
} from "./store.js";

export {
  VRM_EXPRESSION_PRESET_MAP,
  mapActorExpressionsToVrmPreset,
  type ActorExpressionInput,
  type MappedActorExpression,
  type VrmEmotionPreset,
  type VrmExpressionMappingEntry,
  type VrmExpressionRuntimeStatus,
  type VrmExpressionRuntimeStatusCode,
} from "./expressions.js";
