import {
  MAX_PROJECT_ARCHIVE_BYTES,
  ProjectSchema,
  parseProjectArchiveText,
  stringifyProjectArchive,
  utf8ByteLength,
  type Project,
  type ProjectCompatibilityReport,
} from "@zsx/spec";
import type { LocalProjectStore } from "../index.js";

const IDB_STORE_NAME = "projects";
const IDB_VERSION = 1;
const STORE_META_KEY_SUFFIX = ":__zsx_store_meta_v1";
// Stores in one page may be created independently. Other pages synchronize in IndexedDB.
const writes = new Map<string, Promise<void>>();

export const ACTIVE_PROJECT_STORAGE_KEY = "zsx-active-project-id-v1";
export const ACTIVE_PROJECT_ID_STORAGE_KEY = ACTIVE_PROJECT_STORAGE_KEY;
export const MAX_IMPORT_JSON_BYTES = MAX_PROJECT_ARCHIVE_BYTES;
export const MAX_UPLOAD_IMAGE_BYTES = 10 * 1024 * 1024;

export type PersistStorageBackend = "indexeddb" | "localstorage" | "memory";
export type PersistProjectFailureReason =
  | "quota_exceeded"
  | "storage_unavailable"
  | "too_large"
  | "stale_revision"
  | "archive_invalid";

export interface PersistProjectResult {
  readonly ok: boolean;
  readonly durable: boolean;
  readonly backend: PersistStorageBackend;
  readonly reason?: PersistProjectFailureReason | undefined;
  readonly errorMessage?: string | undefined;
  /** Monotonic revision assigned to this project by this store instance (persisted best-effort). */
  readonly revision?: number | undefined;
  /** Present when a write is rejected as stale, reporting the newer revision already stored. */
  readonly currentRevision?: number | undefined;
  /** Present when a write is rejected as stale, exposing the newer stored project for conflict UI. */
  readonly latestProject?: Project | undefined;
}

export interface SaveProjectOptions {
  /** A caller managing its own selection can persist queued edits without switching projects. */
  readonly activate?: boolean | undefined;
  /** Explicit revision for optimistic concurrency; values <= current revision are rejected. */
  readonly revision?: number | undefined;
  /** Revision the caller loaded before editing; stale baselines are rejected instead of overwriting. */
  readonly baseRevision?: number | undefined;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
}

export interface ProjectWithRevision {
  readonly project: Project;
  readonly revision: number;
  readonly backend: PersistStorageBackend;
  readonly durable: boolean;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
  readonly report?: ProjectCompatibilityReport | undefined;
}

export interface LocalProjectStoreWithStatus extends LocalProjectStore {
  saveProjectWithStatus(project: Project, options?: SaveProjectOptions): Promise<PersistProjectResult>;
  getProjectRevision(id: string): number;
  getProjectWithRevision(id: string): Promise<ProjectWithRevision | undefined>;
  discardMemoryDraft?(id: string): void;
}

interface StoreMeta {
  readonly revisions: Record<string, number>;
  readonly backends: Record<string, PersistStorageBackend>;
}

/** Revision stored alongside each project row so selection never depends on best-effort metadata. */
const STORED_REVISION_FIELD = "__zsxRevision";

interface StoredFallbackEntry {
  readonly project: Project;
  readonly revision: number;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
  readonly report?: ProjectCompatibilityReport | undefined;
}

interface DurableCandidate {
  readonly project: Project;
  readonly revision: number;
  readonly backend: PersistStorageBackend;
  readonly durable: boolean;
  readonly preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
  readonly report?: ProjectCompatibilityReport | undefined;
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

function metaKey(namespace: string): string {
  return `${namespace}${STORE_META_KEY_SUFFIX}`;
}

function readStoreMeta(namespace: string): StoreMeta {
  const empty: StoreMeta = { revisions: {}, backends: {} };
  if (typeof window === "undefined" || !window.localStorage) {
    return empty;
  }
  try {
    const raw = window.localStorage.getItem(metaKey(namespace));
    if (!raw) {
      return empty;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return empty;
    }
    const obj = parsed as { revisions?: unknown; backends?: unknown };
    const revisions: Record<string, number> = {};
    const backends: Record<string, PersistStorageBackend> = {};
    if (typeof obj.revisions === "object" && obj.revisions !== null && !Array.isArray(obj.revisions)) {
      for (const [key, value] of Object.entries(obj.revisions as Record<string, unknown>)) {
        if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
          revisions[key] = Math.floor(value);
        }
      }
    }
    if (typeof obj.backends === "object" && obj.backends !== null && !Array.isArray(obj.backends)) {
      for (const [key, value] of Object.entries(obj.backends as Record<string, unknown>)) {
        if (value === "indexeddb" || value === "localstorage" || value === "memory") {
          backends[key] = value;
        }
      }
    }
    return { revisions, backends };
  } catch {
    return empty;
  }
}

