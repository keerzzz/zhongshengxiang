import { ProjectSchema, type Project } from "@zsx/spec";
import type { LocalProjectStore } from "../index.js";

const IDB_STORE_NAME = "projects";
const IDB_VERSION = 1;

export const ACTIVE_PROJECT_STORAGE_KEY = "zsx-active-project-id-v1";
export const ACTIVE_PROJECT_ID_STORAGE_KEY = ACTIVE_PROJECT_STORAGE_KEY;
export const MAX_IMPORT_JSON_BYTES = 25 * 1024 * 1024;
export const MAX_UPLOAD_IMAGE_BYTES = 10 * 1024 * 1024;

export type PersistStorageBackend = "indexeddb" | "localstorage" | "memory";

export interface PersistProjectResult {
  readonly ok: boolean;
  readonly durable: boolean;
  readonly backend: PersistStorageBackend;
  readonly reason?: "quota_exceeded" | "storage_unavailable" | undefined;
  readonly errorMessage?: string | undefined;
}

export interface LocalProjectStoreWithStatus extends LocalProjectStore {
  saveProjectWithStatus(project: Project): Promise<PersistProjectResult>;
}

export function readActiveProjectId(): string | null {
  if (typeof window === "undefined" || !window.localStorage) {
    return null;
  }
  try {
    const raw =
      window.localStorage.getItem(ACTIVE_PROJECT_STORAGE_KEY) ??
      window.localStorage.getItem("zsx-active-project-id");
    const trimmed = raw?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function writeActiveProjectId(projectId: string | null): void {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }
  try {
    if (projectId && projectId.trim().length > 0) {
      window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, projectId.trim());
    } else {
      window.localStorage.removeItem(ACTIVE_PROJECT_STORAGE_KEY);
    }
  } catch {
    // Ignore restricted localStorage errors
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return false;
  }
  const maybeErr = err as { readonly name?: unknown; readonly code?: unknown; readonly message?: unknown };
  const name = typeof maybeErr.name === "string" ? maybeErr.name : "";
  const message = typeof maybeErr.message === "string" ? maybeErr.message : "";
  return (
    name === "QuotaExceededError" ||
    name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    maybeErr.code === 22 ||
    maybeErr.code === 1014 ||
    /quota/i.test(message)
  );
}
function canUseIndexedDb(): boolean {
  return typeof indexedDB !== "undefined" && typeof indexedDB.open === "function";
}

function openProjectDb(namespace: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const request = indexedDB.open(namespace, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Failed to open IndexedDB."));
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function readFallbackMap(namespace: string, memoryMap: Map<string, Project>): Map<string, Project> {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(namespace);
      if (!raw) {
        return new Map(memoryMap);
      }
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        const result = new Map<string, Project>();
        for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
          const safe = ProjectSchema.safeParse(val);
          if (safe.success) {
            result.set(key, safe.data);
          }
        }
        return result;
      }
    } catch {
      return new Map(memoryMap);
    }
  }
  return new Map(memoryMap);
}

function writeFallbackMap(
  namespace: string,
  memoryMap: Map<string, Project>,
  nextMap: Map<string, Project>,
): PersistProjectResult {
  memoryMap.clear();
  for (const [k, v] of nextMap.entries()) {
    memoryMap.set(k, v);
  }
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      const obj: Record<string, Project> = {};
      for (const [k, v] of nextMap.entries()) {
        obj[k] = v;
      }
      window.localStorage.setItem(namespace, JSON.stringify(obj));
      return {
        ok: true,
        durable: true,
        backend: "localstorage",
      };
    } catch (err) {
      return {
        ok: false,
        durable: false,
        backend: "memory",
        reason: isQuotaError(err) ? "quota_exceeded" : "storage_unavailable",
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }
  return {
    ok: false,
    durable: false,
    backend: "memory",
    reason: "storage_unavailable",
  };
}

