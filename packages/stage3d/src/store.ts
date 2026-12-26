import { DEFAULT_STAGE_CAMERA_PATH_KEYFRAMES, type CameraKeyframe } from "@zsx/camera";
import { createStore, type StoreApi } from "zustand/vanilla";
import {
  AGE_STAGE_PRESETS,
  clampVrmBodyParams,
  type StageActor,
  type VrmAgeStage,
  type VrmBodyParams,
} from "./vrm.js";

/** Bilingual camera trajectory preset usable in the 3D director viewport. */
export interface CameraPathPreset {
  readonly id: string;
  readonly label: { readonly zh: string; readonly en: string };
  readonly keyframes: readonly CameraKeyframe[];
}

/** Built-in camera motion presets aligned with `@zsx/camera` D3 detection thresholds. */
export const CAMERA_PATH_PRESETS: readonly CameraPathPreset[] = [
  {
    id: "push_in",
    label: { zh: "缓慢推进", en: "Dolly Push In" },
    keyframes: DEFAULT_STAGE_CAMERA_PATH_KEYFRAMES,
  },
  {
    id: "pull_out",
    label: { zh: "拉远揭示", en: "Dolly Pull Out" },
    keyframes: [
      { timeSec: 0, position: [0, 1.4, 1.8], target: [0, 1.35, 0], fovDeg: 45, rollDeg: 0 },
      { timeSec: 3, position: [0, 1.45, 4.6], target: [0, 1.35, 0], fovDeg: 45, rollDeg: 0 },
    ],
  },
  {
    id: "orbit_left",
    label: { zh: "左弧环绕", en: "Orbit Arc Left" },
    keyframes: [
      { timeSec: 0, position: [0, 1.4, 3.2], target: [0, 1.3, 0], fovDeg: 48, rollDeg: 0 },
      { timeSec: 1.5, position: [-2.26, 1.4, 2.26], target: [0, 1.3, 0], fovDeg: 48, rollDeg: 0 },
      { timeSec: 3, position: [-3.2, 1.4, 0], target: [0, 1.3, 0], fovDeg: 48, rollDeg: 0 },
    ],
  },
  {
    id: "crane_up",
    label: { zh: "摇臂升格", en: "Crane Up" },
    keyframes: [
      { timeSec: 0, position: [0, 1.0, 3.4], target: [0, 1.25, 0], fovDeg: 48, rollDeg: 0 },
      { timeSec: 3, position: [0, 2.8, 3.4], target: [0, 1.25, 0], fovDeg: 48, rollDeg: 0 },
    ],
  },
  {
    id: "dolly_zoom_in",
    label: { zh: "推拉变焦", en: "Dolly Zoom In" },
    keyframes: [
      { timeSec: 0, position: [0, 1.42, 4.5], target: [0, 1.35, 0], fovDeg: 30, rollDeg: 0 },
      { timeSec: 3, position: [0, 1.42, 2.1], target: [0, 1.35, 0], fovDeg: 65, rollDeg: 0 },
    ],
  },
  {
    id: "low_angle_static",
    label: { zh: "低角度固定", en: "Low-Angle Static" },
    keyframes: [
      { timeSec: 0, position: [0, 0.55, 2.8], target: [0, 1.55, 0], fovDeg: 45, rollDeg: 0 },
      { timeSec: 3, position: [0, 0.55, 2.8], target: [0, 1.55, 0], fovDeg: 45, rollDeg: 0 },
    ],
  },
];

export interface Stage3DState {
  readonly actors: readonly StageActor[];
  readonly cameraPath: readonly CameraKeyframe[];
  readonly previewTimeSec: number;
  readonly selectedActorId: string | null;
  readonly activePresetId: string | null;
  readonly addActor: (stage?: VrmAgeStage, extraReservedIds?: readonly string[]) => StageActor;
  readonly removeActor: (actorId: string) => void;
  readonly selectActor: (actorId: string | null) => void;
  readonly updateActorBodyParams: (actorId: string, patch: Partial<VrmBodyParams>) => void;
  readonly updateActorTransform: (
    actorId: string,
    patch: Partial<Pick<StageActor, "position" | "rotationYDeg" | "poseId" | "vrmUrl" | "name">>,
  ) => void;
  readonly setActors: (actors: readonly StageActor[]) => void;
  readonly setCameraPath: (cameraPath: readonly CameraKeyframe[], presetId?: string | null) => void;
  readonly applyPreset: (presetId: string) => readonly CameraKeyframe[] | null;
  readonly setPreviewTimeSec: (timeSec: number) => void;
}

export interface CreateStage3DStoreOptions {
  readonly actors?: readonly StageActor[] | undefined;
  readonly reservedActorIds?: readonly string[] | undefined;
  readonly cameraPath?: readonly CameraKeyframe[] | undefined;
  readonly previewTimeSec?: number | undefined;
  readonly activePresetId?: string | null | undefined;
}

const DEFAULT_ACTOR_ID_RE = /^actor-(\d+)$/;

