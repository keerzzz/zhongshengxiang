// @vitest-environment jsdom
import "../test/storage-locks.js";
import {
  MAX_PROJECT_ARCHIVE_BYTES,
  ProjectSchema,
  sha256Hex,
  utf8ByteLength,
  type Project,
} from "@zsx/spec";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultStudioProject,
  createLocalProjectStore,
  MAX_IMPORT_JSON_BYTES,
} from "./store/local-project-store.js";
import {
  openAuthorizedProjectArchiveDetailed,
  openProjectArchive,
  openProjectArchiveDetailed,
  parseProjectArchiveDetailed,
  ProjectArchiveError,
  saveProjectArchiveDetailed,
  serializeProjectArchive,
  type DesktopPlatformBridge,
} from "./utils/platform-bridge.js";

const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

function makeProject(id: string, label: string): Project {
  const base = createDefaultStudioProject();
  return ProjectSchema.parse({
    ...base,
    id,
    name: { zh: label, en: label },
  });
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

interface FakeIdbConfig {
  putDelaysMs?: number[];
  failPut?: (id: string) => boolean;
  failDelete?: boolean;
  beforeReadWrite?: (rows: Map<string, unknown>) => void;
}

function installFakeIndexedDb(initialConfig: FakeIdbConfig = {}): {
  config: FakeIdbConfig;
  databases: Map<string, Map<string, unknown>>;
  restore: () => void;
} {
  const config: FakeIdbConfig = { ...initialConfig };
  const databases = new Map<string, Map<string, unknown>>();
  let putIndex = 0;
  const fake = {
    open(name: string) {
      const request: Record<string, unknown> = {
        result: undefined,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      setTimeout(() => {
        let storeMap = databases.get(name);
        const isNew = storeMap === undefined;
        if (!storeMap) {
          storeMap = new Map<string, unknown>();
          databases.set(name, storeMap);
        }
        const data = storeMap;
        let pending = 0;
        const makeRequest = (
          tx: Record<string, unknown>,
          run: (ok: (value: unknown) => void, fail: (error: unknown) => void) => void,
          delayMs = 0,
        ) => {
          const req: Record<string, unknown> = {
            result: undefined,
            error: null,
            onsuccess: null,
            onerror: null,
          };
          pending++;
          setTimeout(() => {
            run(
              (value) => {
                req.result = value;
                const onsuccess = req.onsuccess as ((event: unknown) => void) | null;
                onsuccess?.({ target: req });
                const oncomplete = tx.oncomplete as (() => void) | null;
                if (--pending === 0) oncomplete?.();
              },
              (error) => {
                req.error = error;
                tx.error = error;
                const onerror = req.onerror as ((event: unknown) => void) | null;
                onerror?.({ target: req });
                const txOnError = tx.onerror as (() => void) | null;
                txOnError?.();
              },
            );
          }, delayMs);
          return req;
        };
        const db = {
          objectStoreNames: { contains: (storeName: string) => storeName === "projects" },
          createObjectStore: () => ({}),
          close: () => undefined,
          transaction: (_store: string, mode: string) => {
            if (mode === "readwrite") config.beforeReadWrite?.(data);
            const tx: Record<string, unknown> = { oncomplete: null, onerror: null, error: null };
            tx.objectStore = () => ({
              get: (key: string) =>
                makeRequest(tx, (ok) => ok(data.has(key) ? clone(data.get(key)) : undefined)),
              getAll: () => makeRequest(tx, (ok) => ok([...data.values()].map((value) => clone(value)))),
              put: (value: { id: string }) => {
                const delay = config.putDelaysMs?.[putIndex] ?? 0;
                putIndex += 1;
                return makeRequest(
                  tx,
                  (ok, fail) => {
                    if (config.failPut?.(value.id)) {
                      fail(new DOMException("Storage quota exceeded", "QuotaExceededError"));
                      return;
                    }
                    data.set(value.id, clone(value));
                    ok(value.id);
                  },
                  delay,
                );
              },
              delete: (key: string) =>
                makeRequest(tx, (ok, fail) => {
                  if (config.failDelete) {
                    fail(new Error("IDB delete failed"));
                    return;
                  }
                  data.delete(key);
                  ok(undefined);
                }),
            });
            return tx;
          },
        };
        request.result = db;
        if (isNew) {
          const onupgrade = request.onupgradeneeded as ((event: unknown) => void) | null;
          onupgrade?.({ target: request });
        }
        const onsuccess = request.onsuccess as ((event: unknown) => void) | null;
        onsuccess?.({ target: request });
      }, 0);
      return request;
    },
  };
  Object.defineProperty(globalThis, "indexedDB", {
    value: fake,
    configurable: true,
    writable: true,
  });
  return {
    config,
    databases,
    restore: () => {
      if (originalIndexedDb === undefined) {
        delete (globalThis as { indexedDB?: unknown }).indexedDB;
      } else {
        Object.defineProperty(globalThis, "indexedDB", {
          value: originalIndexedDb,
          configurable: true,
          writable: true,
        });
      }
    },
  };
}

function installDesktopBridge(overrides?: Partial<DesktopPlatformBridge>): DesktopPlatformBridge {
  const bridge: DesktopPlatformBridge = {
    isDesktopNative: true,
    platform: "tauri-desktop",
    keychain: {
      setApiKey: vi.fn(async () => undefined),
      hasApiKey: vi.fn(async () => false),
      deleteApiKey: vi.fn(async () => undefined),
    },
    projectArchive: {
      pickOpenArchive: vi.fn(async () => null),
      pickSaveArchive: vi.fn(async () => null),
      readAuthorizedArchive: vi.fn(async () => ""),
      writeAuthorizedArchive: vi.fn(async () => undefined),
    },
    ...overrides,
  };
  window.__ZSX_PLATFORM_BRIDGE__ = bridge;
  return bridge;
}

function makeArchiveWithUnknownFields(project: Project): string {
  return JSON.stringify({
    ...project,
    futureRootField: { nested: [1, 2, 3] },
    shots: project.shots.map((shot, index) =>
      index === 0 ? { ...shot, futureShotField: { note: "keep-me" } } : shot,
    ),
  });
}

describe("A1 reliable local project store", () => {
  let fakeIdb: ReturnType<typeof installFakeIndexedDb> | null = null;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete window.__ZSX_PLATFORM_BRIDGE__;
    fakeIdb?.restore();
    fakeIdb = null;
    window.localStorage.clear();
  });

  it("reports backend/durable/reason and keeps memory fallback draft on next read instead of old localStorage draft", async () => {
    const ns = "zsx-a1-memory-fallback";
    const store = createLocalProjectStore(ns);
    const v1 = makeProject("proj-a1-memory", "Draft 1");
    const first = await store.saveProjectWithStatus(v1);
    expect(first).toMatchObject({ ok: true, durable: true, backend: "localstorage", revision: 1 });

    const originalSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === ns) {
        throw new DOMException("Storage quota exceeded", "QuotaExceededError");
      }
      return originalSetItem.call(this, key, value);
    });

    const v2 = makeProject("proj-a1-memory", "Draft 2");
    const second = await store.saveProjectWithStatus(v2);
    expect(second).toMatchObject({
      ok: false,
      durable: false,
      backend: "memory",
      reason: "quota_exceeded",
      revision: 2,
    });
    setItemSpy.mockRestore();

    const readBack = await store.getProject("proj-a1-memory");
    expect(readBack?.name).toEqual({ zh: "Draft 2", en: "Draft 2" });
    const listed = await store.listProjects();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.name).toEqual({ zh: "Draft 2", en: "Draft 2" });

    // A later durable save flushes the latest draft back to localStorage, even when passing
    // the last durable baseRevision (must not deadlock with stale_revision after quota fallback).
    const v3 = makeProject("proj-a1-memory", "Draft 3");
    const third = await store.saveProjectWithStatus(v3, { baseRevision: 1 });
    expect(third).toMatchObject({ ok: true, durable: true, backend: "localstorage", revision: 3 });
    const reloaded = await createLocalProjectStore(ns).getProject("proj-a1-memory");
    expect(reloaded?.name).toEqual({ zh: "Draft 3", en: "Draft 3" });
    expect(store.getProjectRevision("proj-a1-memory")).toBe(3);

    // discardMemoryDraft clears an unsaved memory fallback so getProjectWithRevision returns the durable copy.
    const setItemSpy2 = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === ns) {
        throw new DOMException("Storage quota exceeded", "QuotaExceededError");
      }
      return originalSetItem.call(this, key, value);
    });
    const v4 = makeProject("proj-a1-memory", "Memory Only Draft 4");
    const fourth = await store.saveProjectWithStatus(v4, { baseRevision: 3 });
    expect(fourth).toMatchObject({ ok: false, durable: false, backend: "memory", reason: "quota_exceeded" });
    setItemSpy2.mockRestore();
    store.discardMemoryDraft?.("proj-a1-memory");
    const afterDiscard = await store.getProjectWithRevision("proj-a1-memory");
    expect(afterDiscard?.durable).toBe(true);
    expect(afterDiscard?.project.name).toEqual({ zh: "Draft 3", en: "Draft 3" });

    // Deleting removes the project from memory fallback as well.
    await store.deleteProject("proj-a1-memory");
    expect(await store.getProject("proj-a1-memory")).toBeUndefined();
    expect(await store.listProjects()).toEqual([]);
  });

  it("serializes writes and rejects stale revisions so out-of-order saves cannot overwrite newer drafts", async () => {
    const ns = "zsx-a1-serialized-writes";
    fakeIdb = installFakeIndexedDb({ putDelaysMs: [60, 0] });
    const store = createLocalProjectStore(ns);
    const first = store.saveProjectWithStatus(makeProject("proj-a1-serial", "Draft 1"));
    const second = store.saveProjectWithStatus(makeProject("proj-a1-serial", "Draft 2"));
    const [firstRes, secondRes] = await Promise.all([first, second]);

    expect(firstRes).toMatchObject({ ok: true, durable: true, backend: "indexeddb", revision: 1 });
    expect(secondRes).toMatchObject({ ok: true, durable: true, backend: "indexeddb", revision: 2 });
    const persisted = fakeIdb.databases.get(ns)?.get("proj-a1-serial") as Project | undefined;
    expect(persisted?.name).toEqual({
      zh: "Draft 2",
      en: "Draft 2",
    });
    expect((await createLocalProjectStore(ns).getProject("proj-a1-serial"))?.name).toEqual({
      zh: "Draft 2",
      en: "Draft 2",
    });

    const stale = await store.saveProjectWithStatus(makeProject("proj-a1-serial", "Stale Draft"), {
      revision: 1,
    });
    expect(stale).toMatchObject({
      ok: false,
      durable: false,
      reason: "stale_revision",
      currentRevision: 2,
    });
    expect((await store.getProject("proj-a1-serial"))?.name).toEqual({
      zh: "Draft 2",
      en: "Draft 2",
    });

    const explicitNext = await store.saveProjectWithStatus(makeProject("proj-a1-serial", "Draft 4"), {
      revision: 4,
    });
    expect(explicitNext).toMatchObject({ ok: true, durable: true, backend: "indexeddb", revision: 4 });

    // Revision counters persist across store instances so a reloaded store still rejects stale writes.
    const reloadedStore = createLocalProjectStore(ns);
    expect(reloadedStore.getProjectRevision("proj-a1-serial")).toBe(4);
    expect(
      await reloadedStore.saveProjectWithStatus(makeProject("proj-a1-serial", "Stale After Reload"), {
        revision: 3,
      }),
    ).toMatchObject({ ok: false, durable: false, reason: "stale_revision", currentRevision: 4 });
  });


