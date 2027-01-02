// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLexiconRegistry } from "@zsx/lexicon";
import { OfflineDeliveryManifestSchema, ProjectSchema, type OfflineDeliveryManifest, type Project } from "@zsx/spec";
import type { ProjectSequenceCompileResult } from "@zsx/compiler";
import { TaskQueuePanel } from "./components/TaskQueuePanel.js";
import { STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import { createDefaultStudioProject } from "./store/local-project-store.js";
import { triggerFileDownload } from "./utils/download.js";
import { canonicalJson } from "./utils/generation-records.js";
import { compileProjectSequenceWithSpatial } from "./utils/shot-spatial-compile.js";
import { createMockTaskQueueClient } from "./utils/task-queue-client.js";
import { applyExternalBackfill, buildOfflineDeliveryManifest, canRepeatDelivery, selectExternalBackfillReceipt } from "./utils/task-queue.js";

vi.mock("./utils/download.js", () => ({ triggerFileDownload: vi.fn() }));
const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
const now = "2027-01-01T00:00:00.000Z";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network is forbidden in offline tests"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  cleanup();
  vi.unstubAllGlobals();
});

function twoClips(equalLength = false): Project {
  const project = createDefaultStudioProject();
  project.shots = [project.shots[0]!];
  project.timeline = {
    fps: 24,
    timebase: { fps: 25, ticksPerSecond: 1000 },
    clips: [
      { clipId: "clip-five", shotId: "shot-1", startSec: 0, durationSec: 5, inSec: 1.25, outSec: 8.25, speed: 1.4, trackIndex: 2 },
      { clipId: "clip-eight", shotId: "shot-1", startSec: equalLength ? 0 : 5, durationSec: equalLength ? 5 : 8, inSec: 2, outSec: 11, speed: 0.75, trackIndex: 3 },
    ],
  };
  return project;
}

function build(project = twoClips(), sequence?: ProjectSequenceCompileResult) {
  return buildOfflineDeliveryManifest(project, registry, now, false, sequence);
}

function backfill(manifest: OfflineDeliveryManifest, index = 1, receiptId = "receipt-one", project?: Project) {
  const item = manifest.items[index]!;
  return applyExternalBackfill(manifest, {
    shotId: item.shotId,
    ...(item.itemId ? { itemId: item.itemId } : {}),
    receiptId,
    mediaUri: "https://cdn.example.com/result.mp4",
  }, project);
}

