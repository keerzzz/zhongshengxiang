import type { CompileResult, TargetModelId } from "@zsx/compiler";
import { SpecSchema, validateLayerIsolation, type Spec } from "@zsx/spec";

export const DESKTOP_SHELL_STATUS = "planned-v0.2" as const;

export type DesktopShellStatus = typeof DESKTOP_SHELL_STATUS;

export interface DesktopShellConfig {
  readonly status: DesktopShellStatus;
  readonly keychainServiceName: string;
  readonly maxConcurrentJobs: number;
  readonly enforceZeroBlockedBeforeApiCall: true;
}

export const DEFAULT_DESKTOP_SHELL_CONFIG: DesktopShellConfig = {
  status: DESKTOP_SHELL_STATUS,
  keychainServiceName: "org.zhongshengxiang.desktop.keychain",
  maxConcurrentJobs: 2,
  enforceZeroBlockedBeforeApiCall: true,
};

export interface KeychainBridge {
  setApiKey(provider: TargetModelId, secret: string): Promise<void>;
  hasApiKey(provider: TargetModelId): Promise<boolean>;
  deleteApiKey(provider: TargetModelId): Promise<void>;
}

export interface LocalGenerationJob {
  readonly jobId: string;
  readonly shotId: string;
  readonly compiled: CompileResult;
  readonly status: "queued" | "running" | "succeeded" | "failed";
  readonly outputPath?: string;
  readonly errorMessage?: string;
}

export interface DesktopRunnerBridge {
  enqueueGeneration(compiled: CompileResult): Promise<LocalGenerationJob>;
  cancelGeneration(jobId: string): Promise<void>;
}

export type DesktopCompiledPayload = CompileResult;

/**
 * Deterministic gate required before dispatching any paid BYOK API request
 * in the desktop runner: rejects blocked compilations or empty prompts.
 */
export function canDispatchCompiledJob(compiled: CompileResult): {
  readonly allowed: boolean;
  readonly reason?: string;
} {
  if (compiled.blocked.length > 0) {
    const codes = compiled.blocked.map((b) => b.ruleId).join(", ");
    return {
      allowed: false,
      reason: `Blocked by compiler guardrails: ${codes}`,
    };
  }
  if (compiled.prompt.trim().length === 0) {
    return {
      allowed: false,
      reason: "Compiled prompt is empty.",
    };
  }
  return { allowed: true };
}

/**
 * Validates that a desktop export/runner D4 spec strictly preserves layer isolation.
 */
export function validateDesktopSpecContract(rawSpec: unknown): Spec {
  const isolation = validateLayerIsolation(rawSpec);
  if (!isolation.valid) {
    throw new Error(`D4 layer isolation violation: ${isolation.errors.join("; ")}`);
  }
  return SpecSchema.parse(rawSpec);
}
