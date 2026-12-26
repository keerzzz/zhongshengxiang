import { describe, expect, it } from "vitest";
import {
  ProjectSchema,
  classifyProjectMediaUri,
  collectProjectMediaSlots,
  contentSha256OfDataUrl,
  decodeDataUrlBytes,
  findNonPortableMedia,
  findProjectMediaSlot,
  findSensitiveSignaturePaths,
  projectHasSensitiveSignatures,
  resolveMediaFingerprint,
  setProjectMediaSlotUri,
  sha256Hex,
  stripSensitiveSignaturesFromText,
  textContainsSensitiveSignature,
  type Project,
} from "./index.js";

const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`;
const SAMPLE_PNG_BYTES_SHA256 = "c414cd0e204de974f73753c7e28d7638e7b3691bb8b1a2bab6b25bb7fed7ce77";
const SAMPLE_PNG_URI_SHA256 = "75525b0e827275b178140dabe3411b92f0d56b4d57793c509329fa0d4ec33d7c";

function makeProject(overrides: Record<string, unknown> = {}): Project {
  return ProjectSchema.parse({
    id: "spec-r12",
    name: { zh: "R12 媒体", en: "R12 Media" },
    version: "0.1.0",
    characters: [
      {
        id: "char-1",
        name: { zh: "主角", en: "Lead" },
        elements: [],
        refs: [
          { id: "ok", kind: "image", uri: SAMPLE_PNG_DATA_URL },
          { id: "local", kind: "image", uri: "file:///Users/alice/ref.png" },
          { id: "signed", kind: "image", uri: "https://cdn.example.com/a.png?X-Amz-Signature=DEMO_MARKER&X-Amz-Expires=60" },
        ],
      },
    ],
    scenes: [{ id: "scene-1", name: { zh: "客厅", en: "Room" }, elements: [], refs: [{ id: "s", kind: "image", uri: "./scene.png" }] }],
    shots: [
      {
        id: "shot-1",
        elements: [],
        specs: { input_mode: "t2v" },
        durationSec: 5,
        keyframes: [{ timeSec: 0, imageUri: "blob:https://app.local/kf" }],
        controlPack: { firstFrameUri: "zsx://canvas-asset/old", width: 640, height: 360, aspectRatio: "16:9" },
        stageBlocking: [{ actorId: "a1", position: [0, 0, 0], rotationYDeg: 0, vrmUrl: "https://cdn.example.com/a.vrm?signature=MARKER" }],
        retakes: [
          {
            id: "retake-1",
            label: "R1",
            createdAt: "2026-01-01T00:00:00.000Z",
            elements: [],
            specs: { input_mode: "t2v" },
            keyframes: [{ timeSec: 0, imageUri: "file:///retake.png" }],
            controlPack: { lastFrameUri: "blob:retake", width: 640, height: 360, aspectRatio: "16:9" },
            refs: [{ id: "rr", kind: "image", uri: "https://cdn.example.com/rr.png?token=DEMO_MARKER" }],
            stageBlocking: [{ actorId: "a2", position: [0, 0, 0], rotationYDeg: 0, bodyParams: { ageStage: "adult", heightMeters: 1.7, vrmUrl: "file:///retake.vrm" } }],
          },
        ],
        derivedFromGeneration: {
          recordId: "rec-1",
          batchId: "batch-1",
          candidateId: "cand-1",
          mediaUri: "file:///derived.png",
          frameImageUri: "blob:derived-frame",
        },
      },
    ],
    canvasBindings: { assets: [{ id: "canvas-1", kind: "image", label: "c", imageUri: "zsx://canvas-asset/c" }], edges: [] },
    generationRecords: [
      {
        id: "rec-1",
        fingerprint: "f",
        createdAt: "2026-01-01T00:00:00.000Z",
        projectId: "spec-r12",
        shotId: "shot-1",
        request: {
          projectId: "spec-r12",
          shotId: "shot-1",
          shotRevision: "r1",
          createdAt: "2026-01-01T00:00:00.000Z",
          characters: [],
          scenes: [],
          props: [],
          costumes: [],
          styleBibleIds: [],
          targetModel: "kling",
          routedModel: "kling",
          inputMode: "i2v",
          language: "zh",
          prompt: "p",
          params: {
            model: "kling-4.0",
            settings: { duration: 5 },
            first_frame: "file:///request-frame.png",
            reference_image: "https://cdn.example.com/ref.png?signature=DEMO_MARKER",
            nested: { keyframes: ["blob:request-kf"] },
          },
          references: [{ id: "ref-1", kind: "image", role: "first_frame", uri: "blob:request-ref", purpose: "first_frame", version: "v1" }],
          camera: { keyframes: [{ timeSec: 0, imageUri: "file:///camera-kf.png" }] },
        },
        batches: [
          {
            id: "batch-1",
            taskStatus: "succeeded",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            cost: { known: false, note: "unknown" },
            candidates: [
              {
                id: "cand-1",
                batchId: "batch-1",
                index: 0,
                mediaUri: "file:///candidate-selected.png",
                mediaSha256: "deadbeef",
                mediaVersion: "v1",
                status: "generated",
                createdAt: "2026-01-01T00:00:00.000Z",
                updatedAt: "2026-01-01T00:00:00.000Z",
              },
            ],
          },
        ],
        adoptionHistory: [],
        status: "active",
      },
    ],
    timeline: { clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5 }] },
    ...overrides,
  });
}

describe("R12 unified media audit and content fingerprint", () => {
  it("covers retakes, derived generation, candidates, references, camera keyframes and nested params", () => {
    const project = makeProject();
    const slots = collectProjectMediaSlots(project);
    const kinds = new Set(slots.map((slot) => slot.ownerKind));
    for (const expected of [
      "character_ref",
      "scene_ref",
      "canvas_asset",
      "shot_keyframe",
      "control_pack",
      "actor_vrm",
      "shot_retake_keyframe",
      "shot_retake_control_pack",
      "shot_retake_ref",
      "shot_retake_actor_vrm",
      "derived_generation",
      "generation_candidate",
      "generation_reference",
      "generation_camera_keyframe",
      "nested_param_uri",
    ]) {
      expect(kinds.has(expected as never), `missing slot kind ${expected}`).toBe(true);
    }
    const issues = findNonPortableMedia(project);
    const candidate = issues.find((issue) => issue.ownerKind === "generation_candidate");
    expect(candidate?.ownerId).toBe("rec-1:batch-1:cand-1");
    expect(candidate?.field).toBe("mediaUri");
    expect(candidate?.reasonCode).toBe("local_path");
    expect(issues.some((issue) => issue.ownerKind === "shot_retake_keyframe")).toBe(true);
    expect(issues.some((issue) => issue.ownerKind === "derived_generation" && issue.field === "mediaUri")).toBe(true);
    expect(issues.some((issue) => issue.ownerKind === "generation_camera_keyframe")).toBe(true);
    const nested = issues.filter((issue) => issue.ownerKind === "nested_param_uri");
    expect(nested.length).toBeGreaterThanOrEqual(3);
    expect(nested.map((issue) => issue.field).join(" ")).toContain("params.first_frame");
    expect(nested.map((issue) => issue.field).join(" ")).toContain("params.nested.keyframes");
    // Every non-portable slot is reported exactly once by id.
    const ids = issues.map((issue) => issue.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Candidate slot with local media is counted in the spec audit (not 0 vs 1).
    const candidateOnly = makeProject({
      characters: [],
      scenes: [],
      canvasBindings: { assets: [], edges: [] },
      generationRecords: undefined,
    });
    expect(findNonPortableMedia(candidateOnly).length).toBeGreaterThan(0);
  });

  it("hashes decodable content by bytes and keeps unknown content unknown (never URI text)", () => {
    expect(contentSha256OfDataUrl(SAMPLE_PNG_DATA_URL)).toBe(SAMPLE_PNG_BYTES_SHA256);
    expect(contentSha256OfDataUrl(SAMPLE_PNG_DATA_URL)).not.toBe(SAMPLE_PNG_URI_SHA256);
    expect(sha256Hex(SAMPLE_PNG_DATA_URL)).toBe(SAMPLE_PNG_URI_SHA256);
    expect(decodeDataUrlBytes(SAMPLE_PNG_DATA_URL)?.mimeType).toBe("image/png");
    expect(decodeDataUrlBytes(SAMPLE_PNG_DATA_URL)?.bytes.byteLength).toBe(70);
    expect(contentSha256OfDataUrl("https://cdn.example.com/ref.png")).toBeUndefined();
    expect(contentSha256OfDataUrl("not-a-data-url")).toBeUndefined();

    const embedded = resolveMediaFingerprint(SAMPLE_PNG_DATA_URL, { sha256: "declared" });
    expect(embedded.sha256).toBe(SAMPLE_PNG_BYTES_SHA256);
    expect(embedded.sha256Source).toBe("content_bytes");
    expect(embedded.sizeBytes).toBe(70);
    expect(embedded.mimeType).toBe("image/png");
    expect(embedded.declaredSha256Matches).toBe(false);

    const remoteUnknown = resolveMediaFingerprint("https://cdn.example.com/ref.png");
    expect(remoteUnknown.sha256).toBeUndefined();
    expect(remoteUnknown.sha256Source).toBe("unknown");

    const remoteDeclared = resolveMediaFingerprint("https://cdn.example.com/ref.png", { sha256: "abc", sizeBytes: 12 });
    expect(remoteDeclared.sha256).toBe("abc");
    expect(remoteDeclared.sha256Source).toBe("declared");
    expect(remoteDeclared.sizeBytes).toBe(12);
  });

  it("classifies blob, local, relative, placeholder and signed URLs as non-portable; marks signatures sensitive", () => {
    expect(classifyProjectMediaUri(SAMPLE_PNG_DATA_URL).relinkStatus).toBe("portable");
    expect(classifyProjectMediaUri("https://cdn.example.com/a.png").relinkStatus).toBe("portable");
    for (const uri of [
      "blob:https://app.local/x",
      "file:///Users/alice/a.png",
      "C:\\Users\\alice\\a.png",
      "/Users/alice/a.png",
      "./a.png",
      "../a.png",
      "zsx://canvas-asset/old",
    ]) {
      const result = classifyProjectMediaUri(uri);
      expect(result.relinkStatus, uri).toBe("needs_relink");
      expect(result.category, uri).toBe("non_portable");
    }
    const signed = classifyProjectMediaUri("https://cdn.example.com/a.png?X-Amz-Signature=abc");
    expect(signed.relinkStatus).toBe("needs_relink");
    expect(signed.category).toBe("sensitive");
    expect(signed.sensitive).toBe(true);
    const stripped = classifyProjectMediaUri("zsx://stripped-media/non-portable");
    expect(stripped.relinkStatus).toBe("missing");
  });

  it("locates and updates slots with composite colon IDs without splitting owner IDs", () => {
    const project = makeProject();
    const slot = findProjectMediaSlot(project, "generation_candidate:rec-1:batch-1:cand-1:mediaUri");
    expect(slot?.ownerId).toBe("rec-1:batch-1:cand-1");
    const updated = setProjectMediaSlotUri(project, "generation_candidate:rec-1:batch-1:cand-1:mediaUri", SAMPLE_PNG_DATA_URL);
    expect(updated).toBeTruthy();
    if (!updated) return;
    expect(updated.generationRecords?.[0]?.batches[0]?.candidates[0]?.mediaUri).toBe(SAMPLE_PNG_DATA_URL);
    // Original project is not mutated.
    expect(project.generationRecords?.[0]?.batches[0]?.candidates[0]?.mediaUri).toBe("file:///candidate-selected.png");
  });

  it("relinks nested request media without mutating the original or losing archive extensions", () => {
    const project = { ...makeProject(), futureExtension: { enabled: true } };
    const slot = collectProjectMediaSlots(project).find((item) => item.uri === "blob:request-kf");
    expect(slot).toBeDefined();
    if (!slot) return;
    const updated = setProjectMediaSlotUri(project, slot.id, SAMPLE_PNG_DATA_URL);
    expect(collectProjectMediaSlots(project).find((item) => item.id === slot.id)?.uri).toBe("blob:request-kf");
    expect(updated).toMatchObject({ futureExtension: { enabled: true } });
    if (updated) expect(findProjectMediaSlot(updated, slot.id)?.uri).toBe(SAMPLE_PNG_DATA_URL);
  });

  it("finds and redacts signed URL signatures without touching ordinary URLs", () => {
    const project = makeProject();
    const paths = findSensitiveSignaturePaths(project);
    expect(paths.length).toBeGreaterThan(0);
    expect(projectHasSensitiveSignatures(project)).toBe(true);
    const text = "see https://cdn.example.com/a.png?signature=SECRET_MARKER and https://cdn.example.com/plain.png";
    expect(textContainsSensitiveSignature(text)).toBe(true);
    const stripped = stripSensitiveSignaturesFromText(text);
    expect(stripped).not.toContain("SECRET_MARKER");
    expect(stripped).toContain("https://cdn.example.com/plain.png");
    expect(textContainsSensitiveSignature("https://cdn.example.com/plain.png")).toBe(false);
  });
});
