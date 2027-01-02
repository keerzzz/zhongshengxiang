import { decodeDataUrlBytes, type Project } from "@zsx/spec";
import { Badge, Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@zsx/ui";
import { AlertTriangle, Check, ImagePlus, Link2, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent } from "react";
import type { Locale } from "../i18n.js";
import {
  addProjectMediaAsset,
  evaluateExternalMediaLink,
  evaluateLocalMediaIntake,
  extractWebpageImageCandidates,
  projectMediaAssetDependencies,
  removeProjectMediaAsset,
  updateProjectMediaAsset,
  type MediaIntakeCandidate,
} from "../utils/media-intake.js";
import { buildProjectMediaManifest, replaceProjectMediaWithFile } from "../utils/media-manifest.js";

const ASSET_SLOTS = [
  "subject",
  "action",
  "environment",
  "scene",
  "prop",
  "wardrobe",
  "style",
  "voice",
  "reference",
] as const;

const SLOT_LABELS: Record<(typeof ASSET_SLOTS)[number], { zh: string; en: string }> = {
  subject: { zh: "主体", en: "Subject" },
  action: { zh: "动作", en: "Action" },
  environment: { zh: "环境", en: "Environment" },
  scene: { zh: "场景", en: "Scene" },
  prop: { zh: "道具", en: "Prop" },
  wardrobe: { zh: "服装", en: "Wardrobe" },
  style: { zh: "风格", en: "Style" },
  voice: { zh: "声音", en: "Voice" },
  reference: { zh: "参考", en: "Reference" },
};

const LICENSE_OPTIONS = ["unknown", "verified", "unverified", "restricted"] as const;

const ISSUE_TEXT: Record<string, { readonly zh: string; readonly en: string }> = {
  unsupported_type: { zh: "不支持的媒体类型。", en: "Unsupported media type." },
  file_too_large: { zh: "文件超出大小限制。", en: "File exceeds the size limit." },
  invalid_uri: { zh: "链接地址无效。", en: "Invalid media URL." },
  corrupt: { zh: "图片数据损坏或无法识别。", en: "Image data is corrupt or unrecognized." },
  expired: { zh: "链接已过期，请手动选择本地文件。", en: "Link has expired; choose a local file manually." },
  no_permission: { zh: "链接无访问权限，请手动选择本地文件。", en: "Link access denied; choose a local file manually." },
  format_mismatch: { zh: "文件格式与声明不一致。", en: "File format does not match the declared type." },
  offline: { zh: "当前离线，未抓取外链；请手动选择本地文件。", en: "Offline; external link not fetched. Choose a local file." },
  authorization_required: { zh: "外链需要先勾选授权才会使用（不会自动抓取）。", en: "External link requires explicit authorization before use (no automatic fetch)." },
  duplicate: { zh: "重复内容已复用现有素材。", en: "Duplicate content reused existing asset." },
};

function readFileAsDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof FileReader === "undefined") {
      resolve(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export interface ProjectMediaAssetsSectionProps {
  readonly locale: Locale;
  readonly project: Project;
  readonly onProjectChange?: ((updater: (prev: Project) => Project) => Promise<unknown> | void) | undefined;
}

/**
 * B1/T13: Project media intake mapped to asset slots (local, batch, paste, URL direct link,
 * webpage candidates) with dedupe, metadata detection, source/purpose/license recording,
 * explicit authorization for external links, and manual local selection fallback.
 */
export function ProjectMediaAssetsSection({
  locale,
  project,
  onProjectChange,
}: ProjectMediaAssetsSectionProps) {
  const isEn = locale === "en-US";
  const issueText = (code: string, fallback: string | undefined): string => {
    const entry = ISSUE_TEXT[code];
    if (entry) return isEn ? entry.en : entry.zh;
    return fallback ?? (isEn ? "Media intake failed." : "媒体导入失败。");
  };
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const relinkInputRef = useRef<HTMLInputElement | null>(null);
  const relinkAssetRef = useRef<string | null>(null);
  const operationRef = useRef(0);
  const currentRef = useRef({ project, onProjectChange });
  currentRef.current = { project, onProjectChange };
  useEffect(() => () => { operationRef.current += 1; }, []);
  const [slot, setSlot] = useState<(typeof ASSET_SLOTS)[number]>("subject");
  const [license, setLicense] = useState<(typeof LICENSE_OPTIONS)[number]>("unknown");
  const [urlDraft, setUrlDraft] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [webpageDraft, setWebpageDraft] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const assets = project.mediaAssets ?? [];
  const webpageCandidates = useMemo(
    () => (webpageDraft.trim() ? extractWebpageImageCandidates(webpageDraft, urlDraft || undefined) : []),
    [urlDraft, webpageDraft],
  );

  const applyCandidate = async (candidate: MediaIntakeCandidate): Promise<{ added: boolean; message: string }> => {
    let result: { added: boolean; message: string } = { added: false, message: "" };
    const updater = (prev: Project): Project => {
      if (prev.id !== project.id || currentRef.current.project.id !== project.id) return prev;
      const res = addProjectMediaAsset(prev, candidate, { version: "v1" });
      result = res.added
        ? {
            added: true,
            message: isEn
              ? `Added ${candidate.assetSlot} media (${candidate.detectedWidth ?? "?"}x${candidate.detectedHeight ?? "?"}).`
              : `已添加「${SLOT_LABELS[candidate.assetSlot as (typeof ASSET_SLOTS)[number]]?.zh ?? candidate.assetSlot}」素材（${candidate.detectedWidth ?? "?"}x${candidate.detectedHeight ?? "?"}）。`,
          }
        : {
            added: false,
            message: isEn
              ? `Duplicate content detected; reused existing asset ${res.duplicateOf ?? ""}.`
              : `检测到重复内容，已复用现有素材 ${res.duplicateOf ?? ""}。`,
          };
      return res.project;
    };
    const change = currentRef.current.onProjectChange;
    if (!change) throw new Error(isEn ? "Project is read-only." : "工程为只读。");
    if (await change(updater) === false) throw new Error(isEn ? "Media was not saved. Current project kept." : "媒体未保存，原工程保持不变。");
    return result;
  };

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const operation = ++operationRef.current;
    const isCurrent = () => operation === operationRef.current && currentRef.current.project.id === project.id;
    setBusy(true);
    setError(null);
    setNotice(null);
    const messages: string[] = [];
    try {
      for (const file of files) {
        const dataUrl = await readFileAsDataUrl(file);
        if (!isCurrent()) return;
        if (!dataUrl) {
          setError(isEn ? "Failed to read local file; choose the file manually again." : "无法读取本地文件，请手动重新选择。");
          continue;
        }
        const evaluation = evaluateLocalMediaIntake({
          uri: dataUrl,
          mimeType: file.type,
          sizeBytes: file.size,
          origin: "file",
          assetSlot: slot,
          licenseStatus: license,
        });
        if (!evaluation.ok || !evaluation.candidate) {
          setError(issueText(evaluation.issue?.code ?? "corrupt", evaluation.issue?.message));
          continue;
        }
        const res = await applyCandidate(evaluation.candidate);
        if (!isCurrent()) return;
        messages.push(res.message);
      }
      if (messages.length > 0) setNotice(messages.join(" "));
    } catch (cause) {
      if (isCurrent()) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (operation === operationRef.current) setBusy(false);
    }
  };

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    void handleFiles(files);
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length > 0) {
      event.preventDefault();
      void handleFiles(files);
    }
  };

  const handleApplyUrl = async () => {
    setError(null);
    setNotice(null);
    const evaluation = evaluateExternalMediaLink({
      url: urlDraft,
      assetSlot: slot,
      licenseStatus: license,
      authorized,
      online: typeof navigator === "undefined" ? true : navigator.onLine !== false,
      nowMs: Date.now(),
    });
    if (!evaluation.ok || !evaluation.candidate) {
      setError(issueText(evaluation.issue?.code ?? "invalid_uri", evaluation.issue?.message));
      return;
    }
    try {
      const res = await applyCandidate(evaluation.candidate);
      if (currentRef.current.project.id !== project.id) return;
      setNotice(res.message);
      setAuthorized(false);
    } catch (cause) {
      if (currentRef.current.project.id === project.id) setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const handleRelinkFile = async (file: File, assetId: string) => {
    const snapshot = project;
    const operation = ++operationRef.current;
    const isCurrent = () => operation === operationRef.current && currentRef.current.project === snapshot;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error(isEn ? "File exceeds 5 MiB." : "文件超过 5 MiB。");
      const uri = await readFileAsDataUrl(file);
      if (!isCurrent()) return;
      const decoded = uri ? decodeDataUrlBytes(uri) : undefined;
      if (!decoded) throw new Error(isEn ? "Failed to read the local file." : "无法读取本地文件。");
      const entry = (await buildProjectMediaManifest(snapshot)).find(item => item.ownerKind === "project_media_asset" && item.ownerId === assetId);
      if (!isCurrent() || !entry) return;
      const result = await replaceProjectMediaWithFile(snapshot, entry, { name: file.name, mimeType: file.type || decoded.mimeType, bytes: decoded.bytes });
      if (!isCurrent()) return;
      if (!result.ok) {
        const reason = /finalized|history|original media/.test(result.reason)
          ? (isEn ? "Protected content requires the original matching file." : "受保护内容只能补回匹配的原文件。")
          : /25 MiB/.test(result.reason) ? (isEn ? "The restored project would exceed 25 MiB." : "重连后工程将超过 25 MiB。")
          : (isEn ? "The file type or content does not match this slot." : "文件类型或内容与此槽位不符。");
        throw new Error(reason);
      }
      const change = currentRef.current.onProjectChange;
      if (!change) return;
      let applied = false;
      const accepted = await change(prev => {
        if (prev !== snapshot || !isCurrent()) return prev;
        applied = true;
        return result.project;
      });
      if (operation !== operationRef.current || currentRef.current.project.id !== snapshot.id) return;
      if (accepted === false) throw new Error(isEn ? "Media was not saved. Current project kept." : "媒体未保存，原工程保持不变。");
      if (!applied) throw new Error(isEn ? "The project changed. Nothing was applied. Please try again." : "工程已更新，本次未应用，请重试。");
      setNotice(isEn ? `Reconnected ${assetId}. Reference version and rights are shown below.` : `已重连 ${assetId}，请核对下方引用版本及许可状态。`);
    } catch (cause) {
      if (operation === operationRef.current && currentRef.current.project.id === snapshot.id) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (operation === operationRef.current) setBusy(false);
    }
  };

  const handlePickCandidate = (url: string) => {
    setUrlDraft(url);
    setError(null);
    setNotice(
      isEn
        ? "Webpage candidate selected. Confirm authorization before applying; nothing is fetched automatically."
        : "已选择网页候选图。请先勾选授权再应用；系统不会自动抓取。",
    );
  };

  const updateAsset = (id: string, patch: Parameters<typeof updateProjectMediaAsset>[2]) => {
    if (!onProjectChange) return;
    void onProjectChange((prev) => updateProjectMediaAsset(prev, id, patch));
  };

  const removeAsset = (id: string) => {
    if (!onProjectChange) return;
    void onProjectChange((prev) => removeProjectMediaAsset(prev, id));
  };

  return (
    <section
      aria-label={isEn ? "Project media assets" : "项目媒体素材"}
      data-testid="project-media-assets-section"
      className="flex flex-col gap-3 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3"
      onPaste={handlePaste}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--zsx-text-primary)]">
          <ImagePlus className="h-4 w-4" aria-hidden="true" />
          <span>{isEn ? "Media assets (B1)" : "项目媒体素材（B1）"}</span>
        </div>
        <Badge variant="muted" className="zsx-mono text-[10px]" data-testid="project-media-count">
          {assets.length}
        </Badge>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-[11px] text-[var(--zsx-text-secondary)]">
          <span>{isEn ? "Asset slot" : "资产槽位"}</span>
          <Select value={slot} onValueChange={(v) => setSlot(v as (typeof ASSET_SLOTS)[number])}>
            <SelectTrigger data-testid="media-intake-slot-select" className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ASSET_SLOTS.map((item) => (
                <SelectItem key={item} value={item}>
                  {isEn ? SLOT_LABELS[item].en : SLOT_LABELS[item].zh}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[var(--zsx-text-secondary)]">
          <span>{isEn ? "License status" : "授权状态"}</span>
          <Select value={license} onValueChange={(v) => setLicense(v as (typeof LICENSE_OPTIONS)[number])}>
            <SelectTrigger data-testid="media-intake-license-select" className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LICENSE_OPTIONS.map((item) => (
                <SelectItem key={item} value={item}>
                  {item}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <div className="flex items-end">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif,video/webm,video/mp4,audio/wav,audio/x-wav,audio/mpeg"
            data-testid="media-intake-file-input"
            className="hidden"
            onChange={handleFileInput}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            data-testid="media-intake-pick-btn"
            onClick={() => fileInputRef.current?.click()}
            className="w-full gap-1.5"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isEn ? "Local files / batch" : "本地文件 / 批量"}</span>
          </Button>
        </div>
      </div>
      <p className="text-[11px] text-[var(--zsx-text-muted)]">
        {isEn
          ? "Supports local multi-file, Ctrl+V paste, direct URL and webpage candidate. Existing image metadata is detected before storage; duplicates reuse the same content fingerprint."
          : "支持本地多选、Ctrl+V 粘贴、URL 直链与网页候选。入库前识别已有图片元数据；相同内容按指纹去重。"}
      </p>

      <div className="flex flex-col gap-1.5 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--zsx-text-secondary)]">
          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isEn ? "External link / webpage candidate" : "外链直链 / 网页候选"}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            data-testid="media-intake-url-input"
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.target.value)}
            placeholder="https://example.com/ref.png"
            className="h-7 min-w-[180px] flex-1 text-xs"
          />
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="media-intake-url-apply-btn"
            onClick={() => void handleApplyUrl()}
          >
            {isEn ? "Apply link" : "应用外链"}
          </Button>
        </div>
        <label className="flex items-center gap-1.5 text-[11px] text-[var(--zsx-text-secondary)]">
          <input
            type="checkbox"
            data-testid="media-intake-url-authorize"
            checked={authorized}
            onChange={(e) => setAuthorized(e.target.checked)}
          />
          <span>
            {isEn
              ? "I authorize using this link in the project (no automatic third-party upload)."
              : "我授权在工程中引用该链接（不会自动上传到第三方）。"}
          </span>
        </label>
        <textarea
          data-testid="media-intake-webpage-html"
          value={webpageDraft}
          onChange={(e) => setWebpageDraft(e.target.value)}
          placeholder={isEn ? "Paste webpage HTML to extract candidate image URLs (no network fetch)" : "粘贴网页 HTML 提取候选图片链接（不联网抓取）"}
          className="zsx-scroll h-16 w-full rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-2 text-[11px] text-[var(--zsx-text-primary)]"
        />
        {webpageCandidates.length > 0 && (
          <div className="flex flex-col gap-1" data-testid="media-intake-webpage-candidates">
            {webpageCandidates.map((cand) => (
              <div key={cand.url} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="zsx-mono truncate text-[var(--zsx-text-secondary)]">{cand.url}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  data-testid={`media-intake-webpage-pick-${cand.source}`}
                  onClick={() => handlePickCandidate(cand.url)}
                >
                  {isEn ? "Select" : "选择"}
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          data-testid="media-intake-error"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--zsx-danger)] bg-[var(--zsx-danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--zsx-danger)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{error}</span>
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="media-intake-manual-fallback-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            {isEn ? "Choose local file manually" : "手动选择本地文件"}
          </Button>
        </div>
      )}
      {notice && (
        <div
          role="status"
          data-testid="media-intake-notice"
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--zsx-accent)]/50 bg-[var(--zsx-accent-soft)] px-2.5 py-1.5 text-[11px] text-[var(--zsx-text-primary)]"
        >
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}
      <input
        ref={relinkInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,audio/wav,audio/mpeg"
        data-testid="project-media-relink-input"
        className="hidden"
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          const assetId = relinkAssetRef.current;
          if (file && assetId) void handleRelinkFile(file, assetId);
        }}
      />

      {assets.length > 0 && (
        <div className="flex flex-col gap-2" data-testid="project-media-asset-list">
          {assets.map((asset) => {
            const slotValue = asset.slot ?? "reference";
            const dependencies = projectMediaAssetDependencies(project, asset.id);
            const dependencyKinds = {
              semantic_layer: isEn ? "Semantic layer" : "语义图层",
              recipe_media: isEn ? "Recipe media" : "配方媒体",
              image_retake: isEn ? "Image retake history" : "图片返修历史",
              video_retake: isEn ? "Video retake history" : "视频返修历史",
            };
            return (
              <div
                key={asset.id}
                data-testid={`project-media-asset-${asset.id}`}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2 text-[11px]"
              >
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)]">
                  {asset.uri.startsWith("data:image/") && (
                    <img src={asset.uri} alt={asset.id} className="h-full w-full object-cover" />
                  )}
                </div>
                <div className="flex min-w-[180px] flex-1 flex-col gap-0.5">
                  <span className="zsx-mono truncate text-[var(--zsx-text-primary)]">{asset.id}</span>
                  <span className="text-[var(--zsx-text-muted)]">
                    {asset.detected_format ?? asset.mime_type ?? "?"} · {asset.detected_width ?? "?"}x{asset.detected_height ?? "?"} · {" "}
                    {asset.has_metadata ? (isEn ? "has metadata" : "含元数据") : isEn ? "no metadata" : "无元数据"} · {asset.origin ?? "unknown"}
                  </span>
                  <span className="text-[var(--zsx-text-muted)]">
                    {isEn ? "purpose" : "用途"}: {asset.purpose ?? slotValue} · {isEn ? "source" : "来源"}: {asset.source ?? "unknown"}
                  </span>
                  <span className="break-all text-[var(--zsx-text-muted)]">
                    {isEn ? "Reference version" : "引用版本"} {asset.version ?? "v1"} · {isEn ? "Content fingerprint" : "内容指纹"} {asset.sha256 ?? (isEn ? "unavailable" : "缺失")}
                  </span>
                  {asset.relinked_at && <span>{isEn ? "Reconnected" : "重连时间"} {asset.relinked_at} · {isEn ? "Review this file's license status" : "请重新核验此文件的许可状态"}</span>}
                  {dependencies.length > 0 && (
                    <div id={"project-media-dependencies-" + asset.id} data-testid={"project-media-dependencies-" + asset.id}>
                      <span>{isEn ? "Dependencies. Unbind current uses before removal. Retake media must be retained." : "删除依赖。请先解除当前绑定，返修历史素材需保留。"}</span>
                      <ul className="list-inside list-disc">
                        {dependencies.map(dependency => <li key={dependency.path.join(".")}>
                          {dependencyKinds[dependency.kind]} · {dependency.ownerId} · {dependency.detail}
                        </li>)}
                      </ul>
                    </div>
                  )}
                </div>
                <Select value={slotValue} onValueChange={(v) => updateAsset(asset.id, { slot: v as never, purpose: v })}>
                  <SelectTrigger data-testid={`project-media-slot-${asset.id}`} className="h-7 w-24 text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ASSET_SLOTS.map((item) => (
                      <SelectItem key={item} value={item}>
                        {isEn ? SLOT_LABELS[item].en : SLOT_LABELS[item].zh}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={asset.license_status ?? "unknown"}
                  onValueChange={(v) => updateAsset(asset.id, { license_status: v as never })}
                >
                  <SelectTrigger data-testid={`project-media-license-${asset.id}`} className="h-7 w-24 text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LICENSE_OPTIONS.map((item) => (
                      <SelectItem key={item} value={item}>
                        {item}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button" variant="outline" size="xs"
                  disabled={busy || !onProjectChange}
                  data-testid={`project-media-relink-${asset.id}`}
                  aria-label={(isEn ? "Reconnect media" : "重连媒体") + " · " + asset.id}
                  onClick={() => { relinkAssetRef.current = asset.id; relinkInputRef.current?.click(); }}
                >
                  <Link2 className="h-3 w-3" aria-hidden="true" />
                  {isEn ? "Reconnect" : "重连"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-testid={`project-media-remove-${asset.id}`}
                  aria-label={isEn ? "Remove media asset" : "移除媒体素材"}
                  disabled={busy || !onProjectChange || dependencies.length > 0}
                  aria-describedby={dependencies.length > 0 ? "project-media-dependencies-" + asset.id : undefined}
                  onClick={() => removeAsset(asset.id)}
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
