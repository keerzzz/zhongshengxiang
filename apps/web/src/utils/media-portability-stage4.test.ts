import { MAX_PROJECT_ARCHIVE_BYTES, ProjectSchema, collectProjectMediaSlots, contentSha256OfDataUrl, utf8ByteLength, type Project } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import {
  addProjectMediaAsset, applyPortableMediaPack, buildPortableMediaPack,
  evaluateLocalMediaIntake, removeProjectMediaAsset, updateProjectMediaAsset,
  projectMediaAssetDependencies,
} from "./media-intake.js";
import { buildProjectMediaManifest, inspectProjectArchiveBudget, relinkProjectMediaWithFile, replaceProjectMediaWithFile } from "./media-manifest.js";
import { createOrReuseGenerationRecord } from "./generation-records.js";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const OTHER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
const SHA = contentSha256OfDataUrl(PNG)!;
const OTHER_SHA = contentSha256OfDataUrl(OTHER)!;
const bytesOf = (uri: string) => Uint8Array.from(atob(uri.split(",")[1]!), char => char.charCodeAt(0));

function project(): Project {
  return ProjectSchema.parse({
    id: "media-stage4", version: "0.1.0", name: { zh: "媒体补包", en: "Media restore" },
    characters: [], scenes: [],
    mediaAssets: [{ id: "original", kind: "image", uri: PNG, sha256: SHA, version: "v3", slot: "subject", license_status: "verified", license_verified: true }],
    shots: [
      { id: "shot-a", elements: [], specs: {}, durationSec: 5, keyframes: [{ timeSec: 0, imageUri: PNG }] },
      { id: "shot-b", elements: [], specs: {}, durationSec: 5, keyframes: [{ timeSec: 0, imageUri: OTHER }] },
    ],
    timeline: { clips: [{ clipId: "clip-a", shotId: "shot-a", startSec: 0, durationSec: 5 }, { clipId: "clip-b", shotId: "shot-b", startSec: 5, durationSec: 5 }] },
  });
}

async function mediaPack(source: Project) {
  const manifest = await buildProjectMediaManifest(source);
  return buildPortableMediaPack(source, manifest.filter(item => item.ownerKind === "project_media_asset")).pack;
}

