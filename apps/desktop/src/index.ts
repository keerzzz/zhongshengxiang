import type { CompileResult, TargetModelId } from "@zsx/compiler";
import {
  findNonPortableMedia,
  ProjectSchema,
  SpecSchema,
  validateLayerIsolation,
  type NonPortableMediaReference,
  type Project,
  type Spec,
} from "@zsx/spec";

export const DESKTOP_SHELL_STATUS = "v0.2-beta" as const;

export type DesktopShellStatus = typeof DESKTOP_SHELL_STATUS;

export type DesktopKeychainProvider = TargetModelId | "ai_refine";

export interface DesktopShellConfig {
  readonly status: DesktopShellStatus;
  readonly keychainServiceName: string;
  readonly maxConcurrentJobs: number;
  readonly enforceZeroBlockedBeforeApiCall: true;
  readonly allowPaidApiDispatch: boolean;
  readonly supportedPlatforms: readonly ("linux" | "macos" | "windows")[];
}

export const DEFAULT_DESKTOP_SHELL_CONFIG: DesktopShellConfig = {
  status: DESKTOP_SHELL_STATUS,
  keychainServiceName: "org.zhongshengxiang.desktop.keychain",
  maxConcurrentJobs: 2,
  enforceZeroBlockedBeforeApiCall: true,
  allowPaidApiDispatch: false,
  supportedPlatforms: ["linux", "macos", "windows"],
};

export interface KeychainBridge {
  setApiKey(provider: DesktopKeychainProvider, secret: string): Promise<void>;
  hasApiKey(provider: DesktopKeychainProvider): Promise<boolean>;
  deleteApiKey(provider: DesktopKeychainProvider): Promise<void>;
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

export type TauriInvokeFn = <T = unknown>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>;

export type UnportableMediaReference = NonPortableMediaReference;
export { findNonPortableMedia as auditPortableMediaReferences };

export interface DesktopArchiveLoadResult {
  readonly path?: string;
  readonly project: Project;
  readonly unportableReferences: readonly UnportableMediaReference[];
}

export interface DesktopProjectFileBridge {
  pickOpenProjectArchive(): Promise<DesktopArchiveLoadResult | null>;
  pickSaveProjectArchive(suggestedName: string, project: Project): Promise<string | null>;
  readProjectArchive(authorizedFilePath: string): Promise<DesktopArchiveLoadResult>;
  writeProjectArchive(authorizedFilePath: string, project: Project): Promise<void>;
}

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

/**
 * Parses and validates a `.zsx.json` desktop project archive against `@zsx/spec`
 * `ProjectSchema` and audits cross-device media portability across all media slots.
 */
export function parseDesktopProjectArchive(
  rawJson: string,
  authorizedPath?: string,
): DesktopArchiveLoadResult {
  const parsed: unknown = JSON.parse(rawJson);
  const project = ProjectSchema.parse(parsed);
  return {
    ...(authorizedPath !== undefined ? { path: authorizedPath } : {}),
    project,
    unportableReferences: findNonPortableMedia(project),
  };
}

/**
 * Creates a `KeychainBridge` backed by the Tauri 2 Rust OS keychain commands.
 * Never exposes secret retrieval (`getApiKey`) to the WebView.
 */
export function createTauriKeychainBridge(invoke: TauriInvokeFn): KeychainBridge {
  return {
    async setApiKey(provider: DesktopKeychainProvider, secret: string): Promise<void> {
      if (secret.trim().length === 0) {
        throw new Error("API key secret must not be empty.");
      }
      await invoke("desktop_set_api_key", { provider, secret });
    },
    async hasApiKey(provider: DesktopKeychainProvider): Promise<boolean> {
      return Boolean(await invoke<boolean>("desktop_has_api_key", { provider }));
    },
    async deleteApiKey(provider: DesktopKeychainProvider): Promise<void> {
      await invoke("desktop_delete_api_key", { provider });
    },
  };
}

/**
 * Creates a `DesktopProjectFileBridge` backed by Tauri 2 Rust native-picker-authorized
 * atomic `.zsx.json` I/O commands.
 */
export function createTauriProjectFileBridge(invoke: TauriInvokeFn): DesktopProjectFileBridge {
  return {
    async pickOpenProjectArchive(): Promise<DesktopArchiveLoadResult | null> {
      const opened = await invoke<{ path: string; content: string } | null>(
        "desktop_pick_open_project_archive",
        {},
      );
      if (!opened) {
        return null;
      }
      return parseDesktopProjectArchive(opened.content, opened.path);
    },
    async pickSaveProjectArchive(suggestedName: string, project: Project): Promise<string | null> {
      const validated = ProjectSchema.parse(project);
      const content = JSON.stringify(validated, null, 2);
      return invoke<string | null>("desktop_pick_save_project_archive", {
        suggestedName,
        content,
      });
    },
    async readProjectArchive(authorizedFilePath: string): Promise<DesktopArchiveLoadResult> {
      const rawJson = await invoke<string>("desktop_read_project_archive", {
        path: authorizedFilePath,
      });
      return parseDesktopProjectArchive(rawJson, authorizedFilePath);
    },
    async writeProjectArchive(authorizedFilePath: string, project: Project): Promise<void> {
      const validated = ProjectSchema.parse(project);
      const content = JSON.stringify(validated, null, 2);
      await invoke("desktop_write_project_archive", { path: authorizedFilePath, content });
    },
  };
}
