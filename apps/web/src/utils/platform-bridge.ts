import { ProjectSchema, type NonPortableMediaReference, type Project } from "@zsx/spec";
export { findNonPortableMedia as auditProjectPortableMedia } from "@zsx/spec";

export interface DesktopKeychainAdapter {
  setApiKey(provider: string, secret: string): Promise<void>;
  hasApiKey(provider: string): Promise<boolean>;
  deleteApiKey(provider: string): Promise<void>;
}

export interface OpenedNativeProjectArchive {
  readonly path: string;
  readonly content: string;
}

export interface DesktopProjectArchiveAdapter {
  pickOpenArchive(): Promise<OpenedNativeProjectArchive | null>;
  pickSaveArchive(suggestedName: string, content: string): Promise<string | null>;
  readAuthorizedArchive(path: string): Promise<string>;
  writeAuthorizedArchive(path: string, content: string): Promise<void>;
}

export interface DesktopPlatformBridge {
  readonly isDesktopNative: true;
  readonly platform: string;
  readonly keychain: DesktopKeychainAdapter;
  readonly projectArchive: DesktopProjectArchiveAdapter;
}

export type PortableMediaAuditIssue = NonPortableMediaReference;

declare global {
  interface Window {
    __ZSX_PLATFORM_BRIDGE__?: DesktopPlatformBridge | undefined;
  }
}

/**
 * Returns the injected native desktop bridge (installed via Tauri `js_init_script`)
 * when running inside the desktop shell, or `null` in standard browser mode.
 */
export function getDesktopPlatformBridge(): DesktopPlatformBridge | null {
  if (typeof window === "undefined") {
    return null;
  }
  const bridge = window.__ZSX_PLATFORM_BRIDGE__;
  if (bridge && bridge.isDesktopNative === true) {
    return bridge;
  }
  return null;
}

export function isDesktopNativeRuntime(): boolean {
  return getDesktopPlatformBridge() !== null;
}

/** Both archive entry points use the same native selection or browser file boundary. */
export async function openProjectArchive(file?: File): Promise<Project | null> {
  const desktop = getDesktopPlatformBridge();
  const text = desktop
    ? (await desktop.projectArchive.pickOpenArchive())?.content
    : await file?.text();
  if (text === undefined) return null;
  return ProjectSchema.parse(JSON.parse(text));
}

/** Patch only the selected slot. Display IDs are not unique paths and may contain colons. */
export function relinkProjectImage(project: Project, issue: PortableMediaAuditIssue, uri: string): Project {
  const copy = structuredClone(project);
  const i = issue.ownerIndex;
  switch (issue.ownerKind) {
    case "character_ref":
    case "scene_ref": {
      const owner = issue.ownerKind === "scene_ref" ? copy.scenes[i] : copy.characters[i];
      const ref = owner?.refs?.[issue.itemIndex];
      if (ref?.kind !== "image") throw new Error("Expected an image reference.");
      ref.uri = uri;
      // Previous license confirmation does not apply to a replacement file.
      delete ref.license_verified;
      break;
    }
    case "canvas_asset":
      copy.canvasBindings!.assets[i]!.imageUri = uri;
      break;
    case "shot_keyframe":
      copy.shots[i]!.keyframes[issue.itemIndex]!.imageUri = uri;
      break;
    case "control_pack":
      copy.shots[i]!.controlPack![issue.field] = uri;
      break;
    default:
      throw new Error("Expected an image slot.");
  }
  return copy;
}