describe("v1.2 offline delivery requests and manual receipts", () => {
  it("freezes each segment's actual output and original timebase without changing the input", () => {
    const project = twoClips();
    const sequence = compileProjectSequenceWithSpatial(project, registry, { language: "en" });
    const adopted: ProjectSequenceCompileResult = {
      ...sequence,
      shots: sequence.shots.map((shot) => ({ ...shot, refineAdoptionId: "adoption-" + shot.clipId,
        compileResult: { ...shot.compileResult, prompt: "Approved text " + shot.clipId, negative: "Blur",
          params: { ...shot.compileResult.params, nested: { choice: ["one", "two"] } } },
      })),
    };
    const before = canonicalJson([project, adopted]);
    const manifest = build(project, adopted);
    expect(manifest.productionFailure).toBeUndefined();
    expect(manifest.items.map((item) => item.durationSec)).toEqual([5, 8]);
    expect(manifest.items.map(item => item.language)).toEqual(["en", "en"]);
    for (const [index, item] of manifest.items.entries()) {
      const shot = adopted.shots[index]!;
      expect(item).toMatchObject({ clipId: shot.clipId, prompt: shot.compileResult.prompt, negative: "Blur",
        params: shot.compileResult.params, modelVersion: shot.modelVersion, refineAdoptionId: shot.refineAdoptionId,
        timelineClip: project.timeline.clips[index], mediaTiming: { timebase: { fps: 25, ticksPerSecond: 1000 } },
      });
      expect(item.requestFingerprint).toHaveLength(64);
      expect(item.shotRevision).toHaveLength(64);
      expect(Object.isFrozen(item.params)).toBe(true);
    }
    expect(manifest.items[0]!.requestFingerprint).not.toBe(manifest.items[1]!.requestFingerprint);
    expect(canonicalJson([project, adopted])).toBe(before);
    adopted.shots[1]!.compileResult.params["nested"] = { choice: ["changed"] };
    expect(manifest.items[1]!.params["nested"]).toEqual({ choice: ["one", "two"] });
  });

  it("keeps the actual generation duration separate from the length after an edit", () => {
    const project = twoClips();
    const sequence = compileProjectSequenceWithSpatial(project, registry, { language: "zh" });
    const edited = { ...sequence, shots: sequence.shots.map(shot => ({ ...shot, compileResult: {
      ...shot.compileResult, model: "kling" as const, params: { settings: { duration: 11 } },
    } })) };
    expect(build(project, edited).items.map(item => [item.durationSec, item.generationDurationSec])).toEqual([[5, 11], [8, 11]]);
  });
  it("checks the frozen request, original target and receipts across separate deliveries", () => {
    const project = twoClips(true);
    const first = build(project);
    const second = build(project);
    const filled = backfill(first, 1, "receipt-a", project);
    project.offlineDeliveries = [filled, second];
    expect(backfill(second, 1, "receipt-a", project)).toBe(second);
    expect(backfill(second, 0, "receipt-a", project)).toBe(second);
    expect(backfill(second, 1, "receipt-b", project)).not.toBe(second);
    const changed = structuredClone(second);
    changed.items[1]!.prompt += " mutated";
    expect(backfill(changed, 1, "receipt-c", project)).toBe(changed);
    expect(canRepeatDelivery(changed, build(project), project)).toBe(false);
    project.timeline.clips.push({ ...project.timeline.clips[1]!, shotId: "other" });
    expect(backfill(second, 1, "receipt-c", project)).toBe(second);
    expect(build(project).items).toEqual([]);
  });
  it("permits a historical text edit but refuses to resend a changed frame or revoked license", () => {
    const project = twoClips();
    const shot = project.shots[0]!;
    shot.specs.input_mode = "i2v";
    shot.targetModel = "kling";
    shot.specs.rights_and_compliance = { commercial_license_tier: "commercial" };
    project.canvasBindings = {
      assets: [{ id: "photo", kind: "image", label: "Frame", imageUri: "https://example.invalid/frame.png", license_status: "verified" }],
      edges: [{ id: "edge", portType: "first_frame", source: "photo", target: shot.id }],
    };
    const original = build(project);
    expect(original.items[0]?.references?.[0]?.licenseStatus).toBe("verified");
    project.offlineDeliveries = [original];
    shot.freeText = { zh: "白雪纷飞，灯火渐亮" };
    expect(canRepeatDelivery(original, build(project), project)).toBe(true);
    project.canvasBindings.assets[0]!.imageUri = "https://example.invalid/changed.png";
    expect(canRepeatDelivery(original, build(project), project)).toBe(false);
    project.canvasBindings.assets[0]!.imageUri = "https://example.invalid/frame.png";
    for (const status of ["unverified", "restricted"] as const) {
      project.canvasBindings.assets[0]!.license_status = status;
      expect(canRepeatDelivery(original, build(project), project)).toBe(false);
    }
    expect(backfill(original, 1, "old-output", project)).not.toBe(original);
    const client = createMockTaskQueueClient();
    render(<TaskQueuePanel locale="zh-CN" project={project} registry={registry} client={client} />);
    fireEvent.change(screen.getByTestId("offline-delivery-select"), { target: { value: original.deliveryId } });
    expect(screen.getByTestId("offline-delivery-download-btn").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("task-queue-dispatch-btn").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("offline-redelivery-blocked")).toBeDefined();
    expect(client.getTasks()).toHaveLength(0);
  });
  it("gives independent deliveries distinct IDs while retaining the same request fingerprints", () => {
    const first = build();
    const second = build();
    expect(first.deliveryId).not.toBe(second.deliveryId);
    expect(first.items.map((item) => item.requestFingerprint)).toEqual(second.items.map((item) => item.requestFingerprint));
  });

  it("keeps equal-length overlapping segments separate and follows clip IDs through reordering", () => {
    const project = twoClips(true);
    const first = build(project);
    project.timeline.clips.reverse();
    const reordered = build(project);
    expect(first.items).toHaveLength(2);
    expect(new Set(first.items.map((item) => item.itemId)).size).toBe(2);
    for (const item of first.items) {
      expect(reordered.items.find((entry) => entry.clipId === item.clipId)?.requestFingerprint).toBe(item.requestFingerprint);
    }
    const filled = backfill(first, 1);
    expect(filled.items[0]?.externalBackfillEntry).toBeUndefined();
    expect(filled.items[1]?.externalBackfillEntries).toHaveLength(1);
    expect(applyExternalBackfill(first, { shotId: "shot-1", mediaUri: "https://cdn.example.com/result.mp4" })).toBe(first);
  });

  it("rejects the entire batch on a production issue and permits an explicitly selected valid segment", () => {
    const project = twoClips();
    const sequence = compileProjectSequenceWithSpatial(project, registry);
    const bad = sequence.shots[1]!;
    const withIssue = { ...sequence, shots: [sequence.shots[0]!, { ...bad, compileResult: { ...bad.compileResult,
      productionIssues: [{ code: "REQUIRED_INPUT_MISSING", message: "Missing required input" }] } }] };
    const failed = build(project, withIssue);
    expect(failed.items).toEqual([]);
    expect(failed.productionFailure).toContain("Missing required input");
    expect(build(project, { ...sequence, shots: [sequence.shots[0]!] }).items).toHaveLength(1);
  });

  it("refuses empty production results without relying on a blocked flag", () => {
    const project = twoClips();
    const sequence = compileProjectSequenceWithSpatial(project, registry);
    const bad = { ...sequence, shots: sequence.shots.map((shot) => ({ ...shot, compileResult: { ...shot.compileResult, prompt: "  " } })) };
    expect(build(project, bad).items).toEqual([]);
  });

  it.each([
    "https://cdn.example.com/result.mp4?sig=secret", "https://user:password@cdn.example.com/result.mp4",
    "file:///home/example/private/result.mp4", "/home/example/private/result.mp4", "blob:local-only", "javascript:alert(1)",
  ])("rejects sensitive or non-portable result URI %s", (mediaUri) => {
    const manifest = build();
    expect(applyExternalBackfill(manifest, { shotId: "shot-1", itemId: manifest.items[1]!.itemId!, mediaUri })).toBe(manifest);
  });

  it.each(["https://cdn.example.com/ref.png?token=secret", "file:///home/example/private/ref.png"]) (
    "does not leak a sensitive URI hidden in adapter parameters %s", (uri) => {
      const project = twoClips();
      const sequence = compileProjectSequenceWithSpatial(project, registry);
      const hidden = { ...sequence, shots: sequence.shots.map((shot) => ({ ...shot,
        compileResult: { ...shot.compileResult, params: { ...shot.compileResult.params, nested: [{ reference: uri }] } },
      })) };
      const manifest = build(project, hidden);
      expect(manifest.items).toEqual([]);
      expect(JSON.stringify(manifest)).not.toContain(uri);
    },
  );

  it("freezes only actual reference provenance and retains it after source edits", () => {
    const project = twoClips();
    const sequence = compileProjectSequenceWithSpatial(project, registry);
    const referenced = { ...sequence, shots: sequence.shots.map((shot) => ({ ...shot, references: [{
      role: "first_frame" as const, uri: "https://cdn.example.com/frozen.png", id: "source-one", source: "url" as const,
      version: "v1", sha256: "a".repeat(64), licenseStatus: "verified" as const, purpose: "first-frame",
    }] })) };
    const manifest = build(project, referenced);
    referenced.shots[0]!.references[0]!.uri = "https://cdn.example.com/new.png";
    expect(manifest.items[0]?.references?.[0]).toMatchObject({ uri: "https://cdn.example.com/frozen.png", source: "url", version: "v1", licenseStatus: "verified" });
    expect(manifest.items[0]?.requiredMedia).toEqual(["https://cdn.example.com/frozen.png"]);
  });

  it("persists immutable old requests through editing, reopening, exact receipt selection and undo", () => {
    const original = twoClips();
    const manifest = build(original);
    const edited = ProjectSchema.parse({ ...original, offlineDeliveries: [manifest],
      shots: original.shots.map((shot) => ({ ...shot, freeText: { zh: "猫转身看向路灯" } })),
    });
    const reopened = ProjectSchema.parse(JSON.parse(JSON.stringify(edited)));
    const old = reopened.offlineDeliveries![0]!;
    const current = build(reopened);
    expect(current.items[1]!.requestFingerprint).not.toBe(old.items[1]!.requestFingerprint);
    const filled = backfill(old, 1, "receipt-one", reopened);
    expect(filled.items[1]!.prompt).toBe(manifest.items[1]!.prompt);
    expect(filled.items[1]!.requestFingerprint).toBe(manifest.items[1]!.requestFingerprint);
    expect(filled.items[1]!.externalBackfillEntry).toMatchObject({ receiptId: "receipt-one", cost: { known: false } });
    expect(backfill(filled, 1, "receipt-one", reopened)).toBe(filled);
    const second = backfill(filled, 1, "receipt-two", reopened);
    expect(second.items[1]!.externalBackfillEntries).toHaveLength(2);
    const undone = selectExternalBackfillReceipt(second, { shotId: "shot-1", itemId: second.items[1]!.itemId! }, reopened);
    expect(undone.items[1]!.externalBackfillEntry).toBeUndefined();
    expect(undone.items[1]!.externalBackfillEntries).toEqual(second.items[1]!.externalBackfillEntries);
    expect(undone.items[0]).toEqual(manifest.items[0]);
    const restored = selectExternalBackfillReceipt(undone, { shotId: "shot-1", itemId: undone.items[1]!.itemId!, receiptId: "receipt-one" }, reopened);
    expect(restored.items[1]!.externalBackfillEntry?.receiptId).toBe("receipt-one");
    expect(restored.items[1]!.prompt).toBe(old.items[1]!.prompt);
  });

  it("rejects unknown associations, duplicate receipts on another item, and finalized writes", () => {
    const project = twoClips();
    const manifest = build(project);
    const item = manifest.items[1]!;
    for (const wrong of [{ itemId: "missing" }, { clipId: "missing" }, { deliveryId: "missing" }, { requestFingerprint: "missing" }]) {
      expect(applyExternalBackfill(manifest, { shotId: "shot-1", ...wrong, mediaUri: "https://cdn.example.com/result.mp4" }, project)).toBe(manifest);
    }
    const filled = backfill(manifest, 1, "one", project);
    expect(backfill(filled, 0, "one", project)).toBe(filled);
    expect(selectExternalBackfillReceipt(filled, { shotId: "shot-1", itemId: item.itemId!, receiptId: "unknown" }, project)).toBe(filled);
    project.shots[0]!.finalized = true;
    expect(backfill(filled, 1, "two", project)).toBe(filled);
    expect(selectExternalBackfillReceipt(filled, { shotId: "shot-1", itemId: item.itemId! }, project)).toBe(filled);
    const locked = build(project);
    expect(backfill(locked, 1, "three")).toBe(locked);
  });

  it("preserves the single-shot legacy signature and refuses to guess old segment identity from duration", () => {
    const project = createDefaultStudioProject();
    const manifest = build(project);
    expect(backfill(manifest, 0).items[0]!.externalBackfillEntry?.mediaUri).toContain("result.mp4");
    const legacy = OfflineDeliveryManifestSchema.parse({ schemaVersion: "1.0.0", projectId: project.id, generatedAt: now,
      items: [{ shotId: "shot-1", prompt: "Original", targetModel: "kling", durationSec: 5 }],
    });
    expect(applyExternalBackfill(legacy, { shotId: "shot-1", mediaUri: "https://cdn.example.com/result.mp4" }, project).items[0]!.externalBackfillEntry?.cost).toEqual({ known: false });
    expect(applyExternalBackfill(legacy, { shotId: "shot-1", mediaUri: "https://cdn.example.com/result.mp4" }, twoClips())).toBe(legacy);
  });

  it("records known costs only with a valid amount and currency and never treats unknown as zero", () => {
    const manifest = build();
    const input = { shotId: "shot-1", itemId: manifest.items[0]!.itemId!, mediaUri: "https://cdn.example.com/result.mp4" };
    for (const cost of [{ known: true }, { known: true, amount: -1, currency: "CNY" }, { known: true, amount: 1 }]) {
      expect(applyExternalBackfill(manifest, { ...input, cost })).toBe(manifest);
    }
    const filled = applyExternalBackfill(manifest, { ...input, cost: { known: true, amount: 2.5, currency: "CNY" } });
    expect(filled.items[0]!.externalBackfillEntry?.cost).toEqual({ known: true, amount: 2.5, currency: "CNY" });
    const unknown = applyExternalBackfill(manifest, input).items[0]!.externalBackfillEntry!.cost!;
    expect(unknown.known).toBe(false);
    expect(unknown.amount).toBeUndefined();
  });
});

