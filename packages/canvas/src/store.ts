import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { CanvasBindings, NarrativeSceneGroup, Project, RecipeId, Shot } from "@zsx/spec";
import {
  applyCanvasEdgeWithCardinality,
  clearRemovedFrameBindings,
  validateCanvasConnection,
  validateDropElementOnShot,
  validateShotGuardrailCandidate,
  type CanvasConnectionValidationResult,
  type CanvasPortType,
  type DropElementValidationResult,
  type StoryboardNodeKind,
} from "./rules.js";

export interface CanvasPosition {
  readonly x: number;
  readonly y: number;
}

export interface SharedCanvasAsset {
  readonly id: string;
  readonly kind: Exclude<StoryboardNodeKind, "shot">;
  readonly label: string;
  readonly elementIds?: readonly string[] | undefined;
  readonly recipeId?: string | undefined;
  readonly imageUri?: string | undefined;
  readonly characterPackId?: string | undefined;
  readonly sceneSpecId?: string | undefined;
  readonly position: CanvasPosition;
}

export interface CanvasEdgeRecord {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly portType: CanvasPortType;
  readonly sourceHandle?: string | undefined;
  readonly targetHandle?: string | undefined;
}

export interface CanvasGuardrailAlert {
  readonly ruleId: string;
  readonly message: string;
}

export interface ConnectNodesInput {
  readonly sourceId: string;
  readonly targetId: string;
  readonly portType: CanvasPortType;
  readonly sourceHandle?: string | undefined;
  readonly targetHandle?: string | undefined;
}

export interface StoryboardInitialState {
  readonly shots?: readonly Shot[] | undefined;
  readonly defaultSpecs?: Project["defaultSpecs"];
  readonly sharedAssets?: readonly SharedCanvasAsset[] | undefined;
  readonly shotPositions?: Readonly<Record<string, CanvasPosition>> | undefined;
  readonly edges?: readonly CanvasEdgeRecord[] | undefined;
  readonly selectedShotId?: string | null | undefined;
  readonly lastAlert?: CanvasGuardrailAlert | null | undefined;
}

export interface StoryboardStoreState {
  shots: Shot[];
  sharedAssets: SharedCanvasAsset[];
  shotPositions: Record<string, CanvasPosition>;
  edges: CanvasEdgeRecord[];
  selectedShotId: string | null;
  lastAlert: CanvasGuardrailAlert | null;

  addShot: (shot: Shot, position?: CanvasPosition) => void;
  removeShot: (shotId: string) => void;
  updateShot: (shotId: string, patch: Partial<Shot>) => void;
  addSharedAsset: (asset: SharedCanvasAsset) => void;
  removeSharedAsset: (assetId: string) => void;
  selectShot: (shotId: string | null) => void;
  connectNodes: (
    input: ConnectNodesInput,
    registry?: LexiconRegistry,
  ) => CanvasConnectionValidationResult;
  removeEdge: (edgeId: string) => void;
  addElementToShot: (
    shotId: string,
    elementId: string,
    registry: LexiconRegistry,
  ) => DropElementValidationResult;
  removeElementFromShot: (shotId: string, elementId: string) => void;
  bindRecipeToShot: (
    shotId: string,
    recipeId: RecipeId | undefined,
    registry?: LexiconRegistry,
  ) => DropElementValidationResult;
  clearAlert: () => void;
  setShotPosition: (shotId: string, position: CanvasPosition) => void;
  setAssetPosition: (assetId: string, position: CanvasPosition) => void;
  autoLayout: () => void;
}

export type StoryboardStoreApi = StoreApi<StoryboardStoreState>;

export const DEFAULT_GRID_COLUMNS = 4;
export const UNASSIGNED_NARRATIVE_SCENE_ID = "__unassigned__";

