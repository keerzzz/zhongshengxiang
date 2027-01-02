import {
  formatSequenceExports,
  selectSequenceShots,
  productionFailure,
  toBatchPromptsText,
  type CompiledSequenceShot,
} from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { Project, ProjectCompatibilityReport } from "@zsx/spec";
import { containsPrivateDeliveryData } from "@zsx/spec";
import { Badge, Button } from "@zsx/ui";
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  Film,
  FolderHeart,
  Layers,
  Lock,
  ShieldAlert,
  Upload,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";
import { triggerFileDownload } from "../utils/download.js";
import {
  auditProjectPortableMedia,
  getDesktopPlatformBridge,
  openProjectArchiveDetailed,
  relinkProjectImage,
  serializeProjectArchive,
  ProjectArchiveError,
  type PortableMediaAuditIssue,
} from "../utils/platform-bridge.js";
import { createOrReuseGenerationRecord } from "../utils/generation-records.js";
import {
  buildProjectMediaManifest,
  prepareProjectArchive,
  replaceProjectMediaWithFile,
  type ProjectArchiveExportMode,
} from "../utils/media-manifest.js";
import { compileDeliverySequence } from "../utils/refine-adoption.js";
import { readCompiledDuration } from "../utils/project-timeline.js";
import {
  applyPortableMediaPack,
  buildPortableMediaPack,
  parsePortableMediaPack,
} from "../utils/media-intake.js";
import { MODEL_VERSIONS_BY_MODEL } from "../utils/user-settings.js";
import { RefImageUploader } from "./RefImageUploader.js";
import { TaskQueuePanel } from "./TaskQueuePanel.js";

export interface ExportViewProps {
  readonly onCommitProject?: ((previous: Project, next: Project) => Promise<boolean>) | undefined;
  readonly locale: Locale;
  readonly project: Project;
  readonly registry: LexiconRegistry;
  readonly modelVersions?: Record<string, string> | undefined;
  readonly onBackToStudio: () => void;
  readonly onJumpToShot: (shotId: string, stageMode: "canvas2d" | "stage3d") => void;
  /** A false result rejects a stale relink without replacing the current draft. */
  readonly onImportProject: (
    project: Project,
    meta?: {
      readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
      readonly report?: ProjectCompatibilityReport | undefined;
      readonly readonlyOnly?: boolean | undefined;
      /** R04: relink/update of an already-open compatibility draft keeps its compat context. */
      readonly preserveCompatibility?: boolean | undefined;
      readonly relink?: boolean | undefined;
    },
  ) => void | false | Promise<void | false>;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
  /** R04: current compatibility context so relinking never drops the read-only/unknown-field guard. */
  readonly compatibility?: {
    readonly report: ProjectCompatibilityReport;
    readonly readOnly: boolean;
  } | null | undefined;
}

interface ComfyUiControlPackBundle {
  readonly schemaVersion: "1.0.0";
  readonly projectId: string;
  readonly projectName: string;
  readonly generatedAt: string;
  readonly shots: ReadonlyArray<{
    readonly shotId: string;
    readonly clipId?: string | undefined;
    readonly refineAdoptionId?: string | undefined;
    readonly references: CompiledSequenceShot["references"];
    readonly mediaTiming: CompiledSequenceShot["mediaTiming"];
    readonly index: number;
    readonly name: string;
    readonly targetModel: string;
    readonly modelVersion?: string | undefined;
    readonly inputMode: string;
    readonly aspectRatio?: string | undefined;
    readonly assets: {
      readonly first_frame: string | null;
      readonly last_frame: string | null;
      readonly openpose: string | null;
      readonly depth: string | null;
      readonly manifest: {
        readonly width: number | null;
        readonly height: number | null;
        readonly aspectRatio: string | null;
        readonly prompt: string;
        readonly negative: string | null;
        readonly params: Record<string, unknown>;
      };
    };
  }>;
}

function buildComfyUiControlPackBundle(
  projectId: string,
  projectName: string,
  shots: readonly CompiledSequenceShot[],
): ComfyUiControlPackBundle {
  if (new Set(shots.map(shot => shot.shotId)).size !== shots.length) {
    throw new Error("Select one clip per shot before exporting a control pack.");
  }
  return {
    schemaVersion: "1.0.0",
    projectId,
    projectName,
    generatedAt: new Date().toISOString(),
    shots: shots.map((shot) => {
      const firstFrame =
        shot.references.find((r) => r.role === "first_frame")?.uri ??
        shot.controlPack?.firstFrameUri ??
        null;
      const lastFrame =
        shot.references.find((r) => r.role === "last_frame")?.uri ??
        shot.controlPack?.lastFrameUri ??
        null;
      const openpose = shot.controlPack?.openPoseUri ?? null;
      const depth = shot.controlPack?.depthMapUri ?? null;

      const effectiveRatio = shot.aspectRatio ?? shot.controlPack?.aspectRatio;
      return {
        shotId: shot.shotId,
        clipId: shot.clipId,
        refineAdoptionId: shot.refineAdoptionId,
        mediaTiming: shot.mediaTiming,
        references: shot.references,
        startSec: shot.startSec,
        durationSec: shot.durationSec,
        index: shot.index,
        name: shot.name,
        targetModel: shot.targetModel,
        ...(shot.modelVersion !== undefined ? { modelVersion: shot.modelVersion } : {}),
        inputMode: shot.inputMode,
        ...(effectiveRatio !== undefined ? { aspectRatio: effectiveRatio } : {}),
        assets: {
          first_frame: firstFrame,
          last_frame: lastFrame,
          openpose,
          depth,
          manifest: {
            width: shot.controlPack?.width ?? null,
            height: shot.controlPack?.height ?? null,
            aspectRatio: shot.aspectRatio ?? shot.controlPack?.aspectRatio ?? null,
            prompt: shot.compileResult.prompt,
            negative: shot.compileResult.negative ?? null,
            params: shot.compileResult.params,
          },
        },
      };
    }),
  };
}

