import type { LexiconRegistry } from "@zsx/lexicon";
import type { Shot } from "@zsx/spec";
import {
  Handle,
  Position,
  type Node,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react";
import {
  BookMarked,
  Clock,
  Film,
  Image as ImageIcon,
  Lock,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import { createContext, useContext, useState, type CSSProperties, type DragEvent } from "react";
import {
  ZSX_ELEMENT_DRAG_MIME,
  type CanvasPortType,
  type StoryboardNodeData,
  type StoryboardNodeKind,
} from "../rules.js";

export type ShotFlowNode = Node<StoryboardNodeData, "shot">;
export type SharedAssetFlowNode = Node<
  StoryboardNodeData,
  Exclude<StoryboardNodeKind, "shot">
>;
export type StoryboardFlowNode = ShotFlowNode | SharedAssetFlowNode;

export interface StoryboardNodeContextValue {
  readonly locale: "zh-CN" | "en-US";
  readonly readOnly: boolean;
  readonly registry?: LexiconRegistry | undefined;
  readonly onRemoveElement?: ((shotId: string, elementId: string) => void) | undefined;
  readonly onDropElement?: ((shotId: string, elementId: string) => void) | undefined;
}

export const StoryboardNodeContext = createContext<StoryboardNodeContextValue>({
  locale: "zh-CN",
  readOnly: false,
});

interface ShotPortSpec {
  readonly id: CanvasPortType;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly topPercent: number;
  readonly colorVar: string;
}

const SHOT_TARGET_PORTS: readonly ShotPortSpec[] = [
  { id: "subject", labelZh: "主体", labelEn: "Subject", topPercent: 18, colorVar: "var(--zsx-dim-d1)" },
  { id: "world", labelZh: "世界", labelEn: "World", topPercent: 28, colorVar: "var(--zsx-dim-d2)" },
  { id: "style", labelZh: "风格", labelEn: "Style", topPercent: 38, colorVar: "var(--zsx-dim-d3)" },
  { id: "sound", labelZh: "声音", labelEn: "Sound", topPercent: 48, colorVar: "var(--zsx-dim-snd)" },
  { id: "first_frame", labelZh: "首帧", labelEn: "First", topPercent: 58, colorVar: "var(--zsx-accent)" },
  { id: "last_frame", labelZh: "尾帧", labelEn: "Last", topPercent: 68, colorVar: "var(--zsx-accent)" },
  { id: "ref_image", labelZh: "参考图", labelEn: "Ref", topPercent: 78, colorVar: "var(--zsx-accent)" },
  { id: "canonical_prompt", labelZh: "语义", labelEn: "Prompt", topPercent: 88, colorVar: "var(--zsx-dim-d3)" },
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
  const { locale, readOnly, registry, onRemoveElement, onDropElement } =
    useContext(StoryboardNodeContext);
  const [isDragOver, setIsDragOver] = useState(false);

  const shot = data.shot;
  const shotId = shot?.id ?? data.id;
  const title = resolveShotTitle(shot, data.label, locale);
  const modelLabel =
    shot?.targetModel ?? shot?.specs.model_compatibility?.primary_routed_model ?? "kling";
  const durationSec = shot?.durationSec ?? shot?.specs.duration_and_fps?.duration_sec ?? 5;
  const recipeId = shot?.recipeId ?? data.recipeId;
  const elementIds = shot?.elements ?? data.elementIds ?? [];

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
    borderColor: isDragOver || selected ? "var(--zsx-accent)" : "var(--zsx-border-strong)",
    boxShadow: selected
      ? "0 0 0 1px var(--zsx-accent)"
      : "inset 0 1px 0 0 var(--zsx-highlight-top)",
  };

  return (
    <div
      data-testid={`shot-node-${shotId}`}
      data-shot-id={shotId}
      data-selected={selected ? "true" : "false"}
      data-drag-over={isDragOver ? "true" : "false"}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      style={cardStyle}
      className="relative min-h-[224px] w-[300px] rounded-lg border px-3 py-2.5 text-xs transition-colors"
    >
      {SHOT_TARGET_PORTS.map((port) => {
        const handleStyle: CSSProperties = {
          top: `${port.topPercent}%`,
          width: 9,
          height: 9,
          backgroundColor: port.colorVar,
          borderColor: "var(--zsx-bg-panel)",
          borderWidth: 1.5,
        };
        return (
          <Handle
            key={port.id}
            id={port.id}
            type="target"
            position={Position.Left}
            style={handleStyle}
            title={locale === "en-US" ? port.labelEn : port.labelZh}
            aria-label={`Port ${port.id}`}
          />
        );
      })}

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
          <span className="zsx-mono rounded bg-[var(--zsx-bg-muted)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--zsx-text-secondary)]">
            {modelLabel}
          </span>
          <span className="zsx-mono inline-flex items-center gap-0.5 rounded bg-[var(--zsx-bg-muted)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-secondary)]">
            <Clock className="h-2.5 w-2.5" strokeWidth={2} aria-hidden="true" />
            {durationSec}s
          </span>
        </div>
      </div>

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
              return (
                <span
                  key={elId}
                  data-element-tag={elId}
                  className="inline-flex max-w-full items-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[11px] text-[var(--zsx-text-primary)]"
                >
                  <span className="truncate" title={elId}>
                    {label}
                  </span>
                  {label !== elId && (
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

      <div className="mt-2 flex flex-wrap gap-1 border-t border-[var(--zsx-border-subtle)] pt-1.5 pl-1 text-[10px] text-[var(--zsx-text-muted)]">
        {SHOT_TARGET_PORTS.slice(0, 6).map((port) => (
          <span key={port.id} className="zsx-mono">
            {locale === "en-US" ? port.labelEn : port.labelZh}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Shared asset/image/prompt/recipe node card exposing a right-side `source` handle
 * for connecting reusable inputs into one or more storyboard shot cards.
 */
export function SharedAssetNodeCard({ data, selected }: NodeProps<SharedAssetFlowNode>) {
  const { locale, registry } = useContext(StoryboardNodeContext);
  const kind = data.kind === "shot" ? "asset" : data.kind;
  const meta = ASSET_KIND_META[kind];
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
          {renderAssetKindIcon(kind)}
          <span>{locale === "en-US" ? meta.labelEn : meta.labelZh}</span>
        </span>
        <span className="zsx-mono truncate text-[10px] text-[var(--zsx-text-muted)]">
          {data.id}
        </span>
      </div>

      <div className="truncate font-semibold text-[var(--zsx-text-primary)]">{data.label}</div>

      {kind === "image" && data.imageUrl && (
        <div className="mt-1.5 overflow-hidden rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)]">
          <img
            src={data.imageUrl}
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

export const STORYBOARD_NODE_TYPES: NodeTypes = {
  shot: ShotNodeCard,
  asset: SharedAssetNodeCard,
  image: SharedAssetNodeCard,
  prompt: SharedAssetNodeCard,
  recipe: SharedAssetNodeCard,
};