describe("P4-M portable media restoration", () => {
  it("restores current file metadata without inheriting pack rights or replacing project extensions", async () => {
    const receiver = Object.assign(project(), { future: { retain: true } });
    const pack = await mediaPack(receiver);
    receiver.mediaAssets![0] = { ...receiver.mediaAssets![0]!, uri: "file:///missing.png", source: "url", mime_type: "image/jpeg", size_bytes: 999,
      missing_reason: "old device", license_status: "restricted", license_verified: false };
    const result = applyPortableMediaPack(receiver, pack);
    expect(result.appliedSlotIds).toHaveLength(1);
    expect(result.project.mediaAssets![0]).toMatchObject({ source: "embedded", mime_type: "image/png", size_bytes: bytesOf(PNG).length,
      version: "v3", license_status: "restricted", license_verified: false });
    expect(result.project.mediaAssets![0]).not.toHaveProperty("missing_reason");
    expect(result.project).toHaveProperty("future", { retain: true });
  });
  it("requires a receiving fingerprint instead of accepting only the sender's digest", async () => {
    const source = project();
    const pack = await mediaPack(source);
    const receiver = structuredClone(source);
    receiver.mediaAssets![0] = { id: "original", kind: "image", uri: "file:///missing.png", slot: "subject" };
    const result = applyPortableMediaPack(receiver, pack);
    expect(result.appliedSlotIds).toEqual([]);
    expect(result.project).toBe(receiver);
  });

  it("uses the receiving manifest for slots without inline digest metadata", async () => {
    const receiver = project();
    receiver.mediaManifest = await buildProjectMediaManifest(receiver);
    const source = structuredClone(receiver);
    source.shots[0]!.keyframes[0]!.imageUri = OTHER;
    const manifest = await buildProjectMediaManifest(source);
    const pack = buildPortableMediaPack(source, manifest.filter(item => item.ownerId.startsWith("shot-a"))).pack;
    receiver.shots[0]!.keyframes[0]!.imageUri = "file:///missing.png";
    const result = applyPortableMediaPack(receiver, pack);
    expect(result.appliedSlotIds).toEqual([]);
    expect(result.project).toBe(receiver);
  });

  it("counts one restoration when the same slot and file occur twice", async () => {
    const receiver = project();
    const pack = await mediaPack(receiver);
    receiver.mediaAssets![0]!.uri = "file:///missing.png";
    const result = applyPortableMediaPack(receiver, { ...pack, entries: [...pack.entries, ...pack.entries] });
    expect(result.appliedSlotIds).toEqual([pack.entries[0]!.slotId]);
    expect(result.skippedSlotIds).toEqual([pack.entries[0]!.slotId]);
    expect(result.project.mediaAssets![0]!.license_status).toBe("verified");
  });

  it("rejects conflicting duplicate entries before applying either version", async () => {
    const receiver = project();
    const pack = await mediaPack(receiver);
    receiver.mediaAssets![0]!.uri = "file:///missing.png";
    const entry = pack.entries[0]!;
    const result = applyPortableMediaPack(receiver, { ...pack, entries: [entry, { ...entry, dataUrl: OTHER, sha256: OTHER_SHA, mimeType: "image/gif" }] });
    expect(result.appliedSlotIds).toEqual([]);
    expect(result.project).toBe(receiver);
  });

  it("restores the same bytes into two independently identified slots and keeps local rights", async () => {
    const source = project();
    source.mediaAssets!.push({ ...source.mediaAssets![0]!, id: "second-slot", slot: "style", license_status: "restricted", license_verified: false });
    const pack = await mediaPack(source);
    const receiver = structuredClone(source);
    receiver.mediaAssets!.forEach(asset => { asset.uri = "file:///missing.png"; });
    const result = applyPortableMediaPack(receiver, pack);
    expect(result.appliedSlotIds).toHaveLength(2);
    expect(result.project.mediaAssets!.map(asset => asset.uri)).toEqual([PNG, PNG]);
    expect(result.project.mediaAssets![1]!.license_status).toBe("restricted");
    expect(result.project.shots).toEqual(source.shots);
    expect(result.project.timeline).toEqual(source.timeline);
  });

  it("skips absent slots and unrelated projects without importing project structure", async () => {
    const source = project();
    const pack = await mediaPack(source);
    const empty = { ...source, mediaAssets: [] };
    expect(applyPortableMediaPack(empty, pack).project).toBe(empty);
    const unrelated = { ...source, id: "another-project" };
    expect(applyPortableMediaPack(unrelated, pack)).toMatchObject({ project: unrelated, reason: "project_mismatch", appliedSlotIds: [] });
  });
});

