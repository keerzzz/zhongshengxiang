import type { Element } from "@zsx/spec";
/** TODO: Implement camera keyframe analysis & control pack spec per packages/camera/AGENTS.md. */
export interface CameraKeyframe { readonly timeSec: number; readonly position: [number, number, number]; readonly target: [number, number, number]; readonly fovDeg: number; }
export interface CameraAnalysisResult { readonly moveElementIds: string[]; readonly speed: "very_slow" | "slow" | "medium" | "fast" | "crash"; }
export interface CameraGeometryCompiler { analyzePath(keyframes: CameraKeyframe[]): CameraAnalysisResult; mapToElements(analysis: CameraAnalysisResult): Element[]; }
