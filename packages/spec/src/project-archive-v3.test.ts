import { describe, expect, it } from "vitest";
import { ProjectSchema, type Project } from "./domain.js";
import {
  MAX_EXPANDED_PROJECT_ARCHIVE_BYTES,
  PROJECT_ARCHIVE_EXTENSION,
  ProjectArchiveMappingError,
  createProjectArchivePayload,
  parseProjectArchiveText,
  reattachPreservedUnknown,
  stringifyProjectArchive,
} from "./project-compat.js";

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";

function makeProject(): Project {
  return ProjectSchema.parse({
    id: "archive-v3", name: "归档", version: "0.1.0", characters: [], scenes: [],
    shots: [{ id: "shot", elements: [], specs: {}, durationSec: 5, keyframes: [] }],
    timeline: { clips: [{ shotId: "shot", startSec: 0, durationSec: 5 }] },
  });
}

function mediaProject(): Project {
  const project = makeProject();
  project.shots[0]!.keyframes = [{ timeSec: 0, imageUri: png }];
  project.shots[0]!.controlPack = { firstFrameUri: png, width: 1, height: 1, aspectRatio: "1:1" };
  return project;
}

function roundTrip(project: Project) {
  const rawText = stringifyProjectArchive(project);
  const parsed = parseProjectArchiveText(rawText);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.error);
  expect(parsed.value.project).toStrictEqual(project);
  return parsed.value;
}