describe("P4-M serialized budgets and slot provenance", () => {
  it("updates existing canvas metadata and preserves restricted rights on content replacement", async () => {
    const receiver = project();
    receiver.canvasBindings = { assets: [{ id: "canvas-face", kind: "image", label: "Face", imageUri: PNG,
      version: "v7", sha256: SHA, license_status: "restricted" }], edges: [] };
    const entry = (await buildProjectMediaManifest(receiver)).find(item => item.ownerKind === "canvas_asset")!;
    const changed = await replaceProjectMediaWithFile(receiver, entry, { name: "new.gif", mimeType: "image/gif", bytes: bytesOf(OTHER) });
    expect(changed.ok).toBe(true);
    if (changed.ok) {
      expect(changed.project.canvasBindings!.assets[0]).toMatchObject({ imageUri: OTHER, sha256: OTHER_SHA, version: "v8", license_status: "restricted" });
      expect(changed.entry).toMatchObject({ version: "v8", licenseStatus: "restricted" });
    }
  });
  it("counts the exact UTF-8 media pack including metadata and base64 at the boundary", async () => {
    const source = project();
    source.id = "中文工程";
    source.mediaAssets!.push({ ...source.mediaAssets![0]!, id: "second", slot: "style" });
    const manifest = (await buildProjectMediaManifest(source)).filter(item => item.ownerKind === "project_media_asset");
    const options = { now: "2027-01-01T00:00:00Z" };
    const full = buildPortableMediaPack(source, manifest, options).pack;
    const bytes = utf8ByteLength(JSON.stringify(full, null, 2));
    expect(buildPortableMediaPack(source, manifest, { ...options, maxBytes: bytes }).pack).toEqual(full);
    const smaller = buildPortableMediaPack(source, manifest, { ...options, maxBytes: bytes - 1 });
    expect(smaller.pack.entries).toHaveLength(1);
    expect(smaller.skippedEntries[0]?.reason).toBe("pack_too_large");
    expect(utf8ByteLength(JSON.stringify(smaller.pack, null, 2))).toBeLessThanOrEqual(bytes - 1);
  });

  it("includes unknown project content in the real archive budget", () => {
    const receiver = Object.assign(project(), { future: { preserved: "中".repeat(1024) } });
    const withUnknown = inspectProjectArchiveBudget(receiver).bytes;
    const withoutUnknown = inspectProjectArchiveBudget(project()).bytes;
    expect(withUnknown - withoutUnknown).toBeGreaterThan(3072);
  });

  it("keeps the original project when adding or restoring bytes would exceed its archive limit", async () => {
    const receiver = Object.assign(project(), { future: { preserved: "" } });
    const pack = await mediaPack(receiver);
    receiver.mediaAssets![0]!.uri = "file:///missing.png";
    receiver.future.preserved = "x".repeat(MAX_PROJECT_ARCHIVE_BYTES - inspectProjectArchiveBudget(receiver).bytes - 8);
    expect(inspectProjectArchiveBudget(receiver).withinLimit).toBe(true);
    const applied = applyPortableMediaPack(receiver, pack);
    expect(applied.reason).toBe("archive_too_large");
    expect(applied.project).toBe(receiver);
    expect(applied.appliedSlotIds).toEqual([]);
    const entry = (await buildProjectMediaManifest(receiver)).find(item => item.ownerKind === "project_media_asset")!;
    expect((await replaceProjectMediaWithFile(receiver, entry, { name: "new.gif", mimeType: "image/gif", bytes: bytesOf(OTHER) })).ok).toBe(false);
    const candidate = evaluateLocalMediaIntake({ uri: OTHER, mimeType: "image/gif", sizeBytes: bytesOf(OTHER).length, origin: "file", assetSlot: "style" }).candidate!;
    expect(() => addProjectMediaAsset(receiver, candidate)).toThrow(/25 MiB/);
    expect(receiver.mediaAssets![0]!.uri).toBe("file:///missing.png");
  });

  it("allows matching originals in finalized shared slots while keeping version and rights", async () => {
    const receiver = project();
    receiver.shots[0]!.finalized = true;
    receiver.shots[0]!.semanticLayers = [{ id: "lead", name: "Lead", order: 0, referenceAssetId: "original" }];
    receiver.mediaAssets![0]!.uri = "file:///missing.png";
    const entry = (await buildProjectMediaManifest(receiver)).find(item => item.ownerKind === "project_media_asset")!;
    expect((await replaceProjectMediaWithFile(receiver, entry, { name: "new.gif", mimeType: "image/gif", bytes: bytesOf(OTHER) })).ok).toBe(false);
    const restored = await replaceProjectMediaWithFile(receiver, entry, { name: "same.png", mimeType: "image/png", bytes: bytesOf(PNG) });
    expect(restored.ok).toBe(true);
    if (restored.ok) expect(restored.project.mediaAssets![0]).toMatchObject({ version: "v3", license_status: "verified", uri: PNG });
    expect(projectMediaAssetDependencies(receiver, "original")[0]?.path).toEqual(["shots", 0, "semanticLayers", 0, "referenceAssetId"]);
  });
});