const SHOT_GRID_ORIGIN_X = 340;
const SHOT_GRID_COL_STEP = 340;
const SHOT_GRID_ROW_STEP = 330;
const GROUP_HEADER_HEIGHT = 48;
const GROUP_PADDING_X = 20;
const GROUP_PADDING_BOTTOM = 24;
const GROUP_GAP_Y = 36;

export interface NarrativeSceneLayoutGroup {
  readonly id: string;
  readonly label: string;
  readonly isUnassigned: boolean;
  readonly shotIds: readonly string[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface GroupedShotLayoutResult {
  readonly shotPositions: Record<string, CanvasPosition>;
  readonly groups: NarrativeSceneLayoutGroup[];
}

export interface ShotOrderDiffEntry {
  readonly shotId: string;
  readonly oldIndex: number;
  readonly newIndex: number;
}

export interface ShotOrderDiffResult {
  readonly changed: boolean;
  readonly orderedShotIds: string[];
  readonly entries: ShotOrderDiffEntry[];
}

function resolveNarrativeSceneTitle(
  group: NarrativeSceneGroup,
  locale: "zh-CN" | "en-US",
): string {
  if (typeof group.name === "string") {
    return group.name;
  }
  return locale === "en-US" ? group.name.en || group.name.zh : group.name.zh || group.name.en;
}

export function computeSwimlaneShotPosition(index: number, columns = DEFAULT_GRID_COLUMNS): CanvasPosition {
  const safeCols = Math.max(1, Math.floor(columns));
  const col = index % safeCols;
  const row = Math.floor(index / safeCols);
  return {
    x: SHOT_GRID_ORIGIN_X + col * SHOT_GRID_COL_STEP,
    y: 80 + row * SHOT_GRID_ROW_STEP,
  };
}

/**
 * Computes a 4-column desktop storyboard grid grouped strictly by `shot.narrativeSceneId`.
 * Two narrative scenes sharing the same `SceneSpec` remain separate groups.
 * Legacy shots without a matching `narrativeSceneId` are grouped under «未分场 / Unassigned».
 */
export function computeGroupedShotLayout(
  shots: readonly Shot[],
  narrativeScenes?: readonly NarrativeSceneGroup[] | undefined,
  options?: {
    readonly columns?: number | undefined;
    readonly locale?: "zh-CN" | "en-US" | undefined;
  },
): GroupedShotLayoutResult {
  const columns = Math.max(1, Math.floor(options?.columns ?? DEFAULT_GRID_COLUMNS));
  const locale = options?.locale ?? "zh-CN";
  const orderedDefs = [...(narrativeScenes ?? [])].sort(
    (a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER),
  );
  const validGroupIds = new Set(orderedDefs.map((g) => g.id));

  const buckets = new Map<string, Shot[]>();
  for (const def of orderedDefs) {
    buckets.set(def.id, []);
  }
  const unassignedShots: Shot[] = [];

  for (const shot of shots) {
    const groupId = shot.narrativeSceneId;
    if (groupId && validGroupIds.has(groupId)) {
      buckets.get(groupId)!.push(shot);
    } else {
      unassignedShots.push(shot);
    }
  }

  const groupEntries: Array<{
    readonly id: string;
    readonly label: string;
    readonly isUnassigned: boolean;
    readonly shots: readonly Shot[];
  }> = [];

  for (const def of orderedDefs) {
    const list = buckets.get(def.id) ?? [];
    if (list.length > 0 || orderedDefs.length > 0) {
      groupEntries.push({
        id: def.id,
        label: resolveNarrativeSceneTitle(def, locale),
        isUnassigned: false,
        shots: list,
      });
    }
  }

  if (unassignedShots.length > 0) {
    groupEntries.push({
      id: UNASSIGNED_NARRATIVE_SCENE_ID,
      label: locale === "en-US" ? "Unassigned Scene" : "未分场",
      isUnassigned: true,
      shots: unassignedShots,
    });
  }

  const shotPositions: Record<string, CanvasPosition> = {};
  const groups: NarrativeSceneLayoutGroup[] = [];
  let cursorY = 48;

  for (const entry of groupEntries) {
    const count = entry.shots.length;
    const rows = Math.max(1, Math.ceil(count / columns));
    const colsUsed = Math.max(1, Math.min(columns, count || 1));
    const groupX = SHOT_GRID_ORIGIN_X - GROUP_PADDING_X;
    const groupY = cursorY;
    const groupWidth = colsUsed * SHOT_GRID_COL_STEP - 40 + GROUP_PADDING_X * 2;
    const groupHeight =
      GROUP_HEADER_HEIGHT +
      (count > 0 ? rows * SHOT_GRID_ROW_STEP - 30 : 120) +
      GROUP_PADDING_BOTTOM;

    entry.shots.forEach((shot, idx) => {
      const col = idx % columns;
      const row = Math.floor(idx / columns);
      shotPositions[shot.id] = {
        x: SHOT_GRID_ORIGIN_X + col * SHOT_GRID_COL_STEP,
        y: groupY + GROUP_HEADER_HEIGHT + row * SHOT_GRID_ROW_STEP,
      };
    });

    groups.push({
      id: entry.id,
      label: entry.label,
      isUnassigned: entry.isUnassigned,
      shotIds: entry.shots.map((s) => s.id),
      x: groupX,
      y: groupY,
      width: groupWidth,
      height: groupHeight,
    });

    cursorY = groupY + groupHeight + GROUP_GAP_Y;
  }

  return { shotPositions, groups };
}

/**
 * Derives a deterministic left-to-right, top-to-bottom reading order from 2D canvas positions.
 * Shots within 130px vertically are clustered into the same visual row.
 */
export function computeSpatialShotOrder(
  shots: readonly Shot[],
  shotPositions: Readonly<Record<string, CanvasPosition>>,
): string[] {
  if (shots.length <= 1) {
    return shots.map((s) => s.id);
  }
  const positioned = shots.map((shot, index) => {
    const pos = shotPositions[shot.id] ?? computeSwimlaneShotPosition(index);
    return { id: shot.id, x: pos.x, y: pos.y, index };
  });

  const byY = [...positioned].sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
  const rows: Array<{ anchorY: number; items: typeof positioned }> = [];
  for (const item of byY) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(item.y - lastRow.anchorY) <= 130) {
      lastRow.items.push(item);
    } else {
      rows.push({ anchorY: item.y, items: [item] });
    }
  }