export { BLOB_REVOKE_DELAY_MS, triggerFileDownload } from "../utils/download.js";

function sanitizeFilenameSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "zhongshengxiang-project";
}

function formatTimeRange(startSec: number, endSec: number): string {
  return `${startSec.toFixed(1)}s–${endSec.toFixed(1)}s`;
}

/**
 * Step 4 Director Overview & Export View (`/export`).
 * Compiles the full project sequence via `@zsx/compiler`, enforces fail-closed
 * director gates when any shot is blocked, and provides whole-film deliverables
 * plus editable `.zsx.json` archive export/import.
 */
export function ExportView({
  onCommitProject,
  locale,
  project,
  registry,
  modelVersions,
  onBackToStudio,
  onJumpToShot,
  onImportProject,
  preservedUnknown,
  compatibility,
}: ExportViewProps) {
  const { t } = useTranslation();
  const archiveInputRef = useRef<HTMLInputElement | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    readonly kind: "success" | "error";
    readonly text: string;
  } | null>(null);

  const projectTitle =
    typeof project.name === "string"
      ? project.name
      : locale === "en-US"
        ? project.name.en
        : project.name.zh;
  const fileSlug = sanitizeFilenameSlug(project.id || projectTitle);

  const effectiveModelVersions = useMemo<Record<string, string>>(() => {
    const merged: Record<string, string> = {};
    for (const [modelId, versions] of Object.entries(MODEL_VERSIONS_BY_MODEL)) {
      const first = versions[0];
      if (first) {
        merged[modelId] = first;
      }
    }
    if (modelVersions) {
      for (const [modelId, ver] of Object.entries(modelVersions)) {
        if (ver) {
          merged[modelId] = ver;
        }
      }
    }
    return merged;
  }, [modelVersions]);

  const allClips = useMemo(() => compileDeliverySequence(project, registry, {
    modelVersions: effectiveModelVersions, language: locale === "en-US" ? "en" : "zh",
  }), [effectiveModelVersions, locale, project, registry]);
  const [chosen, setChosen] = useState("");
  const clipKey = (shot: CompiledSequenceShot) => JSON.stringify([project.id, shot.shotId, shot.clipId]);
  const sequence = useMemo(() => !chosen ? allClips :
    selectSequenceShots(allClips, allClips.shots.filter(shot => clipKey(shot) === chosen)),
    [allClips, chosen, project.id]);
  const duplicateShots = new Set(sequence.shots.map(item => item.shotId)).size !== sequence.shots.length;
  const frozen = sequence.shots.some(item => project.shots.find(shot => shot.id === item.shotId)?.finalized);
  const [downloading, setDownloading] = useState(false);

  const exportsBundle = useMemo(
    () => formatSequenceExports(sequence, project),
    [project, sequence],
  );

  const blockedShots = useMemo(
    () => sequence.shots.filter((s) => productionFailure(s.compileResult) !== undefined),
    [sequence.shots],
  );

  const privateDelivery = useMemo(() => containsPrivateDeliveryData(sequence), [sequence]);
  const canExport = sequence.diagnostics.canExport && !privateDelivery && !frozen;
  const canDownload = canExport && !downloading;
  const canExportLegacy = canDownload && !duplicateShots && exportsBundle.manifest.ok;

  const showToast = (kind: "success" | "error", text: string) => {
    setStatusNotice({ kind, text });
  };

  const handleCopyText = async (text: string) => {
    if (!canExport) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast("success", t("exportCopiedToast"));
    } catch {
      showToast("error", t("exportCopyFailed"));
    }
  };

  // A preview has no side effects. Only an explicit file request freezes a version and
  // records an initiation event. It is never counted as a model call or successful render.
  const download = async (ext: string, body: string | object, mime: string) => {
    if (!canDownload) return;
    setDownloading(true);
    try {
      const deliveryId = crypto.randomUUID();
      const at = new Date().toISOString();
      let next = project;
      if (onCommitProject) {
        for (const item of sequence.shots) {
          const shot = project.shots.find(s => s.id === item.shotId);
          if (!shot || shot.finalized || productionFailure(item.compileResult)) return;
          const captured = createOrReuseGenerationRecord(next, {
            project: next, shot, clipId: item.clipId, targetModel: item.targetModel,
            routedModel: item.compileResult.model, modelVersion: item.modelVersion, inputMode: item.inputMode,
            generationDurationSec: readCompiledDuration(item.compileResult) ??
              (typeof item.compileResult.params["duration"] === "number" ? item.compileResult.params["duration"] : undefined),
            language: locale === "en-US" ? "en" : "zh", prompt: item.compileResult.prompt,
            negative: item.compileResult.negative, params: item.compileResult.params,
            references: item.references, refineAdoptionId: item.refineAdoptionId, createdAt: at,
            lexiconRef: project.compiledLexiconRef ?? project.availableLexiconRef ?? project.lexiconRef,
          });
          next = { ...captured.project, generationRecords: captured.project.generationRecords!.map(record =>
            record.id === captured.record.id ? { ...record, events: [...record.events ?? [],
              { type: "download_initiated", at, reason: ext, note: deliveryId }] } : record) };
        }
        if (!await onCommitProject(project, next)) {
          showToast("error", locale === "en-US" ? "Save failed. Download stopped." : "保存失败，下载已停止。");
          return;
        }
      }
      const suffix = chosen ? "-clip-" + (sequence.shots[0]!.index + 1) : "";
      const filename = fileSlug + suffix + "." + ext;
      triggerFileDownload(filename, typeof body === "string" ? body : JSON.stringify({ ...body, deliveryId }, null, 2), mime + ";charset=utf-8");
      showToast("success", t("exportDownloadedToast", { file: filename }));
    } catch (error) {
      showToast("error", t("exportSaveFailed", { reason: error instanceof Error ? error.message : String(error) }));
    } finally {
      setDownloading(false);
    }
  };
  const handleDownloadManifest = () => {
    if (canExportLegacy && exportsBundle.manifest.ok) void download("zsx-manifest.json", exportsBundle.manifest.manifest, "application/json");
  };
  const handleDownloadMarkdown = () => void download("md", exportsBundle.markdown, "text/markdown");
  const handleDownloadCsv = () => void download("csv", exportsBundle.csv, "text/csv");
  const handleDownloadControlPack = () => {
    if (canExportLegacy) void download("comfyui-control-pack.json",
      buildComfyUiControlPackBundle(project.id, sequence.projectName, sequence.shots), "application/json");
  };
  const handleDownloadFcpxml = () => void download("fcpxml", exportsBundle.fcpxml, "application/xml");

  const handleBatchCopyPrompts = async () => {
    if (!canExport) {
      return;
    }
    const text = toBatchPromptsText(sequence);
    await handleCopyText(text);
  };

  const desktopBridge = getDesktopPlatformBridge();
  const unportableMediaIssues = useMemo(() => auditProjectPortableMedia(project), [project]);

  const [relinking, setRelinking] = useState<PortableMediaAuditIssue | null>(null);
  const [replacement, setReplacement] = useState("");
  const [packNotice, setPackNotice] = useState<string | null>(null);
  const packReadRef = useRef(0);
  const selectedIssue = relinking && unportableMediaIssues.includes(relinking) ? relinking : null;

  const staleRelinkNotice = locale === "en-US"
    ? "The project changed. Nothing was applied. Please try again."
    : "工程已更新，本次未应用，请重试。";
  // Both media paths must preserve the compatibility context of the open draft.
  const commitRelink = (nextProject: Project) => onImportProject(nextProject, {
    ...(preservedUnknown !== undefined ? { preservedUnknown } : {}),
    ...(compatibility?.report !== undefined ? { report: compatibility.report } : {}),
    readonlyOnly: Boolean(compatibility?.readOnly),
    preserveCompatibility: true,
    relink: true,
  });

  const applyReplacement = async () => {
    if (!selectedIssue || !replacement.startsWith("data:image/")) return;
    try {
      // R04: replacement must create a NEW reference version (recomputed sha256/size/mime,
      // license reset to unknown, original_uri/relinked_at recorded) and must not inherit the
      // previous verified fingerprint. Use the manifest-aware replace when the slot is known.
      let nextProject: Project;
      const existingEntry = (project.mediaManifest ?? []).find((item) => item.id === selectedIssue.id);
      const entry =
        existingEntry ??
        (await buildProjectMediaManifest(project)).find((item) => item.id === selectedIssue.id);
      if (entry) {
        const bytes = (() => {
          const comma = replacement.indexOf(",");
          const bin = atob(comma >= 0 ? replacement.slice(comma + 1) : replacement);
          return Uint8Array.from(bin, (c) => c.charCodeAt(0));
        })();
        const result = await replaceProjectMediaWithFile(project, entry, {
          name: `relink.${replacement.startsWith("data:image/png") ? "png" : "jpg"}`,
          mimeType: replacement.slice(5, replacement.indexOf(";")) || "image/png",
          bytes,
        });
        if (!result.ok) {
          showToast("error", t("exportRelinkFailed"));
          return;
        }
        nextProject = result.project;
      } else {
        nextProject = relinkProjectImage(project, selectedIssue, replacement);
      }
      if (await commitRelink(nextProject) === false) {
        showToast("error", staleRelinkNotice);
        return;
      }
      setRelinking(null);
      setReplacement("");
      showToast("success", t("exportRelinked"));
    } catch {
      showToast("error", t("exportRelinkFailed"));
    }
  };

  const handleDownloadArchive = async (mode: ProjectArchiveExportMode = "backup") => {
    const filename = mode === "share" ? `${fileSlug}.share.zsx.json` : `${fileSlug}.zsx.json`;
    let serialized: string;
    try {
      // R12/R14: backup strips sensitive signatures only (keeps local paths for relink);
      // share strips all non-portable/sensitive URIs and never embeds duplicate media in the manifest.
      const prepared = await prepareProjectArchive(project, { mode, preservedUnknown });
      serialized = serializeProjectArchive(prepared.project, preservedUnknown);
      if (mode === "share" && prepared.sanitized) {
        showToast("success", t("exportShareSanitizedToast", {
          defaultValue: locale === "en-US" ? "Exported a sanitized share copy." : "已净化本机路径与敏感签名后导出。",
        }));
      }
    } catch (err) {
      showToast(
        "error",
        t("exportSaveFailed", { reason: err instanceof Error ? err.message : String(err) }),
      );
      return;
    }

    if (desktopBridge) {
      try {
        const savedPath = await desktopBridge.projectArchive.pickSaveArchive(filename, serialized);
        if (!savedPath) {
          showToast(
            "error",
            t("projectSaveCancelled"),
          );
          return;
        }
        showToast("success", t("exportSavedArchive", { file: savedPath }));
      } catch (err) {
        showToast(
          "error",
          t("exportSaveFailed", { reason: err instanceof Error ? err.message : String(err) }),
        );
      }
      return;
    }

    triggerFileDownload(filename, serialized, "application/json;charset=utf-8");
    showToast("success", t("exportDownloadedToast", { file: filename }));
  };

  const handleArchiveImport = async (file?: File) => {
    try {
      const detailed = await openProjectArchiveDetailed(file);
      if (!detailed) {
        showToast("error", t("projectOpenCancelled"));
        return;
      }
      const parsed = detailed.project;
      const opened = await onImportProject(parsed, {
        ...(detailed.preservedUnknown !== undefined
          ? { preservedUnknown: detailed.preservedUnknown }
          : {}),
        report: detailed.report,
        readonlyOnly: false,
      });
      if (opened === false) return;
      const importedTitle =
        typeof parsed.name === "string"
          ? parsed.name
          : locale === "en-US"
            ? parsed.name.en
            : parsed.name.zh;
      if (detailed.report.unknownPaths.length > 0) {
        showToast(
          "error",
          t("projectUnknownFieldsNotice", { count: detailed.report.unknownPaths.length }),
        );
      } else if (detailed.report.kind === "legacy") {
        showToast("success", t("projectLegacyMigratedNotice", { version: detailed.report.version }));
      } else {
        showToast(
          "success",
          t("exportImportSuccess", { title: importedTitle, shots: parsed.shots.length }),
        );
      }
    } catch (err) {
      if (err instanceof ProjectArchiveError && err.code === "too_large") {
        showToast("error", t("fileTooLargeError", { maxMb: 25 }));
        return;
      }
      if (err instanceof ProjectArchiveError && err.code === "future_version") {
        showToast("error", t("projectFutureVersionDesc"));
        return;
      }
      showToast(
        "error",
        t("exportImportFailed", {
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  };

  const hasDiagnostics =
    sequence.diagnostics.aspectRatioDrift ||
    sequence.diagnostics.unresolvedReferenceUris.length > 0 ||
    sequence.diagnostics.retiredModelFallbacks.length > 0;

  return (
    <div
      data-testid="export-view"
      className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 overflow-y-auto p-6"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-5">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Download className="h-4 w-4 text-[var(--zsx-accent)]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-[var(--zsx-text-primary)]">
              {t("viewExport")}
            </h2>
            <Badge variant="muted" className="zsx-mono text-[10px]">
              {project.version}
            </Badge>
            <Badge
              data-testid="export-gate-status"
              variant={canExport ? "default" : "danger"}
              className="gap-1 text-[10px]"
            >
              {canExport ? (
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              ) : (
                <Lock className="h-3 w-3" aria-hidden="true" />
              )}
              <span>{canExport ? t("exportGateReady") : t("exportGateBlocked")}</span>
            </Badge>
          </div>
          <p className="text-xs text-[var(--zsx-text-secondary)]">
            {t("exportSubtitle", { title: projectTitle })}
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={onBackToStudio}
          className="gap-1.5"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t("exportBackToStudio")}</span>
        </Button>
      </div>

      {/* Top Summary Cards */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-4">
          <div className="flex items-center gap-1.5 text-xs text-[var(--zsx-text-secondary)]">
            <Film className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportShotsCardTitle")}</span>
          </div>
          <div className="zsx-mono text-lg font-semibold text-[var(--zsx-text-primary)]">
            {t("studioShotsSummary", {
              count: sequence.diagnostics.shotCount,
              totalSec: sequence.diagnostics.totalDurationSec,
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-4">
          <div className="flex items-center gap-1.5 text-xs text-[var(--zsx-text-secondary)]">
            <FolderHeart className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportBibleCardTitle")}</span>
          </div>
          <div className="zsx-mono text-lg font-semibold text-[var(--zsx-text-primary)]">
            {t("projectBibleSummary", {
              chars: project.characters.length,
              scenes: project.scenes.length,
              styles: project.styleBibleIds?.length ?? 0,
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-4">
          <div className="flex items-center gap-1.5 text-xs text-[var(--zsx-text-secondary)]">
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportStatusCardTitle")}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="default" className="zsx-mono text-[11px]">
              {t("exportReadyCount", { count: sequence.diagnostics.readyCount })}
            </Badge>
            <Badge
              variant={sequence.diagnostics.warningShotCount > 0 ? "warning" : "muted"}
              className="zsx-mono text-[11px]"
            >
              {t("exportWarnCount", { count: sequence.diagnostics.warningShotCount })}
            </Badge>
            <Badge
              variant={sequence.diagnostics.blockedShotCount > 0 ? "danger" : "muted"}
              className="zsx-mono text-[11px]"
            >
              {t("exportBlockedCount", { count: sequence.diagnostics.blockedShotCount })}
            </Badge>
          </div>
        </div>
      </div>

      {/* Cross-Shot Diagnostics */}
      {hasDiagnostics && (
        <div
          data-testid="export-cross-shot-diagnostics"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--zsx-warning)]/40 bg-[var(--zsx-warning)]/10 px-4 py-2.5 text-xs text-[var(--zsx-text-primary)]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--zsx-warning)]" aria-hidden="true" />
          {sequence.diagnostics.aspectRatioDrift && (
            <Badge variant="warning" className="text-[11px]">
              {t("exportDiagAspectDrift", {
                ratios: sequence.diagnostics.distinctAspectRatios.join(" / "),
              })}
            </Badge>
          )}
          {sequence.diagnostics.unresolvedReferenceUris.length > 0 && (
            <Badge variant="warning" className="text-[11px]">
              {t("exportDiagUnresolvedRefs", {
                count: sequence.diagnostics.unresolvedReferenceUris.length,
              })}
            </Badge>
          )}
          {sequence.diagnostics.retiredModelFallbacks.length > 0 && (
            <Badge variant="muted" className="text-[11px]">
              {t("exportDiagRetiredModels", {
                items: sequence.diagnostics.retiredModelFallbacks.join(", "),
              })}
            </Badge>
          )}
        </div>
      )}

      {/* Fail-Closed Director Gate Banner */}
      {!canExport && (
        <div
          data-testid="export-fail-closed-banner"
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-[var(--zsx-danger)]/60 bg-[var(--zsx-danger)]/10 p-4"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--zsx-danger)]" aria-hidden="true" />
            <div className="flex flex-col gap-1">
              <div className="text-sm font-semibold text-[var(--zsx-danger)]">
                {t("exportFailClosedTitle")}
              </div>
              <p className="text-xs text-[var(--zsx-text-secondary)]">
                {frozen
                  ? locale === "en-US" ? "Derive an editable draft from the finalized shot first." : "已定版镜头仅供查看，请先派生草稿。"
                  : privateDelivery
                  ? locale === "en-US"
                    ? "Remove private paths, credentials and signed URLs from the selected clips before delivery."
                    : "所选片段含本机路径、凭据或签名地址，请移除或重连素材后再交付。"
                  : sequence.shots.length === 0
                    ? t("exportFailClosedEmpty")
                    : t("exportFailClosedDesc", { count: blockedShots.length })}
              </p>
            </div>
          </div>

          {blockedShots.length > 0 && (
            <div className="flex flex-col gap-2 pl-6">
              {blockedShots.map((shot) => (
                <div
                  key={clipKey(shot)}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--zsx-danger)]/30 bg-[var(--zsx-bg-panel)] px-3 py-2 text-xs"
                >
                  <div className="flex flex-col gap-0.5">
                    <span className="font-medium text-[var(--zsx-text-primary)]">
                      #{shot.index + 1} {shot.name} ({shot.shotId})
                    </span>
                    <span className="text-[11px] text-[var(--zsx-danger)]">
                      {shot.compileResult.productionIssues?.map(issue => issue.message).join(" · ")}
                      {shot.compileResult.blocked
                        .map((b) => `${b.ruleId}: ${b.message}`)
                        .join(" · ")}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid={`export-jump-studio-${shot.shotId}`}
                      onClick={() => onJumpToShot(shot.shotId, "canvas2d")}
                      className="h-7 gap-1 px-2.5 text-[11px]"
                    >
                      <Clapperboard className="h-3 w-3" aria-hidden="true" />
                      <span>{t("exportJumpStudio")}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid={`export-jump-stage3d-${shot.shotId}`}
                      onClick={() => onJumpToShot(shot.shotId, "stage3d")}
                      className="h-7 gap-1 px-2.5 text-[11px]"
                    >
                      <Box className="h-3 w-3" aria-hidden="true" />
                      <span>{t("exportJumpStage3d")}</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Cross-Device Media Relink Warning */}
      {unportableMediaIssues.length > 0 && (
        <div
          role="alert"
          data-testid="export-media-relink-banner"
          className="flex flex-col gap-1.5 rounded-xl border border-[var(--zsx-warning)]/50 bg-[var(--zsx-warning)]/10 px-4 py-3 text-xs text-[var(--zsx-text-primary)]"
        >
          <div className="flex items-center gap-2 font-semibold text-[var(--zsx-warning)]">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {t("exportRelinkNotice", { count: unportableMediaIssues.length })}
            </span>
          </div>
          <ul className="max-h-48 overflow-y-auto text-[11px] text-[var(--zsx-text-secondary)]">
            {unportableMediaIssues.map((issue, index) => (
              <li key={index} className="flex items-center justify-between gap-3 py-1">
                <span className="zsx-mono break-all">{issue.ownerKind} · {issue.ownerId}.{issue.field}</span>
                {issue.mediaKind === "image" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="export-relink-image"
                    aria-expanded={selectedIssue === issue}
                    aria-label={t("exportRelinkImage") + " · " + issue.ownerId + "." + issue.field}
                    onClick={() => {
                      setReplacement("");
                      setRelinking(selectedIssue === issue ? null : issue);
                    }}
                  >
                    {selectedIssue === issue ? t("exportCancelRelink") : t("exportRelinkImage")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {selectedIssue && (
            <div className="flex flex-col items-start gap-2">
              <span>{selectedIssue.ownerId}.{selectedIssue.field}</span>
              <RefImageUploader
                key={unportableMediaIssues.indexOf(selectedIssue)}
                value={replacement}
                onChange={setReplacement}
                testIdPrefix="export-relink"
                localOnly
              />
              <Button size="sm" disabled={!replacement} data-testid="export-confirm-relink" onClick={() => void applyReplacement()}>
                {t("exportConfirmRelink")}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Status Notice */}
      {statusNotice && (
        <div
          role="status"
          data-testid="export-status-notice"
          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
            statusNotice.kind === "error"
              ? "border-[var(--zsx-danger)]/60 bg-[var(--zsx-danger)]/10 text-[var(--zsx-danger)]"
              : "border-[var(--zsx-accent)]/50 bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
          }`}
        >
          <span>{statusNotice.text}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-[11px] underline opacity-80 hover:opacity-100"
          >
            {t("closeLabel")}
          </button>
        </div>
      )}

      {/* 5 Whole-Film Deliverables + Project Archive Import */}
      <div
        data-testid="export-deliverables-bar"
        className="flex flex-col gap-3 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-4"
      >
        <div className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
          {t("exportDeliverablesTitle")}
        </div>
        {allClips.shots.length > 1 && <label className="flex flex-wrap items-center gap-3 text-xs">
          {locale === "en-US" ? "Delivery scope" : "交付范围"}
          <select value={chosen} onChange={event => setChosen(event.target.value)} disabled={downloading}
            data-testid="export-clip-select" className="max-w-full rounded border bg-[var(--zsx-bg-elevated)] p-1.5">
            <option value="">{locale === "en-US" ? "All clips" : "全部片段"}</option>
            {allClips.shots.map(item => <option key={clipKey(item)} value={clipKey(item)}>
              #{item.index + 1} · {item.name} · {item.startSec}s → {item.endSec}s · {item.durationSec}s
            </option>)}
          </select>
        </label>}
        {duplicateShots && <p data-testid="export-choose-clip" className="text-xs text-[var(--zsx-warning)]">
          {locale === "en-US" ? "Select one clip for the production manifest or control pack. Older nodes only read the first matching shot."
            : "旧节点只读取同镜头的第一段。下载生产清单或控制包前，请选定一个片段。"}
        </p>}
        {frozen && <p className="text-xs">{locale === "en-US" ? "Derive an editable draft from the finalized shot first." : "已定版镜头仅供查看，请先派生草稿。"}</p>}

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="default"
            disabled={!canExportLegacy}
            data-testid="export-download-manifest"
            onClick={handleDownloadManifest}
            className="gap-1.5"
          >
            <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportBtnManifest")}</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            disabled={!canExport}
            data-testid="export-copy-batch-prompts"
            onClick={() => void handleBatchCopyPrompts()}
            className="gap-1.5"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportBtnBatchPrompts")}</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            disabled={!canDownload}
            data-testid="export-download-md"
            onClick={handleDownloadMarkdown}
            className="gap-1.5"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportBtnMarkdown")}</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            disabled={!canDownload}
            data-testid="export-download-csv"
            onClick={handleDownloadCsv}
            className="gap-1.5"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportBtnCsv")}</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            disabled={!canExportLegacy}
            data-testid="export-download-control-pack"
            onClick={handleDownloadControlPack}
            className="gap-1.5"
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportBtnControlPack")}</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            disabled={!canDownload}
            data-testid="export-download-fcpxml"
            onClick={handleDownloadFcpxml}
            className="gap-1.5"
          >
            <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportBtnFcpxml")}</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            data-testid="export-download-archive"
            onClick={() => void handleDownloadArchive("backup")}
            className="gap-1.5"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportBtnArchiveExport")}</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            data-testid="export-import-archive-btn"
            onClick={() => {
              if (desktopBridge) void handleArchiveImport();
              else archiveInputRef.current?.click();
            }}
            className="gap-1.5"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportBtnArchiveImport")}</span>
          </Button>

          <input
            ref={archiveInputRef}
            type="file"
            accept=".json,.zsx.json,application/json"
            data-testid="export-import-archive-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void handleArchiveImport(file);
            }}
            className="hidden"
          />
        </div>

        {/* R12: separate row so the primary deliverables layout stays stable */}
        {/* B1: embedded media with fingerprint verification */}
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--zsx-border-subtle)] pt-2">
          <span className="text-[11px] text-[var(--zsx-text-secondary)]">
            {locale === "en-US"
              ? "Portable media packs include local images and retake videos. Only matching files can restore retake history."
              : "便携媒体包内嵌本地图片和返修视频。恢复返修历史时只接受摘要匹配的原文件。"}
          </span>
          <Button
            size="sm"
            variant="outline"
            data-testid="export-download-media-pack"
            onClick={() => {
              void (async () => {
                try {
                  const manifest = (await buildProjectMediaManifest(project)).map((entry) => ({
                    ...entry,
                    relativeRef: entry.relativeRef,
                  }));
                  const built = buildPortableMediaPack(project, manifest);
                  triggerFileDownload(
                    `${fileSlug}.zsx-media-pack.json`,
                    JSON.stringify(built.pack, null, 2),
                    "application/json;charset=utf-8",
                  );
                  setPackNotice(
                    locale === "en-US"
                      ? `Exported portable media pack (${built.pack.entries.length} embedded, ${built.skipped.length} skipped).`
                      : `已导出便携媒体包（内嵌 ${built.pack.entries.length} 项，跳过 ${built.skipped.length} 项）。`,
                  );
                } catch (err) {
                  setPackNotice(err instanceof Error ? err.message : String(err));
                }
              })();
            }}
            className="gap-1.5"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{locale === "en-US" ? "Portable media pack" : "便携媒体包"}</span>
          </Button>
          <input
            type="file"
            accept=".json,application/json"
            data-testid="export-import-media-pack-input"
            className="hidden"
            id="export-import-media-pack-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              const reader = new FileReader();
              const applyPack = async () => {
                if (typeof reader.result !== "string") return;
                const readId = ++packReadRef.current;
                try {
                  const parsedPack = parsePortableMediaPack(JSON.parse(reader.result) as unknown);
                  if (!parsedPack.ok) {
                    setPackNotice(parsedPack.error);
                    return;
                  }
                  const applied = applyPortableMediaPack(project, parsedPack.pack);
                  if (applied.reason === "project_mismatch") {
                    setPackNotice(locale === "en-US"
                      ? "This media pack belongs to another project. Open the original project to apply it."
                      : "此媒体包属于其他工程，请打开原工程后再应用。");
                    return;
                  }
                  if (applied.appliedSlotIds.length > 0 && await commitRelink(applied.project) === false) {
                    setPackNotice(staleRelinkNotice);
                    return;
                  }
                  // An earlier save may finish after another read has reported a conflict.
                  if (readId !== packReadRef.current) return;
                  setPackNotice(
                    locale === "en-US"
                      ? `Applied portable media pack (${applied.appliedSlotIds.length} applied, ${applied.skippedSlotIds.length} skipped).`
                      : `已应用便携媒体包（应用 ${applied.appliedSlotIds.length} 项，跳过 ${applied.skippedSlotIds.length} 项）。`,
                  );
                } catch (err) {
                  if (readId !== packReadRef.current) return;
                  setPackNotice(err instanceof Error ? err.message : String(err));
                }
              };
              reader.onload = () => void applyPack();
              reader.readAsText(file);
            }}
          />
          <Button
            size="sm"
            variant="outline"
            data-testid="export-import-media-pack-btn"
            onClick={() => {
              const input = document.getElementById("export-import-media-pack-input") as HTMLInputElement | null;
              input?.click();
            }}
            className="gap-1.5"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{locale === "en-US" ? "Apply media pack" : "应用媒体包"}</span>
          </Button>
        </div>
        {packNotice && (
          <div data-testid="export-media-pack-notice" role="status" className="text-[11px] text-[var(--zsx-text-secondary)]">
            {packNotice}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--zsx-border-subtle)] pt-2">
          <span className="text-[11px] text-[var(--zsx-text-secondary)]">
            {locale === "en-US"
              ? "Share copy strips local paths and signed URLs; backup keeps local paths for relink."
              : "可分享副本会剥离本机路径与签名 URL；备份保留本机路径以便重连。"}
          </span>
          <Button
            size="sm"
            variant="outline"
            data-testid="export-download-share-archive"
            onClick={() => void handleDownloadArchive("share")}
            className="gap-1.5"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("exportBtnShareCopy", { defaultValue: locale === "en-US" ? "Export share copy" : "导出可分享副本" })}</span>
          </Button>
        </div>
      </div>

      {/* C1/T16: offline delivery manifest, external backfill and task queue */}
      <div data-testid="export-task-queue-section" className="rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2">
        <TaskQueuePanel
          key={project.id}
          locale={locale}
          project={project}
          registry={registry}
          sequence={sequence}
          onCommitProject={onCommitProject}
          remoteConfigured={false}
        />
      </div>

      {/* Director Shot Matrix */}
      <div
        data-testid="export-shot-matrix"
        className="flex flex-col gap-3 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--zsx-text-primary)]">
            {t("exportMatrixTitle")}
          </h3>
          <span className="zsx-mono text-xs text-[var(--zsx-text-secondary)]">
            {t("exportMatrixCount", { count: sequence.shots.length })}
          </span>
        </div>

        {sequence.shots.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--zsx-border-subtle)] p-6 text-center text-xs text-[var(--zsx-text-secondary)]">
            {t("exportEmptyShots")}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {sequence.shots.map((shot) => {
              const isBlocked = productionFailure(shot.compileResult) !== undefined;
              const hasWarnings = shot.compileResult.warnings.length > 0;
              const hasControlPack = Boolean(shot.controlPack);
              const completenessPills = [
                { key: "D1", ok: shot.completeness.hasSubject },
                { key: "D2", ok: shot.completeness.hasWorld },
                { key: "D3", ok: shot.completeness.hasCamera },
                { key: "SND", ok: shot.completeness.hasSound },
              ];

              return (
                <div
                  key={clipKey(shot)}
                  data-testid={`export-shot-row-${shot.shotId}`}
                  className={`flex flex-col gap-3 rounded-xl border p-4 ${
                    isBlocked
                      ? "border-[var(--zsx-danger)]/60 bg-[var(--zsx-danger)]/5"
                      : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)]"
                  }`}
                >
                  {/* Row Top Metadata */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="muted" className="zsx-mono text-[11px]">
                        #{shot.index + 1}
                      </Badge>
                      <span className="zsx-mono text-xs text-[var(--zsx-text-secondary)]">
                        {formatTimeRange(shot.startSec, shot.endSec)} ({shot.durationSec}s)
                      </span>
                      <span className="text-sm font-semibold text-[var(--zsx-text-primary)]">
                        {shot.name}
                      </span>
                      <span className="zsx-mono text-[11px] text-[var(--zsx-text-muted)]">
                        {shot.shotId}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="muted" className="zsx-mono text-[10px]">
                        {shot.targetModel}
                        {shot.modelVersion ? ` @ ${shot.modelVersion}` : ""}
                      </Badge>
                      <Badge variant="muted" className="zsx-mono text-[10px]">
                        {shot.inputMode}
                      </Badge>
                      {shot.aspectRatio && (
                        <Badge variant="muted" className="zsx-mono text-[10px]">
                          {shot.aspectRatio}
                        </Badge>
                      )}
                      {isBlocked ? (
                        <Badge variant="danger" className="text-[10px]">
                          {t("exportStatusBlocked", { count: shot.compileResult.blocked.length + (shot.compileResult.productionIssues?.length ?? 0) })}
                        </Badge>
                      ) : hasWarnings ? (
                        <Badge variant="warning" className="text-[10px]">
                          {t("exportStatusWarn", { count: shot.compileResult.warnings.length })}
                        </Badge>
                      ) : (
                        <Badge variant="default" className="text-[10px]">
                          {t("exportStatusReady")}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* Completeness, ControlPack/Refs, Dialogue */}
                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--zsx-text-secondary)]">
                    <div className="flex items-center gap-1">
                      <span className="mr-1 font-medium">{t("exportColCompleteness")}:</span>
                      {completenessPills.map((pill) => (
                        <Badge
                          key={pill.key}
                          variant={pill.ok ? "default" : "muted"}
                          className="zsx-mono px-1.5 py-0 text-[10px]"
                        >
                          {pill.key}
                        </Badge>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="font-medium">{t("exportColControlPack")}:</span>
                      <Badge variant={hasControlPack ? "default" : "muted"} className="text-[10px]">
                        {shot.controlPack
                          ? t("exportControlPackPresent", {
                              width: shot.controlPack.width,
                              height: shot.controlPack.height,
                            })
                          : t("exportNoControlPack")}
                      </Badge>
                      {shot.references.length > 0 && (
                        <Badge variant="muted" className="text-[10px]">
                          {t("exportRefsCount", { count: shot.references.length })}
                        </Badge>
                      )}
                    </div>

                    {shot.dialogue.length > 0 && (
                      <div className="flex items-center gap-1">
                        <span className="font-medium">{t("exportColDialogue")}:</span>
                        <span className="text-[var(--zsx-text-primary)]">
                          {shot.dialogue
                            .map((d) => `${d.speaker ? `${d.speaker}: ` : ""}${d.text}`)
                            .join(" / ")}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Prompt & Params */}
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
                        {t("exportColPrompt")}
                      </span>
                      <pre data-testid="export-compiled-prompt" className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2.5 text-xs text-[var(--zsx-text-primary)]">
                        {isBlocked
                          ? t("exportPromptBlockedPlaceholder")
                          : shot.compileResult.prompt || "-"}
                      </pre>
                    </div>

                    <div className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-[var(--zsx-text-secondary)]">
                        {t("exportColParams")}
                      </span>
                      <pre data-testid="export-compiled-params" className="zsx-mono max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2.5 text-[11px] text-[var(--zsx-text-secondary)]">
                        {JSON.stringify(shot.compileResult.params, null, 2)}
                      </pre>
                    </div>
                  </div>

                  {/* Per-Shot Warnings / Blocked Details */}
                  {(isBlocked || hasWarnings) && (
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      {shot.compileResult.blocked.map((b) => (
                        <Badge key={`${b.ruleId}:${b.message}`} variant="danger" className="text-[10px]">
                          {b.ruleId}: {b.message}
                        </Badge>
                      ))}
                      {shot.compileResult.warnings.map((w, wIdx) => (
                        <Badge key={`${w.code}-${wIdx}`} variant="warning" className="text-[10px]">
                          {w.code}: {w.message}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {/* Row Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--zsx-border-subtle)] pt-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!canExport}
                        data-testid={`export-shot-copy-prompt-${shot.shotId}`}
                        onClick={() => void handleCopyText(shot.compileResult.prompt)}
                        className="h-7 gap-1 px-2 text-[11px]"
                      >
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>{t("exportCopyPrompt")}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!canExport}
                        data-testid={`export-shot-copy-params-${shot.shotId}`}
                        onClick={() =>
                          void handleCopyText(JSON.stringify(shot.compileResult.params, null, 2))
                        }
                        className="h-7 gap-1 px-2 text-[11px]"
                      >
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>{t("exportCopyParams")}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!canExport}
                        data-testid={`export-shot-copy-json-${shot.shotId}`}
                        onClick={() =>
                          void handleCopyText(
                            JSON.stringify(
                              {
                                projectId: project.id,
                                shotId: shot.shotId,
                                clipId: shot.clipId,
                                refineAdoptionId: shot.refineAdoptionId,
                                negative: shot.compileResult.negative,
                                mediaTiming: shot.mediaTiming,
                                index: shot.index,
                                name: shot.name,
                                startSec: shot.startSec,
                                endSec: shot.endSec,
                                durationSec: shot.durationSec,
                                targetModel: shot.targetModel,
                                modelVersion: shot.modelVersion,
                                inputMode: shot.inputMode,
                                aspectRatio: shot.aspectRatio,
                                prompt: shot.compileResult.prompt,
                                params: shot.compileResult.params,
                                references: shot.references,
                                controlPack: shot.controlPack,
                                dialogue: shot.dialogue,
                              },
                              null,
                              2,
                            ),
                          )
                        }
                        className="h-7 gap-1 px-2 text-[11px]"
                      >
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>{t("exportCopyFullJson")}</span>
                      </Button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        data-testid={`export-shot-jump-studio-${shot.shotId}`}
                        onClick={() => onJumpToShot(shot.shotId, "canvas2d")}
                        className="h-7 gap-1 px-2 text-[11px]"
                      >
                        <Clapperboard className="h-3 w-3" aria-hidden="true" />
                        <span>{t("exportJumpStudio")}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        data-testid={`export-shot-jump-stage3d-${shot.shotId}`}
                        onClick={() => onJumpToShot(shot.shotId, "stage3d")}
                        className="h-7 gap-1 px-2 text-[11px]"
                      >
                        <Box className="h-3 w-3" aria-hidden="true" />
                        <span>{t("exportJumpStage3d")}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