function writeStoreMeta(namespace: string, meta: StoreMeta): void {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(metaKey(namespace), JSON.stringify(meta));
  } catch {
    // Metadata is best-effort; project data durability is reported separately.
  }
}

function extractStoredRevision(value: unknown, fallback: number): number {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const raw = (value as Record<string, unknown>)[STORED_REVISION_FIELD];
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
      return Math.floor(raw);
    }
  }
  return fallback;
}

function withStoredRevision(project: Readonly<Record<string, unknown>>, revision: number): Record<string, unknown> {
  return { ...project, [STORED_REVISION_FIELD]: revision };
}

function parseStoredEntry(value: unknown, fallbackRevision: number): StoredFallbackEntry | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const archive = { ...value } as Record<string, unknown>;
  delete archive[STORED_REVISION_FIELD];
  const parsed = parseProjectArchiveText(JSON.stringify(archive));
  if (!parsed.ok) return undefined;
  return {
    project: parsed.value.project,
    revision: extractStoredRevision(value, fallbackRevision),
    preservedUnknown: parsed.value.preservedUnknown,
    report: parsed.value.report,
  };
}

function readStoredFallbackEntries(namespace: string): Map<string, StoredFallbackEntry> {
  const result = new Map<string, StoredFallbackEntry>();
  if (typeof window === "undefined" || !window.localStorage) {
    return result;
  }
  try {
    const raw = window.localStorage.getItem(namespace);
    if (!raw) {
      return result;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const meta = readStoreMeta(namespace);
      for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
        const entry = parseStoredEntry(val, meta.revisions[key] ?? 0);
        if (entry && entry.project.id === key) result.set(key, entry);
      }
    }
  } catch {
    return new Map<string, StoredFallbackEntry>();
  }
  return result;
}

/**
 * localStorage writes replace a namespace-wide object. Even immediately after an
 * exclusive Web Lock transfers, another document can still see an older cache.
 * Keep one fallback writer per namespace until pagehide. Without an exclusive
 * writer a draft stays in memory and the last durable copy remains untouched.
 */