describe("P4-M immutable external histories and deletion dependencies", () => {
  it("preserves real generation snapshots and unknown extension states through both restore paths", async () => {
    const source = project();
    const frozen = createOrReuseGenerationRecord(source, {
      project: source, shot: source.shots[0]!, prompt: "Frozen request", inputMode: "t2v",
      targetModel: "kling", routedModel: "kling", createdAt: "2027-01-01T00:00:00Z",
      references: [{ id: "original", kind: "image", uri: PNG, sha256: SHA }],
      params: { nested: { mediaUri: PNG } },
    });
    const receiver = structuredClone(frozen.project);
    Object.assign(receiver.generationRecords![0]!, { extension: { status: "future_unknown", retain: true } });
    const history = JSON.stringify(receiver.generationRecords);
    const manifest = await buildProjectMediaManifest(receiver);
    const historyIds = new Set(collectProjectMediaSlots(receiver).filter(slot => slot.path[0] === "generationRecords").map(slot => slot.id));
    expect(historyIds.size).toBeGreaterThanOrEqual(2);
    const pack = buildPortableMediaPack(receiver, manifest.filter(entry => historyIds.has(entry.id) || entry.ownerKind === "project_media_asset")).pack;
    receiver.mediaAssets![0]!.uri = "file:///missing.png";
    const applied = applyPortableMediaPack(receiver, pack);
    expect(applied.appliedSlotIds).toHaveLength(1);
    expect(applied.slotResults.filter(item => historyIds.has(item.slotId)).every(item => item.reason === "immutable_history")).toBe(true);
    expect(JSON.stringify(applied.project.generationRecords)).toBe(history);
    for (const entry of manifest.filter(item => historyIds.has(item.id))) {
      expect((await replaceProjectMediaWithFile(receiver, entry, { name: "new.gif", mimeType: "image/gif", bytes: bytesOf(OTHER) })).ok).toBe(false);
    }
    const currentEntry = manifest.find(item => item.ownerKind === "project_media_asset")!;
    const replaced = await replaceProjectMediaWithFile(receiver, currentEntry, { name: "new.gif", mimeType: "image/gif", bytes: bytesOf(OTHER) });
    expect(replaced.ok).toBe(true);
    if (replaced.ok) expect(JSON.stringify(replaced.project.generationRecords)).toBe(history);
    expect(JSON.stringify(receiver.generationRecords)).toBe(history);
  });

  it("keeps an unsupported raw generation status unchanged when archive validation rejects it", async () => {
    const source = project();
    const frozen = createOrReuseGenerationRecord(source, {
      project: source, shot: source.shots[0]!, prompt: "Frozen request", inputMode: "t2v",
      targetModel: "kling", routedModel: "kling", createdAt: "2027-01-01T00:00:00Z",
    });
    const pack = await mediaPack(frozen.project);
    const receiver = structuredClone(frozen.project);
    Object.assign(receiver.generationRecords![0]!, { status: "future_unknown" });
    receiver.mediaAssets![0]!.uri = "file:///missing.png";
    const before = JSON.stringify(receiver);
    const entry = (await buildProjectMediaManifest(receiver)).find(item => item.ownerKind === "project_media_asset")!;
    expect(ProjectSchema.safeParse(receiver).success).toBe(false);
    expect(() => applyPortableMediaPack(receiver, pack)).toThrow(/Invalid option/);
    await expect(replaceProjectMediaWithFile(receiver, entry, { name: "new.gif", mimeType: "image/gif", bytes: bytesOf(OTHER) })).rejects.toThrow(/Invalid option/);
    expect(JSON.stringify(receiver)).toBe(before);
  });

  it.each(["offlineDeliveries", "pendingExternalReceipts"])("keeps nested %s media and unknown status intact in both restore paths", async root => {
    const history = root === "offlineDeliveries"
      ? { schemaVersion: "1.0.0", projectId: "media-stage4", generatedAt: "2027-01-01", status: "future_unknown", items: [{ shotId: "shot-a", prompt: "Frozen request", targetModel: "kling", params: { mediaUri: PNG } }] }
      : { receiptId: "unmatched", mediaUri: PNG, status: "future_unknown", cost: { known: false } };
    const beforeHistory = structuredClone([history]);
    const receiver = Object.assign(project(), { [root]: [history] });
    const before = structuredClone(receiver);
    const manifest = await buildProjectMediaManifest(receiver);
    const historyEntries = manifest.filter(item => item.ownerKind === "external_media_uri");
    expect(historyEntries).toHaveLength(1);
    const pack = buildPortableMediaPack(receiver, historyEntries).pack;
    const applied = applyPortableMediaPack(receiver, pack);
    expect(applied.appliedSlotIds).toEqual([]);
    expect(applied.slotResults[0]?.reason).toBe("immutable_history");
    const manual = await replaceProjectMediaWithFile(receiver, historyEntries[0]!, { name: "same.png", mimeType: "image/png", bytes: Uint8Array.from(atob(PNG.split(",")[1]!), c => c.charCodeAt(0)) });
    expect(manual.ok).toBe(false);
    expect(receiver).toEqual(before);
    const currentEntry = manifest.find(item => item.ownerKind === "project_media_asset")!;
    const current = await replaceProjectMediaWithFile(receiver, currentEntry, { name: "new.gif", mimeType: "image/gif", bytes: Uint8Array.from(atob(OTHER.split(",")[1]!), c => c.charCodeAt(0)) });
    expect(current.ok).toBe(true);
    if (current.ok) expect(current.project).toHaveProperty(root, beforeHistory);
  });

  it("keeps a bound asset until its actual semantic and recipe bindings are removed", () => {
    const receiver = project();
    receiver.shots[0]!.semanticLayers = [{ id: "face-layer", name: "Lead face", order: 0, referenceAssetId: "original" }];
    receiver.shots[1]!.recipeMedia = { ref_video: "original" };
    expect(removeProjectMediaAsset(receiver, "original")).toBe(receiver);
    delete receiver.shots[0]!.semanticLayers;
    expect(removeProjectMediaAsset(receiver, "original")).toBe(receiver);
    delete receiver.shots[1]!.recipeMedia;
    expect(removeProjectMediaAsset(receiver, "original").mediaAssets).toEqual([]);
  });
});

