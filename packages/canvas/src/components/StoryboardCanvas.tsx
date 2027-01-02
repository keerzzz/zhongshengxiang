import type { LexiconRegistry } from "@zsx/lexicon";
import type { NarrativeSceneGroup, Project, Shot } from "@zsx/spec";
import { GuardrailBadge } from "@zsx/ui";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  type ColorMode,
  type Connection,
  type Edge,
  type IsValidConnection,
  type NodeChange,
  type EdgeChange,
  type ReactFlowInstance,
} from "@xyflow/react";
import { ArrowDownUp, FolderPlus, ImagePlus, LayoutGrid, Plus, Undo2, UserPlus, X } from "lucide-react";
import { useCallback, useMemo, useRef, type CSSProperties } from "react";
import {
  CANVAS_PORT_LABELS,
  CANVAS_PORT_TYPES,
  applyCanvasEdgeWithCardinality,
  clearRemovedFrameBindings,
  validateCanvasConnection,
  validateDropElementOnShot,
  type CanvasPortType,
  type ShotReadinessStatus,
  type StoryboardNodeData,
  type StoryboardNodeKind,
} from "../rules.js";
import {
  DEFAULT_GRID_COLUMNS,
  canvasBindingsForValidation,
  computeGroupedShotLayout,
  computeShotOrderDiff,
  computeSpatialShotOrder,
  computeSwimlaneAssetPosition,
  computeSwimlaneShotPosition,
  createStoryboardStore,
  protectedCanvasNodes,
  useStoryboardStore,
  type CanvasEdgeRecord,
  type CanvasGuardrailAlert,
  type CanvasPosition,
  type SharedCanvasAsset,
  type StoryboardStoreApi,
} from "../store.js";
import {
  STORYBOARD_NODE_TYPES,
  StoryboardNodeContext,
  type StoryboardFlowNode,
} from "./StoryboardNodes.js";

export interface ShotThumbnailInfo {
  readonly firstFrameUri?: string | undefined;
  readonly lastFrameUri?: string | undefined;
  readonly isSchematic?: boolean | undefined;
}

export interface StoryboardCanvasProps {
  readonly projectId: string;
  readonly shots?: readonly Shot[] | undefined;
  readonly defaultSpecs?: Project["defaultSpecs"] | undefined;
  readonly narrativeScenes?: readonly NarrativeSceneGroup[] | undefined;
  readonly sharedAssets?: readonly SharedCanvasAsset[] | undefined;
  readonly edges?: readonly CanvasEdgeRecord[] | undefined;
  readonly shotPositions?: Readonly<Record<string, CanvasPosition>> | undefined;
  readonly shotReadinessById?: Readonly<Record<string, ShotReadinessStatus>> | undefined;
  readonly shotThumbnailsById?: Readonly<Record<string, ShotThumbnailInfo>> | undefined;
  readonly playingShotId?: string | null | undefined;
  readonly selectedShotId?: string | null | undefined;
  readonly selectedAssetId?: string | null | undefined;
  readonly registry?: LexiconRegistry | undefined;
  readonly store?: StoryboardStoreApi | undefined;
  readonly locale?: "zh-CN" | "en-US" | undefined;
  readonly readOnly?: boolean | undefined;
  readonly showSemanticIds?: boolean | undefined;
  readonly colorMode?: ColorMode | undefined;
  readonly canUndoReorder?: boolean | undefined;
  readonly className?: string | undefined;
  readonly onSelectShot?: ((shotId: string | null) => void) | undefined;
  readonly onSelectAsset?: ((assetId: string | null) => void) | undefined;
  readonly onShotsChange?: ((shots: Shot[]) => void) | undefined;
  readonly onSharedAssetsChange?: ((assets: SharedCanvasAsset[]) => void) | undefined;
  readonly onEdgesChange?: ((edges: CanvasEdgeRecord[]) => void) | undefined;
  readonly onShotPositionsChange?: ((positions: Record<string, CanvasPosition>) => void) | undefined;
  readonly onAddSharedAsset?: ((kind: "asset" | "image") => void) | undefined;
  readonly onAddNarrativeScene?: (() => void) | undefined;
  readonly onRequestApplyCanvasOrder?: ((orderedShotIds: string[]) => void) | undefined;
  readonly onUndoReorder?: (() => void) | undefined;
  readonly onAddElementToShot?: ((shotId: string, elementId: string) => void) | undefined;
  readonly onGuardrailBlocked?: ((issue: CanvasGuardrailAlert) => void) | undefined;
  readonly onCopyShotPrompt?: ((shotId: string) => void) | undefined;
  readonly onDuplicateShot?: ((shotId: string) => void) | undefined;
  readonly onDeleteShot?: ((shotId: string) => void) | undefined;
  readonly onOpenShotStage3D?: ((shotId: string) => void) | undefined;
  readonly onDoubleClickShot?: ((shotId: string) => void) | undefined;
}

