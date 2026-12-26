// @vitest-environment jsdom
import { validateLexiconIntegrity } from "@zsx/lexicon";
import { ProjectSchema, type Project } from "@zsx/spec";
import { TooltipProvider } from "@zsx/ui";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "./components/SettingsView.js";
import {
  STARTER_LEXICON_BUNDLE,
  buildLexiconMetadata,
  loadWebLexicon,
  mergeLocalWithStarterBundle,
  validateAndParseLexiconBundle,
} from "./data/starter-lexicon.js";
import {
  auditProjectMediaForHandoff,
  buildProjectMediaManifest,
  contentSha256OfDataUrl,
  prepareProjectArchive,
  reconcileProjectMediaManifest,
  relinkProjectMediaWithFile,
  replaceProjectMediaWithFile,
  validateRelinkMediaFile,
} from "./utils/media-manifest.js";
import {
  computeProjectLexiconUsage,
  lexiconDigest,
} from "./utils/lexicon-info.js";
import { DEFAULT_USER_SETTINGS } from "./utils/user-settings.js";

const SAMPLE_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(SAMPLE_PNG_BYTES).toString("base64")}`;
const SAMPLE_PNG_SHA256 = "02a3e298f1533f62558c58e4c70edcab9af5a50d62d925fd5390942020fb0fb8";

function makeProject(overrides: Partial<Project> = {}): Project {
  return ProjectSchema.parse({
    id: "proj-a2-media",
    name: { zh: "A2 媒体边界", en: "A2 Media Boundary" },
    version: "0.1.0",
    characters: [
      {
        id: "char-1",
        name: { zh: "主角", en: "Lead" },
        elements: [],
        refs: [
          { id: "front-ok", kind: "image", uri: SAMPLE_PNG_DATA_URL, role: "front", purpose: "face_front", version: "v1" },
          { id: "side-blob", kind: "image", uri: "blob:https://app.local/expired-side" },
          { id: "voice-file", kind: "audio", uri: "file:///Users/alice/voice.wav" },
          { id: "url-ref", kind: "image", uri: "https://cdn.example.com/ref.png" },
        ],
      },
    ],
    scenes: [{ id: "scene-1", name: { zh: "客厅", en: "Living Room" }, elements: [] }],
    shots: [
      {
        id: "shot-1",
        name: { zh: "镜 1", en: "Shot 1" },
        elements: [],
        specs: { input_mode: "i2v", aspect_ratio: "9:16" },
        durationSec: 5,
        keyframes: [{ timeSec: 0, imageUri: SAMPLE_PNG_DATA_URL }],
        stageBlocking: [
          {
            actorId: "actor-1",
            position: [0, 0, 0],
            rotationYDeg: 0,
            vrmUrl: "blob:old-vrm",
          },
        ],
      },
    ],
    canvasBindings: { assets: [{ id: "canvas-1", kind: "image", label: "占位", imageUri: "zsx://canvas-asset/old" }], edges: [] },
    timeline: { clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5 }] },
    ...overrides,
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("A2 production lexicon metadata and static packaging", () => {
  it("builds starter metadata with source/version/digest/counts and model profile versions", () => {
    const meta = buildLexiconMetadata(STARTER_LEXICON_BUNDLE, "starter");
    expect(meta.source).toBe("starter");
    expect(meta.version).toBe("0.1.0");
    expect(meta.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(meta.digest).toBe(lexiconDigest(STARTER_LEXICON_BUNDLE));
    expect(
      lexiconDigest({
        models: STARTER_LEXICON_BUNDLE.models,
        recipes: STARTER_LEXICON_BUNDLE.recipes,
        specs: STARTER_LEXICON_BUNDLE.specs,
        elements: STARTER_LEXICON_BUNDLE.elements,
      }),
    ).toBe(meta.digest);
    expect(meta.elementsCount).toBe(STARTER_LEXICON_BUNDLE.elements.length);
    expect(meta.specsCount).toBe(STARTER_LEXICON_BUNDLE.specs.length);
    expect(meta.recipesCount).toBe(STARTER_LEXICON_BUNDLE.recipes.length);
    expect(meta.modelsCount).toBe(STARTER_LEXICON_BUNDLE.models.length);
    expect(meta.modelProfileVersions.kling).toBe("4.0");
    expect(meta.missingElementIds).toEqual([]);
    expect(meta.missingModelIds).toEqual([]);
  });

  it("distinguishes starter/local/imported/custom sources and reports missing elements/models", () => {
    const localBundle = {
      ...STARTER_LEXICON_BUNDLE,
      elements: STARTER_LEXICON_BUNDLE.elements.filter((el) => el.id !== "D1.ROLE.ANIMAL.cat_orange"),
      models: STARTER_LEXICON_BUNDLE.models.filter((m) => m.id !== "kling"),
    };
    const localMeta = buildLexiconMetadata(localBundle, "local");
    expect(localMeta.source).toBe("local");
    expect(localMeta.missingElementIds).toContain("D1.ROLE.ANIMAL.cat_orange");
    expect(localMeta.missingModelIds).toContain("kling");
    expect(localMeta.modelProfileVersions.kling).toBeUndefined();

    const imported = buildLexiconMetadata(localBundle, "imported");
    expect(imported.source).toBe("imported");
    const custom = buildLexiconMetadata(localBundle, "custom");
    expect(custom.source).toBe("custom");
  });

  it("merges local bundle with starter elements and records missing starter IDs", () => {
    const localOnly = {
      elements: STARTER_LEXICON_BUNDLE.elements.filter((el) => el.id === "D3.MOVE.DOLLY.push_in"),
      specs: STARTER_LEXICON_BUNDLE.specs,
      recipes: [],
      models: STARTER_LEXICON_BUNDLE.models,
    };
    const merged = mergeLocalWithStarterBundle(localOnly);
    const integrity = validateLexiconIntegrity(merged);
    expect(integrity.valid).toBe(true);
    expect(merged.elements.some((el) => el.id === "D1.ROLE.ANIMAL.cat_orange")).toBe(true);
    const meta = buildLexiconMetadata(merged, "local", { starterFallbackAdded: true });
    expect(meta.source).toBe("local");
    expect(meta.missingElementIds).toEqual([]);
    expect(meta.missingModelIds).toEqual([]);
  });

  it("fetches same-origin static lexicon first and falls back to starter when unavailable", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(STARTER_LEXICON_BUNDLE), { status: 200 }));
    const loadedLocal = await loadWebLexicon();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/__zsx_local_lexicon.json");
    expect(loadedLocal.source).toBe("local");
    expect(loadedLocal.metadata.source).toBe("local");
    expect(loadedLocal.metadata.digest).toBe(lexiconDigest(STARTER_LEXICON_BUNDLE));

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const fallback = await loadWebLexicon();
    expect(fallback.source).toBe("starter");
    expect(fallback.bundle).toEqual(STARTER_LEXICON_BUNDLE);
    expect(fallback.metadata.source).toBe("starter");
  });

  it("validates imported lexicon bundles and rejects invalid integrity", () => {
    const ok = validateAndParseLexiconBundle(STARTER_LEXICON_BUNDLE);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.bundle.elements.length).toBe(STARTER_LEXICON_BUNDLE.elements.length);
    }
    const bad = validateAndParseLexiconBundle({ elements: [{ id: "BAD" }] });
    expect(bad.ok).toBe(false);
  });
});

describe("A2 media manifest, portability, and validated relink", () => {
  it("builds a manifest for image/video/audio/vrm slots with source, purpose, version, sha256, license, missing reason", async () => {
    const project = makeProject();
    const manifest = await buildProjectMediaManifest(project, {
      media: [
        {
          uri: SAMPLE_PNG_DATA_URL,
          mimeType: "image/png",
          sha256: SAMPLE_PNG_SHA256,
          sizeBytes: SAMPLE_PNG_BYTES.byteLength,
          licenseStatus: "verified",
        },
      ],
    });
    expect(manifest).toHaveLength(7);
    const front = manifest.find((entry) => entry.ownerId === "char-1:front-ok");
    expect(front).toMatchObject({
      ownerKind: "character_ref",
      mediaKind: "image",
      source: "embedded",
      purpose: "face_front",
      version: "v1",
      sha256: SAMPLE_PNG_SHA256,
      sizeBytes: SAMPLE_PNG_BYTES.byteLength,
      mimeType: "image/png",
      licenseStatus: "verified",
      relinkStatus: "portable",
    });
    const side = manifest.find((entry) => entry.ownerId === "char-1:side-blob");
    expect(side?.relinkStatus).toBe("needs_relink");
    expect(side?.missingReason).toContain("blob");
    const voice = manifest.find((entry) => entry.ownerId === "char-1:voice-file");
    expect(voice?.mediaKind).toBe("audio");
    expect(voice?.relinkStatus).toBe("needs_relink");
    expect(voice?.missingReason).toContain("local path");
    const urlRef = manifest.find((entry) => entry.ownerId === "char-1:url-ref");
    expect(urlRef?.source).toBe("url");
    const vrm = manifest.find((entry) => entry.ownerKind === "actor_vrm" && entry.field === "vrmUrl");
    expect(vrm?.mediaKind).toBe("vrm");
    expect(vrm?.relinkStatus).toBe("needs_relink");
    const canvas = manifest.find((entry) => entry.ownerKind === "canvas_asset");
    expect(canvas?.relinkStatus).toBe("needs_relink");
    expect(canvas?.missingReason).toContain("placeholder");
    const keyframe = manifest.find((entry) => entry.ownerKind === "shot_keyframe");
    expect(keyframe?.relinkStatus).toBe("portable");
  });

  it("treats expired signed URLs as non-portable and never as portable assets", async () => {
    const project = makeProject({
      characters: [
        {
          id: "char-expired",
          name: { zh: "过期", en: "Expired" },
          elements: [],
          refs: [
            {
              id: "signed",
              kind: "image",
              uri: "https://cdn.example.com/ref.png?X-Amz-Expires=60&X-Amz-Date=20260101T000000Z&X-Amz-Signature=abc",
            },
          ],
        },
      ],
      scenes: [],
      shots: [],
      canvasBindings: { assets: [], edges: [] },
    });
    const manifest = await buildProjectMediaManifest(project);
    const entry = manifest.find((item) => item.ownerId === "char-expired:signed");
    expect(entry?.relinkStatus).toBe("needs_relink");
    expect(entry?.missingReason).toMatch(/expired|signed|URL/i);
  });

  it("rejects invalid relink files and never overwrites confirmed references", async () => {
    const project = makeProject();
    const manifest = await buildProjectMediaManifest(project);
    const issueEntry = manifest.find((entry) => entry.ownerId === "char-1:side-blob");
    expect(issueEntry).toBeTruthy();
    if (!issueEntry) return;

    const wrongFile = await validateRelinkMediaFile(issueEntry, {
      name: "voice.wav",
      mimeType: "audio/wav",
      bytes: new Uint8Array([1, 2, 3, 4]),
    });
    expect(wrongFile.ok).toBe(false);
    expect(wrongFile.reason).toMatch(/kind|mime|image/i);

    const badMagic = await validateRelinkMediaFile(issueEntry, {
      name: "fake.png",
      mimeType: "image/png",
      bytes: new Uint8Array([0x00, 0x01, 0x02, 0x03]),
    });
    expect(badMagic.ok).toBe(false);

    const goodFile = await validateRelinkMediaFile(issueEntry, {
      name: "side.png",
      mimeType: "image/png",
      bytes: SAMPLE_PNG_BYTES,
    });
    expect(goodFile.ok).toBe(true);
    if (!goodFile.ok) return;
    expect(goodFile.mimeType).toBe("image/png");
    expect(goodFile.sizeBytes).toBe(SAMPLE_PNG_BYTES.byteLength);
    expect(goodFile.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(goodFile.dataUrl).toMatch(/^data:image\/png;base64,/);

    const relinked = await relinkProjectMediaWithFile(project, issueEntry, {
      name: "side.png",
      mimeType: "image/png",
      bytes: SAMPLE_PNG_BYTES,
    });
    expect(relinked.ok).toBe(true);
    if (!relinked.ok) return;
    const nextRef = relinked.project.characters[0]?.refs.find((ref) => ref.id === "side-blob");
    expect(nextRef?.uri).toBe(goodFile.dataUrl);
    expect(nextRef?.sha256).toBe(goodFile.sha256);
    expect(nextRef?.license_verified).toBeUndefined();
    expect(relinked.project.characters[0]?.refs.find((ref) => ref.id === "front-ok")?.uri).toBe(SAMPLE_PNG_DATA_URL);

    const badRelink = await relinkProjectMediaWithFile(project, issueEntry, {
      name: "wrong.wav",
      mimeType: "audio/wav",
      bytes: new Uint8Array([1, 2, 3]),
    });
    expect(badRelink.ok).toBe(false);
    expect(badRelink.project).toBeUndefined();
  });

  it("reconciles an existing manifest without marking confirmed references as missing", async () => {
    const project = makeProject();
    const manifest = await buildProjectMediaManifest(project);
    const reconciled = reconcileProjectMediaManifest(project, manifest);
    expect(reconciled.entries).toHaveLength(manifest.length);
    expect(reconciled.needsRelinkCount).toBeGreaterThan(0);
    expect(reconciled.portableCount).toBeGreaterThan(0);
    const refreshed = await buildProjectMediaManifest({ ...project, mediaManifest: manifest });
    expect(refreshed.find((entry) => entry.ownerId === "char-1:front-ok")?.sha256).toBe(SAMPLE_PNG_SHA256);
  });
});

describe("A2 SettingsView lexicon metadata display", () => {
  it("shows source, version, counts, digest, missing status, and model profile versions", () => {
    const metadata = buildLexiconMetadata(STARTER_LEXICON_BUNDLE, "local");
    render(
      <TooltipProvider>
        <SettingsView
          locale="zh-CN"
          onLocaleChange={vi.fn()}
          userSettings={DEFAULT_USER_SETTINGS}
          onUserSettingsChange={vi.fn()}
          bundle={STARTER_LEXICON_BUNDLE}
          lexiconSource="local"
          lexiconMetadata={metadata}
          importNotice={null}
          onDismissImportNotice={vi.fn()}
          onTriggerImportFile={vi.fn()}
        />
      </TooltipProvider>,
    );
    expect(screen.getByTestId("settings-lexicon-meta")).toBeTruthy();
    expect(screen.getByTestId("settings-lexicon-digest").textContent).toContain(metadata.digest.slice(0, 12));
    expect(screen.getByTestId("settings-lexicon-counts").textContent).toContain(String(metadata.elementsCount));
    expect(screen.getByTestId("settings-lexicon-missing").textContent).toContain("0");
    expect(screen.getByTestId("settings-model-profile-versions").textContent).toContain("kling");
    expect(screen.getByTestId("settings-model-profile-versions").textContent).toContain("4.0");
  });

  it("shows missing element and model warnings when metadata reports gaps", () => {
    const partial = {
      ...STARTER_LEXICON_BUNDLE,
      elements: STARTER_LEXICON_BUNDLE.elements.filter((el) => el.id !== "D1.ROLE.ANIMAL.cat_orange"),
      models: STARTER_LEXICON_BUNDLE.models.filter((m) => m.id !== "kling"),
    };
    const metadata = buildLexiconMetadata(partial, "local");
    render(
      <TooltipProvider>
        <SettingsView
          locale="en-US"
          onLocaleChange={vi.fn()}
          userSettings={DEFAULT_USER_SETTINGS}
          onUserSettingsChange={vi.fn()}
          bundle={partial}
          lexiconSource="local"
          lexiconMetadata={metadata}
          importNotice={null}
          onDismissImportNotice={vi.fn()}
          onTriggerImportFile={vi.fn()}
        />
      </TooltipProvider>,
    );
    expect(screen.getByTestId("settings-lexicon-missing").textContent).toContain("2");
    expect(screen.getByTestId("settings-lexicon-missing").textContent).toContain("D1.ROLE.ANIMAL.cat_orange");
    expect(screen.getByTestId("settings-model-profile-versions").textContent).toContain("kling");
    expect(screen.getByTestId("settings-model-profile-versions").textContent).toContain("missing");
  });

  it("R11: computes missing references from real project dependencies (not starter completeness)", () => {
    const project = makeProject({
      shots: [
        {
          id: "shot-missing",
          elements: ["D1.ROLE.HUMAN.JOB_BIZ.engineer", "D1.ROLE.HUMAN.AGE.young_adult"],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: { clips: [{ shotId: "shot-missing", startSec: 0, durationSec: 5 }] },
    });
    const usage = computeProjectLexiconUsage(project, STARTER_LEXICON_BUNDLE);
    expect(usage.missingElementIds).toContain("D1.ROLE.HUMAN.JOB_BIZ.engineer");
    expect(usage.missingCount).toBeGreaterThan(0);
    expect(usage.complete).toBe(false);
    expect(usage.affectedOwners.some((o) => o.ownerId === "shot-missing")).toBe(true);
  });

  it("R12: uses byte SHA-256 for data URL content and keeps unknown content unknown", async () => {
    expect(contentSha256OfDataUrl(SAMPLE_PNG_DATA_URL)).toBe(SAMPLE_PNG_SHA256);
    expect(contentSha256OfDataUrl("file:///missing.png")).toBeUndefined();
    const project = makeProject({
      shots: [
        {
          id: "shot-1",
          elements: [],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [{ timeSec: 0, imageUri: SAMPLE_PNG_DATA_URL }],
        },
      ],
      timeline: { clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5 }] },
    });
    const manifest = await buildProjectMediaManifest(project);
    const entry = manifest.find((e) => e.sha256 !== undefined);
    expect(entry?.sha256).toBe(SAMPLE_PNG_SHA256);
  });

  it("R14: manifest omits embedded data URIs so archive size stays within 25 MiB and no duplicate content is stored", async () => {
    const project = makeProject({
      shots: [
        {
          id: "shot-1",
          elements: [],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [{ timeSec: 0, imageUri: SAMPLE_PNG_DATA_URL }],
        },
      ],
      timeline: { clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5 }] },
    });
    const manifest = await buildProjectMediaManifest(project);
    const embedded = manifest.find((e) => e.source === "embedded");
    expect(embedded).toBeDefined();
    expect(embedded?.uri).toBeUndefined();
    expect(embedded?.sha256).toBe(SAMPLE_PNG_SHA256);
    const prepared = await prepareProjectArchive(project, { mode: "backup" });
    expect(prepared.budget.manifestDuplicatesEmbeddedContent).toBe(false);
    expect(prepared.budget.withinLimit).toBe(true);
    expect(JSON.stringify(prepared.manifest)).not.toContain("data:image/png;base64,");

    // Large embedded payload: the manifest must stay far smaller than the embedded media and the
    // archive must still serialize within the 25 MiB limit (no duplicate embedded content).
    const bigBytes = new Uint8Array(2 * 1024 * 1024);
    bigBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const bigDataUrl = `data:image/png;base64,${Buffer.from(bigBytes).toString("base64")}`;
    const bigProject = makeProject({
      shots: [
        {
          id: "shot-1",
          elements: [],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [{ timeSec: 0, imageUri: bigDataUrl }],
        },
      ],
      timeline: { clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5 }] },
    });
    const bigPrepared = await prepareProjectArchive(bigProject, { mode: "backup" });
    expect(bigPrepared.budget.manifestDuplicatesEmbeddedContent).toBe(false);
    expect(bigPrepared.budget.withinLimit).toBe(true);
    expect(bigPrepared.budget.manifestBytes).toBeLessThan(bigPrepared.budget.embeddedMediaBytes / 100);
  });

  it("R12: share copy strips local paths and sensitive signatures while backup keeps local paths for relink", async () => {
    const secret = "DEMO_NOT_A_CREDENTIAL";
    const project = makeProject({
      characters: [
        {
          id: "char-1",
          name: { zh: "主角", en: "Lead" },
          elements: [],
          refs: [
            { id: "ref-local", kind: "image", uri: "file:///Users/test/ref.png" },
            { id: "ref-signed", kind: "image", uri: `https://example.invalid/a.png?expires=1&signature=${secret}` },
          ],
        },
      ],
    });
    const audit = auditProjectMediaForHandoff(project);
    expect(audit.hasSensitiveSignatures).toBe(true);
    expect(audit.productionReady).toBe(false);
    const share = await prepareProjectArchive(project, { mode: "share" });
    expect(share.sanitized).toBe(true);
    const shareJson = JSON.stringify(share.project);
    expect(shareJson).not.toContain(secret);
    expect(shareJson).not.toContain("file:///Users/test/ref.png");
    expect(share.project.characters[0]!.refs[0]!.uri).not.toMatch(/^file:/);
    const backup = await prepareProjectArchive(project, { mode: "backup" });
    expect(JSON.stringify(backup.project)).not.toContain(secret);
    // Backup keeps the local path so the user can still relink on this machine.
    expect(backup.project.characters[0]!.refs[0]!.uri).toBe("file:///Users/test/ref.png");
  });

  it("R04: explicit replacement creates a new reference version and resets authorization instead of inheriting verified", async () => {
    const project = makeProject({
      characters: [
        {
          id: "char-1",
          name: { zh: "主角", en: "Lead" },
          elements: [],
          refs: [
            {
              id: "ref-old",
              kind: "image",
              uri: "file:///Users/test/old.png",
              sha256: "f".repeat(64),
              version: "v1",
              license_status: "verified",
            },
          ],
        },
      ],
    });
    const manifest = await buildProjectMediaManifest(project);
    const entry = manifest.find((e) => e.ownerKind === "character_ref")!;
    const result = await replaceProjectMediaWithFile(project, entry, {
      name: "new.png",
      mimeType: "image/png",
      bytes: SAMPLE_PNG_BYTES,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ref = result.project.characters[0]!.refs[0]!;
    expect(ref.sha256).toBe(SAMPLE_PNG_SHA256);
    expect(ref.license_status).toBe("unknown");
    expect(ref.license_verified).toBeUndefined();
    expect(ref.version).toBe("v2");
    expect(ref.original_uri).toBe("file:///Users/test/old.png");
    expect(ref.relinked_at).toBeDefined();
    // A plain relink with a different digest must still be rejected.
    const relink = await relinkProjectMediaWithFile(project, entry, {
      name: "other.png",
      mimeType: "image/png",
      bytes: SAMPLE_PNG_BYTES,
    });
    expect(relink.ok).toBe(false);
  });
});
