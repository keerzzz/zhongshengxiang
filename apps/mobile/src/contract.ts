import type { CompileResult, TargetModelId } from "@zsx/compiler";
import { ProjectSchema, type Project, type Shot } from "@zsx/spec";
import { toTimelineKeyframe, type TimelineClip } from "@zsx/timeline";
import { mobileI18n } from "./i18n.js";

export const MOBILE_SHELL_STATUS = "v0.2-beta" as const;

export type MobileShellStatus = typeof MOBILE_SHELL_STATUS;

export type MobileTabId = "lexicon" | "recipes" | "storyboard" | "preview";

export type MobileLocale = "zh-CN" | "en-US";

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

export interface MobileShotMediaStatus {
  readonly kind: "ready" | "missing" | "unportable" | "corrupt";
  readonly previewUri?: string | undefined;
  readonly message: string;
}

/**
 * Validates a project document loaded into the mobile readonly preview shell
 * against `@zsx/spec`'s canonical `ProjectSchema`.
 */
export function parseMobileReadonlyProject(rawProject: unknown): Project {
  return ProjectSchema.parse(rawProject);
}

/**
 * Deterministic copy gate for mobile: refuses copying when `@zsx/compiler`
 * returned any `blocked` guardrail or an empty prompt.
 */
export function canCopyMobileCompiledResult(compiled: CompileResult): {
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

function decodeBase64PrefixBytes(b64: string): Uint8Array | null {
  const cleaned = b64.replace(/\s+/g, "");
  if (cleaned.length < 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.length % 4 !== 0) {
    return null;
  }
  try {
    const bin = atob(cleaned);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Verifies embedded `data:image/*` URLs carry structurally valid image magic headers
 * so malformed payloads such as `data:image/png;base64,NOT_AN_IMAGE` are flagged as corrupt.
 */
export function isDecodableEmbeddedImageUri(uri: string): boolean {
  const trimmed = uri.trim();
  const base64Match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([\s\S]+)$/i.exec(trimmed);
  if (base64Match) {
    const mime = base64Match[1]!.toLowerCase();
    // Only the header is needed here. The image element decides actual decodability.
    const bytes = decodeBase64PrefixBytes(base64Match[2]!.slice(0, 32));
    if (!bytes) return false;

    if (mime === "png") {
      // Valid PNG signature (8 bytes) + minimum IHDR chunk length (at least 24 bytes)
      return (
        bytes.length >= 24 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    }
    if (mime === "jpeg" || mime === "jpg") {
      return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    }
    if (mime === "gif") {
      return bytes.length >= 10 && /^GIF8[79]a/.test(String.fromCharCode(...bytes));
    }
    if (mime === "webp") {
      return (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      );
    }
  }

  if (/^data:image\/svg\+xml/i.test(trimmed)) {
    const commaIdx = trimmed.indexOf(",");
    if (commaIdx < 0) return false;
    const raw = trimmed.slice(commaIdx + 1);
    const decoded = /;base64,/i.test(trimmed.slice(0, commaIdx + 1))
      ? (() => {
          const bytes = decodeBase64PrefixBytes(raw);
          return bytes ? new TextDecoder().decode(bytes) : "";
        })()
      : (() => {
          try {
            return decodeURIComponent(raw);
          } catch {
            return raw;
          }
        })();
    return /<svg[\s>]/i.test(decoded);
  }

  return false;
}

/**
 * Inspects a shot's embedded preview media so the 9:16 mobile storyboard and
 * readonly preview distinguish valid embedded media, corrupt payloads, missing media,
 * and unportable local paths with localized messages.
 */
export function inspectMobileShotMedia(
  shot: Shot,
  project?: Project,
  locale: MobileLocale = "zh-CN",
  failedUris?: ReadonlySet<string>,
): MobileShotMediaStatus {
  const t = mobileI18n.getFixedT(locale);
  const candidates = [shot.controlPack?.firstFrameUri];
  for (const frame of [...shot.keyframes].sort((a, b) => a.timeSec - b.timeSec)) {
    candidates.push(frame.imageUri);
  }
  for (const edge of project?.canvasBindings?.edges ?? []) {
    if (edge.target === shot.id && (edge.portType === "first_frame" || edge.portType === "ref_image")) {
      candidates.push(project?.canvasBindings?.assets.find((a) => a.id === edge.source)?.imageUri);
    }
  }
  for (const charId of shot.characterPackIds ?? []) {
    const character = project?.characters.find((c) => c.id === charId);
    for (const ref of character?.refs ?? []) {
      if (ref.kind === "image") candidates.push(ref.uri);
    }
  }
  const scene = project?.scenes.find((item) => item.id === shot.sceneSpecId);
  for (const ref of scene?.refs ?? []) {
    if (ref.kind === "image") candidates.push(ref.uri);
  }
  candidates.push(shot.controlPack?.lastFrameUri);

  let hasReference = false;
  let corrupt = false;
  for (const uri of candidates) {
    if (!uri) continue;
    hasReference = true;
    if (!/^data:image\//i.test(uri)) continue;
    if (isDecodableEmbeddedImageUri(uri) && !failedUris?.has(uri)) {
      return { kind: "ready", previewUri: uri, message: t("mediaReady") };
    }
    corrupt = true;
  }
  if (corrupt) return { kind: "corrupt", message: t("mediaCorrupt") };
  if (hasReference) return { kind: "unportable", message: t("mediaUnportable") };
  return { kind: "missing", message: t("mediaMissing") };
}

function resolveShotTitle(shot: Shot, isEn: boolean): string {
  if (!shot.name) return shot.id;
  if (typeof shot.name === "string") return shot.name;
  return isEn ? shot.name.en || shot.name.zh : shot.name.zh || shot.name.en;
}

/**
 * Builds readonly timeline clips honoring `project.timeline.clips` order (`startSec`)
 * and edited `clip.durationSec` (matching `@zsx/compiler` `compileProjectSequence`).
 * Falls back to `project.shots` order only when `project.timeline.clips` is empty.
 */
export function buildMobileTimelineClips(
  project: Project | null,
  locale: MobileLocale = "zh-CN",
): TimelineClip[] {
  if (!project) return [];
  const isEn = locale === "en-US";
  const shotsById = new Map<string, Shot>();
  for (const shot of project.shots) {
    shotsById.set(shot.id, shot);
  }

  if (project.timeline.clips.length > 0) {
    const ordered = [...project.timeline.clips].sort((a, b) => a.startSec - b.startSec);
    const clips: TimelineClip[] = [];
    for (const clip of ordered) {
      const shot = shotsById.get(clip.shotId);
      if (!shot) continue;
      clips.push({
        shotId: shot.id,
        title: resolveShotTitle(shot, isEn),
        targetModel: shot.targetModel ?? "kling",
        durationSec: clip.durationSec,
        keyframes: shot.keyframes.map(toTimelineKeyframe),
      });
    }
    return clips;
  }

  return project.shots.map((shot) => ({
    shotId: shot.id,
    title: resolveShotTitle(shot, isEn),
    targetModel: shot.targetModel ?? "kling",
    durationSec: shot.durationSec,
    keyframes: shot.keyframes.map(toTimelineKeyframe),
  }));
}

/**
 * Default browser/WebView share bridge:
 * - Throws an explicit error when `navigator.clipboard.writeText` is unavailable
 *   (NEVER reports false copy success).
 * - Returns `null` from `importPhotoFromAlbum()` when no native host bridge is injected
 *   (UI opens native `<input type="file" accept="image/*" />` for local readonly preview).
 */
export function createDefaultMobileShareBridge(): MobileShareBridge {
  return {
    async copyPromptToClipboard(text: string): Promise<void> {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        throw new Error(
          "Clipboard API is unavailable in this environment; please copy manually from the text box below.",
        );
      }
      await navigator.clipboard.writeText(text);
    },
    async importPhotoFromAlbum(): Promise<null> {
      return null;
    },
    openProjectSummary(): void {
      // Handled inside MobileShellApp storyboard tab
    },
  };
}