describe("version 3 media archive contract", () => {
  it("keeps unresolved results separate from confirmed deliveries and original requests", () => {
    const receipt = {
      receiptId: "import-one", mediaUri: "https://example.com/return.mp4",
      externalModifications: { prompt: "Actual scene", negative: "", params: { seed: 47 } },
      cost: { known: false },
    };
    const project = ProjectSchema.parse({ ...makeProject(), pendingExternalReceipts: [receipt] });
    expect(project.pendingExternalReceipts).toEqual([receipt]);
    expect(createProjectArchivePayload(project).formatVersion).toBe(3);
    const restored = roundTrip(project).project;
    expect(restored.generationRecords).toBeUndefined();
    expect(restored.offlineDeliveries).toBeUndefined();
    expect(ProjectSchema.safeParse({ ...project, pendingExternalReceipts: [{ mediaUri: "foo" }] }).success).toBe(false);
  });

  it("keeps reported differences and unknown fields with the correct receipt on one clip", () => {
    const results = ["one", "two"].map((receiptId) => ({
      receiptId, clipId: "same", mediaUri: "https://example.com/" + receiptId, futureNote: receiptId,
      externalModifications: { prompt: "Actual " + receiptId, params: { seed: 42 } },
    }));
    const raw = { ...makeProject(), offlineDeliveries: [{
      projectId: "archive-v3", schemaVersion: "1.0.0", generatedAt: "2027-01-01", deliveryId: "d",
      items: [{ shotId: "shot", prompt: "original", targetModel: "kling", externalBackfillEntries: results }],
    }] };
    const parsed = parseProjectArchiveText(JSON.stringify(raw));
    if (!parsed.ok) throw new Error(parsed.error);
    const { project, preservedUnknown } = parsed.value;
    const item = project.offlineDeliveries![0]!.items[0]!;
    expect(item.externalBackfillEntries![1]!.externalModifications?.prompt).toBe("Actual two");
    item.externalBackfillEntries!.reverse();
    const again = JSON.parse(stringifyProjectArchive(project, preservedUnknown));
    expect(again.offlineDeliveries[0].items[0].externalBackfillEntries).toEqual([...results].reverse());
  });

  it("retains the first original and restores exact data URLs without changing runtime values", () => {
    const project = mediaProject();
    const before = JSON.stringify(project);
    const payload = createProjectArchivePayload(project);
    expect(payload.formatVersion).toBe(3);
    expect(JSON.stringify(payload).split(png)).toHaveLength(2);
    expect(payload.archiveExtension).toMatchObject({ kind: PROJECT_ARCHIVE_EXTENSION });
    const result = roundTrip(project);
    expect(result.report.unknownPaths).toEqual([]);
    expect(result.report.canEditSafely).toBe(true);
    expect(JSON.stringify(project)).toBe(before);
    expect(stringifyProjectArchive(result.project, result.preservedUnknown)).toBe(JSON.stringify(payload, null, 2));
  });

  it("only offers a validated read-only preview for newer projects in a known envelope", () => {
    const project = { ...mediaProject(), version: "0.2.0" };
    const payload = createProjectArchivePayload(project);
    const text = JSON.stringify({ ...payload, futureMeta: { label: "更多" } });
    const result = parseProjectArchiveText(text);
    expect(result).toMatchObject({ ok: false, code: "future_version" });
    if (result.ok || !result.readOnlyPreview) throw new Error("Expected read-only future preview");
    const preview = result.readOnlyPreview;
    expect(preview.report).toMatchObject({ kind: "future", canEditSafely: false, unknownPaths: ["futureMeta"] });
    expect(preview.project).toStrictEqual(project);
    expect(createProjectArchivePayload(preview.project, preview.preservedUnknown)).toStrictEqual(JSON.parse(text));
    for (const overrides of [{ formatVersion: 4 }, { format: "unknown" }, { archiveExtension: { kind: "newer" } }]) {
      const unsupported = parseProjectArchiveText(JSON.stringify({ ...payload, ...overrides }));
      expect(unsupported).toMatchObject({ ok: false, code: "future_version" });
      expect(unsupported).not.toHaveProperty("readOnlyPreview");
    }
  });

  it("keeps old unmarked and version 2 archives at their original format", () => {
    const project = makeProject();
    expect(createProjectArchivePayload(project)).not.toHaveProperty("formatVersion");
    for (const version of ["0.0.9", "0.1.0"]) {
      const raw = { ...project, version, format: "zsx-project", formatVersion: 2, schemaVersion: version };
      const parsed = parseProjectArchiveText(JSON.stringify(raw));
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) throw new Error(parsed.error);
      expect(createProjectArchivePayload(parsed.value.project, parsed.value.preservedUnknown)).toMatchObject({ formatVersion: 2, schemaVersion: version });
      expect(parsed.value.report.needsMigration).toBe(version === "0.0.9");
    }
    for (const archiveExtension of [undefined, {}, { kind: "future-format", media: [] }]) {
      const raw = { ...project, format: "zsx-project", formatVersion: 3, ...(archiveExtension ? { archiveExtension } : {}) };
      expect(parseProjectArchiveText(JSON.stringify(raw))).toMatchObject({ ok: false, code: "future_version" });
    }
  });

  it.each([
    ["clip identity", (p: Project) => { p.timeline.clips[0]!.clipId = "clip-a"; }],
    ["shot version", (p: Project) => { p.shots[0]!.modelVersion = "kling-4.0"; }],
    ["recipe order", (p: Project) => { p.shots[0]!.recipeIds = ["RCP.001"]; }],
    ["recipe inputs", (p: Project) => { p.shots[0]!.recipeInputs = { outfit: "红色大衣" }; }],
    ["recipe media", (p: Project) => { p.shots[0]!.recipeMedia = { ref_video: png }; }],
    ["offline deliveries", (p: Project) => { p.offlineDeliveries = []; }],
    ["refine selection", (p: Project) => { p.refineSelection = { shot: null }; }],
  ] as const)("marks %s so the baseline reader refuses a lossy edit", (_label, change) => {
    const project = makeProject();
    change(project);
    const text = stringifyProjectArchive(project);
    expect(JSON.parse(text)).toMatchObject({ formatVersion: 3, archiveExtension: { kind: PROJECT_ARCHIVE_EXTENSION, media: [] } });
    roundTrip(project);
  });

  it.each([
    ["missing original", (p: any) => { delete p.shots[0].keyframes[0].imageUri; }],
    ["wrong original", (p: any) => { p.shots[0].keyframes[0].imageUri = "data:image/png;base64,YQ=="; }],
    ["wrong hash", (p: any) => { p.archiveExtension.media[0].sha256 = "0".repeat(64); }],
    ["wrong MIME", (p: any) => { p.archiveExtension.media[0].mimeType = "video/mp4"; }],
    ["wrong size", (p: any) => { p.archiveExtension.media[0].sizeBytes += 1; }],
    ["object reference", (p: any) => { p.shots[0].controlPack.firstFrameUri = {}; }],
    ["missing reference", (p: any) => { delete p.shots[0].controlPack.firstFrameUri; }],
    ["missing bindings", (p: any) => { p.archiveExtension.media = []; }],
    ["wrong path type", (p: any) => { p.archiveExtension.media[0].source[1] = "0"; }],
    ["overlapping paths", (p: any) => { p.archiveExtension.media[0].references.push(p.archiveExtension.media[0].references[0]); }],
    ["future extension member", (p: any) => { p.archiveExtension.future = true; }],
  ])("refuses %s", (_label, corrupt) => {
    const payload = createProjectArchivePayload(mediaProject());
    corrupt(payload);
    for (const version of ["0.1.0", "0.2.0"]) {
      const result = parseProjectArchiveText(JSON.stringify({ ...payload, version }));
      expect(result).toMatchObject({ ok: false, code: "schema_invalid" });
      expect(result).not.toHaveProperty("readOnlyPreview");
    }
  });

  it("does not conflate equal bytes with different MIME or data URL spelling", () => {
    const project = mediaProject();
    project.shots[0]!.controlPack!.firstFrameUri = png.replace("image/png", "video/mp4");
    roundTrip(project);
    expect(createProjectArchivePayload(project)).not.toHaveProperty("formatVersion");
    project.shots[0]!.controlPack!.firstFrameUri = png.replace("base64,", "BASE64,");
    roundTrip(project);
    project.shots[0]!.controlPack!.firstFrameUri = "data:image/png;base64,!!!";
    project.shots[0]!.keyframes[0]!.imageUri = "data:image/png;base64,!!!";
    expect(createProjectArchivePayload(project)).not.toHaveProperty("formatVersion");
  });

  it("preserves literal strings in the reference namespace and arbitrary unknown fields", () => {
    const project = mediaProject();
    const raw = { ...project, opaque: { uri: "zsx://archive-media/future-literal", original: png } };
    const opened = parseProjectArchiveText(JSON.stringify(raw));
    if (!opened.ok) throw new Error(opened.error);
    const saved = parseProjectArchiveText(stringifyProjectArchive(opened.value.project, opened.value.preservedUnknown));
    if (!saved.ok) throw new Error(saved.error);
    expect(reattachPreservedUnknown(saved.value.project, saved.value.preservedUnknown)).toMatchObject({ opaque: raw.opaque });
    expect(saved.value.report.canEditSafely).toBe(false);
  });

  it("maps unknown fields by clipId through reorder and refuses duplicate or unknown identities", () => {
    const project = makeProject();
    const raw = { ...project, timeline: { clips: [
      { ...project.timeline.clips[0], clipId: "clip-a", extra: { owner: "a" } },
      { ...project.timeline.clips[0], clipId: "clip-b", extra: { owner: "b" } },
    ] } };
    const opened = parseProjectArchiveText(JSON.stringify(raw));
    if (!opened.ok) throw new Error(opened.error);
    expect(opened.value.report.unknownMapping).toBe("stable");
    opened.value.project.timeline.clips.reverse();
    const saved = JSON.parse(stringifyProjectArchive(opened.value.project, opened.value.preservedUnknown));
    expect(saved.timeline.clips.map((clip: any) => [clip.clipId, clip.extra.owner])).toEqual([["clip-b", "b"], ["clip-a", "a"]]);
    for (const sameId of [undefined, "duplicate"]) {
      const bad = { ...raw, timeline: { clips: raw.timeline.clips.map(({ clipId: _clipId, ...clip }) => ({ ...clip, ...(sameId ? { clipId: sameId } : {}), id: Math.random().toString() })) } };
      const parsed = parseProjectArchiveText(JSON.stringify(bad));
      if (!parsed.ok) throw new Error(parsed.error);
      expect(parsed.value.report.unknownMapping).toBe("ambiguous");
      expect(() => stringifyProjectArchive(parsed.value.project, parsed.value.preservedUnknown)).toThrow(ProjectArchiveMappingError);
      expect(() => stringifyProjectArchive(parsed.value.project, { __raw: bad })).toThrow(ProjectArchiveMappingError);
    }
  });

  it("bounds reference expansion before restoring an oversized runtime project", () => {
    const project = mediaProject();
    const source = `data:image/png;base64,${Buffer.alloc(1024 * 1024, 7).toString("base64")}`;
    project.shots[0]!.keyframes[0]!.imageUri = source;
    project.shots[0]!.controlPack!.firstFrameUri = source;
    const payload: any = createProjectArchivePayload(project);
    const marker = payload.shots[0].controlPack.firstFrameUri;
    const copies = Math.ceil(MAX_EXPANDED_PROJECT_ARCHIVE_BYTES / source.length);
    payload.unknownCopies = Array(copies).fill(marker);
    for (let i = 0; i < copies; i += 1) payload.archiveExtension.media[0].references.push(["unknownCopies", i]);
    for (const version of ["0.1.0", "0.2.0"]) {
      expect(parseProjectArchiveText(JSON.stringify({ ...payload, version }))).toMatchObject({ ok: false, code: "schema_invalid" });
    }
  });
});