describe("P4-M relink provenance and protected data", () => {
  it("creates a fresh project media version with current metadata and rights requiring review", async () => {
    const receiver = project();
    receiver.mediaAssets![0]!.uri = "file:///original.png";
    const entry = (await buildProjectMediaManifest(receiver)).find(item => item.ownerKind === "project_media_asset")!;
    const bytes = Uint8Array.from(atob(OTHER.split(",")[1]!), char => char.charCodeAt(0));
    const result = await replaceProjectMediaWithFile(receiver, entry, { name: "changed.gif", mimeType: "image/gif", bytes }, { now: "2027-01-01T12:00:00Z" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.project.mediaAssets![0]).toMatchObject({ uri: OTHER, sha256: OTHER_SHA, version: "v4", license_status: "unknown", original_uri: "file:///original.png", relinked_at: "2027-01-01T12:00:00Z" });
    expect(result.project.mediaAssets![0]!.license_verified).not.toBe(true);
    expect(result.project.shots).toEqual(receiver.shots);
    expect(receiver.mediaAssets![0]!.sha256).toBe(SHA);
  });

  it("rejects a content change in a finalized shot and leaves its other clips intact", async () => {
    const receiver = project();
    receiver.shots[0]!.finalized = true;
    const entry = (await buildProjectMediaManifest(receiver)).find(item => item.ownerKind === "shot_keyframe" && item.ownerId.startsWith("shot-a"))!;
    const result = await replaceProjectMediaWithFile(receiver, entry, { name: "changed.gif", mimeType: "image/gif", bytes: Uint8Array.from(atob(OTHER.split(",")[1]!), char => char.charCodeAt(0)) });
    expect(result.ok).toBe(false);
    expect(receiver.shots[0]!.keyframes[0]!.imageUri).toBe(PNG);
    expect(receiver.shots[1]!.keyframes[0]!.imageUri).toBe(OTHER);
  });

  it("keeps a restricted reference restricted when reconnecting matching bytes", async () => {
    const receiver = project();
    receiver.characters = [{ id: "lead", name: { zh: "主角", en: "Lead" }, elements: [], refs: [{ id: "face", kind: "image", uri: "file:///missing.png", sha256: SHA, license_status: "restricted" }] }];
    const entry = (await buildProjectMediaManifest(receiver)).find(item => item.ownerKind === "character_ref")!;
    const result = await relinkProjectMediaWithFile(receiver, entry, { name: "same.png", mimeType: "image/png", bytes: Uint8Array.from(atob(PNG.split(",")[1]!), char => char.charCodeAt(0)) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.project.characters[0]!.refs[0]!.license_status).toBe("restricted");
    expect(result.entry.licenseStatus).toBe("restricted");
  });

  it("preserves unknown project and asset fields during add, update and removal", () => {
    const receiver = Object.assign(project(), { extension: { retained: "future project metadata" } });
    Object.assign(receiver.mediaAssets![0]!, { extension: { retained: "future asset metadata" } });
    const changed = updateProjectMediaAsset(receiver, "original", { notes: "review" });
    expect(changed).toHaveProperty("extension", receiver.extension);
    expect(changed.mediaAssets![0]).toHaveProperty("extension", { retained: "future asset metadata" });
    const evaluation = evaluateLocalMediaIntake({ uri: OTHER, mimeType: "image/gif", sizeBytes: 34, origin: "file", assetSlot: "style" });
    expect(evaluation.ok).toBe(true);
    const added = addProjectMediaAsset(receiver, evaluation.candidate!);
    expect(added.project).toHaveProperty("extension", receiver.extension);
    expect(removeProjectMediaAsset(added.project, added.asset.id)).toHaveProperty("extension", receiver.extension);
    expect(collectProjectMediaSlots(receiver)).toHaveLength(3);
  });
});
