import { type Project, type ReferenceAsset, type Shot } from "@zsx/spec";
import { Badge, Button } from "@zsx/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Locale } from "../i18n.js";
import {
  compositeMaskedRgba,
  createLocalImageRetake,
  listShotLocalImageRetakes,
  resolveShotLocalImageRetakeUri,
  selectShotLocalImageRetake,
  type LocalImageRetakeSettings,
  isRestrictedLocalPng,
  localRetakePngBytes,
} from "../utils/image-retake.js";
import { decodeRetakePngs, encodeRetakePng, readPngDataUrl } from "../utils/image-retake-png.js";
import { MAX_LOCAL_MEDIA_FILE_BYTES } from "../utils/media-intake.js";
import { prepareProjectArchive } from "../utils/media-manifest.js";
import { ProjectArchiveError, serializeProjectArchive } from "../utils/platform-bridge.js";
import { alignProjectTimeline } from "../utils/project-timeline.js";

interface LocalImageRetakePanelProps {
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
  readonly locale: Locale;
  readonly project: Project;
  readonly shot: Shot;
  readonly onProjectChange: (updater: (prev: Project) => Project) => void;
}

const DEFAULT_SETTINGS: LocalImageRetakeSettings = { x: 0, y: 0, opacity: 1, blendMode: "normal" };

function isRetakeBlendMode(value: string): value is LocalImageRetakeSettings["blendMode"] {
  return value === "normal" || value === "multiply" || value === "screen";
}

function imageSources(project: Project): ReferenceAsset[] {
  return (project.mediaAssets ?? []).filter(
    (asset) => asset.kind === "image" && asset.uri.startsWith("data:image/png;base64,"),
  );
}

function mediaLabel(asset: ReferenceAsset): string {
  return `${asset.id} · ${asset.purpose ?? asset.slot ?? "image"} · ${asset.license_status ?? (asset.license_verified ? "verified" : "unknown")}`;
}

function isRestricted(asset: ReferenceAsset | undefined): boolean {
  return asset?.license_status === "restricted";
}

