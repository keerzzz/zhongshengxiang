import type { TargetModelId } from "@zsx/compiler";
import { ProjectSchema, type Project } from "@zsx/spec";

export const MOBILE_SHELL_STATUS = "planned-v0.2" as const;

export type MobileShellStatus = typeof MOBILE_SHELL_STATUS;

export type MobileTabId = "lexicon" | "recipes" | "storyboard" | "preview";

export interface MobileCapabilityScope {
  readonly status: MobileShellStatus;
  readonly tabs: readonly MobileTabId[];
  readonly canBrowseLexicon: true;
  readonly canCopyCompiledPrompt: true;
  readonly canViewProject: true;
  readonly canPlayTimelinePreview: true;
  readonly canEditNodeGraph: false;
  readonly canEdit3DStage: false;
}

export const MOBILE_READONLY_CAPABILITY_SCOPE: MobileCapabilityScope = {
  status: MOBILE_SHELL_STATUS,
  tabs: ["lexicon", "recipes", "storyboard", "preview"],
  canBrowseLexicon: true,
  canCopyCompiledPrompt: true,
  canViewProject: true,
  canPlayTimelinePreview: true,
  canEditNodeGraph: false,
  canEdit3DStage: false,
};

export interface MobileShareBridge {
  copyPromptToClipboard(text: string, model: TargetModelId): Promise<void>;
  importPhotoFromAlbum(): Promise<{
    readonly localUri: string;
    readonly width: number;
    readonly height: number;
  } | null>;
  openProjectSummary(project: Project): void;
}

export type MobileProjectSummary = Project;

/**
 * Validates a project document loaded into the mobile readonly preview shell
 * against `@zsx/spec`'s canonical `ProjectSchema`.
 */
export function parseMobileReadonlyProject(rawProject: unknown): Project {
  return ProjectSchema.parse(rawProject);
}
