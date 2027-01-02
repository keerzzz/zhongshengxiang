import { createOrReuseGenerationRecord as freezeWorkflowRequest } from "./utils/generation-records.js";
import { createLexiconRegistry } from "@zsx/lexicon";
import type { Project } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import { buildProjectMediaManifest, replaceProjectMediaWithFile } from "./utils/media-manifest.js";
import { createDefaultStudioProject } from "./store/local-project-store.js";
import {
  addProjectMediaAsset,
  applyPortableMediaPack,
  buildPortableMediaPack,
  detectImageMetadataFromBytes,
  detectImageMetadataFromUri,
  evaluateExternalMediaLink,
  evaluateLocalMediaIntake,
  extractWebpageImageCandidates,
  parsePortableMediaPack,
  removeProjectMediaAsset,
  updateProjectMediaAsset,
} from "./utils/media-intake.js";
import {
  applyStructuredChangesToBaseline,
  buildFixtureRegionAnalysis,
  buildFixtureStructuredChanges,
  parseRegionAnalysisJson,
  parseStructuredChangesJson,
  undoStructuredChange,
  updateStructuredChangeStatus,
} from "./utils/region-analysis.js";
import {
  backfillWorkflowResult,
  approveWorkflowReplay,
  detectArtifactKind,
  diagnoseWorkflowImport,
  importWorkflowIntoProject,
} from "./utils/workflow-import.js";
import {
  addSemanticLayer,
  groupSemanticLayers,
  moveSemanticLayer,
  toggleSemanticLayerHidden,
  toggleSemanticLayerLocked,
  visibleSemanticLayerPrompts,
} from "./utils/semantic-layers.js";
import { buildShotCompileInput, compileProjectSequence } from "@zsx/compiler";

// Minimal valid 1x1 PNG (no metadata) and a PNG with a tEXt chunk.
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const TINY_PNG_URI = `data:image/png;base64,${TINY_PNG_BASE64}`;

function bytesFromBase64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function makePngWithTextChunk(): Uint8Array {
  // Build PNG signature + IHDR + tEXt + IEND with valid CRC via simple table.
  const base = bytesFromBase64(TINY_PNG_BASE64);
  const crcTable = (() => {
    const table: number[] = [];
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table.push(c >>> 0);
    }
    return table;
  })();
  const crc32 = (data: Uint8Array): number => {
    let c = 0xffffffff;
    for (const b of data) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    const crc = crc32(out.subarray(4, 8 + data.length));
    view.setUint32(8 + data.length, crc);
    return out;
  };
  const sig = base.subarray(0, 8);
  // IHDR chunk from base (offset 8, length 12 + 13)
  const ihdr = base.subarray(8, 33);
  const textData = new TextEncoder().encode("Comment\0hello");
  const text = chunk("tEXt", textData);
  const iend = chunk("IEND", new Uint8Array());
  const out = new Uint8Array(sig.length + ihdr.length + text.length + iend.length);
  out.set(sig, 0);
  out.set(ihdr, sig.length);
  out.set(text, sig.length + ihdr.length);
  out.set(iend, sig.length + ihdr.length + text.length);
  return out;
}

function makeJpegBytes(): Uint8Array {
  // SOI + APP1 Exif + SOF0 (16x16) + EOI
  const parts: number[] = [0xff, 0xd8];
  const app1Data = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
  parts.push(0xff, 0xe1, ((app1Data.length + 2) >> 8) & 0xff, (app1Data.length + 2) & 0xff, ...app1Data);
  const sof = [8, 0, 16, 0, 16, 1, 1, 0x11, 0];
  parts.push(0xff, 0xc0, ((sof.length + 2) >> 8) & 0xff, (sof.length + 2) & 0xff, ...sof);
  parts.push(0xff, 0xd9);
  return Uint8Array.from(parts);
}

function makeGifBytes(): Uint8Array {
  // GIF89a 3x5 (no metadata)
  return Uint8Array.from([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x03, 0x00, 0x05, 0x00, 0x00, 0x00, 0x00, 0x3b,
  ]);
}

