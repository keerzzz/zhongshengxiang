// @vitest-environment jsdom
import "../../test/storage-locks.js";
import { Buffer } from "node:buffer";
import { MAX_PROJECT_ARCHIVE_BYTES, ProjectSchema, utf8ByteLength, type Project } from "@zsx/spec";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalProjectStore } from "../store/local-project-store.js";
import { createOrReuseGenerationRecord } from "./generation-records.js";
import { prepareProjectArchive } from "./media-manifest.js";
import { ProjectArchiveError, parseProjectArchiveDetailed, saveProjectArchiveDetailed, serializeProjectArchive } from "./platform-bridge.js";

function makeProject(): Project {
  return ProjectSchema.parse({
    id: "archive-storage-v3", name: "中文🙂", version: "0.1.0", characters: [], scenes: [],
    shots: [{ id: "shot", elements: [], specs: {}, durationSec: 5, keyframes: [] }],
    timeline: { clips: [{ shotId: "shot", startSec: 0, durationSec: 5 }] },
  });
}

describe("archive v3 persistence and UTF-8 budget", () => {
  let storage: Map<string, string>;
  beforeEach(() => {
    storage = new Map();
    vi.stubGlobal("indexedDB", undefined);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(key => storage.get(key) ?? null);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((key, value) => { storage.set(key, value); });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete window.__ZSX_PLATFORM_BRIDGE__;
  });

  it("keeps newer projects read-only while restoring compact references for explicit copies", () => {
    const project = makeProject();
    project.version = "0.2.0";
    const imageUri = "data:image/png;base64,YQ==";
    project.shots[0]!.keyframes = [{ imageUri, timeSec: 0 }, { imageUri, timeSec: 1 }];
    const text = serializeProjectArchive(project);
    expect(text).toContain("zsx://archive-media/");
    try {
      parseProjectArchiveDetailed(text);
      throw new Error("The current editor must reject future versions.");
    } catch (error) {
      if (!(error instanceof ProjectArchiveError)) throw error;
      expect(error.code).toBe("future_version");
      expect(error.rawText).toBe(text);
      expect(error.report?.canEditSafely).toBe(false);
      expect(error.readOnlyProject).toStrictEqual(project);
      expect(serializeProjectArchive(error.readOnlyProject!, error.preservedUnknown)).toBe(text);
    }
    const unknown = JSON.stringify({ ...JSON.parse(text), formatVersion: 4 });
    expect(() => parseProjectArchiveDetailed(unknown)).toThrow(expect.objectContaining({
      code: "future_version", readOnlyProject: undefined,
    }));
  });

  it("archives three originals once and restores the complete immutable request", async () => {
    const project = makeProject();
    const images = ["red", "green", "blue"].map(color => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1199" height="800"><metadata>${"x".repeat(2_880_000)}</metadata><rect width="1199" height="800" fill="${color}"/></svg>`;
      return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    });
    project.shots[0]!.keyframes = images.map((imageUri, timeSec) => ({ imageUri, timeSec }));
    const input = {
      project, shot: project.shots[0]!, targetModel: "wan" as const, routedModel: "wan" as const,
      inputMode: "r2v" as const, prompt: "三图参考", params: { images },
      references: images.map(uri => ({ kind: "image" as const, role: "ref_image", uri })),
      createdAt: "2027-01-01T00:00:00Z",
    };
    const captured = createOrReuseGenerationRecord(project, input);
    expect(Object.isFrozen(captured.record.request)).toBe(true);
    expect(Object.isFrozen(captured.record.request.params)).toBe(true);
    expect(createOrReuseGenerationRecord(captured.project, { ...input, project: captured.project }).reused).toBe(true);
    const prepared = await prepareProjectArchive(captured.project, { mode: "backup" });
    const serialized = serializeProjectArchive(prepared.project);
    expect(prepared.budget.bytes).toBe(utf8ByteLength(serialized));
    expect(prepared.budget.withinLimit).toBe(true);
    expect(utf8ByteLength(JSON.stringify(captured.project))).toBeGreaterThan(MAX_PROJECT_ARCHIVE_BYTES);
    for (const uri of images) expect(serialized.split(uri)).toHaveLength(2);
    const reopened = parseProjectArchiveDetailed(serialized);
    expect(reopened.project.generationRecords![0]!.request).toStrictEqual(captured.record.request);
    expect(reopened.project.shots[0]!.keyframes.map(frame => frame.imageUri)).toEqual(images);
    const store = createLocalProjectStore("three-originals");
    expect(await store.saveProjectWithStatus(prepared.project)).toMatchObject({ ok: true, durable: true });
    expect((await createLocalProjectStore("three-originals").getProject(project.id))?.generationRecords![0]!.request).toStrictEqual(captured.record.request);
    expect(captured.record.request.params.images).toEqual(images);
  }, 30000);

  it.each([-1, 0, 1])("uses final serialized bytes at 25 MiB %+d including unknown fields", async delta => {
    const raw = { ...makeProject(), extra: { padding: "", note: "汉字🙂" } };
    const opened = parseProjectArchiveDetailed(JSON.stringify(raw));
    const initial = await prepareProjectArchive(opened.project, { preservedUnknown: opened.preservedUnknown, now: "2027-01-01T00:00:00Z" });
    const padding = "x".repeat(MAX_PROJECT_ARCHIVE_BYTES + delta - initial.budget.bytes);
    const padded = parseProjectArchiveDetailed(JSON.stringify({ ...raw, extra: { ...raw.extra, padding } }));
    const prepared = await prepareProjectArchive(padded.project, { preservedUnknown: padded.preservedUnknown, now: "2027-01-01T00:00:00Z" });
    expect(prepared.budget.bytes).toBe(MAX_PROJECT_ARCHIVE_BYTES + delta);
    expect(prepared.budget.withinLimit).toBe(delta <= 0);
    const store = createLocalProjectStore(`boundary-${delta}`);
    await store.saveProjectWithStatus(makeProject());
    const previous = storage.get(`boundary-${delta}`);
    if (delta > 0) {
      expect(() => serializeProjectArchive(prepared.project, padded.preservedUnknown)).toThrow(expect.objectContaining({ code: "too_large" }));
      expect(await store.saveProjectWithStatus(prepared.project, { preservedUnknown: padded.preservedUnknown })).toMatchObject({ ok: false, reason: "too_large" });
      expect(storage.get(`boundary-${delta}`)).toBe(previous);
    } else {
      const serialized = serializeProjectArchive(prepared.project, padded.preservedUnknown);
      expect(utf8ByteLength(serialized)).toBe(prepared.budget.bytes);
      expect(parseProjectArchiveDetailed(serialized).rawText).toBe(serialized);
      expect(await store.saveProjectWithStatus(prepared.project, { preservedUnknown: padded.preservedUnknown })).toMatchObject({ ok: true });
      expect((await createLocalProjectStore(`boundary-${delta}`).getProjectWithRevision(raw.id))?.preservedUnknown).toBeDefined();
    }
  }, 30000);

  it("retains unknown fields across saves and preserves the durable revision on failure or conflict", async () => {
    const ns = "failure-protection";
    const opened = parseProjectArchiveDetailed(JSON.stringify({ ...makeProject(), extra: { keep: true } }));
    const store = createLocalProjectStore(ns);
    await store.saveProjectWithStatus(opened.project, { preservedUnknown: opened.preservedUnknown });
    const newer = { ...opened.project, name: "第二版" };
    expect(await store.saveProjectWithStatus(newer, { baseRevision: 1 })).toMatchObject({ ok: true, revision: 2 });
    const previous = storage.get(ns);
    expect(JSON.parse(previous!)[opened.project.id].extra).toEqual({ keep: true });
    expect(await store.saveProjectWithStatus(opened.project, { baseRevision: 1 })).toMatchObject({ ok: false, reason: "stale_revision" });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((key, value) => {
      if (key === ns) throw new DOMException("quota", "QuotaExceededError");
      storage.set(key, value);
    });
    expect(await store.saveProjectWithStatus(opened.project, { baseRevision: 2 })).toMatchObject({ ok: false, durable: false, reason: "quota_exceeded" });
    expect(storage.get(ns)).toBe(previous);
    expect((await createLocalProjectStore(ns).getProject(opened.project.id))?.name).toBe("第二版");
  });

  it("preserves future and damaged stored rows when saving either the same or another identity", async () => {
    const project = makeProject();
    const future = { ...project, format: "zsx-project", formatVersion: 3, __zsxRevision: 9 };
    storage.set("future", JSON.stringify({ [project.id]: future, damaged: { id: "damaged" } }));
    const before = storage.get("future");
    const store = createLocalProjectStore("future");
    expect(await store.saveProjectWithStatus(project)).toMatchObject({ ok: false, reason: "archive_invalid" });
    expect(storage.get("future")).toBe(before);
    expect(await store.saveProjectWithStatus({ ...project, id: "separate" })).toMatchObject({ ok: true });
    const after = JSON.parse(storage.get("future")!);
    expect(after[project.id]).toEqual(future);
    expect(after.damaged).toEqual({ id: "damaged" });
  });

  it("reports a failed native write and leaves its original bytes intact", async () => {
    const original = serializeProjectArchive(makeProject());
    let disk = original;
    const bridge = { isDesktopNative: true, projectArchive: { pickSaveArchive: vi.fn(async () => { throw new Error("disk full"); }) } };
    Object.assign(window, { __ZSX_PLATFORM_BRIDGE__: bridge });
    await expect(saveProjectArchiveDetailed("copy.zsx.json", { ...makeProject(), name: "新版" })).rejects.toThrow("disk full");
    expect(disk).toBe(original);
    expect(bridge.projectArchive.pickSaveArchive).toHaveBeenCalledOnce();
  });
});
