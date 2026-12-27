import {
  contentSha256OfDataUrl,
  decodeDataUrlBytes,
  type Project,
  type ReferenceAsset,
  type Shot,
} from "@zsx/spec";
import { Badge, Button } from "@zsx/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Locale } from "../i18n.js";
import {
  compositeMaskedRgba,
  createLocalImageRetake,
  listShotLocalImageRetakes,
  resolveShotLocalImageRetakeUri,
  selectShotLocalImageRetake,
  type LocalImageRetakeSettings,
  type RgbaImage,
} from "../utils/image-retake.js";
import { detectImageMetadataFromBytes, MAX_LOCAL_MEDIA_FILE_BYTES } from "../utils/media-intake.js";

interface LocalImageRetakePanelProps {
  readonly locale: Locale;
  readonly project: Project;
  readonly shot: Shot;
  readonly onProjectChange: (updater: (prev: Project) => Project) => void;
}

const DEFAULT_SETTINGS: LocalImageRetakeSettings = { x: 0, y: 0, opacity: 1, blendMode: "normal" };

function isRetakeBlendMode(value: string): value is LocalImageRetakeSettings["blendMode"] {
  return value === "normal" || value === "multiply" || value === "screen";
}

interface PreviewInputs {
  readonly shotId: string;
  readonly sourceAssetId: string;
  readonly baseUri: string;
  readonly overlayUri: string;
  readonly maskUri: string;
  readonly settings: LocalImageRetakeSettings;
  readonly restricted: boolean;
  readonly finalized: boolean;
}

function samePreviewInputs(left: PreviewInputs, right: PreviewInputs): boolean {
  return (
    left.shotId === right.shotId &&
    left.sourceAssetId === right.sourceAssetId &&
    left.baseUri === right.baseUri &&
    left.overlayUri === right.overlayUri &&
    left.maskUri === right.maskUri &&
    left.settings.x === right.settings.x &&
    left.settings.y === right.settings.y &&
    left.settings.opacity === right.settings.opacity &&
    left.settings.blendMode === right.settings.blendMode &&
    left.restricted === right.restricted &&
    left.finalized === right.finalized
  );
}

async function decodePngDataUrl(uri: string): Promise<RgbaImage> {
  const response = await fetch(uri);
  const blob = await response.blob();
  if (blob.type !== "image/png") throw new Error("Only local PNG input is accepted.");
  const bitmap = await createImageBitmap(blob, {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
    if (!context) throw new Error("2D image processing is unavailable.");
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height, { colorSpace: "srgb" });
    return { width: pixels.width, height: pixels.height, data: pixels.data };
  } finally {
    bitmap.close();
  }
}