function makeWebpBytes(): Uint8Array {
  // Minimal RIFF/WEBP container with a VP8X chunk declaring 16x9 and an EXIF chunk.
  const header = [
    0x52, 0x49, 0x46, 0x46, // RIFF
    0x00, 0x00, 0x00, 0x00, // size placeholder
    0x57, 0x45, 0x42, 0x50, // WEBP
    0x56, 0x50, 0x38, 0x58, // VP8X
    0x0a, 0x00, 0x00, 0x00, // chunk size 10
    0x00, 0x00, 0x00, 0x00, // flags + reserved
    0x0f, 0x00, 0x00, // canvas width - 1 = 15 -> 16
    0x08, 0x00, 0x00, // canvas height - 1 = 8 -> 9
  ];
  const exif = [
    0x45, 0x58, 0x49, 0x46, // EXIF
    0x04, 0x00, 0x00, 0x00, // chunk size 4
    0x01, 0x02, 0x03, 0x04,
  ];
  return Uint8Array.from([...header, ...exif]);
}

describe("B1/T13 media intake", () => {
  it("detects format/dimensions/metadata from PNG/JPEG/GIF bytes and data URLs", () => {
    const png = detectImageMetadataFromBytes(bytesFromBase64(TINY_PNG_BASE64));
    expect(png.format).toBe("png");
    expect(png.width).toBe(1);
    expect(png.height).toBe(1);
    expect(png.hasMetadata).toBe(false);
    const withText = detectImageMetadataFromBytes(makePngWithTextChunk());
    expect(withText.hasMetadata).toBe(true);
    expect(withText.metadataKinds).toContain("tEXt");
    const jpeg = detectImageMetadataFromBytes(makeJpegBytes());
    expect(jpeg.format).toBe("jpeg");
    expect(jpeg.width).toBe(16);
    expect(jpeg.height).toBe(16);
    expect(jpeg.hasMetadata).toBe(true);
    expect(jpeg.metadataKinds).toContain("exif");
    const gif = detectImageMetadataFromBytes(makeGifBytes());
    expect(gif.format).toBe("gif");
    expect(gif.width).toBe(3);
    expect(gif.height).toBe(5);
    const webp = detectImageMetadataFromBytes(makeWebpBytes());
    expect(webp.format).toBe("webp");
    expect(webp.mimeType).toBe("image/webp");
    expect(webp.width).toBe(16);
    expect(webp.height).toBe(9);
    expect(webp.hasMetadata).toBe(true);
    expect(webp.metadataKinds).toContain("exif");
    const detected = detectImageMetadataFromUri(TINY_PNG_URI);
    expect(detected?.format).toBe("png");
  });

  it("rejects unsupported, oversized, corrupt, format-mismatch, expired, unauthorized and offline links with manual fallback", () => {
    const base = {
      uri: TINY_PNG_URI,
      mimeType: "image/png",
      sizeBytes: 68,
      origin: "file" as const,
      assetSlot: "subject" as const,
    };
    expect(evaluateLocalMediaIntake(base).ok).toBe(true);
    expect(evaluateLocalMediaIntake({ ...base, mimeType: "application/pdf" }).issue?.code).toBe("unsupported_type");
    expect(evaluateLocalMediaIntake({ ...base, sizeBytes: 99_999_999 }).issue?.code).toBe("file_too_large");
    expect(evaluateLocalMediaIntake({ ...base, uri: "data:image/png;base64,AAAA" }).issue?.code).toBe("corrupt");
    expect(evaluateLocalMediaIntake({ ...base, expectedMimeType: "image/jpeg" }).issue?.code).toBe("format_mismatch");
    const expired = evaluateExternalMediaLink({
      url: "https://example.com/pic.png?Expires=1000000000&Signature=x",
      authorized: true,
      nowMs: Date.now(),
    });
    expect(expired.issue?.code).toBe("expired");
    expect(expired.issue?.manualFallbackRequired).toBe(true);
    const unauthorized = evaluateExternalMediaLink({ url: "https://example.com/pic.png" });
    expect(unauthorized.issue?.code).toBe("authorization_required");
    const denied = evaluateExternalMediaLink({ url: "https://example.com/pic.png", permission: "denied", authorized: true });
    expect(denied.issue?.code).toBe("no_permission");
    const offline = evaluateExternalMediaLink({ url: "https://example.com/pic.png", authorized: true, online: false });
    expect(offline.issue?.code).toBe("offline");
    const signedUnauthorized = evaluateExternalMediaLink({
      url: "https://example.com/pic.png?X-Amz-Signature=abc",
    });
    expect(signedUnauthorized.issue?.code).toBe("authorization_required");
    const ok = evaluateExternalMediaLink({ url: "https://example.com/pic.png", authorized: true, assetSlot: "scene" });
    expect(ok.ok).toBe(true);
    expect(ok.candidate?.assetSlot).toBe("scene");
  });

  it.each([
    ["audio/wav", "RIFF0000WAVEfmt "],
    ["audio/mpeg", "ID3\u0004\u0000\u0000\u0000\u0000\u0000\u00060audio"],
    ["video/mp4", "\u0000\u0000\u0000\u0010ftypisom0000"],
    ["video/webm", "\u001aE\u00df\u00a3webm12345678"],
  ])("classifies local %s by header and keeps the restricted source on reimport", (mimeType, header) => {
    const input = { uri: "data:" + mimeType + ";base64," + btoa(header), mimeType,
      origin: "file" as const, sizeBytes: header.length, licenseStatus: "verified" as const };
    const candidate = evaluateLocalMediaIntake(input).candidate!;
    expect(candidate.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(evaluateLocalMediaIntake({ ...input, sizeBytes: 1, maxBytes: 10 }).issue?.code).toBe("file_too_large");
    expect(evaluateLocalMediaIntake({ ...input, uri: TINY_PNG_URI }).issue?.code).toBe("format_mismatch");
    const initial = addProjectMediaAsset(createDefaultStudioProject(), candidate);
    expect(initial.asset.kind).toBe(mimeType.split("/")[0]);
    const revoked = addProjectMediaAsset(initial.project, { ...candidate, licenseStatus: "restricted" });
    expect(revoked.project.mediaAssets).toHaveLength(1);
    expect(addProjectMediaAsset(revoked.project, candidate).asset).toMatchObject({
      id: initial.asset.id, license_status: "restricted", license_verified: false,
    });
  });

  it("dedupes project media assets by content+slot, records origin/purpose/license/metadata, and updates", () => {
    let project = createDefaultStudioProject();
    const evalRes = evaluateLocalMediaIntake({
      uri: TINY_PNG_URI,
      mimeType: "image/png",
      sizeBytes: 68,
      origin: "file",
      assetSlot: "subject",
      licenseStatus: "verified",
    });
    const first = addProjectMediaAsset(project, evalRes.candidate!);
    expect(first.added).toBe(true);
    project = first.project;
    const firstAssetId = first.asset.id;
    expect(project.mediaAssets?.length).toBe(1);
    expect(project.mediaAssets?.[0]?.slot).toBe("subject");
    expect(project.mediaAssets?.[0]?.origin).toBe("file");
    expect(project.mediaAssets?.[0]?.detected_format).toBe("png");
    expect(project.mediaAssets?.[0]?.has_metadata).toBe(false);
    const dup = addProjectMediaAsset(project, evalRes.candidate!);
    expect(dup.added).toBe(false);
    expect(dup.duplicateOf).toBe(firstAssetId);
    project = updateProjectMediaAsset(project, firstAssetId, { slot: "prop", purpose: "prop" });
    expect(project.mediaAssets?.[0]?.slot).toBe("prop");
  });

  it("extracts webpage image candidates without fetching and marks authorization required", () => {
    const html = `<html><head><meta property="og:image" content="/hero.png"><meta property="og:image:secure_url" content="https://cdn.example.com/a.jpg"></head><body><img src="b.webp"><img data-src="https://example.com/c.png"><img src="data:image/png;base64,AAAA"></body></html>`;
    const candidates = extractWebpageImageCandidates(html, "https://example.com/page");
    expect(candidates.map((c) => c.url)).toEqual([
      "https://example.com/hero.png",
      "https://cdn.example.com/a.jpg",
      "https://example.com/b.webp",
      "https://example.com/c.png",
    ]);
    expect(candidates.every((c) => c.requiresAuthorization)).toBe(true);
  });

  it("keeps every image retake input and output intact on delete, relink and portable pack import", async () => {
    const project = createDefaultStudioProject();
    const protectedIds = ["source", "base", "overlay", "mask", "output"];
    project.mediaAssets = [...protectedIds, "unused"].map((id) => ({ id, kind: "image", uri: TINY_PNG_URI }));
    project.shots[0]!.finalized = true;
    project.shots[0]!.localImageRetakes = [{
      id: "retake", createdAt: "2026-12-26T00:00:00.000Z", sourceAssetId: "source", baseImageAssetId: "base",
      overlayAssetId: "overlay", maskAssetId: "mask", outputAssetId: "output", x: 0, y: 0, opacity: 1,
      blendMode: "normal", maskChannel: "alpha", colorSpace: "srgb-encoded-8bit", processingAuthorizationConfirmed: true,
    }];
    for (const id of protectedIds) expect(removeProjectMediaAsset(project, id)).toBe(project);
    expect(removeProjectMediaAsset(project, "unused").mediaAssets).toHaveLength(5);
    const bytes = makePngWithTextChunk();
    const other = { ...project, mediaAssets: project.mediaAssets.map((asset) => ({
      ...asset, uri: "data:image/png;base64," + btoa(String.fromCharCode(...bytes)),
    })) };
    const manifest = await buildProjectMediaManifest(other);
    const { pack } = buildPortableMediaPack(other, manifest);
    const applied = applyPortableMediaPack(project, pack);
    // The sixth slot is editable, but the incoming bytes differ. A pack only restores originals.
    const unused = manifest.find(entry => entry.ownerId === "unused")!;
    expect(applied.skippedSlotIds).toHaveLength(6);
    expect(applied.appliedSlotIds).toEqual([]);
    expect(applied.slotResults).toContainEqual({ slotId: unused.id, status: "skipped", reason: "fingerprint_mismatch" });
    expect(applied.project.mediaAssets).toEqual(project.mediaAssets);
    const relinkable = structuredClone(project);
    relinkable.mediaAssets![5]!.sha256 = unused.sha256!;
    relinkable.mediaAssets![5]!.uri = "file:///missing.png";
    const recovered = applyPortableMediaPack(relinkable, pack);
    expect(recovered.skippedSlotIds).toHaveLength(5);
    expect(recovered.appliedSlotIds).toEqual([unused.id]);
    expect(recovered.project.mediaAssets?.[5]?.uri).toBe(other.mediaAssets[5]!.uri);
    expect(recovered.project.mediaAssets?.slice(0, 5)).toEqual(project.mediaAssets.slice(0, 5));
    const original = await buildProjectMediaManifest(project);
    const output = original.find((entry) => entry.ownerId === "output")!;
    const replaced = await replaceProjectMediaWithFile(project, output, {name: "new.png", mimeType: "image/png", bytes});
    expect(replaced.ok).toBe(false);
    const restored = await replaceProjectMediaWithFile(project, output, {name: "same.png", mimeType: "image/png", bytes: bytesFromBase64(TINY_PNG_BASE64)});
    expect(restored.ok).toBe(true);
    const mislabeled = await replaceProjectMediaWithFile(project, output, {
      name: "same.jpg", mimeType: "image/jpeg", bytes: bytesFromBase64(TINY_PNG_BASE64),
    });
    expect(mislabeled.ok).toBe(false);
    const samePack = buildPortableMediaPack(project, [output]).pack;
    const missing = structuredClone(project);
    const asset = missing.mediaAssets!.find((item) => item.id === "output")!;
    asset.uri = "file:///missing.png";
    expect(applyPortableMediaPack(missing, samePack).skippedSlotIds).toEqual([output.id]);
    asset.sha256 = output.sha256!;
    expect(applyPortableMediaPack(missing, samePack).project.mediaAssets?.[4]?.uri).toBe(TINY_PNG_URI);
  });

  it("skips a foreign media pack even when the project name, slot and bytes match", async () => {
    const project = createDefaultStudioProject();
    project.mediaAssets = [{ id: "shared", kind: "image", uri: TINY_PNG_URI }];
    const { pack } = buildPortableMediaPack(project, await buildProjectMediaManifest(project));
    const other = { ...project, id: "independent-project" };
    const result = applyPortableMediaPack(other, pack);
    expect(pack.entries.length).toBeGreaterThan(0);
    expect(result.reason).toBe("project_mismatch");
    expect(result.appliedSlotIds).toEqual([]);
    expect(result.skippedSlotIds).toEqual(pack.entries.map((entry) => entry.slotId));
    expect(result.project).toBe(other);
  });

  it("never transfers a verified slot or a declared digest to different bytes in a same-id draft", async () => {
    const project = createDefaultStudioProject();
    const media = { id: "shared", kind: "image" as const, uri: TINY_PNG_URI };
    project.mediaAssets = [{ ...media, license_status: "restricted" }];
    const manifest = await buildProjectMediaManifest(project);
    const { pack } = buildPortableMediaPack(project, manifest);
    const entry = pack.entries.find((item) => item.slotId.startsWith("project_media_asset:"))!;
    const restore = { ...pack, entries: [entry] };
    const otherUri = "data:image/png;base64," + btoa(String.fromCharCode(...makePngWithTextChunk()));
    for (const target of [
      { ...media, uri: otherUri, license_status: "verified" as const },
      { ...media, uri: otherUri, sha256: entry.sha256!, license_verified: true },
      { ...media, uri: "file:///missing.png", license_verified: true },
      { ...media, uri: "file:///missing.png", sha256: "0".repeat(64) },
    ]) {
      const draft = { ...project, mediaAssets: [target] };
      const result = applyPortableMediaPack(draft, restore);
      expect(result.skippedSlotIds).toEqual([entry.slotId]);
      expect(result.project).toBe(draft);
    }
    const missing = { ...media, uri: "file:///missing.png", sha256: entry.sha256!, license_verified: true };
    const recovered = applyPortableMediaPack({ ...project, mediaAssets: [missing] }, restore);
    expect(recovered.appliedSlotIds).toEqual([entry.slotId]);
    expect(recovered.project.mediaAssets?.[0]).toEqual({ ...missing, uri: TINY_PNG_URI });
  });

  it("builds/parses/applies portable media pack and rejects sha mismatch", async () => {
    let project = createDefaultStudioProject();
    const character = project.characters[0]!;
    project = {
      ...project,
      characters: [
        {
          ...character,
          refs: [{ id: "ref-1", kind: "image", uri: TINY_PNG_URI, role: "other" }],
        },
      ],
    };
    const manifest = await buildProjectMediaManifest(project);
    const built = buildPortableMediaPack(project, manifest);
    const parsed = parsePortableMediaPack(built.pack);
    expect(parsed.ok).toBe(true);
    const entry = built.pack.entries.find(item => item.dataUrl === TINY_PNG_URI)!;
    expect(entry.sha256).toBeTruthy();
    if (parsed.ok) {
      const receiving = structuredClone(project);
      receiving.characters[0]!.refs![0]!.uri = "file:///missing.png";
      receiving.mediaManifest = manifest;
      const restored = applyPortableMediaPack(receiving, parsed.pack);
      expect(restored.appliedSlotIds).toContain(entry.slotId);
      expect(restored.project.characters[0]!.refs![0]!.uri).toBe(TINY_PNG_URI);
    }
    const fakePack = {
      kind: "zsx-portable-media-pack",
      schemaVersion: "1.0.0",
      projectId: project.id,
      generatedAt: new Date().toISOString(),
      entries: [
        {
          slotId: "characters[0].refs[0]",
          relativeRef: "media/image/ref-1.png",
          mediaKind: "image",
          purpose: "subject",
          sha256: "deadbeef",
          sizeBytes: 68,
          dataUrl: TINY_PNG_URI,
        },
      ],
    };
    const parsedBad = parsePortableMediaPack(fakePack);
    expect(parsedBad.ok).toBe(false);
    const parsedOk = parsePortableMediaPack({
      ...fakePack,
      entries: [{ ...fakePack.entries[0], sha256: undefined }],
    });
    expect(parsedOk.ok).toBe(true);
    if (parsedOk.ok) {
      const applied = applyPortableMediaPack(
        { ...project, characters: [{ ...character, refs: [{ id: "ref-1", kind: "image", uri: "https://example.com/x.png" }] }] },
        parsedOk.pack,
      );
      expect(applied.appliedSlotIds).toEqual([]);
      expect(applied.skippedSlotIds).toEqual([fakePack.entries[0]!.slotId]);
    }
  });
});

describe("B2/T14 region reverse inference and structured changes", () => {
  it("builds fixture region analysis separating evidence, inference and goals, for image and video timecode", () => {
    const analysis = buildFixtureRegionAnalysis({
      uri: TINY_PNG_URI,
      metadata: detectImageMetadataFromUri(TINY_PNG_URI),
      timecodeSec: 2.5,
      userGoal: "强调红灯笼暖光",
      language: "zh",
    });
    expect(analysis.imageKind).toBe("video");
    expect(analysis.hasMetadata).toBe(false);
    expect(analysis.evidence.some((e) => e.includes("detected_format=png"))).toBe(true);
    expect(analysis.evidence.some((e) => e.includes("timecode_sec=2.5"))).toBe(true);
    expect(analysis.regions[0]?.evidence).not.toEqual(analysis.regions[0]?.inference);
    expect(analysis.regions[0]?.goal).toEqual(["强调红灯笼暖光"]);
    const noMeta = buildFixtureRegionAnalysis({ uri: "https://example.com/a.jpg", language: "en" });
    expect(noMeta.evidence.some((e) => e.includes("no embedded metadata"))).toBe(true);
  });

  it("validates region JSON boxes and structured change parsing", () => {
    const bad = parseRegionAnalysisJson(JSON.stringify({ regions: [{ id: "r", box: { x: -1, y: 0, width: 0.5, height: 0.5 } }] }));
    expect(bad.ok).toBe(false);
    const good = parseRegionAnalysisJson(
      JSON.stringify({
        regions: [{ id: "r1", label: "Center", box: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 }, evidence: ["e"], inference: ["i"], goal: ["g"] }],
      }),
      { source: "llm", timecodeSec: 3 },
    );
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.analysis.regions[0]?.timecodeSec).toBe(3);
      expect(good.analysis.source).toBe("llm");
    }
    const changes = parseStructuredChangesJson(
      JSON.stringify({ changes: [{ field: "subject.detail", before: "猫", after: "橘猫", evidence: "e", inference: "i", goal: "g" }] }),
    );
    expect(changes.ok).toBe(true);
    expect(changes.changes[0]?.status).toBe("pending");
    expect(changes.changes[0]?.kind).toBe("replace");
  });

  it("applies only accepted changes, supports reject/lock/undo, and preserves baseline", () => {
    const baseline = "一只橘猫走在雪夜古镇";
    const analysis = buildFixtureRegionAnalysis({ uri: TINY_PNG_URI, language: "zh" });
    const changes = buildFixtureStructuredChanges(baseline, analysis);
    expect(changes.length).toBeGreaterThanOrEqual(2);
    const pendingApply = applyStructuredChangesToBaseline(baseline, changes);
    expect(pendingApply.prompt).toBe(baseline);
    let next = updateStructuredChangeStatus(changes, "fixture-change-1", "accepted");
    next = updateStructuredChangeStatus(next, "fixture-change-2", "rejected");
    const applied = applyStructuredChangesToBaseline(baseline, next);
    expect(applied.prompt).toContain("神态自然");
    expect(applied.prompt).not.toContain("柔和侧逆光");
    expect(applied.appliedChangeIds).toEqual(["fixture-change-1"]);
    next = updateStructuredChangeStatus(next, "fixture-change-2", "locked");
    expect(applyStructuredChangesToBaseline(baseline, next).prompt).toBe(applied.prompt);
    next = undoStructuredChange(next, "fixture-change-1");
    expect(applyStructuredChangesToBaseline(baseline, next).prompt).toBe(baseline);
  });
});