  const ordered: string[] = [];
  for (const row of rows) {
    row.items.sort((a, b) => (a.x !== b.x ? a.x - b.x : a.index - b.index));
    for (const item of row.items) {
      ordered.push(item.id);
    }
  }
  return ordered;
}

export function computeShotOrderDiff(
  shots: readonly Shot[],
  orderedShotIds: readonly string[],
): ShotOrderDiffResult {
  const currentIndexById = new Map(shots.map((s, idx) => [s.id, idx + 1]));
  const entries: ShotOrderDiffEntry[] = [];
  let changed = false;

  orderedShotIds.forEach((shotId, idx) => {
    const oldIndex = currentIndexById.get(shotId) ?? idx + 1;
    const newIndex = idx + 1;
    if (oldIndex !== newIndex) {
      changed = true;
    }
    entries.push({ shotId, oldIndex, newIndex });
  });

  return {
    changed,
    orderedShotIds: [...orderedShotIds],
    entries,
  };
}

export function computeSwimlaneAssetPosition(index: number): CanvasPosition {
  return {
    x: 48,
    y: 60 + index * 180,
  };
}

function buildDefaultShotPositions(
  shots: readonly Shot[],
  existing?: Readonly<Record<string, CanvasPosition>>,
): Record<string, CanvasPosition> {
  const positions: Record<string, CanvasPosition> = {};
  shots.forEach((shot, index) => {
    const preset = existing?.[shot.id];
    positions[shot.id] = preset ?? computeSwimlaneShotPosition(index);
  });
  return positions;
}

