import { getModelAdapter, type TargetModelId } from "@zsx/compiler";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { Project, Shot } from "@zsx/spec";
import {
  Handle,
  Position,
  type Node,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react";
import {
  BookMarked,
  Box,
  Clapperboard,
  Clock,
  Copy,
  CopyPlus,
  Film,
  Globe,
  Image as ImageIcon,
  Lock,
  Sparkles,
  Trash2,
  UserRound,
  Volume2,
  X,
} from "lucide-react";
import { createContext, useContext, useState, type CSSProperties, type DragEvent } from "react";
import {
  CANVAS_PORT_LABELS,
  ZSX_ELEMENT_DRAG_MIME,
  resolveAssetDimensionCategory,
  resolveShotPortAvailability,
  type AssetDimensionCategory,
  type CanvasPortType,
  type SceneGroupNodeData,
  type ShotReadinessStatus,
  type StoryboardNodeData,
  type StoryboardNodeKind,
} from "../rules.js";

export type ShotFlowNode = Node<StoryboardNodeData, "shot">;
export type SharedAssetFlowNode = Node<
  StoryboardNodeData,
  Exclude<StoryboardNodeKind, "shot">
>;
export type SceneGroupFlowNode = Node<SceneGroupNodeData, "scene_group">;
export type StoryboardFlowNode = ShotFlowNode | SharedAssetFlowNode | SceneGroupFlowNode;

export interface StoryboardNodeContextValue {
  readonly locale: "zh-CN" | "en-US";
  readonly readOnly: boolean;
  readonly showSemanticIds: boolean;
  readonly defaultSpecs?: Project["defaultSpecs"] | undefined;
  readonly registry?: LexiconRegistry | undefined;
  readonly onRemoveElement?: ((shotId: string, elementId: string) => void) | undefined;
  readonly onDropElement?: ((shotId: string, elementId: string) => void) | undefined;
  readonly onCopyShotPrompt?: ((shotId: string) => void) | undefined;
  readonly onDuplicateShot?: ((shotId: string) => void) | undefined;
  readonly onDeleteShot?: ((shotId: string) => void) | undefined;
  readonly onOpenShotStage3D?: ((shotId: string) => void) | undefined;
}

export const StoryboardNodeContext = createContext<StoryboardNodeContextValue>({
  locale: "zh-CN",
  readOnly: false,
  showSemanticIds: false,
});

interface ShotPortSpec {
  readonly id: CanvasPortType;
  readonly topPercent: number;
  readonly colorVar: string;
}

const SHOT_TARGET_PORTS: readonly ShotPortSpec[] = [
  { id: "subject", topPercent: 18, colorVar: "var(--zsx-dim-d1)" },
  { id: "world", topPercent: 28, colorVar: "var(--zsx-dim-d2)" },
  { id: "style", topPercent: 38, colorVar: "var(--zsx-dim-d3)" },
  { id: "sound", topPercent: 48, colorVar: "var(--zsx-dim-snd)" },
  { id: "first_frame", topPercent: 58, colorVar: "var(--zsx-accent)" },
  { id: "last_frame", topPercent: 68, colorVar: "var(--zsx-accent)" },
  { id: "ref_image", topPercent: 78, colorVar: "var(--zsx-accent)" },
  { id: "canonical_prompt", topPercent: 88, colorVar: "var(--zsx-dim-d3)" },
] as const;

const ASSET_KIND_META: Record<
  Exclude<StoryboardNodeKind, "shot">,
  {
    readonly labelZh: string;
    readonly labelEn: string;
    readonly colorVar: string;
  }
> = {
  asset: { labelZh: "共享资产", labelEn: "Asset", colorVar: "var(--zsx-dim-d1)" },
  image: { labelZh: "图像参考", labelEn: "Image", colorVar: "var(--zsx-accent)" },
  prompt: { labelZh: "提示词卡", labelEn: "Prompt", colorVar: "var(--zsx-dim-d3)" },
  recipe: { labelZh: "配方节点", labelEn: "Recipe", colorVar: "var(--zsx-dim-rcp)" },
};

function resolveShotTitle(
  shot: Shot | undefined,
  fallbackLabel: string,
  locale: "zh-CN" | "en-US",
): string {
  if (!shot?.name) {
    return fallbackLabel;
  }
  if (typeof shot.name === "string") {
    return shot.name;
  }
  return locale === "en-US" ? shot.name.en : shot.name.zh;
}

function resolveElementDisplay(
  elementId: string,
  registry: LexiconRegistry | undefined,
  locale: "zh-CN" | "en-US",
): string {
  const el = registry?.getElement(elementId);
  if (!el) {
    return elementId;
  }
  return locale === "en-US" ? el.name.en : el.name.zh;
}

const ASSET_DIMENSION_META: Record<
  AssetDimensionCategory,
  {
    readonly labelZh: string;
    readonly labelEn: string;
    readonly colorVar: string;
  }
> = {
  subject: { labelZh: "共享主体", labelEn: "Subject", colorVar: "var(--zsx-dim-d1)" },
  world: { labelZh: "共享世界", labelEn: "World", colorVar: "var(--zsx-dim-d2)" },
  style: { labelZh: "共享视听", labelEn: "Style", colorVar: "var(--zsx-dim-d3)" },
  sound: { labelZh: "共享声音", labelEn: "Audio", colorVar: "var(--zsx-dim-snd)" },
  mixed: { labelZh: "共享资产", labelEn: "Asset", colorVar: "var(--zsx-dim-d1)" },
};

function renderAssetCategoryIcon(category: AssetDimensionCategory) {
  switch (category) {
    case "subject":
    case "mixed":
      return <UserRound className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
    case "world":
      return <Globe className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
    case "style":
      return <Clapperboard className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
    case "sound":
      return <Volume2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
  }
}

function getElementDimensionMeta(elId: string): {
  readonly order: number;
  readonly colorVar: string;
} {
  if (elId.startsWith("D1.")) {
    return { order: 0, colorVar: "var(--zsx-dim-d1)" };
  }
  if (elId.startsWith("D2.")) {
    return { order: 1, colorVar: "var(--zsx-dim-d2)" };
  }
  if (elId.startsWith("D3.")) {
    return { order: 2, colorVar: "var(--zsx-dim-d3)" };
  }
  if (elId.startsWith("SND.")) {
    return { order: 3, colorVar: "var(--zsx-dim-snd)" };
  }
  return { order: 4, colorVar: "var(--zsx-border-strong)" };
}

function resolveShotModeBadge(
  shot: Shot | undefined,
  modelLabel: string,
  locale: "zh-CN" | "en-US",
  defaultSpecs?: Project["defaultSpecs"] | undefined,
): string {
  const isImageModel = getModelAdapter(modelLabel as TargetModelId)?.modality === "image";
  if (isImageModel) {
    return locale === "en-US" ? "IMG" : "IMG 静帧";
  }
  const inputMode = shot?.specs.input_mode ?? defaultSpecs?.input_mode ?? "t2v";
  switch (inputMode) {
    case "i2v":
      return locale === "en-US" ? "I2V" : "I2V 首帧";
    case "flf2v":
      return locale === "en-US" ? "FLF2V" : "FLF2V 首尾帧";
    case "r2v":
      return locale === "en-US" ? "R2V" : "R2V 多图";
    case "v2v":
      return locale === "en-US" ? "V2V" : "V2V 视频";
    case "edit":
      return locale === "en-US" ? "EDIT" : "EDIT 编辑";
    case "t2i":
    case "i2i":
      return locale === "en-US" ? "IMG" : "IMG 静帧";
    default:
      return locale === "en-US" ? "T2V" : "T2V 文生";
  }
}

function isSafeCanvasImageUri(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  if ((trimmed.startsWith("/") && !trimmed.startsWith("//")) || trimmed.startsWith("./")) {
    return !trimmed.includes("..");
  }
  if (/^data:image\/(?:png|jpe?g|webp|gif|avif|svg\+xml)[;,]/i.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "blob:"
    );
  } catch {
    return false;
  }
}