export function LocalImageRetakePanel({
  locale,
  project,
  shot,
  preservedUnknown,
  onProjectChange,
}: LocalImageRetakePanelProps) {
  const isEn = locale === "en-US";
  const sources = useMemo(() => imageSources(project), [project.mediaAssets]);
  const [sourceAssetId, setSourceAssetId] = useState(() => sources[0]?.id ?? "");
  const [overlayUri, setOverlayUri] = useState("");
  const [maskUri, setMaskUri] = useState("");
  const [settings, setSettings] = useState<LocalImageRetakeSettings>(DEFAULT_SETTINGS);
  const [authorized, setAuthorized] = useState(false);
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const fileReads = useRef({ overlay: 0, mask: 0 });

  useEffect(() => {
    if (!sources.some((asset) => asset.id === sourceAssetId))
      setSourceAssetId(sources[0]?.id ?? "");
  }, [sourceAssetId, sources]);

  const source = sources.find((asset) => asset.id === sourceAssetId);
  const activeId = source ? shot.activeLocalImageRetakes?.[source.id] : undefined;
  const baseUri = useMemo(
    () => (source ? resolveShotLocalImageRetakeUri(project, shot, source) : ""),
    [project.mediaAssets, project.shots, shot, source],
  );
  const restrictedInput = useMemo(
    () =>
      Boolean(
        (overlayUri && isRestrictedLocalPng(project, overlayUri)) ||
        (maskUri && isRestrictedLocalPng(project, maskUri)),
      ),
    [project.mediaAssets, project.shots, overlayUri, maskUri],
  );
  useEffect(() => {
    setPreviewUri(null);
    setBusy(false);
    setAuthorized(false);
    return () => {
      requestIdRef.current += 1;
    };
  }, [
    source?.id,
    source?.license_status,
    activeId,
    baseUri,
    maskUri,
    overlayUri,
    settings,
    shot.finalized,
    restrictedInput,
  ]);

  const history = source ? listShotLocalImageRetakes(project, shot.id, source.id) : [];
  const canPreview = Boolean(
    baseUri && !restrictedInput && overlayUri && maskUri && !shot.finalized && !busy,
  );

  const runPreview = async () => {
    if (!canPreview) return;
    const requestId = ++requestIdRef.current;
    setBusy(true);
    setNotice(null);
    try {
      const { base, overlay, mask } = await decodeRetakePngs(baseUri, overlayUri, maskUri);
      if (requestId !== requestIdRef.current) return;
      const result = await encodeRetakePng(compositeMaskedRgba(base, overlay, mask, settings));
      if (requestId !== requestIdRef.current) return;
      setPreviewUri(result);
      setNotice(
        isEn
          ? "Local composite preview ready. No model request was made."
          : "本地合成预览已生成，未发起模型请求。",
      );
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      setPreviewUri(null);
      const reason = error instanceof Error ? error.message : "";
      if (reason === "webgl_unavailable" || reason === "pixel_read_failed") {
        setNotice(
          isEn
            ? "WebGL 2 cannot read the original pixels. Local retouching is unavailable."
            : "WebGL 2 无法读取原始像素，当前无法进行本地返修。",
        );
      } else if (reason === "output_size") {
        setNotice(
          isEn ? "The composite exceeds the 5 MiB image limit." : "合成图片超过 5 MiB 限制。",
        );
      } else if (reason === "mask_size_mismatch") {
        setNotice(
          isEn ? "The replacement and mask must be the same size." : "替换图与蒙版的宽高必须一致。",
        );
      } else {
        setNotice(
          isEn
            ? "Cannot composite. Check the 8-bit PNG inputs, position and opacity."
            : "无法合成，请检查是否为 8 位 PNG，并核对位置与透明度。",
        );
      }
    } finally {
      if (requestId === requestIdRef.current) setBusy(false);
    }
  };

  // A project change invalidates any pending archive check, even for a same-ID restore.
  useLayoutEffect(() => {
    setBusy(false);
    return () => {
      requestIdRef.current += 1;
    };
  }, [project, preservedUnknown]);

  const applyRetake = async (next: Project, success: string) => {
    const requestId = ++requestIdRef.current;
    setBusy(true);
    setNotice(null);
    try {
      // Include the generated manifest and any fields preserved for a newer editor.
      const prepared = await prepareProjectArchive(alignProjectTimeline(next), { mode: "backup" });
      if (requestId !== requestIdRef.current) return;
      if (preservedUnknown) {
        serializeProjectArchive(prepared.project, preservedUnknown);
      } else if (!prepared.budget.withinLimit) {
        throw new ProjectArchiveError("Archive too large", {
          code: "too_large",
          rawBytes: prepared.budget.bytes,
        });
      }
      onProjectChange((prev) => (prev === project ? next : prev));
      setPreviewUri(null);
      setNotice(success);
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      const tooLarge = error instanceof ProjectArchiveError && error.code === "too_large";
      setNotice(
        tooLarge
          ? isEn
            ? "The project backup would exceed 25 MiB."
            : "工程备份将超过 25 MiB，未保存更改。"
          : isEn
            ? "Cannot prepare the project backup. Changes were not saved."
            : "无法创建工程备份，未保存更改。",
      );
    } finally {
      if (requestId === requestIdRef.current) setBusy(false);
    }
  };

  const saveRetake = () => {
    if (!source || !canPreview || !previewUri || !authorized) return;
    const result = createLocalImageRetake({
      project,
      shotId: shot.id,
      sourceAssetId: source.id,
      overlayPngDataUrl: overlayUri,
      maskPngDataUrl: maskUri,
      outputPngDataUrl: previewUri,
      settings,
      processingAuthorizationConfirmed: authorized,
      createdAt: new Date().toISOString(),
    });
    if (!result.ok) {
      setNotice(isEn ? `Save rejected: ${result.code}.` : `保存被拒绝：${result.code}`);
      return;
    }
    void applyRetake(
      result.project,
      isEn ? "Saved as a local retake version." : "已保存为本地返修版本。",
    );
  };

  const selectHistory = (retakeId: string | null) => {
    if (!source) return;
    const result = selectShotLocalImageRetake({
      project,
      shotId: shot.id,
      sourceAssetId: source.id,
      retakeId,
    });
    if (!result.ok) {
      setNotice(
        isEn ? `Version change rejected: ${result.code}.` : `版本切换被拒绝：${result.code}`,
      );
      return;
    }
    void applyRetake(
      result.project,
      isEn ? "Active local version changed." : "当前本地返修版本已切换。",
    );
  };

  const updateFile = async (file: File | undefined, slot: "overlay" | "mask") => {
    const requestId = ++fileReads.current[slot];
    const setValue = slot === "overlay" ? setOverlayUri : setMaskUri;
    setValue("");
    setPreviewUri(null);
    setAuthorized(false);
    setNotice(null);
    if (!file) return;
    if (file.size > MAX_LOCAL_MEDIA_FILE_BYTES) {
      setNotice(
        isEn ? "The file exceeds the 5 MiB local image limit." : "文件超过本地图片 5 MiB 限制。",
      );
      return;
    }
    if (file.type !== "image/png") {
      setNotice(isEn ? "Choose a local PNG file." : "请选择本地 PNG 文件。");
      return;
    }
    try {
      const dataUrl = await readPngDataUrl(file);
      if (requestId !== fileReads.current[slot]) return;
      if (!localRetakePngBytes(dataUrl)) {
        throw new Error(isEn ? "Choose an 8-bit PNG." : "请选择可识别的 8 位 PNG。");
      }
      setValue(dataUrl);
    } catch (error) {
      if (requestId !== fileReads.current[slot]) return;
      setNotice(
        error instanceof Error
          ? error.message
          : isEn
            ? "Unable to read local PNG."
            : "无法读取本地 PNG。",
      );
    }
  };

  const updateSettings = (patch: Partial<LocalImageRetakeSettings>) => {
    setSettings((previous) => ({ ...previous, ...patch }));
    setPreviewUri(null);
  };

  return (
    <section
      data-testid="local-image-retake-panel"
      className="mx-3 mb-3 flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-[11px]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">
          {isEn ? "Local Image Retake (D2 / T20)" : "图片局部返修（D2 / T20）"}
        </span>
        <Badge variant="muted">{isEn ? "offline · post-processing" : "离线 · 本地后期"}</Badge>
      </div>
      <p className="text-[var(--zsx-text-secondary)]">
        {isEn
          ? "This path uses WebGL 2 to composite local 8-bit PNGs. It does not call an image model."
          : "本地返修使用 WebGL 2 读取 8 位 PNG，不调用图片模型。"}
      </p>
      {shot.finalized && (
        <p role="status" data-testid="local-retake-finalized">
          {isEn
            ? "This shot is finalized. Retake changes are disabled."
            : "此镜头已定版，不能新增或切换返修版本。"}
        </p>
      )}
      {isRestricted(source) && (
        <p role="alert" data-testid="local-retake-restricted-source">
          {isEn
            ? "This source is marked restricted. The local processing authorization checkbox cannot override that restriction."
            : "此底图标记为受限素材。本地处理授权确认不能覆盖该限制。"}
        </p>
      )}
      {source && !isRestricted(source) && !baseUri && (
        <p role="alert" data-testid="local-retake-unavailable">
          {isEn
            ? "The base or its history has missing, restricted or non-local PNG media. Choose another version or source."
            : "底图或历史版本含缺失、受限或非本地 PNG 素材，请切换版本或底图。"}
        </p>
      )}
      {restrictedInput && (
        <p role="alert" data-testid="local-retake-restricted-input">
          {isEn
            ? "The selected file matches restricted project media."
            : "所选文件与工程内受限素材相同，不能处理。"}
        </p>
      )}
      <label className="flex flex-col gap-1">
        <span>{isEn ? "Base image from project media" : "工程媒体中的底图"}</span>
        <select
          data-testid="local-retake-source-select"
          value={sourceAssetId}
          disabled={shot.finalized || sources.length === 0 || busy}
          onChange={(event) => {
            setSourceAssetId(event.target.value);
            setPreviewUri(null);
          }}
          className="h-7 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1"
        >
          {sources.map((asset) => (
            <option key={asset.id} value={asset.id} disabled={isRestricted(asset)}>
              {mediaLabel(asset)}
              {isRestricted(asset) ? (isEn ? " · restricted" : " · 受限") : ""}
            </option>
          ))}
        </select>
      </label>
      {baseUri && (
        <img
          data-testid="local-retake-active-image"
          src={baseUri}
          alt={
            activeId
              ? isEn
                ? "Active local retake"
                : "当前返修版本"
              : isEn
                ? "Original base"
                : "原始底图"
          }
          className="max-h-40 max-w-full self-start rounded border border-[var(--zsx-border-subtle)]"
        />
      )}
      {sources.length === 0 && (
        <p>
          {isEn
            ? "Add an authorized local PNG to project media first."
            : "请先将获准处理的本地 PNG 加入工程媒体。"}
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span>{isEn ? "Replacement PNG" : "替换 PNG"}</span>
          <input
            data-testid="local-retake-overlay-file"
            type="file"
            accept="image/png"
            disabled={shot.finalized || sources.length === 0 || busy}
            onChange={(event) => void updateFile(event.target.files?.[0], "overlay")}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span>{isEn ? "Mask PNG (alpha channel)" : "蒙版 PNG（使用 alpha 通道）"}</span>
          <input
            data-testid="local-retake-mask-file"
            type="file"
            accept="image/png"
            disabled={shot.finalized || sources.length === 0 || busy}
            onChange={(event) => void updateFile(event.target.files?.[0], "mask")}
          />
        </label>
      </div>
      <p className="text-[var(--zsx-text-muted)]">
        {isEn
          ? "The mask alpha controls coverage. RGB is interpreted as straight-alpha 8-bit sRGB. Partial mask, overlay alpha, and opacity multiply. Outside pixels are copied unchanged."
          : "蒙版 alpha 控制覆盖率。RGB 按 straight-alpha 8 位 sRGB 编码值解释。半透明蒙版、图层 alpha 和透明度相乘。区域外像素原样复制。"}
      </p>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span>{isEn ? "X offset" : "X 偏移"}</span>
          <input
            data-testid="local-retake-x"
            type="number"
            step="1"
            value={settings.x}
            disabled={shot.finalized || busy}
            onChange={(event) => updateSettings({ x: Number(event.target.value) })}
            className="h-7 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span>{isEn ? "Y offset" : "Y 偏移"}</span>
          <input
            data-testid="local-retake-y"
            type="number"
            step="1"
            value={settings.y}
            disabled={shot.finalized || busy}
            onChange={(event) => updateSettings({ y: Number(event.target.value) })}
            className="h-7 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span>{isEn ? "Opacity" : "透明度"}</span>
          <input
            data-testid="local-retake-opacity"
            type="number"
            min="0"
            max="1"
            step="0.01"
            value={settings.opacity}
            disabled={shot.finalized || busy}
            onChange={(event) => updateSettings({ opacity: Number(event.target.value) })}
            className="h-7 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1"
          />
        </label>
      </div>
      <label className="flex items-center gap-2">
        <span>{isEn ? "Blend mode" : "混合模式"}</span>
        <select
          data-testid="local-retake-blend"
          value={settings.blendMode}
          disabled={shot.finalized || busy}
          onChange={(event) => {
            const blendMode = event.target.value;
            if (isRetakeBlendMode(blendMode)) updateSettings({ blendMode });
          }}
          className="h-7 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1"
        >
          <option value="normal">normal</option>
          <option value="multiply">multiply</option>
          <option value="screen">screen</option>
        </select>
      </label>
      <label className="flex items-start gap-2">
        <input
          data-testid="local-retake-authorization"
          type="checkbox"
          checked={authorized}
          disabled={!canPreview || !previewUri}
          onChange={(event) => setAuthorized(event.target.checked)}
        />
        <span>
          {isEn
            ? "I am authorized to process this local base, replacement, and mask for this edit. This does not change their license status."
            : "我已获准为本次编辑处理这些本地底图、替换图和蒙版。此确认不会更改素材许可状态。"}
        </span>
      </label>
      <div className="flex flex-wrap gap-1.5">
        <Button
          variant="outline"
          size="xs"
          data-testid="local-retake-preview-btn"
          disabled={!canPreview}
          onClick={() => void runPreview()}
        >
          {isEn ? "Preview local composite" : "预览本地合成"}
        </Button>
        <Button
          variant="default"
          size="xs"
          data-testid="local-retake-save-btn"
          disabled={!canPreview || !previewUri || !authorized}
          onClick={saveRetake}
        >
          {isEn ? "Save retake version" : "保存返修版本"}
        </Button>
      </div>
      {previewUri && (
        <img
          data-testid="local-retake-preview"
          src={previewUri}
          alt={isEn ? "Local retake preview" : "本地返修预览"}
          className="max-h-40 max-w-full self-start rounded border border-[var(--zsx-border-subtle)]"
        />
      )}
      {(history.length > 0 || activeId) && (
        <div data-testid="local-retake-history" className="flex flex-col gap-1">
          <span>{isEn ? "Saved local versions" : "已保存的本地版本"}</span>
          <Button
            variant="outline"
            size="xs"
            disabled={busy || shot.finalized || isRestricted(source) || !activeId}
            data-testid="local-retake-undo-btn"
            onClick={() => selectHistory(null)}
          >
            {isEn ? "Undo to source" : "撤回到原图"}
          </Button>
          {history.map((retake) => (
            <Button
              key={retake.id}
              variant="outline"
              size="xs"
              disabled={busy || shot.finalized || isRestricted(source) || activeId === retake.id}
              data-testid={`local-retake-version-${retake.id}`}
              onClick={() => selectHistory(retake.id)}
            >
              {retake.id} · {retake.blendMode} · ({retake.x}, {retake.y})
            </Button>
          ))}
        </div>
      )}
      {notice && (
        <p role="status" data-testid="local-retake-notice">
          {notice}
        </p>
      )}
    </section>
  );
}