function buildEdgeId(source: string, target: string, portType: CanvasPortType): string {
  return `edge:${source}->${target}:${portType}`;
}

export function canvasBindingsForValidation(
  assets: readonly SharedCanvasAsset[], edges: readonly CanvasEdgeRecord[],
): CanvasBindings {
  return {
    assets: assets.map(({ id, kind, label, recipeId, elementIds }) => ({
      id, kind, label, recipeId, elementIds: elementIds && [...elementIds],
    })),
    edges: [...edges],
  };
}

/** Removing an upstream node would also remove the finalized shot's binding. */
export function protectedCanvasNodes(shots: readonly Shot[], edges: readonly CanvasEdgeRecord[]) {
  const finalized = new Set(shots.filter(shot => shot.finalized).map(shot => shot.id));
  const protectedIds = new Set(finalized);
  for (const edge of edges) {
    if (finalized.has(edge.target)) protectedIds.add(edge.source);
  }
  return protectedIds;
}

/**
 * Creates a vanilla Zustand store managing storyboard shots, shared assets,
 * validated node edges, positions, and guardrail alert state.
 */
export function createStoryboardStore(
  initialState?: StoryboardInitialState,
): StoryboardStoreApi {
  const initialShots = [...(initialState?.shots ?? [])];
  const initialAssets = [...(initialState?.sharedAssets ?? [])];
  const initialShotPositions = buildDefaultShotPositions(
    initialShots,
    initialState?.shotPositions,
  );

  return createStore<StoryboardStoreState>()((set, get) => ({
    shots: initialShots,
    sharedAssets: initialAssets,
    shotPositions: initialShotPositions,
    edges: [...(initialState?.edges ?? [])],
    selectedShotId: initialState?.selectedShotId ?? null,
    lastAlert: initialState?.lastAlert ?? null,

    addShot(shot, position) {
      set((state) => {
        if (state.shots.some((s) => s.id === shot.id)) {
          return state;
        }
        const index = state.shots.length;
        const nextPosition = position ?? computeSwimlaneShotPosition(index);
        return {
          shots: [...state.shots, shot],
          shotPositions: {
            ...state.shotPositions,
            [shot.id]: nextPosition,
          },
        };
      });
    },

    removeShot(shotId) {
      set((state) => {
        if (protectedCanvasNodes(state.shots, state.edges).has(shotId)) return state;
        const { [shotId]: _removedPos, ...remainingPositions } = state.shotPositions;
        const edges = state.edges.filter((e) => e.source !== shotId && e.target !== shotId);
        return {
          shots: clearRemovedFrameBindings(state.shots.filter((s) => s.id !== shotId), state.edges, edges),
          shotPositions: remainingPositions,
          edges,
          selectedShotId: state.selectedShotId === shotId ? null : state.selectedShotId,
        };
      });
    },

    updateShot(shotId, patch) {
      set((state) => ({
        shots: state.shots.map((shot) => (shot.id === shotId ? { ...shot, ...patch } : shot)),
      }));
    },

    addSharedAsset(asset) {
      set((state) => {
        const exists = state.sharedAssets.some((a) => a.id === asset.id);
        return {
          sharedAssets: exists
            ? state.sharedAssets.map((a) => (a.id === asset.id ? asset : a))
            : [...state.sharedAssets, asset],
        };
      });
    },

    removeSharedAsset(assetId) {
      set((state) => {
        if (protectedCanvasNodes(state.shots, state.edges).has(assetId)) return state;
        const edges = state.edges.filter((e) => e.source !== assetId && e.target !== assetId);
        return {
          sharedAssets: state.sharedAssets.filter((a) => a.id !== assetId),
          shots: clearRemovedFrameBindings(state.shots, state.edges, edges),
          edges,
        };
      });
    },

    selectShot(shotId) {
      set({ selectedShotId: shotId });
    },

    connectNodes(input, registry) {
      const state = get();
      const sourceShot = state.shots.find((s) => s.id === input.sourceId);
      const sourceAsset = state.sharedAssets.find((a) => a.id === input.sourceId);
      const targetShot = state.shots.find((s) => s.id === input.targetId);
      const targetAsset = state.sharedAssets.find((a) => a.id === input.targetId);

      const sourceKind: StoryboardNodeKind | undefined = sourceShot
        ? "shot"
        : sourceAsset?.kind;
      const targetKind: StoryboardNodeKind | undefined = targetShot
        ? "shot"
        : targetAsset?.kind;

      if (!sourceKind || !targetKind) {
        const reason = `Cannot resolve node kind for connection "${input.sourceId}" -> "${input.targetId}".`;
        set({ lastAlert: { ruleId: "INVALID_CANVAS_CONNECTION", message: reason } });
        return { valid: false, ruleId: "INVALID_CANVAS_CONNECTION", reason };
      }

      const validation = validateCanvasConnection({
        sourceId: input.sourceId,
        sourceKind,
        ...(sourceAsset?.elementIds ? { sourceElementIds: sourceAsset.elementIds } : {}),
        ...(sourceAsset?.recipeId ? { sourceRecipeId: sourceAsset.recipeId } : {}),
        targetId: input.targetId,
        targetKind,
        ...(targetShot ? { targetShot } : {}),
        portType: input.portType,
        defaultSpecs: initialState?.defaultSpecs,
        canvasBindings: canvasBindingsForValidation(state.sharedAssets, state.edges),
        ...(registry ? { registry } : {}),
      });

      if (!validation.valid) {
        const ruleId = validation.ruleId ?? "INVALID_CANVAS_CONNECTION";
        set({
          lastAlert: {
            ruleId,
            message: validation.reason ?? "Invalid node connection.",
          },
        });
        return validation;
      }

      const nextEdge: CanvasEdgeRecord = {
        id: buildEdgeId(input.sourceId, input.targetId, input.portType),
        source: input.sourceId,
        target: input.targetId,
        portType: input.portType,
        ...(input.sourceHandle !== undefined ? { sourceHandle: input.sourceHandle } : {}),
        targetHandle: input.targetHandle ?? input.portType,
      };

      set((curr) => ({
        edges: applyCanvasEdgeWithCardinality(curr.edges, nextEdge),
        lastAlert: null,
      }));
      return { valid: true };
    },

    removeEdge(edgeId) {
      set((state) => {
        const target = state.edges.find(edge => edge.id === edgeId)?.target;
        if (state.shots.some(shot => shot.id === target && shot.finalized)) return state;
        const edges = state.edges.filter((edge) => edge.id !== edgeId);
        return { edges, shots: clearRemovedFrameBindings(state.shots, state.edges, edges) };
      });
    },

    addElementToShot(shotId, elementId, registry) {
      const state = get();
      const targetShot = state.shots.find((s) => s.id === shotId);
      if (!targetShot) {
        const reason = `Shot "${shotId}" was not found on canvas.`;
        set({ lastAlert: { ruleId: "SHOT_NOT_FOUND", message: reason } });
        return { allowed: false, ruleId: "SHOT_NOT_FOUND", reason };
      }

      const trimmedId = elementId.trim();
      const verdict = validateDropElementOnShot(trimmedId, targetShot, registry, {
        defaultSpecs: initialState?.defaultSpecs,
        canvasBindings: canvasBindingsForValidation(state.sharedAssets, state.edges),
      });
      if (!verdict.allowed) {
        set({
          lastAlert: {
            ruleId: verdict.ruleId ?? "GUARDRAIL_BLOCKED",
            message: verdict.reason ?? "Element blocked by guardrail.",
          },
        });
        return verdict;
      }

      if (!targetShot.elements.includes(trimmedId)) {
        set((curr) => ({
          shots: curr.shots.map((shot) =>
            shot.id === shotId
              ? { ...shot, elements: [...shot.elements, trimmedId] }
              : shot,
          ),
          lastAlert: null,
        }));
      } else {
        set({ lastAlert: null });
      }

      return { allowed: true };
    },

    removeElementFromShot(shotId, elementId) {
      set((state) => ({
        shots: state.shots.map((shot) =>
          shot.id === shotId
            ? { ...shot, elements: shot.elements.filter((id) => id !== elementId) }
            : shot,
        ),
      }));
    },

    bindRecipeToShot(shotId, recipeId, registry) {
      const state = get();
      const targetShot = state.shots.find((s) => s.id === shotId);
      if (!targetShot) {
        const reason = `Shot "${shotId}" was not found on canvas.`;
        set({ lastAlert: { ruleId: "SHOT_NOT_FOUND", message: reason } });
        return { allowed: false, ruleId: "SHOT_NOT_FOUND", reason };
      }

      if (targetShot.finalized) {
        return { allowed: false, ruleId: "SHOT_FINALIZED", reason: "Cannot edit a finalized shot." };
      }
      const direct = [...new Set([
        ...(targetShot.recipeId ? [targetShot.recipeId] : []), ...(targetShot.recipeIds ?? []),
      ])];
      if (recipeId === undefined) direct.shift();
      else if (!direct.includes(recipeId)) direct.push(recipeId);
      const nextShot = { ...targetShot };
      if (direct.length) nextShot.recipeId = direct[0];
      else delete nextShot.recipeId;
      if (direct.length > 1) nextShot.recipeIds = direct.slice(1);
      else delete nextShot.recipeIds;

      if (recipeId !== undefined && registry !== undefined) {
        const verdict = validateShotGuardrailCandidate({
          shot: nextShot,
          registry,
          defaultSpecs: initialState?.defaultSpecs,
          canvasBindings: canvasBindingsForValidation(state.sharedAssets, state.edges),
          candidateRecipeId: recipeId,
        });
        if (!verdict.allowed) {
          set({
            lastAlert: {
              ruleId: verdict.ruleId ?? "GUARDRAIL_BLOCKED",
              message: verdict.reason ?? "Recipe binding blocked by guardrail.",
            },
          });
          return verdict;
        }
      }

      set((curr) => ({
        shots: curr.shots.map(shot => shot.id === shotId ? nextShot : shot),
        lastAlert: null,
      }));
      return { allowed: true };
    },

    clearAlert() {
      set({ lastAlert: null });
    },

    setShotPosition(shotId, position) {
      set((state) => ({
        shotPositions: {
          ...state.shotPositions,
          [shotId]: position,
        },
      }));
    },

    setAssetPosition(assetId, position) {
      set((state) => ({
        sharedAssets: state.sharedAssets.map((asset) =>
          asset.id === assetId ? { ...asset, position } : asset,
        ),
      }));
    },

    autoLayout() {
      set((state) => {
        const nextAssets = state.sharedAssets.map((asset, index) => ({
          ...asset,
          position: computeSwimlaneAssetPosition(index),
        }));
        const nextShotPositions: Record<string, CanvasPosition> = {};
        state.shots.forEach((shot, index) => {
          nextShotPositions[shot.id] = computeSwimlaneShotPosition(index);
        });
        return {
          sharedAssets: nextAssets,
          shotPositions: nextShotPositions,
        };
      });
    },
  }));
}

/**
 * React hook subscribed to a `StoryboardStoreApi` instance.
 */
export function useStoryboardStore(store: StoryboardStoreApi): StoryboardStoreState;
export function useStoryboardStore<T>(
  store: StoryboardStoreApi,
  selector: (state: StoryboardStoreState) => T,
): T;
export function useStoryboardStore<T = StoryboardStoreState>(
  store: StoryboardStoreApi,
  selector?: (state: StoryboardStoreState) => T,
): T {
  return selector ? useStore(store, selector) : (useStore(store) as T);
}