function renderAssetKindIcon(kind: Exclude<StoryboardNodeKind, "shot">) {
  switch (kind) {
    case "asset":
      return <UserRound className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
    case "image":
      return <ImageIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
    case "prompt":
      return <Sparkles className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
    case "recipe":
      return <BookMarked className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />;
  }
}

/**
 * Compact storyboard shot node card supporting typed target handles, `FORCE_LOCK`
 * badge display, inline element slots, and HTML5 external element drop (`application/x-zsx-element`).
 */
export function ShotNodeCard({ data, selected }: NodeProps<ShotFlowNode>) {
  const {
    locale,
    readOnly,
    showSemanticIds,
    defaultSpecs,
    registry,
    onRemoveElement,
    onDropElement,
    onCopyShotPrompt,
    onDuplicateShot,
    onDeleteShot,
    onOpenShotStage3D,
  } = useContext(StoryboardNodeContext);
  const [isDragOver, setIsDragOver] = useState(false);

  const shot = data.shot;
  const shotId = shot?.id ?? data.id;
  const title = resolveShotTitle(shot, data.label, locale);
  const modelLabel =
    shot?.targetModel ??
    shot?.specs.model_compatibility?.primary_routed_model ??
    defaultSpecs?.model_compatibility?.primary_routed_model ??
    "kling";
  const durationSec = shot?.durationSec ?? shot?.specs.duration_and_fps?.duration_sec ?? 5;
  const recipeId = shot?.recipeId ?? data.recipeId;
  const rawElementIds = shot?.elements ?? data.elementIds ?? [];
  const elementIds = [...rawElementIds].sort(
    (a, b) => getElementDimensionMeta(a).order - getElementDimensionMeta(b).order,
  );
  const portAvailability = resolveShotPortAvailability(shot, defaultSpecs);
  const connectedSet = new Set(data.connectedPorts ?? []);
  const visiblePorts = SHOT_TARGET_PORTS.filter(
    (port) => portAvailability[port.id] || connectedSet.has(port.id),
  );
  const modeBadgeLabel = resolveShotModeBadge(shot, modelLabel, locale, defaultSpecs);
  const isPlaying = Boolean(data.isPlaying);
  const readiness = data.readiness;
  const readinessMeta: Record<
    ShotReadinessStatus,
    { readonly zh: string; readonly en: string; readonly colorVar: string }
  > = {
    ready: { zh: "就绪", en: "Ready", colorVar: "var(--zsx-support-native)" },
    warnings: { zh: "告警", en: "Warn", colorVar: "var(--zsx-warning)" },
    blocked: { zh: "阻断", en: "Blocked", colorVar: "var(--zsx-blocked)" },
    missing_frame: { zh: "缺帧", en: "No Frame", colorVar: "var(--zsx-warning)" },
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (readOnly) {
      return;
    }
    if (event.dataTransfer.types.includes(ZSX_ELEMENT_DRAG_MIME)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      if (!isDragOver) {
        setIsDragOver(true);
      }
    }
  };

  const handleDragLeave = () => {
    if (isDragOver) {
      setIsDragOver(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    setIsDragOver(false);
    if (readOnly) {
      return;
    }
    const droppedId = event.dataTransfer.getData(ZSX_ELEMENT_DRAG_MIME).trim();
    if (!droppedId) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onDropElement?.(shotId, droppedId);
  };

  const cardStyle: CSSProperties = {
    backgroundColor: "var(--zsx-bg-elevated)",
    color: "var(--zsx-text-primary)",
    borderColor:
      isDragOver || selected || isPlaying ? "var(--zsx-accent)" : "var(--zsx-border-strong)",
    boxShadow: isPlaying
      ? "0 0 0 2px var(--zsx-accent)"
      : selected
        ? "0 0 0 1px var(--zsx-accent)"
        : "inset 0 1px 0 0 var(--zsx-highlight-top)",
  };

  const isShotBlocked = readiness === "blocked";
  const quickActions = [
    onCopyShotPrompt
      ? {
          key: "copy",
          label: locale === "en-US" ? "Copy prompt" : "复制提示词",
          icon: <Copy className="h-3 w-3" strokeWidth={2} aria-hidden="true" />,
          onClick: () => onCopyShotPrompt(shotId),
          disabled: isShotBlocked,
          danger: false,
        }
      : null,
    !readOnly && onDuplicateShot
      ? {
          key: "duplicate",
          label: locale === "en-US" ? "Duplicate shot" : "复制镜头",
          icon: <CopyPlus className="h-3 w-3" strokeWidth={2} aria-hidden="true" />,
          onClick: () => onDuplicateShot(shotId),
          disabled: false,
          danger: false,
        }
      : null,
    !readOnly && onOpenShotStage3D
      ? {
          key: "stage3d",
          label: locale === "en-US" ? "Open 3D Stage" : "打开 3D 舞台",
          icon: <Box className="h-3 w-3" strokeWidth={2} aria-hidden="true" />,
          onClick: () => onOpenShotStage3D(shotId),
          disabled: false,
          danger: false,
        }
      : null,
    !readOnly && onDeleteShot
      ? {
          key: "delete",
          label: locale === "en-US" ? "Delete shot" : "删除镜头",
          icon: <Trash2 className="h-3 w-3" strokeWidth={2} aria-hidden="true" />,
          onClick: () => onDeleteShot(shotId),
          disabled: false,
          danger: true,
        }
      : null,
  ].filter((item): item is NonNullable<typeof item> => item !== null);

  return (
    <div
      data-testid={`shot-node-${shotId}`}
      data-shot-id={shotId}
      data-selected={selected ? "true" : "false"}
      data-playing={isPlaying ? "true" : undefined}
      data-drag-over={isDragOver ? "true" : "false"}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      style={cardStyle}
      className="relative min-h-[224px] w-[300px] rounded-lg border px-3 py-2.5 text-xs transition-colors"
    >
      {visiblePorts.map((port, idx) => {
        const portLabels = CANVAS_PORT_LABELS[port.id];
        const isAvailable = portAvailability[port.id];
        const isOrphaned = !isAvailable && connectedSet.has(port.id);
        const topPercent =
          visiblePorts.length <= 1
            ? 50
            : Math.round(18 + (idx * 70) / (visiblePorts.length - 1));
        const handleStyle: CSSProperties = {
          top: `${topPercent}%`,
          width: 9,
          height: 9,
          backgroundColor: isOrphaned ? "var(--zsx-warning)" : port.colorVar,
          borderColor: "var(--zsx-bg-panel)",
          borderWidth: 1.5,
        };
        const baseLabel = locale === "en-US" ? portLabels.en : portLabels.zh;
        const portTitle = isOrphaned
          ? `${baseLabel} (${locale === "en-US" ? "inactive in mode" : "当前模式未使用"})`
          : baseLabel;
        return (
          <Handle
            key={port.id}
            id={port.id}
            type="target"
            position={Position.Left}
            style={handleStyle}
            data-port-orphaned={isOrphaned ? "true" : undefined}
            title={portTitle}
            aria-label={`Port ${port.id}`}
          />
        );
      })}

      {(data.sequenceIndex !== undefined || readiness !== undefined) && (
        <div className="mb-1 flex items-center justify-between gap-1.5 pl-1 text-[10px]">
          {data.sequenceIndex !== undefined ? (
            <span
              data-testid={`shot-seq-${shotId}`}
              className="zsx-mono text-[var(--zsx-text-muted)]"
            >
              #{data.sequenceIndex} · {(data.startSec ?? 0).toFixed(1)}s–
              {(data.endSec ?? durationSec).toFixed(1)}s
            </span>
          ) : (
            <span />
          )}
          {readiness !== undefined && (
            <span
              data-shot-readiness={readiness}
              style={{
                color: readinessMeta[readiness].colorVar,
                backgroundColor: `color-mix(in srgb, ${readinessMeta[readiness].colorVar} 14%, transparent)`,
              }}
              className="rounded px-1.5 py-0.5 font-semibold"
            >
              {locale === "en-US" ? readinessMeta[readiness].en : readinessMeta[readiness].zh}
            </span>
          )}
        </div>
      )}

      <div className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--zsx-border-subtle)] pb-1.5 pl-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <Film
            className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-accent)]"
            strokeWidth={2}
            aria-hidden="true"
          />
          <span className="truncate font-semibold text-[var(--zsx-text-primary)]">{title}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span
            data-shot-mode-badge="true"
            className="zsx-mono rounded bg-[var(--zsx-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--zsx-accent)]"
          >
            {modeBadgeLabel}
          </span>
          <span className="zsx-mono rounded bg-[var(--zsx-bg-muted)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--zsx-text-secondary)]">
            {modelLabel}
          </span>
          <span className="zsx-mono inline-flex items-center gap-0.5 rounded bg-[var(--zsx-bg-muted)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-secondary)]">
            <Clock className="h-2.5 w-2.5" strokeWidth={2} aria-hidden="true" />
            {durationSec}s
          </span>
        </div>
      </div>

      {data.thumbnailUri && (
        <div
          data-testid={`shot-thumb-${shotId}`}
          className="relative mb-2 ml-1 overflow-hidden rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)]"
        >
          {data.lastFrameThumbnailUri ? (
            <div className="grid grid-cols-2 gap-0.5">
              <div className="relative h-20 overflow-hidden bg-[var(--zsx-bg-muted)]">
                <img
                  src={data.thumbnailUri}
                  alt={locale === "en-US" ? `${title} first frame` : `${title} 首帧`}
                  className="h-full w-full object-cover"
                />
                <span className="absolute bottom-0.5 left-0.5 rounded bg-black/65 px-1 text-[9px] text-white">
                  {locale === "en-US" ? "First" : "首帧"}
                </span>
              </div>
              <div className="relative h-20 overflow-hidden bg-[var(--zsx-bg-muted)]">
                <img
                  src={data.lastFrameThumbnailUri}
                  alt={locale === "en-US" ? `${title} last frame` : `${title} 尾帧`}
                  className="h-full w-full object-cover"
                />
                <span className="absolute bottom-0.5 left-0.5 rounded bg-black/65 px-1 text-[9px] text-white">
                  {locale === "en-US" ? "Last" : "尾帧"}
                </span>
              </div>
            </div>
          ) : (
            <img
              src={data.thumbnailUri}
              alt={locale === "en-US" ? `${title} frame preview` : `${title} 画面预览`}
              className="h-24 w-full object-cover"
            />
          )}
          {data.thumbnailIsSchematic && (
            <span
              data-testid={`shot-thumb-schematic-${shotId}`}
              className="absolute right-1 top-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-medium text-amber-300"
            >
              {locale === "en-US" ? "3D Schematic" : "3D 示意图"}
            </span>
          )}
        </div>
      )}

      {data.narrativeSceneLabel && (
        <div className="mb-1.5 ml-1 flex items-center gap-1 text-[10px] text-[var(--zsx-text-muted)]">
          <span className="rounded bg-[var(--zsx-bg-muted)] px-1.5 py-0.5">
            {data.narrativeSceneLabel}
          </span>
        </div>
      )}

      {recipeId && (
        <div
          role="status"
          aria-label={`FORCE_LOCK ${recipeId}`}
          style={{
            color: "var(--zsx-lock)",
            backgroundColor: "var(--zsx-lock-soft)",
            borderColor: "color-mix(in srgb, var(--zsx-lock) 40%, transparent)",
          }}
          className="mb-2 ml-1 flex items-center gap-1.5 rounded border px-2 py-1 text-[11px]"
        >
          <Lock className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span className="zsx-mono font-semibold">FORCE_LOCK</span>
          <span className="zsx-mono truncate">{recipeId}</span>
          {data.lockReason && <span className="truncate opacity-85">{data.lockReason}</span>}
        </div>
      )}

      <div className="mb-1.5 pl-1">
        <div className="mb-1 flex items-center justify-between text-[10px] text-[var(--zsx-text-muted)]">
          <span>{locale === "en-US" ? "Element Slots" : "要素槽位"}</span>
          <span className="zsx-mono">{elementIds.length}</span>
        </div>

        {elementIds.length === 0 ? (
          <div className="rounded border border-dashed border-[var(--zsx-border-subtle)] px-2 py-1.5 text-center text-[11px] text-[var(--zsx-text-muted)]">
            {locale === "en-US" ? "Drop element here" : "拖入要素至此镜头"}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1">
            {elementIds.map((elId) => {
              const label = resolveElementDisplay(elId, registry, locale);
              const dimMeta = getElementDimensionMeta(elId);
              return (
                <span
                  key={elId}
                  data-element-tag={elId}
                  style={{
                    borderColor: `color-mix(in srgb, ${dimMeta.colorVar} 38%, var(--zsx-border-subtle))`,
                  }}
                  className="inline-flex max-w-full items-center gap-1 rounded border bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                >
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: dimMeta.colorVar }}
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                  />
                  <span className="truncate" title={elId}>
                    {label}
                  </span>
                  {showSemanticIds && label !== elId && (
                    <span className="zsx-mono hidden text-[10px] text-[var(--zsx-text-muted)] sm:inline">
                      {elId.split(".").pop()}
                    </span>
                  )}
                  {!readOnly && onRemoveElement && (
                    <button
                      type="button"
                      className="nodrag nopan ml-0.5 rounded p-0.5 text-[var(--zsx-text-muted)] transition-colors hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                      aria-label={
                        locale === "en-US" ? `Remove ${elId}` : `移除要素 ${elId}`
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveElement(shotId, elId);
                      }}
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      <X className="h-2.5 w-2.5" strokeWidth={2} aria-hidden="true" />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        )}
      </div>

      {quickActions.length > 0 && (
        <div className="mt-2 flex items-center justify-end gap-1 border-t border-[var(--zsx-border-subtle)] pt-1.5 pl-1">
          {quickActions.map((action) => (
            <button
              key={action.key}
              type="button"
              disabled={action.disabled}
              aria-disabled={action.disabled ? "true" : undefined}
              title={action.label}
              aria-label={action.label}
              onClick={(e) => {
                e.stopPropagation();
                if (!action.disabled) {
                  action.onClick();
                }
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              className={
                action.danger
                  ? "nodrag nopan inline-flex items-center justify-center rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-1 leading-normal text-[var(--zsx-text-muted)] transition-colors hover:border-[var(--zsx-blocked)] hover:text-[var(--zsx-blocked)] disabled:cursor-not-allowed disabled:opacity-45"
                  : "nodrag nopan inline-flex items-center justify-center rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-1 leading-normal text-[var(--zsx-text-secondary)] transition-colors hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)] disabled:cursor-not-allowed disabled:opacity-45"
              }
            >
              {action.icon}
            </button>
          ))}
        </div>
      )}

      <Handle
        id="source"
        type="source"
        position={Position.Right}
        style={{
          width: 10,
          height: 10,
          backgroundColor: "var(--zsx-accent)",
          borderColor: "var(--zsx-bg-panel)",
          borderWidth: 1.5,
        }}
        title={locale === "en-US" ? "Next shot / continuity" : "续接下一镜头"}
        aria-label="Source shot"
      />
    </div>
  );
}

/**
 * Shared asset/image/prompt/recipe node card exposing a right-side `source` handle
 * for connecting reusable inputs into one or more storyboard shot cards.
 */
export function SharedAssetNodeCard({ data, selected }: NodeProps<SharedAssetFlowNode>) {
  const { locale, showSemanticIds, registry } = useContext(StoryboardNodeContext);
  const kind = data.kind === "shot" ? "asset" : data.kind;
  const assetCategory = kind === "asset" ? resolveAssetDimensionCategory(data.elementIds) : null;
  const meta = assetCategory ? ASSET_DIMENSION_META[assetCategory] : ASSET_KIND_META[kind];
  const elementIds = data.elementIds ?? [];

  const cardStyle: CSSProperties = {
    backgroundColor: "var(--zsx-bg-panel)",
    color: "var(--zsx-text-primary)",
    borderColor: selected ? meta.colorVar : "var(--zsx-border-strong)",
    boxShadow: selected
      ? `0 0 0 1px ${meta.colorVar}`
      : "inset 0 1px 0 0 var(--zsx-highlight-top)",
  };

  const handleStyle: CSSProperties = {
    width: 10,
    height: 10,
    backgroundColor: meta.colorVar,
    borderColor: "var(--zsx-bg-panel)",
    borderWidth: 1.5,
  };

  return (
    <div
      data-testid={`asset-node-${data.id}`}
      data-node-kind={kind}
      data-asset-category={assetCategory ?? undefined}
      style={cardStyle}
      className="relative w-[220px] rounded-lg border px-3 py-2 text-xs transition-colors"
    >
      <div className="mb-1.5 flex items-center justify-between gap-1.5">
        <span
          style={{
            color: meta.colorVar,
            backgroundColor: `color-mix(in srgb, ${meta.colorVar} 14%, transparent)`,
          }}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold"
        >
          {assetCategory ? renderAssetCategoryIcon(assetCategory) : renderAssetKindIcon(kind)}
          <span>{locale === "en-US" ? meta.labelEn : meta.labelZh}</span>
        </span>
        {showSemanticIds && (
          <span className="zsx-mono truncate text-[10px] text-[var(--zsx-text-muted)]">
            {data.id}
          </span>
        )}
      </div>

      <div className="truncate font-semibold text-[var(--zsx-text-primary)]">{data.label}</div>

      {kind === "image" && data.imageUrl && isSafeCanvasImageUri(data.imageUrl) && (
        <div className="mt-1.5 overflow-hidden rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)]">
          <img
            src={data.imageUrl.trim()}
            alt={data.label}
            className="h-20 w-full object-cover"
          />
        </div>
      )}

      {data.recipeId && (
        <div className="zsx-mono mt-1.5 truncate rounded bg-[var(--zsx-bg-muted)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-dim-rcp)]">
          {data.recipeId}
        </div>
      )}

      {elementIds.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {elementIds.slice(0, 3).map((elId) => (
            <span
              key={elId}
              className="truncate rounded bg-[var(--zsx-bg-muted)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-secondary)]"
            >
              {resolveElementDisplay(elId, registry, locale)}
            </span>
          ))}
          {elementIds.length > 3 && (
            <span className="zsx-mono text-[10px] text-[var(--zsx-text-muted)]">
              +{elementIds.length - 3}
            </span>
          )}
        </div>
      )}

      <Handle
        id="source"
        type="source"
        position={Position.Right}
        style={handleStyle}
        aria-label={`Source ${kind}`}
      />
    </div>
  );
}

/**
 * Non-interactive background narrative scene container banner rendered behind grouped shot rows.
 */
export function SceneGroupNodeCard({ data }: NodeProps<SceneGroupFlowNode>) {
  const { locale } = useContext(StoryboardNodeContext);
  return (
    <div
      data-testid={`scene-group-${data.id}`}
      data-unassigned={data.isUnassigned ? "true" : "false"}
      style={{
        width: data.width,
        height: data.height,
        borderColor: data.isUnassigned
          ? "var(--zsx-border-subtle)"
          : "color-mix(in srgb, var(--zsx-accent) 30%, var(--zsx-border-subtle))",
        backgroundColor: "color-mix(in srgb, var(--zsx-bg-panel) 55%, transparent)",
      }}
      className="pointer-events-none rounded-xl border border-dashed px-3.5 py-2.5"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-[var(--zsx-text-primary)]">{data.label}</span>
        <span className="zsx-mono rounded bg-[var(--zsx-bg-muted)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-secondary)]">
          {locale === "en-US" ? `${data.shotCount} shots` : `${data.shotCount} 镜`}
        </span>
      </div>
    </div>
  );
}

export const STORYBOARD_NODE_TYPES: NodeTypes = {
  shot: ShotNodeCard,
  asset: SharedAssetNodeCard,
  image: SharedAssetNodeCard,
  prompt: SharedAssetNodeCard,
  recipe: SharedAssetNodeCard,
  scene_group: SceneGroupNodeCard,
};
