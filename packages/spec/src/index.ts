/** TODO: Implement full Zod schemas per docs/STANDARD.md §3 & §3.1 and export JSON Schema to schema/. */
export type LayerKind = "element" | "spec" | "recipe";
export type DimensionKind = "D1" | "D2" | "D3" | "SND" | "D4" | "RCP";
export type SupportLevel = "native" | "prompt" | "prompt-weak" | "unsupported";
export type LifecycleState = "active" | "deprecated" | "retired";
export interface Element { readonly id: string; readonly layer: "element"; readonly dimension: "D1" | "D2" | "D3" | "SND"; }
export interface Spec { readonly id: string; readonly layer: "spec"; readonly prompt_injection_allowed: false; }
export interface Recipe { readonly id: string; readonly layer: "recipe"; readonly prompt_injection_allowed: false; }
export interface CharacterPack { readonly id: string; }
export interface Shot { readonly id: string; }
export interface Project { readonly id: string; }
export interface CanonicalPrompt { readonly version: string; }
export interface ModelProfile { readonly id: string; }