function computeNextActorSeq(
  ids: Iterable<string>,
  minFallback: number,
): bigint {
  let maxSeq = BigInt(Math.max(0, Math.trunc(minFallback)));
  for (const id of ids) {
    const match = DEFAULT_ACTOR_ID_RE.exec(id);
    if (match?.[1]) {
      const parsed = BigInt(match[1]);
      if (parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  return maxSeq + 1n;
}

function computeDefaultSpawnPosition(
  existingActors: readonly StageActor[],
): [number, number, number] {
  for (let slot = 1; ; slot += 1) {
    const offset = slot === 1 ? 0 : slot % 2 === 0 ? slot * 0.45 : -slot * 0.45;
    const occupied = existingActors.some(
      (actor) =>
        Math.abs(actor.position[0] - offset) < 0.35 && Math.abs(actor.position[2]) < 0.35,
    );
    if (!occupied) {
      return [offset, 0, 0];
    }
  }
}

function createDefaultActor(
  seq: number | bigint,
  stage: VrmAgeStage = "adult",
  position?: [number, number, number],
): StageActor {
  const seqStr = seq.toString();
  const fallbackPos: [number, number, number] =
    typeof seq === "number"
      ? [seq === 1 ? 0 : seq % 2 === 0 ? seq * 0.45 : -seq * 0.45, 0, 0]
      : [0, 0, 0];
  return {
    id: `actor-${seqStr}`,
    name: `Actor ${seqStr}`,
    vrmUrl: "",
    bodyParams: clampVrmBodyParams(AGE_STAGE_PRESETS[stage]),
    position: position ?? fallbackPos,
    rotationYDeg: 0,
    poseId: "idle",
  };
}

/**
 * Creates an isolated `zustand/vanilla` store managing 3D stage actors, camera path,
 * playback scrub time, selection, and camera preset selection.
 */
export function createStage3DStore(
  options: CreateStage3DStoreOptions = {},
): StoreApi<Stage3DState> {
  const defaultPreset = CAMERA_PATH_PRESETS[0]!;
  const initialActors =
    options.actors && options.actors.length > 0 ? options.actors : [createDefaultActor(1, "adult")];
  const initialPath =
    options.cameraPath && options.cameraPath.length > 0
      ? options.cameraPath
      : defaultPreset.keyframes;
  const allocatedActorIds = new Set<string>([
    ...initialActors.map((a) => a.id),
    ...(options.reservedActorIds ?? []),
  ]);
  let nextActorSeq = computeNextActorSeq(allocatedActorIds, initialActors.length);

  return createStore<Stage3DState>((set, get) => ({
    actors: initialActors,
    cameraPath: initialPath,
    previewTimeSec: options.previewTimeSec ?? 0,
    selectedActorId: initialActors[0]?.id ?? null,
    activePresetId:
      options.activePresetId !== undefined ? options.activePresetId : defaultPreset.id,

    addActor: (stage = "adult", extraReservedIds = []) => {
      for (const id of extraReservedIds) {
        allocatedActorIds.add(id);
      }
      const current = get().actors;
      const existingIds = new Set(current.map((a) => a.id));
      const computedNext = computeNextActorSeq(
        [...existingIds, ...allocatedActorIds],
        current.length,
      );
      let suffix = nextActorSeq > computedNext ? nextActorSeq : computedNext;
      let candidateId = `actor-${suffix.toString()}`;
      while (existingIds.has(candidateId) || allocatedActorIds.has(candidateId)) {
        suffix += 1n;
        candidateId = `actor-${suffix.toString()}`;
      }
      allocatedActorIds.add(candidateId);
      nextActorSeq = suffix + 1n;
      const spawnPosition = computeDefaultSpawnPosition(current);
      const created: StageActor = {
        ...createDefaultActor(suffix, stage, spawnPosition),
        id: candidateId,
      };
      set({
        actors: [...current, created],
        selectedActorId: created.id,
      });
      return created;
    },

    removeActor: (actorId) => {
      allocatedActorIds.add(actorId);
      const next = get().actors.filter((a) => a.id !== actorId);
      const selected = get().selectedActorId;
      set({
        actors: next,
        selectedActorId: selected === actorId ? (next[0]?.id ?? null) : selected,
      });
    },

    selectActor: (actorId) => set({ selectedActorId: actorId }),

    updateActorBodyParams: (actorId, patch) => {
      set({
        actors: get().actors.map((actor) => {
          if (actor.id !== actorId) return actor;
          const stageChanged =
            patch.ageStage !== undefined && patch.ageStage !== actor.bodyParams.ageStage;
          const base = stageChanged
            ? AGE_STAGE_PRESETS[patch.ageStage!]
            : actor.bodyParams;
          const nextParams = clampVrmBodyParams({
            ...base,
            ...patch,
          });
          return {
            ...actor,
            bodyParams: nextParams,
          };
        }),
      });
    },

    updateActorTransform: (actorId, patch) => {
      set({
        actors: get().actors.map((actor) => {
          if (actor.id !== actorId) return actor;
          return {
            ...actor,
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.vrmUrl !== undefined ? { vrmUrl: patch.vrmUrl } : {}),
            ...(patch.position !== undefined ? { position: patch.position } : {}),
            ...(patch.rotationYDeg !== undefined ? { rotationYDeg: patch.rotationYDeg } : {}),
            ...(patch.poseId !== undefined ? { poseId: patch.poseId } : {}),
          };
        }),
      });
    },

    setActors: (actors) => {
      const selected = get().selectedActorId;
      const stillExists = selected !== null && actors.some((a) => a.id === selected);
      set({
        actors,
        selectedActorId: stillExists ? selected : (actors[0]?.id ?? null),
      });
    },

    setCameraPath: (cameraPath, presetId = null) => {
      set({
        cameraPath,
        activePresetId: presetId,
      });
    },

    applyPreset: (presetId) => {
      const preset = CAMERA_PATH_PRESETS.find((p) => p.id === presetId);
      if (!preset) return null;
      const keyframes = preset.keyframes.map((kf) => ({
        ...kf,
        position: [...kf.position] as [number, number, number],
        target: [...kf.target] as [number, number, number],
      }));
      set({
        cameraPath: keyframes,
        activePresetId: preset.id,
      });
      return keyframes;
    },

    setPreviewTimeSec: (timeSec) => {
      set({ previewTimeSec: Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0 });
    },
  }));
}