it("leaves storage intact and keeps an unsaved draft when neither database nor locks is available", async () => {
    const ns = "zsx-a1-fallback-uncoordinated";
    const id = "fallback-edit";
    const store = createLocalProjectStore(ns);
    const original = makeProject(id, "Saved");
    const meta = ns + ":__zsx_store_meta_v1";
    window.localStorage.setItem(ns, JSON.stringify({ [id]: { ...original, __zsxRevision: 1 } }));
    window.localStorage.setItem(meta, JSON.stringify({ revisions: { [id]: 1 }, backends: { [id]: "localstorage" } }));
    const before = [window.localStorage.getItem(ns), window.localStorage.getItem(meta)];
    vi.stubGlobal("navigator", {});
    try {
      const rejected = await store.saveProjectWithStatus(makeProject(id, "Unsaved"), { baseRevision: 1 });
      expect(rejected).toMatchObject({
        ok: false, durable: false, backend: "memory", reason: "storage_unavailable", currentRevision: 1,
      });
      expect(await store.getProjectWithRevision(id)).toMatchObject({
        project: { name: { en: "Unsaved" } }, durable: false,
      });
      expect(await createLocalProjectStore(ns).getProjectWithRevision(id)).toMatchObject({
        project: { name: { en: "Saved" } }, durable: true, revision: 1,
      });
      await expect(store.deleteProject(id)).rejects.toThrow("storage_unavailable");
      expect([window.localStorage.getItem(ns), window.localStorage.getItem(meta)]).toEqual(before);
    } finally {
      vi.unstubAllGlobals();
    }
    expect((await store.saveProjectWithStatus(makeProject("other", "Other"))).durable).toBe(true);
    expect((await createLocalProjectStore(ns).getProject(id))?.name).toEqual(original.name);
    expect((await store.getProjectWithRevision(id))?.durable).toBe(false);
  });

  it("refuses a busy fallback namespace and compares the row again when a writer is granted", async () => {
    const ns = "zsx-a1-busy";
    const id = "prop";
    const store = createLocalProjectStore(ns);
    const busy = vi.spyOn(navigator.locks, "request").mockImplementationOnce(async (_name, _options, grant) =>
      await grant(null));
    expect(await store.saveProjectWithStatus(makeProject(id, "Rejected"), { baseRevision: 0 })).toMatchObject({
      durable: false, ok: false, reason: "storage_unavailable",
    });
    expect(window.localStorage.getItem(ns)).toBeNull();
    expect(busy).toHaveBeenCalledWith("zsx-localstorage:" + ns, { ifAvailable: true }, expect.any(Function));
    busy.mockImplementationOnce(async (name, _options, grant) => {
      window.localStorage.setItem(ns, JSON.stringify({ [id]: { ...makeProject(id, "Other page"), __zsxRevision: 1 } }));
      return await grant({ name, mode: "exclusive" });
    });
    expect(await store.saveProjectWithStatus(makeProject(id, "Late"), { baseRevision: 0 })).toMatchObject({
      durable: false, ok: false, reason: "stale_revision", currentRevision: 1,
      latestProject: { name: { en: "Other page" } },
    });
    expect((await createLocalProjectStore(ns).getProject(id))?.name).toEqual({ zh: "Other page", en: "Other page" });
  });

  it("protects same-revision saves from separate stores sharing one fallback writer", async () => {
    const ns = "zsx-a1-fallback-revision";
    const id = "proj";
    const a = createLocalProjectStore(ns);
    const b = createLocalProjectStore(ns);
    await a.saveProject(makeProject(id, "Original"));
    const pair = await Promise.all([a, b].map((store, i) =>
      store.saveProjectWithStatus(makeProject(id, "Draft " + i), { baseRevision: 1 })));
    expect(pair[0]).toMatchObject({ ok: true, durable: true, revision: 2 });
    expect(pair[1]).toMatchObject({ ok: false, durable: false, reason: "stale_revision", currentRevision: 2 });
    expect((await createLocalProjectStore(ns).getProject(id))?.name).toEqual({ zh: "Draft 0", en: "Draft 0" });
  });

  it("accepts only one edit to the same revision from independent stores without Web Locks", async () => {
    const ns = "zsx-a1-no-locks";
    const id = "proj-a1-race";
    fakeIdb = installFakeIndexedDb({ putDelaysMs: [0, 30, 0] });
    const a = createLocalProjectStore(ns);
    const b = createLocalProjectStore(ns);
    vi.stubGlobal("navigator", {});
    expect(navigator.locks).toBeUndefined();
    await a.saveProject(makeProject(id, "Original"));
    const results = await Promise.all([a, b].map((store, i) =>
      store.saveProjectWithStatus(makeProject(id, "Draft " + i), { baseRevision: 1 })));
    expect(results[0]).toMatchObject({ ok: true, durable: true, revision: 2 });
    expect(results[1]).toMatchObject({
      ok: false, durable: false, reason: "stale_revision", currentRevision: 2,
      latestProject: { name: { en: "Draft 0" } },
    });
    expect(await createLocalProjectStore(ns).getProjectWithRevision(id)).toMatchObject({
      revision: 2, project: { name: { en: "Draft 0" } },
    });
  });

  it("compares the row in the write transaction even if a different page has no metadata", async () => {
    const ns = "zsx-a1-cross-page";
    vi.stubGlobal("navigator", {});
    const id = "proj-a1-other-page";
    fakeIdb = installFakeIndexedDb();
    const store = createLocalProjectStore(ns);
    await store.saveProject(makeProject(id, "Original"));
    fakeIdb.config.beforeReadWrite = (rows) => {
      rows.set(id, { ...makeProject(id, "Other page"), __zsxRevision: 2 });
    };
    const result = await store.saveProjectWithStatus(makeProject(id, "Late edit"), { baseRevision: 1 });
    expect(result).toMatchObject({
      ok: false, durable: false, reason: "stale_revision", currentRevision: 2,
      latestProject: { name: { en: "Other page" } },
    });
    expect(window.localStorage.getItem(ns)).toBeNull();
    expect(await createLocalProjectStore(ns).getProjectWithRevision(id)).toMatchObject({
      revision: 2, project: { name: { en: "Other page" } },
    });
  });

  it("falls back to localStorage and never silently reads an older IDB row after IDB write failure", async () => {
    const ns = "zsx-a1-idb-fallback";
    fakeIdb = installFakeIndexedDb();
    const store = createLocalProjectStore(ns);
    const id = "proj-a1-idb-fallback";
    const v1 = makeProject(id, "IDB Draft 1");
    expect(await store.saveProjectWithStatus(v1)).toMatchObject({
      ok: true,
      durable: true,
      backend: "indexeddb",
      revision: 1,
    });

    // IDB write fails; fallback localStorage succeeds. The stale IDB row must not shadow the new draft.
    fakeIdb.config.failPut = () => true;
    const v2 = makeProject(id, "Fallback Draft 2");
    const fallbackRes = await store.saveProjectWithStatus(v2);
    expect(fallbackRes).toMatchObject({
      ok: true,
      durable: true,
      backend: "localstorage",
      revision: 2,
    });
    expect((await store.getProject(id))?.name).toEqual({ zh: "Fallback Draft 2", en: "Fallback Draft 2" });
    expect((await createLocalProjectStore(ns).getProject(id))?.name).toEqual({
      zh: "Fallback Draft 2",
      en: "Fallback Draft 2",
    });
  });

  it("prefers newer localStorage fallback over a stale IDB row even when IDB delete also fails", async () => {
    const ns = "zsx-a1-idb-stale-delete";
    fakeIdb = installFakeIndexedDb();
    const store = createLocalProjectStore(ns);
    const id = "proj-a1-stale-idb";
    await store.saveProjectWithStatus(makeProject(id, "IDB Draft 1"));
    fakeIdb.config.failPut = () => true;
    fakeIdb.config.failDelete = true;
    const res = await store.saveProjectWithStatus(makeProject(id, "Fallback Draft 2"));
    expect(res).toMatchObject({ ok: true, durable: true, backend: "localstorage", revision: 2 });

    const fresh = createLocalProjectStore(ns);
    expect((await fresh.getProject(id))?.name).toEqual({ zh: "Fallback Draft 2", en: "Fallback Draft 2" });
    const listed = await fresh.listProjects();
    expect(listed.find((p) => p.id === id)?.name).toEqual({ zh: "Fallback Draft 2", en: "Fallback Draft 2" });
  });

  it("rejects projects exceeding the 25 MiB UTF-8 byte limit without replacing the previous draft", async () => {
    const ns = "zsx-a1-too-large";
    const store = createLocalProjectStore(ns);
    const id = "proj-a1-too-large";
    const small = makeProject(id, "Small Draft");
    await store.saveProjectWithStatus(small);

    const huge = "字".repeat(9_000_000);
    const big = ProjectSchema.parse({
      ...small,
      canvasBindings: {
        assets: [{ id: "big-asset", kind: "prompt", label: "Big", promptText: huge }],
        edges: [],
      },
    });
    const compact = JSON.stringify(big);
    expect(compact.length).toBeLessThan(MAX_IMPORT_JSON_BYTES);
    expect(utf8ByteLength(compact)).toBeGreaterThan(MAX_IMPORT_JSON_BYTES);
    expect(MAX_IMPORT_JSON_BYTES).toBe(MAX_PROJECT_ARCHIVE_BYTES);

    const res = await store.saveProjectWithStatus(big);
    expect(res).toMatchObject({ ok: false, durable: false, backend: "memory", reason: "too_large" });
    expect((await store.getProject(id))?.name).toEqual({ zh: "Small Draft", en: "Small Draft" });
    expect((await store.listProjects()).map((p) => p.id)).toEqual([id]);
  });

  it("keeps legacy saveProject API delegating to saveProjectWithStatus", async () => {
    const ns = "zsx-a1-legacy-save";
    const store = createLocalProjectStore(ns);
    const project = makeProject("proj-a1-legacy", "Legacy Save");
    await expect(store.saveProject(project)).resolves.toBeUndefined();
    expect((await store.getProject("proj-a1-legacy"))?.id).toBe("proj-a1-legacy");
  });

  it("persists the localStorage fallback before yielding when no IndexedDB is available", async () => {
    const ns = "zsx-a1-sync-fallback";
    const store = createLocalProjectStore(ns);
    const project = makeProject("proj-a1-sync", "Sync Fallback");
    // No IndexedDB in jsdom: the write must be durable immediately, without waiting a macrotask,
    // so a later storage reset cannot observe or be clobbered by a deferred save.
    let settled: unknown;
    const promise = store.saveProjectWithStatus(project).then((res) => {
      settled = res;
      return res;
    });
    // The fallback write lands synchronously before the returned promise yields.
    expect(window.localStorage.getItem(ns)).toContain("proj-a1-sync");
    expect(settled).toBeUndefined();
    await promise;
    expect(settled).toMatchObject({ ok: true, durable: true, backend: "localstorage" });

    // Once storage is cleared, an already-settled save never writes again.
    window.localStorage.clear();
    await Promise.resolve();
    expect(window.localStorage.getItem(ns)).toBeNull();
  });
});

