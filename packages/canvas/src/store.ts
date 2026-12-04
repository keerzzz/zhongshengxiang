import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { LexiconRegistry } from "@zsx/lexicon";
import type { RecipeId, Shot } from "@zsx/spec";
import {
  applyCanvasEdgeWithCardinality,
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

export function computeSwimlaneShotPosition(index: number): CanvasPosition {
  return {
    x: 360 + index * 360,
    y: 80,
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
        const { [shotId]: _removedPos, ...remainingPositions } = state.shotPositions;
        return {
          shots: state.shots.filter((s) => s.id !== shotId),
          shotPositions: remainingPositions,
          edges: state.edges.filter((e) => e.source !== shotId && e.target !== shotId),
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
      set((state) => ({
        sharedAssets: state.sharedAssets.filter((a) => a.id !== assetId),
        edges: state.edges.filter((e) => e.source !== assetId && e.target !== assetId),
      }));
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
        existingEdges: state.edges.map((e) => ({
          source: e.source,
          target: e.target,
          targetHandle: e.targetHandle ?? e.portType,
        })),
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
      set((state) => ({
        edges: state.edges.filter((edge) => edge.id !== edgeId),
      }));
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
      const verdict = validateDropElementOnShot(trimmedId, targetShot, registry);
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

      if (recipeId !== undefined && registry !== undefined) {
        const verdict = validateShotGuardrailCandidate({
          shot: targetShot,
          registry,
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
        shots: curr.shots.map((shot) => {
          if (shot.id !== shotId) {
            return shot;
          }
          if (recipeId === undefined) {
            const { recipeId: _omitted, ...rest } = shot;
            return rest;
          }
          return { ...shot, recipeId };
        }),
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
