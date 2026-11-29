import type { CompileResult, TargetModelId } from "@zsx/compiler";
/** TODO: Implement Tauri 2 Rust bridge & keychain storage per apps/desktop/AGENTS.md. */
export interface KeychainBridge { hasApiKey(provider: TargetModelId): Promise<boolean>; }
export type DesktopCompiledPayload = CompileResult;