const PORT_STROKE_VAR: Record<CanvasPortType, string> = {
  subject: "var(--zsx-dim-d1)",
  world: "var(--zsx-dim-d2)",
  style: "var(--zsx-dim-d3)",
  canonical_prompt: "var(--zsx-dim-d3)",
  sound: "var(--zsx-dim-snd)",
  first_frame: "var(--zsx-accent)",
  last_frame: "var(--zsx-accent)",
  ref_image: "var(--zsx-accent)",
};

function isCanvasPortType(value: string | null | undefined): value is CanvasPortType {
  return typeof value === "string" && (CANVAS_PORT_TYPES as readonly string[]).includes(value);
}

function getShotTitle(shot: Shot, locale: "zh-CN" | "en-US"): string {
  if (!shot.name) {
    return shot.id;
  }
  if (typeof shot.name === "string") {
    return shot.name;
  }
  return locale === "en-US" ? shot.name.en : shot.name.zh;
}

function nextUniqueId(prefix: string, existingIds: ReadonlySet<string>): string {
  let idx = existingIds.size + 1;
  while (existingIds.has(`${prefix}-${idx}`)) {
    idx += 1;
  }
  return `${prefix}-${idx}`;
}

function StoryboardCanvasInner({
  projectId,
  shots: controlledShots,
  defaultSpecs,
  narrativeScenes,
  sharedAssets: controlledAssets,
  edges: controlledEdges,
  shotPositions: controlledShotPositions,
  shotReadinessById,
  shotThumbnailsById,
  playingShotId,
  selectedShotId: controlledSelectedShotId,
  selectedAssetId,
  registry,
  store,
  locale = "zh-CN",
  readOnly = false,
  showSemanticIds = false,
  colorMode = "dark",
  canUndoReorder = false,
  className,
  onSelectShot,
  onSelectAsset,
  onShotsChange,
  onSharedAssetsChange,
  onEdgesChange,
  onShotPositionsChange,
  onAddSharedAsset,
  onAddNarrativeScene,
  onRequestApplyCanvasOrder,
  onUndoReorder,
  onAddElementToShot,
  onGuardrailBlocked,
  onCopyShotPrompt,
  onDuplicateShot,
  onDeleteShot,
  onOpenShotStage3D,
  onDoubleClickShot,
}: StoryboardCanvasProps) {
  const reactFlowRef = useRef<ReactFlowInstance<StoryboardFlowNode, Edge> | null>(null);
  const fallbackStoreRef = useRef<StoryboardStoreApi | null>(null);
  if (!fallbackStoreRef.current) {
    fallbackStoreRef.current = createStoryboardStore({
      defaultSpecs,
      shots: controlledShots ?? [],
      sharedAssets: controlledAssets ?? [],
      edges: controlledEdges ?? [],
      selectedShotId: controlledSelectedShotId ?? null,
    });
  }
  const activeStore = store ?? fallbackStoreRef.current;

  const storeShots = useStoryboardStore(activeStore, (s) => s.shots);
  const storeAssets = useStoryboardStore(activeStore, (s) => s.sharedAssets);
  const storeEdges = useStoryboardStore(activeStore, (s) => s.edges);
  const storeShotPositions = useStoryboardStore(activeStore, (s) => s.shotPositions);
  const storeSelectedShotId = useStoryboardStore(activeStore, (s) => s.selectedShotId);
  const lastAlert = useStoryboardStore(activeStore, (s) => s.lastAlert);

  const activeShots = controlledShots ?? storeShots;
  const activeAssets = controlledAssets ?? storeAssets;
  const activeEdges = controlledEdges ?? storeEdges;
  const canvasBindings = useMemo(
    () => canvasBindingsForValidation(activeAssets, activeEdges),
    [activeAssets, activeEdges],
  );
  const activeSelectedShotId =
    controlledSelectedShotId !== undefined ? controlledSelectedShotId : storeSelectedShotId;

  const { nodeKindMap, assetElementMap, assetRecipeMap, shotById } = useMemo(() => {
    const kinds = new Map<string, StoryboardNodeKind>();
    const assetEls = new Map<string, readonly string[]>();
    const assetRcps = new Map<string, string>();
    const shotsMap = new Map<string, Shot>();
    for (const shot of activeShots) {
      kinds.set(shot.id, "shot");
      shotsMap.set(shot.id, shot);
    }
    for (const asset of activeAssets) {
      kinds.set(asset.id, asset.kind);
      if (asset.elementIds) {
        assetEls.set(asset.id, asset.elementIds);
      }
      if (asset.recipeId) {
        assetRcps.set(asset.id, asset.recipeId);
      }
    }
    return {
      nodeKindMap: kinds,
      assetElementMap: assetEls,
      assetRecipeMap: assetRcps,
      shotById: shotsMap,
    };
  }, [activeShots, activeAssets]);

  const connectedPortsByShot = useMemo(() => {
    const map = new Map<string, CanvasPortType[]>();
    for (const edge of activeEdges) {
      const list = map.get(edge.target) ?? [];
      if (!list.includes(edge.portType)) {
        list.push(edge.portType);
      }
      map.set(edge.target, list);
    }
    return map;
  }, [activeEdges]);

  const groupedLayout = useMemo(
    () =>
      computeGroupedShotLayout(activeShots, narrativeScenes, {
        columns: DEFAULT_GRID_COLUMNS,
        locale,
      }),
    [activeShots, locale, narrativeScenes],
  );

  const effectiveShotPositions = useMemo<Record<string, CanvasPosition>>(() => {
    const out: Record<string, CanvasPosition> = {};
    activeShots.forEach((shot, index) => {
      out[shot.id] =
        controlledShotPositions?.[shot.id] ??
        groupedLayout.shotPositions[shot.id] ??
        storeShotPositions[shot.id] ??
        computeSwimlaneShotPosition(index);
    });
    return out;
  }, [activeShots, controlledShotPositions, groupedLayout.shotPositions, storeShotPositions]);

  const spatialOrderDiff = useMemo(() => {
    const orderedIds = computeSpatialShotOrder(activeShots, effectiveShotPositions);
    return computeShotOrderDiff(activeShots, orderedIds);
  }, [activeShots, effectiveShotPositions]);

  const narrativeLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of groupedLayout.groups) {
      map.set(group.id, group.label);
    }
    return map;
  }, [groupedLayout.groups]);

  const flowNodes = useMemo<StoryboardFlowNode[]>(() => {
    const protectedIds = protectedCanvasNodes(activeShots, activeEdges);
    const sceneGroupNodes: StoryboardFlowNode[] = groupedLayout.groups.map((group) => ({
      id: `scene-group:${group.id}`,
      type: "scene_group",
      position: { x: group.x, y: group.y },
      draggable: false,
      selectable: false,
      connectable: false,
      focusable: false,
      zIndex: -1,
      style: { pointerEvents: "none" },
      data: {
        id: group.id,
        label: group.label,
        shotCount: group.shotIds.length,
        isUnassigned: group.isUnassigned,
        width: group.width,
        height: group.height,
      },
    }));

    const assetNodes: StoryboardFlowNode[] = activeAssets.map((asset, index) => {
      const position = asset.position ?? computeSwimlaneAssetPosition(index);
      const data: StoryboardNodeData = {
        id: asset.id,
        kind: asset.kind,
        label: asset.label,
        ...(asset.elementIds !== undefined ? { elementIds: asset.elementIds } : {}),
        ...(asset.recipeId !== undefined ? { recipeId: asset.recipeId } : {}),
        ...(asset.imageUri !== undefined ? { imageUrl: asset.imageUri } : {}),
      };
      return {
        id: asset.id,
        type: asset.kind,
        deletable: !protectedIds.has(asset.id),
        position,
        selected: asset.id === selectedAssetId,
        initialWidth: 220,
        initialHeight: 120,
        data,
      };
    });

    let timeCursorSec = 0;
    const shotNodes: StoryboardFlowNode[] = activeShots.map((shot, index) => {
      const startSec = Math.round(timeCursorSec * 100) / 100;
      const durationSec = shot.durationSec ?? shot.specs.duration_and_fps?.duration_sec ?? 5;
      const endSec = Math.round((startSec + durationSec) * 100) / 100;
      timeCursorSec = endSec;
      const position = effectiveShotPositions[shot.id] ?? computeSwimlaneShotPosition(index);
      const connectedPorts = connectedPortsByShot.get(shot.id);
      const readiness = shotReadinessById?.[shot.id];
      const thumb = shotThumbnailsById?.[shot.id];
      const sceneLabel = shot.narrativeSceneId
        ? narrativeLabelById.get(shot.narrativeSceneId)
        : undefined;
      const data: StoryboardNodeData = {
        id: shot.id,
        kind: "shot",
        label: getShotTitle(shot, locale),
        shot,
        elementIds: shot.elements,
        sequenceIndex: index + 1,
        startSec,
        endSec,
        isPlaying: playingShotId === shot.id,
        ...(readiness !== undefined ? { readiness } : {}),
        ...(connectedPorts !== undefined ? { connectedPorts } : {}),
        ...(shot.recipeId !== undefined ? { recipeId: shot.recipeId } : {}),
        ...(thumb?.firstFrameUri !== undefined ? { thumbnailUri: thumb.firstFrameUri } : {}),
        ...(thumb?.lastFrameUri !== undefined
          ? { lastFrameThumbnailUri: thumb.lastFrameUri }
          : {}),
        ...(thumb?.isSchematic ? { thumbnailIsSchematic: true } : {}),
        ...(sceneLabel !== undefined ? { narrativeSceneLabel: sceneLabel } : {}),
      };
      return {
        id: shot.id,
        type: "shot",
        deletable: !protectedIds.has(shot.id),
        position,
        selected: shot.id === activeSelectedShotId,
        initialWidth: 300,
        initialHeight: 260,
        data,
      };
    });

    return [...sceneGroupNodes, ...assetNodes, ...shotNodes];
  }, [
    activeAssets,
    activeEdges,
    activeShots,
    activeSelectedShotId,
    connectedPortsByShot,
    effectiveShotPositions,
    groupedLayout.groups,
    locale,
    narrativeLabelById,
    playingShotId,
    selectedAssetId,
    shotReadinessById,
    shotThumbnailsById,
  ]);

  const flowEdges = useMemo<Edge[]>(() => {
    return activeEdges.map((edge) => {
      const stroke = PORT_STROKE_VAR[edge.portType] ?? "var(--zsx-accent)";
      const portLabel = CANVAS_PORT_LABELS[edge.portType];
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle ?? "source",
        targetHandle: edge.portType,
        deletable: !shotById.get(edge.target)?.finalized,
        label: locale === "en-US" ? portLabel.en : portLabel.zh,
        style: { stroke, strokeWidth: 1.75 },
        labelStyle: { fill: "var(--zsx-text-secondary)", fontSize: 10 },
        labelBgStyle: { fill: "var(--zsx-bg-panel)" },
      };
    });
  }, [activeEdges, locale, shotById]);

  const handleDropElement = useCallback(
    (shotId: string, elementId: string) => {
      const trimmedId = elementId.trim();
      if (readOnly || !registry || !trimmedId) {
        return;
      }
      const targetShot = activeShots.find((s) => s.id === shotId);
      if (!targetShot) {
        return;
      }

      const verdict = validateDropElementOnShot(trimmedId, targetShot, registry, {
        defaultSpecs, canvasBindings,
      });
      if (!verdict.allowed) {
        const alert: CanvasGuardrailAlert = {
          ruleId: verdict.ruleId ?? "GUARDRAIL_BLOCKED",
          message: verdict.reason ?? "Blocked by guardrail.",
        };
        activeStore.setState({ lastAlert: alert });
        onGuardrailBlocked?.(alert);
        return;
      }

      activeStore.getState().clearAlert();
      onAddElementToShot?.(shotId, trimmedId);
      const nextShots = activeShots.map((shot) =>
        shot.id === shotId && !shot.elements.includes(trimmedId)
          ? { ...shot, elements: [...shot.elements, trimmedId] }
          : shot,
      );
      if (controlledShots === undefined) activeStore.setState({ shots: nextShots });
      onShotsChange?.(nextShots);
    },
    [
      activeShots,
      activeStore,
      canvasBindings,
      controlledShots,
      defaultSpecs,
      onAddElementToShot,
      onGuardrailBlocked,
      onShotsChange,
      readOnly,
      registry,
    ],
  );

  const handleRemoveElement = useCallback(
    (shotId: string, elementId: string) => {
      if (readOnly) {
        return;
      }
      if (controlledShots === undefined) {
        activeStore.getState().removeElementFromShot(shotId, elementId);
        onShotsChange?.(activeStore.getState().shots);
        return;
      }
      const nextShots = activeShots.map((shot) =>
        shot.id === shotId
          ? { ...shot, elements: shot.elements.filter((id) => id !== elementId) }
          : shot,
      );
      onShotsChange?.(nextShots);
    },
    [activeShots, activeStore, controlledShots, onShotsChange, readOnly],
  );

  const isValidConnection = useCallback<IsValidConnection>(
    (connection) => {
      const sourceKind = nodeKindMap.get(connection.source);
      const targetKind = nodeKindMap.get(connection.target);
      if (!sourceKind || !targetKind || !isCanvasPortType(connection.targetHandle)) {
        return false;
      }
      const sourceElementIds = assetElementMap.get(connection.source);
      const sourceRecipeId = assetRecipeMap.get(connection.source);
      const targetShot = shotById.get(connection.target);
      const verdict = validateCanvasConnection({
        sourceId: connection.source,
        sourceKind,
        ...(sourceElementIds ? { sourceElementIds } : {}),
        ...(sourceRecipeId ? { sourceRecipeId } : {}),
        targetId: connection.target,
        targetKind,
        ...(targetShot ? { targetShot } : {}),
        ...(defaultSpecs ? { defaultSpecs } : {}),
        portType: connection.targetHandle,
        canvasBindings,
        ...(registry ? { registry } : {}),
      });
      return verdict.valid;
    },
    [assetElementMap, assetRecipeMap, canvasBindings, defaultSpecs, nodeKindMap, registry, shotById],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (readOnly) {
        return;
      }
      const sourceKind = nodeKindMap.get(connection.source);
      const targetKind = nodeKindMap.get(connection.target);
      const portType = connection.targetHandle;

      if (!sourceKind || !targetKind || !isCanvasPortType(portType)) {
        const alert: CanvasGuardrailAlert = {
          ruleId: "INVALID_CANVAS_CONNECTION",
          message: `Invalid connection port "${String(portType)}" from "${connection.source}" to "${connection.target}".`,
        };
        activeStore.setState({ lastAlert: alert });
        onGuardrailBlocked?.(alert);
        return;
      }

      const sourceElementIds = assetElementMap.get(connection.source);
      const sourceRecipeId = assetRecipeMap.get(connection.source);
      const targetShot = shotById.get(connection.target);
      const verdict = validateCanvasConnection({
        sourceId: connection.source,
        sourceKind,
        ...(sourceElementIds ? { sourceElementIds } : {}),
        ...(sourceRecipeId ? { sourceRecipeId } : {}),
        targetId: connection.target,
        targetKind,
        ...(targetShot ? { targetShot } : {}),
        ...(defaultSpecs ? { defaultSpecs } : {}),
        portType,
        canvasBindings,
        ...(registry ? { registry } : {}),
      });

      if (!verdict.valid) {
        const alert: CanvasGuardrailAlert = {
          ruleId: verdict.ruleId ?? "INVALID_CANVAS_CONNECTION",
          message: verdict.reason ?? "Invalid connection.",
        };
        activeStore.setState({ lastAlert: alert });
        onGuardrailBlocked?.(alert);
        return;
      }

      const nextEdge: CanvasEdgeRecord = {
        id: `edge:${connection.source}->${connection.target}:${portType}`,
        source: connection.source,
        target: connection.target,
        portType,
        ...(connection.sourceHandle ? { sourceHandle: connection.sourceHandle } : {}),
        targetHandle: portType,
      };

      activeStore.getState().clearAlert();
      if (controlledEdges === undefined) {
        activeStore.setState((s) => ({
          edges: applyCanvasEdgeWithCardinality(s.edges, nextEdge),
        }));
        onEdgesChange?.(activeStore.getState().edges);
      } else {
        onEdgesChange?.(applyCanvasEdgeWithCardinality(activeEdges, nextEdge));
      }
    },
    [
      activeEdges,
      activeStore,
      assetElementMap,
      assetRecipeMap,
      canvasBindings,
      controlledEdges,
      defaultSpecs,
      nodeKindMap,
      onEdgesChange,
      onGuardrailBlocked,
      readOnly,
      registry,
      shotById,
    ],
  );

  const handleNodesChange = useCallback(
    (changes: NodeChange<StoryboardFlowNode>[]) => {
      const shotPosUpdates: Record<string, CanvasPosition> = {};
      let hasShotPosUpdate = false;
      const assetPosUpdates = new Map<string, CanvasPosition>();
      const removedShotIds = new Set<string>();
      const removedAssetIds = new Set<string>();

      for (const change of changes) {
        if (change.type === "position" && change.position) {
          const kind = nodeKindMap.get(change.id);
          if (kind === "shot") {
            activeStore.getState().setShotPosition(change.id, change.position);
            shotPosUpdates[change.id] = change.position;
            hasShotPosUpdate = true;
          } else if (kind) {
            assetPosUpdates.set(change.id, change.position);
            if (controlledAssets === undefined) {
              activeStore.getState().setAssetPosition(change.id, change.position);
            }
          }
        } else if (change.type === "remove" && !readOnly) {
          const kind = nodeKindMap.get(change.id);
          if (kind === "shot") {
            removedShotIds.add(change.id);
          } else if (kind) {
            removedAssetIds.add(change.id);
          }
        }
      }

      if (hasShotPosUpdate && onShotPositionsChange) {
        onShotPositionsChange({
          ...(controlledShotPositions ?? activeStore.getState().shotPositions),
          ...shotPosUpdates,
        });
      }

      if (removedShotIds.size > 0) {
        for (const shotId of removedShotIds) {
          activeStore.getState().removeShot(shotId);
          onDeleteShot?.(shotId);
        }
        if (controlledShots !== undefined && !onDeleteShot) {
          onShotsChange?.(activeShots.filter((s) => !removedShotIds.has(s.id)));
        }
        if (controlledEdges === undefined && !onDeleteShot) {
          onEdgesChange?.(activeStore.getState().edges);
        }
      }

      if (removedAssetIds.size > 0) {
        for (const assetId of removedAssetIds) {
          activeStore.getState().removeSharedAsset(assetId);
        }
        if (controlledAssets === undefined) {
          onSharedAssetsChange?.(activeStore.getState().sharedAssets);
          if (controlledEdges === undefined) {
            onEdgesChange?.(activeStore.getState().edges);
          }
        }
      }

      if (controlledAssets !== undefined && (assetPosUpdates.size > 0 || removedAssetIds.size > 0)) {
        const nextAssets = activeAssets
          .filter((a) => !removedAssetIds.has(a.id))
          .map((a) => {
            const nextPos = assetPosUpdates.get(a.id);
            return nextPos ? { ...a, position: nextPos } : a;
          });
        onSharedAssetsChange?.(nextAssets);
      }
    },
    [
      activeAssets,
      activeShots,
      activeStore,
      controlledAssets,
      controlledEdges,
      controlledShotPositions,
      controlledShots,
      nodeKindMap,
      onDeleteShot,
      onEdgesChange,
      onSharedAssetsChange,
      onShotPositionsChange,
      onShotsChange,
      readOnly,
    ],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      if (readOnly) {
        return;
      }
      const removedIds = new Set<string>();
      for (const change of changes) {
        if (change.type === "remove") {
          removedIds.add(change.id);
        }
      }
      if (removedIds.size === 0) {
        return;
      }
      const edges = activeEdges.filter(edge => !removedIds.has(edge.id));
      const shots = clearRemovedFrameBindings(activeShots, activeEdges, edges);
      if (controlledEdges === undefined || controlledShots === undefined) {
        activeStore.setState({
          ...(controlledEdges === undefined ? { edges } : {}),
          ...(controlledShots === undefined ? { shots } : {}),
        });
      }
      if (shots.some((shot, index) => shot !== activeShots[index])) onShotsChange?.(shots);
      onEdgesChange?.(edges);
    },
    [activeEdges, activeShots, activeStore, controlledEdges, controlledShots, onEdgesChange, onShotsChange, readOnly],
  );

  const handleAddShot = useCallback(() => {
    if (readOnly) {
      return;
    }
    const existingIds = new Set(activeShots.map((s) => s.id));
    const newId = nextUniqueId("shot", existingIds);
    const index = activeShots.length;
    const newShot: Shot = {
      id: newId,
      name: {
        zh: `镜头 ${index + 1}`,
        en: `Shot ${index + 1}`,
      },
      elements: [],
      specs: {
        input_mode: "t2v",
        aspect_ratio: "16:9",
        duration_and_fps: { duration_sec: 5 },
      },
      durationSec: 5,
      targetModel: "kling",
      keyframes: [],
    };
    const pos: CanvasPosition = computeSwimlaneShotPosition(index);

    activeStore.getState().setShotPosition(newId, pos);
    if (onShotPositionsChange) {
      onShotPositionsChange({
        ...(controlledShotPositions ?? activeStore.getState().shotPositions),
        [newId]: pos,
      });
    }
    if (controlledShots === undefined) {
      activeStore.getState().addShot(newShot, pos);
      onShotsChange?.(activeStore.getState().shots);
    } else {
      onShotsChange?.([...activeShots, newShot]);
    }
    activeStore.getState().selectShot(newId);
    onSelectAsset?.(null);
    onSelectShot?.(newId);
  }, [
    activeShots,
    activeStore,
    controlledShotPositions,
    controlledShots,
    onSelectAsset,
    onSelectShot,
    onShotPositionsChange,
    onShotsChange,
    readOnly,
  ]);

  const handleAddAsset = useCallback(
    (kind: "asset" | "image") => {
      if (readOnly) {
        return;
      }
      if (onAddSharedAsset) {
        onAddSharedAsset(kind);
        return;
      }
      const existingIds = new Set(activeAssets.map((a) => a.id));
      const prefix = kind === "asset" ? "pack" : "img";
      const newId = nextUniqueId(prefix, existingIds);
      const index = activeAssets.length;
      const asset: SharedCanvasAsset = {
        id: newId,
        kind,
        label:
          kind === "asset"
            ? locale === "en-US"
              ? `Character Pack ${index + 1}`
              : `角色资产包 ${index + 1}`
            : locale === "en-US"
              ? `Reference Frame ${index + 1}`
              : `参考图 ${index + 1}`,
        position: { x: 48, y: 60 + index * 180 },
      };

      if (controlledAssets === undefined) {
        activeStore.getState().addSharedAsset(asset);
        onSharedAssetsChange?.(activeStore.getState().sharedAssets);
      } else {
        onSharedAssetsChange?.([...activeAssets, asset]);
      }
    },
    [
      activeAssets,
      activeStore,
      controlledAssets,
      locale,
      onAddSharedAsset,
      onSharedAssetsChange,
      readOnly,
    ],
  );

  const handleAutoLayout = useCallback(() => {
    if (readOnly) {
      return;
    }
    const layout = computeGroupedShotLayout(activeShots, narrativeScenes, {
      columns: DEFAULT_GRID_COLUMNS,
      locale,
    });
    const nextPositions: Record<string, CanvasPosition> = {};
    activeShots.forEach((shot, index) => {
      const pos = layout.shotPositions[shot.id] ?? computeSwimlaneShotPosition(index);
      nextPositions[shot.id] = pos;
      activeStore.getState().setShotPosition(shot.id, pos);
    });
    onShotPositionsChange?.(nextPositions);

    const nextAssets = activeAssets.map((asset, index) => {
      const pos = computeSwimlaneAssetPosition(index);
      return { ...asset, position: pos };
    });

    if (controlledAssets === undefined) {
      for (const asset of nextAssets) {
        activeStore.getState().setAssetPosition(asset.id, asset.position);
      }
    } else {
      onSharedAssetsChange?.(nextAssets);
    }
  }, [
    activeAssets,
    activeShots,
    activeStore,
    controlledAssets,
    locale,
    narrativeScenes,
    onSharedAssetsChange,
    onShotPositionsChange,
    readOnly,
  ]);

  const nodeContextValue = useMemo(
    () => ({
      locale,
      readOnly,
      showSemanticIds,
      defaultSpecs,
      canvasBindings,
      registry,
      onRemoveElement: handleRemoveElement,
      onDropElement: handleDropElement,
      onCopyShotPrompt,
      onDuplicateShot,
      onDeleteShot,
      onOpenShotStage3D,
    }),
    [
      canvasBindings,
      defaultSpecs,
      handleDropElement,
      handleRemoveElement,
      locale,
      onCopyShotPrompt,
      onDeleteShot,
      onDuplicateShot,
      onOpenShotStage3D,
      readOnly,
      registry,
      showSemanticIds,
    ],
  );

  const containerStyle: CSSProperties = {
    width: "100%",
    height: "100%",
    minHeight: 420,
    backgroundColor: "var(--zsx-bg-canvas)",
  };

  return (
    <StoryboardNodeContext.Provider value={nodeContextValue}>
      <div
        data-project-id={projectId}
        data-testid="storyboard-canvas"
        style={containerStyle}
        className={`flex flex-col overflow-hidden ${className ?? ""}`.trim()}
      >
        <div
          data-testid="storyboard-canvas-toolbar"
          style={{
            backgroundColor: "var(--zsx-bg-panel)",
            borderColor: "var(--zsx-border-subtle)",
            color: "var(--zsx-text-primary)",
          }}
          className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-2.5 py-1.5 text-xs"
        >
          <button
            type="button"
            disabled={readOnly}
            onClick={handleAddShot}
            className="inline-flex items-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 font-medium transition-colors hover:border-[var(--zsx-accent)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>{locale === "en-US" ? "Add Shot" : "新建镜头卡"}</span>
          </button>
          <button
            type="button"
            disabled={readOnly}
            data-testid="canvas-add-pack-btn"
            onClick={() => handleAddAsset("asset")}
            className="inline-flex items-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 font-medium transition-colors hover:border-[var(--zsx-dim-d1)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <UserPlus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>{locale === "en-US" ? "Add Pack" : "新增角色包"}</span>
          </button>
          <button
            type="button"
            disabled={readOnly}
            data-testid="canvas-add-image-btn"
            onClick={() => handleAddAsset("image")}
            className="inline-flex items-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 font-medium transition-colors hover:border-[var(--zsx-accent)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ImagePlus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>{locale === "en-US" ? "Add Image" : "新增参考图"}</span>
          </button>
          {onAddNarrativeScene && (
            <button
              type="button"
              disabled={readOnly}
              data-testid="canvas-add-scene-group-btn"
              onClick={onAddNarrativeScene}
              className="inline-flex items-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 font-medium transition-colors hover:border-[var(--zsx-accent)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FolderPlus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              <span>{locale === "en-US" ? "Add Scene" : "新增场次"}</span>
            </button>
          )}
          <button
            type="button"
            disabled={readOnly}
            data-testid="canvas-auto-layout-btn"
            onClick={handleAutoLayout}
            className="inline-flex items-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 font-medium transition-colors hover:border-[var(--zsx-border-strong)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <LayoutGrid className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>{locale === "en-US" ? "Auto Layout" : "自动排布"}</span>
          </button>
          {onRequestApplyCanvasOrder && (
            <button
              type="button"
              disabled={readOnly || !spatialOrderDiff.changed}
              data-testid="canvas-apply-order-btn"
              onClick={() => onRequestApplyCanvasOrder(spatialOrderDiff.orderedShotIds)}
              style={
                spatialOrderDiff.changed
                  ? {
                      borderColor: "var(--zsx-accent)",
                      backgroundColor: "var(--zsx-accent-soft)",
                      color: "var(--zsx-text-primary)",
                    }
                  : undefined
              }
              className="inline-flex items-center gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2 py-1 font-medium transition-colors hover:border-[var(--zsx-accent)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ArrowDownUp className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              <span>
                {locale === "en-US" ? "Apply Order to Timeline" : "将此排列应用到时间轴"}
              </span>
            </button>
          )}
          {canUndoReorder && onUndoReorder && (
            <button
              type="button"
              disabled={readOnly}
              data-testid="canvas-undo-reorder-btn"
              onClick={onUndoReorder}
              className="inline-flex items-center gap-1 rounded border border-[var(--zsx-warning)] bg-[var(--zsx-warning-soft)] px-2 py-1 font-medium text-[var(--zsx-warning)] transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Undo2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              <span>{locale === "en-US" ? "Undo Reorder" : "撤销改序"}</span>
            </button>
          )}
        </div>
        <div className="relative min-h-0 flex-1">
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={STORYBOARD_NODE_TYPES}
          colorMode={colorMode}
          onInit={(instance) => {
            reactFlowRef.current = instance;
          }}
          zoomOnDoubleClick={false}
          isValidConnection={isValidConnection}
          onConnect={handleConnect}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onNodeClick={(_event, node) => {
            if (node.type === "scene_group") {
              return;
            }
            if (node.type === "shot") {
              activeStore.getState().selectShot(node.id);
              onSelectAsset?.(null);
              onSelectShot?.(node.id);
            } else {
              activeStore.getState().selectShot(null);
              onSelectShot?.(null);
              onSelectAsset?.(node.id);
            }
          }}
          onNodeDoubleClick={(_event, node) => {
            if (node.type !== "shot") {
              return;
            }
            activeStore.getState().selectShot(node.id);
            onSelectAsset?.(null);
            onSelectShot?.(node.id);
            void reactFlowRef.current?.fitView({
              nodes: [{ id: node.id }],
              duration: 240,
              padding: 0.45,
              maxZoom: 1.15,
            });
            onDoubleClickShot?.(node.id);
          }}
          onPaneClick={() => {
            activeStore.getState().selectShot(null);
            onSelectShot?.(null);
            onSelectAsset?.(null);
          }}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly}
          deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
          elementsSelectable
          defaultEdgeOptions={{
            style: { stroke: "var(--zsx-accent)", strokeWidth: 1.75 },
          }}
          connectionLineStyle={{
            stroke: "var(--zsx-accent)",
            strokeWidth: 1.75,
          }}
          minZoom={0.18}
          maxZoom={2}
          fitView
          fitViewOptions={{ padding: 0.16, minZoom: 0.18, maxZoom: 1 }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            color="var(--zsx-border-strong)"
            bgColor="var(--zsx-bg-canvas)"
            gap={20}
            size={1}
          />
          <Controls
            style={{
              backgroundColor: "var(--zsx-bg-panel)",
              borderColor: "var(--zsx-border-subtle)",
              color: "var(--zsx-text-primary)",
            }}
          />
          <MiniMap
            bgColor="var(--zsx-bg-panel)"
            maskColor="var(--zsx-bg-canvas)"
            maskStrokeColor="var(--zsx-border-strong)"
            nodeColor={(node) =>
              node.type === "scene_group"
                ? "transparent"
                : node.type === "shot"
                  ? "var(--zsx-accent)"
                  : "var(--zsx-dim-d1)"
            }
            nodeStrokeColor={(node) =>
              node.type === "scene_group" ? "transparent" : "var(--zsx-border-subtle)"
            }
          />

          {lastAlert && (
            <Panel position="top-right">
              <div className="flex max-w-md items-start gap-1.5">
                <GuardrailBadge
                  mode="blocked"
                  locale={locale}
                  reason={`${lastAlert.ruleId}: ${lastAlert.message}`}
                />
                <button
                  type="button"
                  aria-label={locale === "en-US" ? "Dismiss alert" : "关闭拦截提示"}
                  onClick={() => activeStore.getState().clearAlert()}
                  className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-1 text-[var(--zsx-text-muted)] hover:text-[var(--zsx-text-primary)]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            </Panel>
          )}
        </ReactFlow>
        </div>
      </div>
    </StoryboardNodeContext.Provider>
  );
}

/**
 * Lightweight React Flow storyboard workspace supporting typed port validation,
 * shared asset wiring, and non-bypassable `FORBID` / `SPC.*` element drop guardrails.
 */
export function StoryboardCanvas(props: StoryboardCanvasProps) {
  return (
    <ReactFlowProvider>
      <StoryboardCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