/**
 * Creates a browser-persistent `LocalProjectStore` backed by IndexedDB when available,
 * gracefully degrading to `localStorage` or an in-memory `Map` in jsdom / restricted contexts.
 * Every read and write is validated through `@zsx/spec` `ProjectSchema.parse`.
 */
export function createLocalProjectStore(
  namespace = "zsx-projects-v1",
): LocalProjectStoreWithStatus {
  const memoryMap = new Map<string, Project>();

  async function withIdb<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await openProjectDb(namespace);
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_NAME, mode);
      const store = tx.objectStore(IDB_STORE_NAME);
      const req = run(store);
      let resultValue: T;
      req.onsuccess = () => {
        resultValue = req.result;
      };
      req.onerror = () => {
        reject(req.error ?? new Error("IndexedDB request failed."));
      };
      tx.oncomplete = () => {
        db.close();
        resolve(resultValue);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("IndexedDB transaction failed."));
      };
    });
  }

  return {
    async listProjects(): Promise<Project[]> {
      if (canUseIndexedDb()) {
        try {
          const rows = await withIdb<unknown[]>("readonly", (store) => store.getAll());
          return rows
            .map((row) => ProjectSchema.safeParse(row))
            .filter((res): res is { success: true; data: Project } => res.success)
            .map((res) => res.data);
        } catch {
          // Fallback to localStorage / memory Map
        }
      }
      const map = readFallbackMap(namespace, memoryMap);
      return Array.from(map.values());
    },

    async getProject(id: string): Promise<Project | undefined> {
      if (canUseIndexedDb()) {
        try {
          const row = await withIdb<unknown>("readonly", (store) => store.get(id));
          if (row === undefined) {
            return undefined;
          }
          const safe = ProjectSchema.safeParse(row);
          return safe.success ? safe.data : undefined;
        } catch {
          // Fallback to localStorage / memory Map
        }
      }
      const map = readFallbackMap(namespace, memoryMap);
      return map.get(id);
    },

    async saveProjectWithStatus(project: Project): Promise<PersistProjectResult> {
      const validated = ProjectSchema.parse(project);
      if (canUseIndexedDb()) {
        try {
          await withIdb("readwrite", (store) => store.put(validated));
          writeActiveProjectId(validated.id);
          return {
            ok: true,
            durable: true,
            backend: "indexeddb",
          };
        } catch {
          // Fallback to localStorage / memory Map and report actual durability
        }
      }
      const map = readFallbackMap(namespace, memoryMap);
      map.set(validated.id, validated);
      const res = writeFallbackMap(namespace, memoryMap, map);
      if (res.ok) {
        writeActiveProjectId(validated.id);
      }
      return res;
    },

    async saveProject(project: Project): Promise<void> {
      await this.saveProjectWithStatus(project);
    },

    async deleteProject(id: string): Promise<void> {
      if (canUseIndexedDb()) {
        try {
          await withIdb("readwrite", (store) => store.delete(id));
          return;
        } catch {
          // Fallback to localStorage / memory Map
        }
      }
      const map = readFallbackMap(namespace, memoryMap);
      map.delete(id);
      writeFallbackMap(namespace, memoryMap, map);
    },
  };
}

/**
 * Builds the default 3-shot demo project: «古镇雪夜橘猫 — 三镜短剧» (`proj-cat-snow-night`),
 * using validated element IDs from `STARTER_LEXICON_BUNDLE` and aligned timeline clips.
 */