const fallbackWriters = new Set<string>();
async function writeFallbackEntry(
  namespace: string,
  id: string,
  previousRevision: number | undefined,
  archive?: Readonly<Record<string, unknown>>,
): Promise<PersistProjectResult> {
  const unavailable: PersistProjectResult = {
    ok: false, durable: false, backend: "memory", reason: "storage_unavailable",
  };
  const write = (): PersistProjectResult => {
    try {
      const raw = window.localStorage.getItem(namespace);
      const rows: unknown = raw === null ? {} : JSON.parse(raw);
      if (!rows || typeof rows !== "object" || Array.isArray(rows)) {
        return { ...unavailable, reason: "archive_invalid" };
      }
      const metaRevision = readStoreMeta(namespace).revisions[id] ?? 0;
      const existing = Object.hasOwn(rows, id);
      const row = existing ? parseStoredEntry(Reflect.get(rows, id), metaRevision) : undefined;
      if (existing && row?.project.id !== id) {
        return { ...unavailable, reason: "archive_invalid" };
      }
      if (row?.revision !== previousRevision) {
        return { ...unavailable, reason: "stale_revision" };
      }
      if (archive) {
        Object.defineProperty(rows, id, { value: archive, enumerable: true });
      } else {
        Reflect.deleteProperty(rows, id);
      }
      window.localStorage.setItem(namespace, JSON.stringify(rows));
      return { ok: true, durable: true, backend: "localstorage" };
    } catch (err) {
      return {
        ...unavailable,
        reason: isQuotaError(err) ? "quota_exceeded" : "storage_unavailable",
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  };
  if (fallbackWriters.has(namespace)) return write();
  if (typeof window === "undefined" || typeof navigator === "undefined" || !navigator.locks?.request) {
    return unavailable;
  }
  return new Promise<PersistProjectResult>((resolve) => {
    void navigator.locks.request("zsx-localstorage:" + namespace, { ifAvailable: true }, (lock) => {
      if (!lock) {
        // A simultaneous first write in this same document may already hold it.
        resolve(fallbackWriters.has(namespace) ? write() : unavailable);
        return Promise.resolve();
      }
      const result = write();
      resolve(result);
      if (!result.ok) return Promise.resolve();
      fallbackWriters.add(namespace);
      return new Promise<void>((release) => {
        window.addEventListener("pagehide", () => {
          fallbackWriters.delete(namespace);
          release();
        }, { once: true });
      });
    }).catch(() => resolve(unavailable));
  }).catch(() => unavailable);
}

/**
 * Creates a browser-persistent `LocalProjectStore` backed by IndexedDB when available,
 * degrading to single-writer `localStorage` or an explicitly unsaved in-memory draft.
 * Every read and write is validated through `@zsx/spec` `ProjectSchema.parse`.
 *
 * Reliability invariants:
 * - Writes are serialized per project and revision-guarded so out-of-order saves
 *   cannot overwrite newer drafts.
 * - `PersistProjectResult` reports the actual backend and durability, never assuming IDB.
 * - A memory-only fallback stays readable on the next read instead of silently reverting
 *   to an older IndexedDB/localStorage draft; newer fallback rows win over stale IDB rows.
 * - Archives over 25 MiB in UTF-8 bytes are rejected before touching storage.
 */
export function createLocalProjectStore(
  namespace = "zsx-projects-v1",
): LocalProjectStoreWithStatus {
  const memoryMap = new Map<string, Project>();
  const memoryDirty = new Set<string>();
  const memoryUnknown = new Map<string, Readonly<Record<string, unknown>> | undefined>();
  const lastValid = new Map<string, DurableCandidate>();
  const initialMeta = readStoreMeta(namespace);
  // Latest known revision per project (may include memory-only drafts).
  const revisions = new Map<string, number>(Object.entries(initialMeta.revisions));
  // Latest revision known to be durable (persisted with the project row and in metadata).
  const durableRevisions = new Map<string, number>(Object.entries(initialMeta.revisions));
  const lastBackends = new Map<string, PersistStorageBackend>(Object.entries(initialMeta.backends));
  function enqueue<T>(id: string, task: () => Promise<T>): Promise<T> {
    // A slow save in A must not prevent opening B. The base revision check and
    // corresponding write for one project still need to run together across tabs.
    const key = JSON.stringify([namespace, id]);
    const run = (writes.get(key) ?? Promise.resolve()).then(async (): Promise<T> =>
      typeof navigator !== "undefined" && navigator.locks?.request
        ? await navigator.locks.request("zsx-projects:" + key, task)
        : task());
    const tail = run.then(() => undefined, () => undefined);
    writes.set(key, tail);
    return run.finally(() => {
      if (writes.get(key) === tail) writes.delete(key);
    });
  }

  function persistMeta(id: string): void {
    const meta = readStoreMeta(namespace);
    const revision = durableRevisions.get(id);
    const backend = lastBackends.get(id);
    if (revision === undefined) delete meta.revisions[id];
    else meta.revisions[id] = revision;
    if (backend === undefined) delete meta.backends[id];
    else meta.backends[id] = backend;
    writeStoreMeta(namespace, meta);
  }

  function durableRevisionSync(id: string): number {
    const meta = readStoreMeta(namespace);
    const fallback = readStoredFallbackEntries(namespace).get(id);
    return Math.max(
      durableRevisions.get(id) ?? 0,
      meta.revisions[id] ?? 0,
      fallback?.revision ?? 0,
    );
  }

  interface SelectionInput {
    readonly id: string;
    readonly idbEntry: DurableCandidate | undefined;
    readonly fallbackEntry: DurableCandidate | undefined;
    readonly idbFailed: boolean;
    readonly metaRevision: number;
  }

  function selectCandidate(input: SelectionInput): DurableCandidate | undefined {
    const { id, idbEntry, fallbackEntry, idbFailed, metaRevision } = input;
    const memoryDraft = memoryMap.get(id);
    if (memoryDirty.has(id) && memoryDraft) {
      return {
        project: memoryDraft,
        revision: revisions.get(id) ?? 0,
        backend: "memory",
        durable: false,
        preservedUnknown: memoryUnknown.get(id),
      };
    }
    const preferred = lastBackends.get(id);
    if (idbFailed) {
      if (preferred === "indexeddb" && metaRevision > (fallbackEntry?.revision ?? 0)) {
        // The latest durable copy lived in IndexedDB; never silently serve an older fallback draft.
        return memoryDraft
          ? { project: memoryDraft, revision: revisions.get(id) ?? 0, backend: "memory", durable: false }
          : undefined;
      }
      if (fallbackEntry) return fallbackEntry;
      return memoryDraft
        ? { project: memoryDraft, revision: revisions.get(id) ?? 0, backend: "memory", durable: false }
        : undefined;
    }
    const idbRev = idbEntry?.revision ?? -1;
    const fallbackRev = fallbackEntry?.revision ?? -1;
    if (idbEntry && fallbackEntry) {
      if (fallbackRev > idbRev) return fallbackEntry;
      if (idbRev > fallbackRev) return idbEntry;
      return preferred === "localstorage" ? fallbackEntry : idbEntry;
    }
    if (idbEntry) return idbEntry;
    if (fallbackEntry) {
      if (preferred === "indexeddb" && metaRevision > fallbackEntry.revision) {
        return memoryDraft
          ? { project: memoryDraft, revision: revisions.get(id) ?? 0, backend: "memory", durable: false }
          : undefined;
      }
      return fallbackEntry;
    }
    return memoryDraft
      ? { project: memoryDraft, revision: revisions.get(id) ?? 0, backend: "memory", durable: false }
      : undefined;
  }

  function parseStoredIdbRow(row: unknown, id: string, metaRevision: number): DurableCandidate | undefined {
    const entry = parseStoredEntry(row, metaRevision);
    if (!entry || entry.project.id !== id) return undefined;
    return {
      project: entry.project,
      revision: entry.revision,
      backend: "indexeddb",
      durable: true,
      preservedUnknown: entry.preservedUnknown,
      report: entry.report,
    };
  }

  function fallbackCandidate(id: string): DurableCandidate | undefined {
    const entry = readStoredFallbackEntries(namespace).get(id);
    if (!entry) return undefined;
    return {
      project: entry.project,
      revision: entry.revision,
      backend: "localstorage",
      durable: true,
      preservedUnknown: entry.preservedUnknown,
      report: entry.report,
    };
  }

  async function readIdbEntry(id: string, metaRevision: number): Promise<DurableCandidate | undefined> {
    if (!canUseIndexedDb()) return undefined;
    const row = await withIdb<unknown>("readonly", (s) => s.get(id));
    if (row === undefined) return undefined;
    return parseStoredIdbRow(row, id, metaRevision);
  }

  async function withIdb<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
    onRead?: (store: IDBObjectStore, row: T) => void,
  ): Promise<T> {
    const db = await openProjectDb(namespace);
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        try {
          db.close();
        } catch {
          // Closing an already-closed database is harmless.
        }
        fn();
      };
      try {
        const tx = db.transaction(IDB_STORE_NAME, mode);
        const store = tx.objectStore(IDB_STORE_NAME);
        const req = run(store);
        let resultValue: T;
        req.onsuccess = () => {
          resultValue = req.result;
          // The transaction is active in this handler. A subsequent put must
          // be queued here, and its completion is reported by tx.oncomplete.
          try {
            onRead?.(store, resultValue);
          } catch (error) {
            finish(() => reject(error));
          }
        };
        req.onerror = () => {
          finish(() => reject(req.error ?? new Error("IndexedDB request failed.")));
        };
        tx.oncomplete = () => {
          finish(() => resolve(resultValue));
        };
        tx.onerror = () => {
          finish(() => reject(tx.error ?? new Error("IndexedDB transaction failed.")));
        };
        tx.onabort = () => {
          finish(() => reject(tx.error ?? new Error("IndexedDB transaction aborted.")));
        };
      } catch (err) {
        finish(() => reject(err instanceof Error ? err : new Error(String(err))));
      }
    });
  }

  async function resolveProject(id: string): Promise<ProjectWithRevision | undefined> {
    const meta = readStoreMeta(namespace);
    const metaRevision = meta.revisions[id] ?? 0;
    const fallbackEntry = fallbackCandidate(id);
    let idbEntry: DurableCandidate | undefined;
    let idbFailed = true;
    if (canUseIndexedDb()) {
      try {
        idbEntry = await readIdbEntry(id, metaRevision);
        idbFailed = false;
      } catch {
        idbFailed = true;
      }
    }
    const selected = selectCandidate({
      id,
      idbEntry,
      fallbackEntry,
      idbFailed,
      metaRevision: Math.max(metaRevision, durableRevisions.get(id) ?? 0),
    });
    if (!selected) return undefined;
    if (selected.durable) lastValid.set(id, selected);
    return {
      project: selected.project,
      revision: selected.revision,
      backend: selected.backend,
      durable: selected.durable,
      preservedUnknown: selected.preservedUnknown,
      report: selected.report,
    };
  }

  const store: LocalProjectStoreWithStatus = {
    async listProjects(): Promise<Project[]> {
      const meta = readStoreMeta(namespace);
      const fallbackEntries = readStoredFallbackEntries(namespace);
      const idbEntries = new Map<string, DurableCandidate>();
      let idbFailed = true;
      if (canUseIndexedDb()) {
        try {
          const rows = await withIdb<unknown[]>("readonly", (s) => s.getAll());
          for (const row of rows) {
            const entry = parseStoredEntry(row, 0);
            if (!entry) continue;
            const id = entry.project.id;
            const metaRevision = meta.revisions[id] ?? 0;
            idbEntries.set(id, {
              project: entry.project,
              revision: extractStoredRevision(row, metaRevision),
              backend: "indexeddb",
              durable: true,
              preservedUnknown: entry.preservedUnknown,
              report: entry.report,
            });
          }
          idbFailed = false;
        } catch {
          idbFailed = true;
        }
      }
      const ids = new Set<string>([
        ...idbEntries.keys(),
        ...fallbackEntries.keys(),
        ...memoryMap.keys(),
        ...memoryDirty,
      ]);
      const result: Project[] = [];
      for (const id of ids) {
        const metaRevision = Math.max(meta.revisions[id] ?? 0, durableRevisions.get(id) ?? 0);
        const fallbackEntry = fallbackCandidate(id);
        const selected = selectCandidate({
          id,
          idbEntry: idbEntries.get(id),
          fallbackEntry,
          idbFailed,
          metaRevision,
        });
        if (selected) {
          result.push(selected.project);
        }
      }
      return result;
    },

    async getProject(id: string): Promise<Project | undefined> {
      const resolved = await resolveProject(id);
      return resolved?.project;
    },

    async getProjectWithRevision(id: string): Promise<ProjectWithRevision | undefined> {
      return resolveProject(id);
    },

    getProjectRevision(id: string): number {
      return durableRevisionSync(id);
    },

    discardMemoryDraft(id: string): void {
      memoryDirty.delete(id);
      const previous = lastValid.get(id);
      if (previous) {
        memoryMap.set(id, previous.project);
        memoryUnknown.set(id, previous.preservedUnknown);
        lastBackends.set(id, previous.backend);
      } else {
        memoryMap.delete(id);
        memoryUnknown.delete(id);
      }
      const durableRev = durableRevisionSync(id);
      if (durableRev > 0) {
        revisions.set(id, durableRev);
      } else {
        revisions.delete(id);
      }
      if (lastBackends.get(id) === "memory") lastBackends.delete(id);
    },

    async saveProjectWithStatus(
      project: Project,
      options: SaveProjectOptions = {},
    ): Promise<PersistProjectResult> {
      const validated = ProjectSchema.parse(project);
      const runSave = async (): Promise<PersistProjectResult> => {
        const id = validated.id;
        const meta = readStoreMeta(namespace);
        const metaRevision = Math.max(meta.revisions[id] ?? 0, durableRevisions.get(id) ?? 0);
        let idbEntry: DurableCandidate | undefined;
        const invalidArchive = (): PersistProjectResult => ({
          ok: false, durable: false, backend: "memory", reason: "archive_invalid",
          currentRevision: metaRevision,
          errorMessage: "The stored archive cannot be read safely. Preserve it and save to a new project identity.",
        });
        if (canUseIndexedDb()) {
          try {
            const row = await withIdb<unknown>("readonly", (s) => s.get(id));
            idbEntry = row === undefined ? undefined : parseStoredIdbRow(row, id, metaRevision);
            if (row !== undefined && idbEntry === undefined) return invalidArchive();
          } catch {
            // Fall back to the latest durable local revision when IndexedDB is unavailable.
          }
        }
        const fallbackEntry = fallbackCandidate(id);
        if (typeof window !== "undefined" && window.localStorage) {
          try {
            const previousText = window.localStorage.getItem(namespace);
            if (previousText !== null) {
              const previous: unknown = JSON.parse(previousText);
              if (previous === null || typeof previous !== "object" || Array.isArray(previous) ||
                  (Object.hasOwn(previous, id) && fallbackEntry === undefined)) return invalidArchive();
            }
          } catch {
            // Storage access failures retain the existing memory-only fallback behavior.
          }
        }
        const durableSelected =
          idbEntry && fallbackEntry
            ? fallbackEntry.revision > idbEntry.revision
              ? fallbackEntry
              : idbEntry
            : (idbEntry ?? fallbackEntry);
        const durableCurrent = Math.max(
          metaRevision,
          idbEntry?.revision ?? 0,
          fallbackEntry?.revision ?? 0,
          durableRevisions.get(id) ?? 0,
        );
        if (durableSelected) lastValid.set(id, durableSelected);
        const staleResult = (message: string, latest = durableSelected, current = durableCurrent): PersistProjectResult => {
          revisions.set(id, current);
          if (current > (durableRevisions.get(id) ?? 0)) {
            durableRevisions.set(id, current);
          }
          if (latest) {
            lastValid.set(id, latest);
            lastBackends.set(id, latest.backend);
            memoryDirty.delete(id);
            memoryMap.set(id, latest.project);
            memoryUnknown.set(id, latest.preservedUnknown);
          }
          return {
            ok: false,
            durable: false,
            backend: latest?.backend ?? lastBackends.get(id) ?? "memory",
            reason: "stale_revision",
            currentRevision: current,
            ...(latest ? { latestProject: latest.project } : {}),
            errorMessage: message,
          };
        };
        if (options.baseRevision !== undefined) {
          if (!Number.isFinite(options.baseRevision) || options.baseRevision !== durableCurrent) {
            return staleResult(
              `Baseline revision ${options.baseRevision} does not match current revision ${durableCurrent}.`,
            );
          }
        }
        let nextRevision: number;
        if (options.revision !== undefined) {
          if (!Number.isFinite(options.revision) || options.revision <= durableCurrent) {
            return staleResult(
              `Revision ${options.revision} is not newer than current revision ${durableCurrent}.`,
            );
          }
          nextRevision = Math.floor(options.revision);
        } else {
          nextRevision = Math.max(durableCurrent, revisions.get(id) ?? 0) + 1;
        }
        const preservedUnknown = options.preservedUnknown ?? durableSelected?.preservedUnknown ?? memoryUnknown.get(id);
        let serialized: string;
        try {
          serialized = stringifyProjectArchive(validated, preservedUnknown);
        } catch (error) {
          return {
            ok: false, durable: false, backend: "memory", reason: "archive_invalid",
            errorMessage: error instanceof Error ? error.message : String(error),
            currentRevision: durableCurrent,
            ...(durableSelected ? { latestProject: durableSelected.project } : {}),
          };
        }
        const bytes = utf8ByteLength(serialized);
        if (bytes > MAX_IMPORT_JSON_BYTES) {
          return {
            ok: false, durable: false, backend: "memory", reason: "too_large",
            errorMessage: `Project archive exceeds 25 MiB limit (${bytes} UTF-8 bytes).`,
            currentRevision: durableCurrent,
            ...(durableSelected ? { latestProject: durableSelected.project } : {}),
          };
        }
        const archive: Record<string, unknown> = JSON.parse(serialized);
        const conflict = (row: unknown): PersistProjectResult => {
          const metaNow = readStoreMeta(namespace).revisions[id] ?? 0;
          const actual = row === undefined ? undefined : parseStoredIdbRow(row, id, metaNow);
          if (row !== undefined && !actual) return invalidArchive();
          const fallback = fallbackCandidate(id);
          const latest = fallback && (!actual || fallback.revision > actual.revision) ? fallback : actual;
          return staleResult("The saved project changed during the write.", latest, Math.max(metaNow, latest?.revision ?? 0));
        };

        if (canUseIndexedDb()) {
          let changed = false;
          try {
            // Check and put atomically even when Web Locks are unavailable.
            const row = await withIdb<unknown>("readwrite", (s) => s.get(id), (s, current) => {
              const revision = current === undefined ? undefined : extractStoredRevision(current, metaRevision);
              changed = revision !== idbEntry?.revision ||
                (readStoreMeta(namespace).revisions[id] ?? 0) > durableCurrent;
              if (!changed) s.put(withStoredRevision(archive, nextRevision));
            });
            if (changed) return conflict(row);
            memoryMap.set(id, validated);
            memoryUnknown.set(id, preservedUnknown);
            memoryDirty.delete(id);
            revisions.set(id, nextRevision);
            durableRevisions.set(id, nextRevision);
            lastBackends.set(id, "indexeddb");
            lastValid.set(id, { project: validated, revision: nextRevision, backend: "indexeddb", durable: true, preservedUnknown });
            persistMeta(id);
            if (options.activate !== false) writeActiveProjectId(id);
            return {
              ok: true,
              durable: true,
              backend: "indexeddb",
              revision: nextRevision,
            };
          } catch {
            if (changed) return invalidArchive();
            // Fall back to localStorage / memory and report actual durability below.
          }
        }

        if (durableRevisionSync(id) > durableCurrent) return conflict(undefined);
        const fallbackRes = await writeFallbackEntry(
          namespace, id, fallbackEntry?.revision, withStoredRevision(archive, nextRevision),
        );
        if (fallbackRes.reason === "stale_revision") return conflict(undefined);
        if (fallbackRes.reason === "archive_invalid") return invalidArchive();
        revisions.set(id, nextRevision);
        memoryUnknown.set(id, preservedUnknown);
        memoryMap.set(id, validated);
        if (fallbackRes.ok) {
          memoryDirty.delete(id);
          durableRevisions.set(id, nextRevision);
          lastBackends.set(id, "localstorage");
          lastValid.set(id, { project: validated, revision: nextRevision, backend: "localstorage", durable: true, preservedUnknown });
          persistMeta(id);
          if (options.activate !== false) writeActiveProjectId(id);
          return {
            ok: true,
            durable: true,
            backend: "localstorage",
            revision: nextRevision,
          };
        }
        memoryDirty.add(id);
        lastBackends.set(id, "memory");
        return {
          ok: false,
          durable: false,
          backend: "memory",
          reason: fallbackRes.reason ?? "storage_unavailable",
          errorMessage: fallbackRes.errorMessage ?? "Persistent storage is unavailable.",
          revision: nextRevision,
          currentRevision: durableCurrent,
          ...(durableSelected ? { latestProject: durableSelected.project } : {}),
        };
      };
      // The fallback uses a namespace lock and checks the exact row inside it.
      if (!canUseIndexedDb() && !writes.has(JSON.stringify([namespace, validated.id]))) return runSave();
      return enqueue(validated.id, runSave);
    },

    async saveProject(project: Project): Promise<void> {
      await store.saveProjectWithStatus(project);
    },

    async deleteProject(id: string): Promise<void> {
      return enqueue(id, async () => {
        const fallback = fallbackCandidate(id);
        if (fallback) {
          const result = await writeFallbackEntry(namespace, id, fallback.revision);
          if (!result.ok) throw new Error(result.reason);
        }
        if (canUseIndexedDb()) {
          try {
            await withIdb("readwrite", (s) => s.delete(id));
          } catch {
            // Fallback cleanup still runs below.
          }
        }
        memoryMap.delete(id);
        memoryDirty.delete(id);
        memoryUnknown.delete(id);
        lastValid.delete(id);
        revisions.delete(id);
        durableRevisions.delete(id);
        lastBackends.delete(id);
        persistMeta(id);
      });
    },
  };

  return store;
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