describe("v1.2 offline delivery panel persistence", () => {
  it("previews without downloading, saves, reopens and backfills exactly the second old request", async () => {
    let project = twoClips();
    const commits = vi.fn(async (previous: Project, next: Project) => {
      expect(previous).toBe(project);
      project = ProjectSchema.parse(JSON.parse(JSON.stringify(next)));
      rerender(panel());
      return true;
    });
    const panel = () => <TaskQueuePanel locale="zh-CN" project={project} registry={registry} onCommitProject={commits} />;
    const { rerender, unmount } = render(panel());
    fireEvent.click(screen.getByTestId("offline-delivery-preview-btn"));
    expect(commits).not.toHaveBeenCalled();
    expect(triggerFileDownload).not.toHaveBeenCalled();
    expect(JSON.parse(screen.getByTestId("offline-delivery-json").textContent!).items).toHaveLength(2);
    fireEvent.click(screen.getByTestId("offline-delivery-save-btn"));
    await waitFor(() => expect(project.offlineDeliveries).toHaveLength(1));
    await waitFor(() => expect(screen.getByTestId("offline-delivery-save-btn").hasAttribute("disabled")).toBe(false));
    const saved = project.offlineDeliveries![0]!;
    const frozenText = saved.items[1]!.prompt;
    project = { ...project, shots: project.shots.map((shot) => ({ ...shot, freeText: { zh: "猫走到巷口" } })) };
    unmount();
    const reopened = render(panel());
    fireEvent.change(screen.getByTestId("offline-delivery-select"), { target: { value: saved.deliveryId } });
    fireEvent.change(screen.getByTestId("offline-delivery-item-select"), { target: { value: saved.items[1]!.itemId } });
    fireEvent.change(screen.getByTestId("offline-backfill-uri"), { target: { value: "https://cdn.example.com/old-result.mp4" } });
    fireEvent.change(screen.getByTestId("offline-backfill-receipt-id"), { target: { value: "receipt-old" } });
    // The commit callback also works after the component was reopened.
    commits.mockImplementation(async (previous, next) => { expect(previous).toBe(project); project = ProjectSchema.parse(JSON.parse(JSON.stringify(next))); reopened.rerender(panel()); return true; });
    fireEvent.click(screen.getByTestId("offline-backfill-btn"));
    await waitFor(() => expect(project.offlineDeliveries![0]!.items[1]!.externalBackfillEntry?.receiptId).toBe("receipt-old"));
    expect(project.offlineDeliveries![0]!.items[0]!.externalBackfillEntry).toBeUndefined();
    expect(project.offlineDeliveries![0]!.items[1]!.prompt).toBe(frozenText);
    expect(triggerFileDownload).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId("offline-backfill-undo-btn").hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByTestId("offline-backfill-undo-btn"));
    await waitFor(() => expect(project.offlineDeliveries![0]!.items[1]!.externalBackfillEntry).toBeUndefined());
    expect(project.offlineDeliveries![0]!.items[1]!.externalBackfillEntries).toHaveLength(1);
    await waitFor(() => expect(screen.getByTestId("offline-delivery-download-btn").hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByTestId("offline-delivery-download-btn"));
    await waitFor(() => expect(triggerFileDownload).toHaveBeenCalledOnce());
    const downloaded = JSON.parse(vi.mocked(triggerFileDownload).mock.calls[0]![1]);
    expect(downloaded.items[1].prompt).toBe(frozenText);
    expect(downloaded.downloadEvents).toHaveLength(1);
    expect(project.generationRecords).toBeUndefined();
    expect(project.timeline.clips.every((clip) => clip.localVideoRetake === undefined)).toBe(true);
  });

  it("keeps the original project and avoids downloads when persistence rejects or throws", async () => {
    const project = twoClips();
    const before = canonicalJson(project);
    const commit = vi.fn(async () => false);
    const { rerender } = render(<TaskQueuePanel locale="zh-CN" project={project} registry={registry} onCommitProject={commit} />);
    fireEvent.click(screen.getByTestId("offline-delivery-download-btn"));
    await waitFor(() => expect(screen.getByTestId("task-queue-notice").textContent).toContain("保留原工程"));
    expect(triggerFileDownload).not.toHaveBeenCalled();
    expect(canonicalJson(project)).toBe(before);
    const throwing = vi.fn(async () => { throw new Error("disk full"); });
    rerender(<TaskQueuePanel locale="zh-CN" project={project} registry={registry} onCommitProject={throwing} />);
    expect(screen.getByTestId("offline-backfill-btn").hasAttribute("disabled")).toBe(true);
    const second = screen.getByRole("option", { name: /clip-eight/ });
    fireEvent.change(screen.getByTestId("offline-delivery-item-select"), { target: { value: second.getAttribute("value") } });
    fireEvent.change(screen.getByTestId("offline-backfill-uri"), { target: { value: "https://cdn.example.com/result.mp4" } });
    fireEvent.click(screen.getByTestId("offline-backfill-btn"));
    await waitFor(() => expect(throwing).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByTestId("task-queue-notice").textContent).toContain("保留原工程"));
    expect(canonicalJson(project)).toBe(before);
    expect(screen.getByTestId("offline-delivery-summary").textContent).toContain("backfilled: 0");
  });

  it("blocks finalized writes while allowing read-only preview", () => {
    const project = twoClips();
    project.shots[0]!.finalized = true;
    const commit = vi.fn(async () => true);
    render(<TaskQueuePanel locale="zh-CN" project={project} registry={registry} onCommitProject={commit} />);
    fireEvent.click(screen.getByTestId("offline-backfill-btn"));
    fireEvent.click(screen.getByTestId("offline-delivery-save-btn"));
    fireEvent.click(screen.getByTestId("offline-delivery-preview-btn"));
    expect(screen.getByTestId("offline-delivery-json")).toBeDefined();
    expect(commit).not.toHaveBeenCalled();
    expect(triggerFileDownload).not.toHaveBeenCalled();
  });

  it("runs no mock task and creates no partial delivery when one segment lacks production eligibility", () => {
    const project = twoClips();
    const sequence = compileProjectSequenceWithSpatial(project, registry);
    const bad = { ...sequence, shots: sequence.shots.map((shot, index) => index ? { ...shot, compileResult: { ...shot.compileResult,
      productionIssues: [{ code: "REQUIRED_INPUT_MISSING", message: "Missing media" }] } } : shot) };
    const client = createMockTaskQueueClient();
    render(<TaskQueuePanel locale="zh-CN" project={project} registry={registry} sequence={bad} client={client} />);
    fireEvent.click(screen.getByTestId("task-queue-dispatch-btn"));
    expect(client.getTasks()).toHaveLength(0);
    expect(screen.getByTestId("offline-delivery-summary").textContent).toContain("0 段");
    expect(screen.getByTestId("offline-production-failure").textContent).toContain("Missing media");
  });
});