describe("B3/T15 semantic layers and workflow imports", () => {
  it("orders/groups/hides/locks semantic layers and compiles visible prompts in order", () => {
    const project = createDefaultStudioProject();
    let shot = project.shots[0]!;
    shot = addSemanticLayer(shot, { id: "layer-1", name: "Subject", group: "A", layerKind: "subject", promptZh: "主体提示", promptEn: "subject prompt" });
    shot = addSemanticLayer(shot, { id: "layer-2", name: "Background", group: "A", layerKind: "background", promptZh: "背景提示", promptEn: "background prompt" });
    shot = addSemanticLayer(shot, { id: "layer-3", name: "Prop", group: "B", layerKind: "prop", promptZh: "道具提示", promptEn: "prop prompt" });
    expect(visibleSemanticLayerPrompts(shot, "zh")).toEqual(["主体提示", "背景提示", "道具提示"]);
    expect(groupSemanticLayers(shot).map((g) => g.group)).toEqual(["A", "B"]);
    shot = toggleSemanticLayerLocked(shot, "layer-2");
    shot = moveSemanticLayer(shot, "layer-3", -1);
    // layer-2 is locked so layer-3 moves past it to index 0
    expect(visibleSemanticLayerPrompts(shot, "zh")).toEqual(["道具提示", "主体提示", "背景提示"]);
    shot = toggleSemanticLayerHidden(shot, "layer-2");
    expect(visibleSemanticLayerPrompts(shot, "zh")).toEqual(["道具提示", "主体提示"]);
    const nextProject: Project = {
      ...project,
      shots: project.shots.map((s, i) => (i === 0 ? shot : s)),
    };
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const built = buildShotCompileInput(nextProject, shot, registry, { language: "zh" });
    expect(built.compileInput.canonicalOverrides?.freeText?.zh).toContain("道具提示");
    expect(built.compileInput.canonicalOverrides?.freeText?.zh).toContain("主体提示");
    expect(built.compileInput.canonicalOverrides?.freeText?.zh).not.toContain("背景提示");
    expect(built.compileInput.canonicalOverrides?.freeText?.zh?.indexOf("道具提示")).toBeLessThan(
      built.compileInput.canonicalOverrides?.freeText?.zh?.indexOf("主体提示") ?? 0,
    );
  });

  it("emits SEMANTIC_LAYER_REFERENCE_UNBOUND warning and still blocks D4 leak in layer prompts", () => {
    const project = createDefaultStudioProject();
    let shot = project.shots[0]!;
    shot = addSemanticLayer(shot, {
      id: "layer-1",
      name: "Ref",
      layerKind: "subject",
      promptZh: "橘猫，16:9，1080p",
    });
    shot = {
      ...shot,
      semanticLayers: (shot.semanticLayers ?? []).map((l) => (l.id === "layer-1" ? { ...l, referenceUri: TINY_PNG_URI } : l)),
    };
    const nextProject: Project = { ...project, shots: project.shots.map((s, i) => (i === 0 ? shot : s)) };
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const compiled = compileProjectSequence(nextProject, registry, { language: "zh" });
    expect(compiled.shots[0]?.compileResult.blocked.some((b) => b.ruleId === "D4_SPEC_IN_FREETEXT_FORBIDDEN")).toBe(true);
    const built = buildShotCompileInput(nextProject, shot, registry, { language: "zh" });
    expect(built.semanticLayerWarnings).toContain("layer-1");
  });

  it("diagnoses ComfyUI workflow, canvas, API request, control pack, media, native project, plain text and missing nodes without executing", () => {
    const workflow = JSON.stringify({
      id: "zsx-comfyui-t2v",
      version: "0.2.0-alpha",
      description: "ZhongShengXiang workflow",
      nodes: [
        { id: 1, type: "ZSXElementSelector", inputs: { dimension: "D1" } },
        { id: 2, type: "ZSXPromptCompiler", inputs: {} },
        { id: 3, type: "ZSXControlPackLoader", inputs: {} },
      ],
    });
    const diag = diagnoseWorkflowImport(workflow, { fileName: "t2v.json" });
    expect(diag.artifactKind).toBe("comfyui_workflow");
    expect(diag.format).toBe("comfyui");
    expect(diag.formatVersion).toBe("0.2.0-alpha");
    expect(diag.nodeVersions.ZSXElementSelector).toBe("0.2.0-alpha");
    expect(diag.compatibility).toBe("compatible");
    const missing = diagnoseWorkflowImport(
      JSON.stringify({
        id: "wf-missing",
        version: "0.3.40",
        description: "x",
        nodes: [
          { id: 1, type: "ZSXElementSelector", inputs: {} },
          { id: 2, type: "ZSXPromptCompiler", inputs: {} },
          { id: 3, type: "MissingNodeXYZ", inputs: {} },
        ],
      }),
    );
    expect(missing.compatibility).toBe("incompatible");
    expect(missing.missingNodeTypes).toEqual(["MissingNodeXYZ"]);
    expect(missing.warnings.some((w) => w.includes("Missing node types"))).toBe(true);
    expect(detectArtifactKind(JSON.stringify({ nodes: [], edges: [], version: "1" }))).toBe("canvas");
    expect(detectArtifactKind(JSON.stringify({ prompt: "p", input_mode: "t2v", params: {} }))).toBe("api_request");
    expect(detectArtifactKind(JSON.stringify({ schemaVersion: "1.0.0", projectId: "p", shots: [{ assets: {} }] }))).toBe("comfyui_control_pack");
    expect(detectArtifactKind(JSON.stringify({ kind: "zsx-portable-media-pack", entries: [] }))).toBe("media");
    const project = createDefaultStudioProject();
    expect(detectArtifactKind(JSON.stringify(project))).toBe("native_project");
    expect(detectArtifactKind("just a prompt")).toBe("plain_text");
    expect(diagnoseWorkflowImport("just a prompt").compatibility).toBe("partial");
  });

  it("imports parse-only with dedupe, approves contract replay explicitly, backfills result with loss note and links candidate", () => {
    const workflow = JSON.stringify({
      id: "zsx-comfyui-t2v",
      version: "0.2.0-alpha",
      description: "ZhongShengXiang workflow",
      nodes: [
        { id: 1, type: "ZSXElementSelector", inputs: { dimension: "D1" } },
        { id: 2, type: "ZSXPromptCompiler", inputs: {} },
        { id: 3, type: "ZSXControlPackLoader", inputs: {} },
      ],
    });
    let project = createDefaultStudioProject();
    const first = importWorkflowIntoProject(project, workflow, { fileName: "t2v.json", importedAt: "2026-12-25T00:00:00.000Z" });
    expect(first.duplicate).toBe(false);
    expect(first.record.executionPolicy).toBe("parse_only");
    expect(first.record.artifactKind).toBe("comfyui_workflow");
    project = first.project;
    const second = importWorkflowIntoProject(project, workflow, { fileName: "t2v.json" });
    expect(second.duplicate).toBe(true);
    expect(second.record.id).toBe(first.record.id);
    const approved = approveWorkflowReplay(project, first.record.id, "2026-12-25T01:00:00.000Z");
    expect(approved.ok).toBe(true);
    expect(approved.project.workflowImports?.[0]?.executionPolicy).toBe("approved_contract_replay");
    expect(approved.project.workflowImports?.[0]?.replayApprovedAt).toBe("2026-12-25T01:00:00.000Z");
    const frozen = freezeWorkflowRequest(approved.project, {
      project: approved.project, shot: project.shots[0]!, prompt: "红围巾橘猫穿过雪巷",
      inputMode: "t2v", targetModel: "kling", routedModel: "kling", createdAt: "2026-12-24T11:00:00Z",
    });
    const backfilled = backfillWorkflowResult(frozen.project, {
      recordId: frozen.record.id,
      workflowImportId: first.record.id,
      shotId: project.shots[0]!.id,
      mediaUri: TINY_PNG_URI,
      lossNote: "seed/params unknown",
      now: "2026-12-25T02:00:00.000Z",
    });
    expect(backfilled.ok).toBe(true);
    const record = backfilled.project.workflowImports?.find((r) => r.id === first.record.id);
    expect(record?.resultBackfilledAt).toBe("2026-12-25T02:00:00.000Z");
    expect(record?.candidateId).toBe(backfilled.candidateId);
    expect(record?.generationRecordId).toBe(backfilled.recordId);
    expect(record?.lossNotes).toContain("seed/params unknown");
    const genRecord = backfilled.project.generationRecords?.find((r) => r.id === backfilled.recordId);
    const candidate = genRecord?.batches.flatMap((b) => b.candidates).find((c) => c.id === backfilled.candidateId);
    expect(candidate?.workflowImportId).toBe(first.record.id);
    expect(candidate?.source).toBe("import");
    // Incompatible workflow cannot be approved.
    const badProject = importWorkflowIntoProject(
      createDefaultStudioProject(),
      JSON.stringify({ id: "x", version: "1", description: "d", nodes: [{ id: 1, type: "A", inputs: {} }, { id: 2, type: "B", inputs: {} }, { id: 3, type: "MissingNodeXYZ", inputs: {} }] }),
    );
    const badApprove = approveWorkflowReplay(badProject.project, badProject.record.id);
    expect(badApprove.ok).toBe(false);
  });
});
