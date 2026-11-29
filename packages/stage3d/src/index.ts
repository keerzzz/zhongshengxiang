import type { CameraKeyframe } from "@zsx/camera";
/** TODO: Implement R3F stage, VRM body morphs & depth/OpenPose passes per packages/stage3d/AGENTS.md. */
export interface VrmBodyParams { readonly ageStage: "child" | "teen" | "adult" | "elder"; readonly heightMeters: number; }
export interface Stage3DViewportProps { readonly cameraPath: CameraKeyframe[]; readonly previewTimeSec: number; }