describe("A1 project archive compatibility bridge", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete window.__ZSX_PLATFORM_BRIDGE__;
    window.localStorage.clear();
  });

  it("returns detailed compatibility info and preserves unknown fields on serialization", () => {
    const project = makeProject("proj-a1-unknown", "Unknown Fields");
    const rawText = makeArchiveWithUnknownFields(project);
    const detailed = parseProjectArchiveDetailed(rawText, { path: "/auth/unknown.zsx.json" });

    expect(detailed.path).toBe("/auth/unknown.zsx.json");
    expect(detailed.project.id).toBe("proj-a1-unknown");
    expect(detailed.report.kind).toBe("current");
    expect(detailed.report.unknownPaths).toContain("futureRootField");
    expect(detailed.report.unknownPaths).toContain("shots[0].futureShotField");
    expect(detailed.report.canRoundTripWithoutLoss).toBe(false);
    expect(detailed.preservedUnknown).toBeDefined();
    expect(detailed.rawText).toBe(rawText);
    expect(detailed.rawBytes).toBe(utf8ByteLength(rawText));
    expect(detailed.digest).toBe(sha256Hex(rawText));

    const modified: Project = {
      ...detailed.project,
      name: { zh: "已修改", en: "Modified" },
    };
    const serialized = serializeProjectArchive(modified, detailed.preservedUnknown);
    const parsed = JSON.parse(serialized) as Record<string, unknown>;
    expect(parsed["futureRootField"]).toEqual({ nested: [1, 2, 3] });
    const shots = parsed["shots"] as Array<Record<string, unknown>>;
    expect(shots[0]?.["futureShotField"]).toEqual({ note: "keep-me" });
    expect(parsed["name"]).toEqual({ zh: "已修改", en: "Modified" });
    expect(serialized).toContain("\n  \"id\"");
  });

  it("throws ProjectArchiveError for corrupt JSON, schema-invalid, future-version and oversized archives", () => {
    expect(() => parseProjectArchiveDetailed("{not-json")).toThrowError(ProjectArchiveError);
    try {
      parseProjectArchiveDetailed("{not-json");
    } catch (err) {
      expect(err).toBeInstanceOf(ProjectArchiveError);
      expect((err as ProjectArchiveError).code).toBe("invalid_json");
    }

    expect(() => parseProjectArchiveDetailed(JSON.stringify({ id: "p", version: "0.1.0" }))).toThrowError(
      ProjectArchiveError,
    );
    try {
      parseProjectArchiveDetailed(JSON.stringify({ id: "p", version: "0.1.0" }));
    } catch (err) {
      expect((err as ProjectArchiveError).code).toBe("schema_invalid");
    }

    const futureProject = makeProject("proj-a1-future", "Future");
    const futureRaw = makeArchiveWithUnknownFields({ ...futureProject, version: "1.0.0" });
    try {
      parseProjectArchiveDetailed(futureRaw, { path: "/auth/future.zsx.json" });
      throw new Error("expected future_version error");
    } catch (err) {
      expect(err).toBeInstanceOf(ProjectArchiveError);
      const archiveErr = err as ProjectArchiveError;
      expect(archiveErr.code).toBe("future_version");
      expect(archiveErr.path).toBe("/auth/future.zsx.json");
      expect(archiveErr.report?.kind).toBe("future");
      expect(archiveErr.report?.unknownPaths).toContain("futureRootField");
      expect(archiveErr.preservedUnknown).toBeDefined();
      expect(archiveErr.rawBytes).toBe(utf8ByteLength(futureRaw));
    }

    const huge = "字".repeat(9_000_000);
    const oversized = JSON.stringify({ ...makeProject("proj-a1-huge", "Huge"), pad: huge });
    expect(oversized.length).toBeLessThan(MAX_PROJECT_ARCHIVE_BYTES);
    expect(utf8ByteLength(oversized)).toBeGreaterThan(MAX_PROJECT_ARCHIVE_BYTES);
    try {
      parseProjectArchiveDetailed(oversized);
      throw new Error("expected too_large error");
    } catch (err) {
      expect(err).toBeInstanceOf(ProjectArchiveError);
      expect((err as ProjectArchiveError).code).toBe("too_large");
      expect((err as ProjectArchiveError).rawBytes).toBe(utf8ByteLength(oversized));
    }
  });

  it("reads legacy 0.0.x archives with migration notes and rejects future versions through old openProjectArchive", async () => {
    const legacy = makeProject("proj-a1-legacy", "Legacy");
    const legacyRaw = JSON.stringify({ ...legacy, version: "0.0.1" });
    const detailed = parseProjectArchiveDetailed(legacyRaw);
    expect(detailed.report.kind).toBe("legacy");
    expect(detailed.report.needsMigration).toBe(true);
    expect(detailed.project.version).toBe("0.0.1");

    const file = {
      size: utf8ByteLength(legacyRaw),
      text: async () => legacyRaw,
    } as unknown as File;
    const opened = await openProjectArchiveDetailed(file);
    expect(opened?.project.id).toBe("proj-a1-legacy");
    expect((await openProjectArchive(file))?.id).toBe("proj-a1-legacy");

    const futureRaw = JSON.stringify({ ...legacy, version: "0.2.0" });
    const futureFile = {
      size: utf8ByteLength(futureRaw),
      text: async () => futureRaw,
    } as unknown as File;
    await expect(openProjectArchive(futureFile)).rejects.toMatchObject({ code: "future_version" });
    await expect(openProjectArchiveDetailed(futureFile)).rejects.toBeInstanceOf(ProjectArchiveError);
  });

  it("returns null on cancel and rejects corrupt or oversized browser files before parsing", async () => {
    expect(await openProjectArchiveDetailed()).toBeNull();
    expect(await openProjectArchive()).toBeNull();

    const corruptFile = {
      size: 10,
      text: async () => "{broken",
    } as unknown as File;
    await expect(openProjectArchive(corruptFile)).rejects.toMatchObject({ code: "invalid_json" });
    await expect(openProjectArchiveDetailed(corruptFile)).rejects.toMatchObject({
      code: "invalid_json",
    });

    const readText = vi.fn(async () => "never-read");
    const hugeFile = {
      size: MAX_PROJECT_ARCHIVE_BYTES + 1,
      text: readText,
    } as unknown as File;
    await expect(openProjectArchiveDetailed(hugeFile)).rejects.toMatchObject({ code: "too_large" });
    expect(readText).not.toHaveBeenCalled();
  });

  it("routes desktop detailed open/save through native bridge and keeps old openProjectArchive compatible", async () => {
    const project = makeProject("proj-a1-desktop-web", "Desktop Web");
    const rawText = makeArchiveWithUnknownFields(project);
    const pickSaveArchive = vi.fn(async () => "/auth/saved.zsx.json");
    installDesktopBridge({
      projectArchive: {
        pickOpenArchive: vi.fn(async () => ({ path: "/auth/opened.zsx.json", content: rawText })),
        pickSaveArchive,
        readAuthorizedArchive: vi.fn(async () => rawText),
        writeAuthorizedArchive: vi.fn(async () => undefined),
      },
    });

    const detailed = await openProjectArchiveDetailed();
    expect(detailed?.path).toBe("/auth/opened.zsx.json");
    expect(detailed?.report.unknownPaths).toContain("futureRootField");
    expect(detailed?.preservedUnknown).toBeDefined();
    expect((await openProjectArchive())?.id).toBe("proj-a1-desktop-web");

    const authorized = await openAuthorizedProjectArchiveDetailed("/auth/opened.zsx.json");
    expect(authorized.project.id).toBe("proj-a1-desktop-web");
    expect(authorized.path).toBe("/auth/opened.zsx.json");

    const savedPath = await saveProjectArchiveDetailed("saved.zsx.json", project, detailed?.preservedUnknown);
    expect(savedPath).toBe("/auth/saved.zsx.json");
    expect(pickSaveArchive).toHaveBeenCalledTimes(1);
    const savedContent = String(pickSaveArchive.mock.calls[0]?.[1] ?? "");
    expect(savedContent).toContain("futureRootField");
    expect(savedContent).toContain("futureShotField");

    pickSaveArchive.mockResolvedValueOnce(null as never);
    expect(await saveProjectArchiveDetailed("cancel.zsx.json", project)).toBeNull();

    delete window.__ZSX_PLATFORM_BRIDGE__;
    await expect(saveProjectArchiveDetailed("browser.zsx.json", project)).rejects.toMatchObject({
      code: "unsupported",
    });
    await expect(openAuthorizedProjectArchiveDetailed("/auth/opened.zsx.json")).rejects.toMatchObject({
      code: "unsupported",
    });
  });

  it("returns null when desktop picker is cancelled", async () => {
    installDesktopBridge({
      projectArchive: {
        pickOpenArchive: vi.fn(async () => null),
        pickSaveArchive: vi.fn(async () => null),
        readAuthorizedArchive: vi.fn(async () => ""),
        writeAuthorizedArchive: vi.fn(async () => undefined),
      },
    });
    expect(await openProjectArchiveDetailed()).toBeNull();
    expect(await openProjectArchive()).toBeNull();
  });
});