function encodePngDataUrl(image: RgbaImage): string {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d", { colorSpace: "srgb" });
  if (!context) throw new Error("2D image processing is unavailable.");
  context.putImageData(
    new ImageData(new Uint8ClampedArray(image.data), image.width, image.height, {
      colorSpace: "srgb",
    }),
    0,
    0,
  );
  return canvas.toDataURL("image/png");
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Unable to read local PNG."));
    reader.onerror = () => reject(new Error("Unable to read local PNG."));
    reader.readAsDataURL(file);
  });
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
  const previewRequestIdRef = useRef(0);

  useEffect(() => {
    if (!sources.some((asset) => asset.id === sourceAssetId))
      setSourceAssetId(sources[0]?.id ?? "");
  }, [sourceAssetId, sources]);

  const source = sources.find((asset) => asset.id === sourceAssetId);
  const baseUri = source ? resolveShotLocalImageRetakeUri(project, shot, source) : "";
  const previewInputs: PreviewInputs = {
    shotId: shot.id,
    sourceAssetId: source?.id ?? "",
    baseUri,
    overlayUri,
    maskUri,
    settings,
    restricted: isRestricted(source),
    finalized: shot.finalized === true,
  };
  const previewInputsRef = useRef(previewInputs);
  previewInputsRef.current = previewInputs;

  useEffect(() => {
    previewRequestIdRef.current += 1;
    setPreviewUri(null);
    setBusy(false);
    setAuthorized(false);
  }, [
    baseUri,
    maskUri,
    overlayUri,
    settings.blendMode,
    settings.opacity,
    settings.x,
    settings.y,
    shot.finalized,
    shot.id,
    source?.id,
    source?.license_status,
  ]);

  useEffect(
    () => () => {
      previewRequestIdRef.current += 1;
    },
    [],
  );

  const history = source ? listShotLocalImageRetakes(project, shot.id, source.id) : [];
  const activeId = source ? shot.activeLocalImageRetakes?.[source.id] : undefined;
  const canPreview = Boolean(
    baseUri && !isRestricted(source) && overlayUri && maskUri && !shot.finalized && !busy,
  );

  const runPreview = async () => {
    const inputs = previewInputsRef.current;
    if (
      !inputs.sourceAssetId ||
      !inputs.baseUri ||
      !inputs.overlayUri ||
      !inputs.maskUri ||
      inputs.restricted ||
      inputs.finalized
    )
      return;
    const requestId = ++previewRequestIdRef.current;
    setBusy(true);
    setNotice(null);
    try {
      const [base, overlay, mask] = await Promise.all([
        decodePngDataUrl(inputs.baseUri),
        decodePngDataUrl(inputs.overlayUri),
        decodePngDataUrl(inputs.maskUri),
      ]);
      const result = compositeMaskedRgba(base, overlay, mask, inputs.settings);
      if (
        requestId !== previewRequestIdRef.current ||
        !samePreviewInputs(inputs, previewInputsRef.current)
      )
        return;
      setPreviewUri(encodePngDataUrl(result));
      setNotice(
        isEn
          ? "Local composite preview ready. No model request was made."
          : "本地合成预览已生成，未发起模型请求。",
      );
    } catch (error) {
      if (
        requestId !== previewRequestIdRef.current ||
        !samePreviewInputs(inputs, previewInputsRef.current)
      )
        return;
      setPreviewUri(null);
      setNotice(
        error instanceof Error
          ? error.message
          : isEn
            ? "Local composite failed."
            : "本地合成失败。",
      );
    } finally {
      if (requestId === previewRequestIdRef.current) setBusy(false);
    }
  };

  const saveRetake = () => {
    if (!source || !overlayUri || !maskUri || !previewUri || !authorized) return;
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
    onProjectChange(() => result.project);
    setPreviewUri(null);
    setNotice(isEn ? "Saved as a local retake version." : "已保存为本地返修版本。");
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
    onProjectChange(() => result.project);
    setPreviewUri(null);
    setNotice(isEn ? "Active local version changed." : "当前本地返修版本已切换。");
  };

  const updateFile = async (file: File | undefined, setValue: (value: string) => void) => {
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
      const dataUrl = await readFileAsDataUrl(file);
      const decoded = decodeDataUrlBytes(dataUrl);
      const metadata = decoded ? detectImageMetadataFromBytes(decoded.bytes) : undefined;
      if (
        !decoded ||
        decoded.mimeType !== "image/png" ||
        metadata?.format !== "png" ||
        !metadata.width ||
        !metadata.height
      ) {
        throw new Error(
          isEn ? "The selected file is not a decodable PNG." : "所选文件不是可识别的 PNG。",
        );
      }
      const sha256 = contentSha256OfDataUrl(dataUrl);
      const knownRestricted = project.mediaAssets?.some(
        (asset) =>
          asset.sha256 === sha256 &&
          (asset.slot ?? "reference") === "reference" &&
          asset.license_status === "restricted",
      );
      if (knownRestricted)
        throw new Error(
          isEn
            ? "This file matches restricted project media."
            : "该文件与工程内受限素材相同，不能处理。",
        );
      setValue(dataUrl);
      setPreviewUri(null);
      setNotice(null);
    } catch (error) {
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
          ? "This path composites local PNG bytes. It does not call an image model."
          : "此路径只合成本地 PNG，不调用图片模型。"}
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
            onChange={(event) => void updateFile(event.target.files?.[0], setOverlayUri)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span>{isEn ? "Mask PNG (alpha channel)" : "蒙版 PNG（使用 alpha 通道）"}</span>
          <input
            data-testid="local-retake-mask-file"
            type="file"
            accept="image/png"
            disabled={shot.finalized || sources.length === 0 || busy}
            onChange={(event) => void updateFile(event.target.files?.[0], setMaskUri)}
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
          disabled={shot.finalized}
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
          disabled={!previewUri || !authorized || shot.finalized || busy}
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
      {history.length > 0 && (
        <div data-testid="local-retake-history" className="flex flex-col gap-1">
          <span>{isEn ? "Saved local versions" : "已保存的本地版本"}</span>
          <Button
            variant="outline"
            size="xs"
            disabled={shot.finalized || isRestricted(source) || !activeId}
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
              disabled={shot.finalized || isRestricted(source) || activeId === retake.id}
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