export function createDefaultStudioProject(): Project {
  const defaultProject: Project = {
    id: "proj-cat-snow-night",
    name: {
      zh: "古镇雪夜橘猫 — 三镜短剧",
      en: "Snowy Alley Orange Cat — 3-Shot Short",
    },
    version: "0.1.0",
    characters: [
      {
        id: "char-orange-cat",
        name: {
          zh: "橘猫（红围巾）",
          en: "Orange Tabby Cat (Red Scarf)",
        },
        elements: ["D1.ROLE.ANIMAL.cat_orange"],
        refs: [],
      },
    ],
    scenes: [
      {
        id: "scene-jiangnan-alley",
        name: {
          zh: "江南古镇雪夜石板巷",
          en: "Jiangnan Old Town Snowy Stone Alley",
        },
        elements: [
          "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
          "D2.TIME.NIGHT.light_snow",
        ],
      },
    ],
    shots: [
      {
        id: "shot-1",
        name: {
          zh: "镜 1：远景入巷",
          en: "Shot 1: Wide Alley Entrance",
        },
        elements: [
          "D1.ROLE.ANIMAL.cat_orange",
          "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
          "D2.TIME.NIGHT.light_snow",
          "D3.SHOT.STD.extreme_long",
          "D3.MOVE.DOLLY.push_in",
          "D3.LIGHT.PRACTICAL.lantern_warm",
          "SND.AMB.SNOW_CHIME",
        ],
        characterPackIds: ["char-orange-cat"],
        specs: {
          input_mode: "t2v",
          aspect_ratio: "9:16",
          duration_and_fps: { duration_sec: 5 },
          rights_and_compliance: { commercial_license_tier: "commercial" },
        },
        durationSec: 5,
        targetModel: "kling",
        keyframes: [{ timeSec: 0, promptNote: "[camera] 远景推镜入巷" }],
      },
      {
        id: "shot-2",
        name: {
          zh: "镜 2：橘猫特写",
          en: "Shot 2: Orange Cat Close-up",
        },
        elements: [
          "D1.ROLE.ANIMAL.cat_orange",
          "D1.ACT.LOCOMOTION.trot_and_look_back",
          "D2.TIME.NIGHT.light_snow",
          "D3.ANGLE.VERT.low",
          "D3.SHOT.STD.close_up",
          "D3.LIGHT.PRACTICAL.lantern_warm",
        ],
        characterPackIds: ["char-orange-cat"],
        specs: {
          input_mode: "t2v",
          aspect_ratio: "9:16",
          duration_and_fps: { duration_sec: 6 },
          rights_and_compliance: { commercial_license_tier: "commercial" },
        },
        durationSec: 6,
        targetModel: "veo",
        keyframes: [{ timeSec: 2.5, promptNote: "[pose] 停步回头特写" }],
      },
      {
        id: "shot-3",
        name: {
          zh: "镜 3：尾镜雪夜摇镜",
          en: "Shot 3: Snowy Night Pull-out",
        },
        elements: [
          "D1.ROLE.ANIMAL.cat_orange",
          "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
          "D2.TIME.NIGHT.light_snow",
          "D3.MOVE.DOLLY.pull_out",
          "D3.STYLE.CINEMA.film_35mm",
          "SND.AMB.SNOW_CHIME",
        ],
        characterPackIds: ["char-orange-cat"],
        specs: {
          input_mode: "t2v",
          aspect_ratio: "9:16",
          duration_and_fps: { duration_sec: 5 },
          rights_and_compliance: { commercial_license_tier: "commercial" },
        },
        durationSec: 5,
        targetModel: "seedance",
        keyframes: [{ timeSec: 4, promptNote: "[camera] 缓拉定格灯笼" }],
      },
    ],
    timeline: {
      fps: 24,
      aspectRatio: "9:16",
      tracks: [
        { index: 0, kind: "video", label: "Video Track" },
        { index: 1, kind: "audio", label: "Audio Track" },
      ],
      clips: [
        { shotId: "shot-1", startSec: 0, durationSec: 5, trackIndex: 0 },
        { shotId: "shot-2", startSec: 5, durationSec: 6, trackIndex: 0 },
        { shotId: "shot-3", startSec: 11, durationSec: 5, trackIndex: 0 },
      ],
    },
    defaultSpecs: {
      input_mode: "t2v",
      aspect_ratio: "9:16",
      duration_and_fps: { duration_sec: 5 },
      rights_and_compliance: { commercial_license_tier: "commercial" },
    },
  };

  return ProjectSchema.parse(defaultProject);
}
