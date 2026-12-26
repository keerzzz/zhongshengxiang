import { createCompiler, QWEN_TEXT_IMAGE, WAN_TEXT_VIDEO } from "@zsx/compiler";
import { ProjectSchema, type TaskRecord } from "@zsx/spec";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildLexiconMetadata, STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import { createC2LexiconRegistry } from "./utils/episodic-assets.js";
import { analyzeModePreflight } from "./utils/mode-preflight.js";
import { offlineReceipt, prepareOfflineDispatch, type OfflineInput } from "./utils/offline-dispatch.js";
import { offlineHistory, runOfflineOperation, type RehearsalAction } from "./utils/offline-queue.js";
import type { DesktopTaskQueueAdapter } from "./utils/platform-bridge.js";
import { compileShotWithSpatial } from "./utils/shot-spatial-compile.js";
import { buildTaskDispatchBinding, createTaskRecord, serializeTaskQueue, type MockServiceConfig } from "./utils/task-queue.js";

const registry = createC2LexiconRegistry();
const compiler = createCompiler(registry);
const now = () => "2026-12-25T00:00:00.000Z";
const fetch = vi.fn(() => { throw new Error("unexpected fetch"); });
beforeEach(() => { vi.stubGlobal("fetch", fetch); });
afterEach(() => { vi.unstubAllGlobals(); expect(fetch).not.toHaveBeenCalled(); });

function nativeQueue() {
  return {
    submit: vi.fn<DesktopTaskQueueAdapter["submit"]>(),
    lookup: vi.fn<DesktopTaskQueueAdapter["lookup"]>(),
    advance: vi.fn<DesktopTaskQueueAdapter["advance"]>(),
    query: vi.fn(), cancel: vi.fn(), resume: vi.fn(), ffmpegProbe: vi.fn(), composePreview: vi.fn(),
  } satisfies DesktopTaskQueueAdapter;
}

function fixture(video: boolean, text = "橘猫走过庭院"): OfflineInput {
  const targetModel = video ? "wan" : "qwen_image";
  const mode = video ? "t2v" : "t2i";
  const modelVersion = video ? WAN_TEXT_VIDEO : QWEN_TEXT_IMAGE;
  const project = ProjectSchema.parse({
    id: "private-project", name: { zh: "庭院", en: "Courtyard" }, version: "0.1.0", characters: [], scenes: [],
    shots: [{ id: "final-shot", elements: [], keyframes: [], finalized: true, targetModel, durationSec: 5,
      freeText: { zh: text },
      semanticLayers: [
        { id: "a", name: "A", order: 0, layerKind: "subject", locked: true, prompt: { zh: "白色尾巴" } },
        { id: "b", name: "B", order: 1, layerKind: "subject", hidden: true, prompt: { zh: "隐藏层" } },
      ],
      specs: { input_mode: mode, aspect_ratio: "16:9", seed: 93842,
        resolution_and_quality: { resolution: "720p" }, duration_and_fps: { duration_sec: 5, fps: 24 } },
    }],
    timeline: { fps: 24, clips: [{ shotId: "final-shot", startSec: 1, durationSec: 5, inSec: 2, outSec: 7 }] },
  });
  const shot = project.shots[0]!;
  const { result, built } = compileShotWithSpatial(compiler, project, shot, registry, {
    language: "zh", modelVersions: { [targetModel]: modelVersion },
  });
  const preflight = analyzeModePreflight({ registry, elementIds: shot.elements, specs: built.specs,
    mode, targetModel, modelVersion, compileResult: result, language: "zh" });
  return { project, shot, preflight, compiledLexicon: buildLexiconMetadata(STARTER_LEXICON_BUNDLE, "starter"),
    language: "zh", hasReferences: Boolean(built.references.length), budgetFen: 500, copies: 1 };
}

function rehearsal(input: OfflineInput) {
  const plan = prepareOfflineDispatch(input);
  if ("error" in plan) throw new Error(plan.error);
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  const runtime = { store, native: null, now };
  const key = plan.binding.idempotencyKey;
  const submit = { action: "submit", plan, confirmedDigest: plan.binding.requestFingerprint } as const;
  const send = (config: MockServiceConfig = {}) => runOfflineOperation({ ...runtime, config }, submit);
  const step = (action: RehearsalAction, config: MockServiceConfig = {}) => runOfflineOperation({ ...runtime, config }, { action, key });
  const history = () => offlineHistory(runtime, input.project.id, input.shot.id);
  const raw = () => data.get("zsx.offline.web.v1")!;
  return { send, step, runtime, plan, submit, raw, key, history };
}

for (const video of [false, true]) {
  describe("D1/T19 · " + (video ? WAN_TEXT_VIDEO : QWEN_TEXT_IMAGE), () => {
    it("reports the actual parameter destinations for dimensions and duration", () => {
      const { requirementDispositions } = fixture(video).preflight;
      const destination = (field: string) => requirementDispositions.find((item) => item.label.includes(field))?.destination;
      expect(destination("aspect_ratio")).toBe("params");
      expect(destination("resolution_and_quality")).toBe("params");
      expect(destination("duration_and_fps")).toBe(video ? "params" : "preview_only");
    });

    it("uses the final route, B3 visible layers and structured C3 timing only", () => {
      const input = fixture(video);
      const { plan } = rehearsal(input);
      expect(plan.quoteFen).toBe(video ? 300 : 50);
      expect(plan.binding.prompt).toContain("白色尾巴");
      expect(plan.binding.prompt).not.toMatch(/隐藏层|16:9|93842|24fps|720p|timeline_|source_in|2026-/i);
      expect(Object.isFrozen(plan.request.body.parameters)).toBe(true);
      expect(Object.isFrozen(plan.binding.params)).toBe(true);
      expect(Object.isFrozen(input.project)).toBe(false);
      expect(plan.request.body.parameters).toEqual({ seed: 93842, prompt_extend: false,
        ...(video ? { duration: 5, resolution: "720P", ratio: "16:9" } : { n: 1, size: "1280*720" }) });
      expect(plan.request.body.input).toEqual(video ? { prompt: plan.binding.prompt } :
        { messages: [{ role: "user", content: [{ text: plan.binding.prompt }] }] });
      if (video) expect(plan.binding.params).toMatchObject({ timeline_start_frame: 24, source_in_frame: 48 });
      expect(plan.request.allowedMedia).toEqual([]);
      expect(plan.binding.authorizationScope).toMatchObject({ allowNetwork: false, allowPaid: false });
      const changed = rehearsal({ ...input, budgetFen: 550 }).plan;
      expect(changed.binding.idempotencyKey).not.toEqual(plan.binding.idempotencyKey);
      expect(rehearsal({ ...input, compiledLexicon: { ...input.compiledLexicon, digest: "a".repeat(64) } }).key)
        .not.toBe(plan.binding.idempotencyKey);
    });

    it("rejects blocked, redirected, unapproved media, D4, secret, invalid parameters and over-budget plans", () => {
      const input = fixture(video);
      const { preflight } = input;
      const compiled = preflight.compiled;
      for (const patch of [
        { copies: 2 }, { budgetFen: 1 }, { budgetFen: Number.NaN }, { hasReferences: true },
        ...(!video ? [{ refinement: { id: "over-local-limit", prompt: "猫".repeat(1301) } }] : []),
        { preflight: { ...preflight, compileStatus: "blocked" as const } },
        { preflight: { ...preflight, effectiveVersion: "legacy" } },
        { preflight: { ...preflight, requestedMode: "i2v" as const } },
        { preflight: { ...preflight, compiled: { ...compiled, routedFromModel: "kling" } } },
        { preflight: { ...preflight, compiled: { ...compiled, params: { ...compiled.params, seed: -1 } } } },
        ...["", "16:9 720p", "https://example.invalid/?sig=PRIVATE", "sk-secretvalue", "file:///home/k/frame.jpg"]
          .map((prompt) => ({ refinement: { id: "r1", prompt } })),
      ]) expect(prepareOfflineDispatch({ ...input, ...patch })).toHaveProperty("error");
      input.shot.semanticLayers![0]!.referenceAssetId = "not-authorized";
      expect(prepareOfflineDispatch(input)).toEqual({ error: "media" });
    });

    it("blocks structured assignments in compiled or refined text before rehearsal", () => {
      const text = "橘猫走过庭院，seed=93842，duration_sec=5，size=1280*720";
      const input = fixture(video, text);
      expect(input.preflight.compiled.blocked.map((b) => b.ruleId)).toContain("D4_SPEC_IN_FREETEXT_FORBIDDEN");
      expect(prepareOfflineDispatch(input)).toEqual({ error: "blocked" });
      expect(prepareOfflineDispatch({ ...fixture(video), refinement: { id: "r1", prompt: text } }))
        .toEqual({ error: "blocked" });
    });

    it("requires a matching confirmation before any IPC or storage write", async () => {
      const { runtime, submit, plan, raw } = rehearsal(fixture(video));
      const native = nativeQueue();
      for (const op of [
        { ...submit, confirmedDigest: undefined }, { ...submit, confirmedDigest: "wrong" },
        { ...submit, plan: { ...plan, binding: { ...plan.binding, prompt: "changed" } } },
        { ...submit, plan: { ...plan, request: { ...plan.request, budgetFen: 900 } } },
        { ...submit, plan: { ...plan, quoteFen: 0 } },
      ]) await expect(runOfflineOperation({ ...runtime, native }, op)).rejects.toThrow("offline_authorization_required");
      for (const method of Object.values(native)) expect(method).not.toHaveBeenCalled();
      expect(raw()).toBeUndefined();
      expect(runtime.store.getItem("zsx.offline.native.v1")).toBeNull();
    });

    it("archives once after duplicate callbacks, disconnection, restart and retry, preserving the final cut", async () => {
      const input = fixture(video);
      const original = JSON.stringify(input.project);
      const { send, step, history, raw, runtime } = rehearsal(input);
      const first = await send();
      expect(first.status).toBe("accepted");
      expect((await send()).id).toBe(first.id);
      expect((await step("start")).status).toBe("running");
      expect((await step("cancel")).status).toBe("running");
      expect((await step("query", { simulateNetworkDown: true })).failureCode).toBe("network_error");
      expect(history()[0]?.status).toBe("running");
      expect((await step("query")).failureCode).toBeUndefined();
      const ready = await step("finish");
      expect(ready.status).toBe("result_ready");
      expect(await step("finish")).toEqual(ready);
      expect((await step("download", { simulateDownloadFailure: true })).status).toBe("download_failed");
      expect((await step("query")).status).toBe("download_failed");
      const result = await step("download");
      expect(result.failureCode).toBeUndefined();
      expect(result).toMatchObject({ status: "archived", result: { source: "mock_service", mediaKind: video ? "video" : "image" },
        billing: { acceptedSubmissions: 1, chargedCount: 0, paidCost: { amount: 0 } } });
      expect(await send()).toEqual(result);
      expect(history()).toHaveLength(1);
      expect(offlineHistory(runtime, "other", input.shot.id)).toHaveLength(0);
      expect(offlineHistory(runtime, input.project.id, "other")).toHaveLength(0);
      expect(JSON.parse(raw()).service).toMatchObject({ acceptedSubmissions: 1, submitAttempts: 1 });
      expect(raw()).not.toMatch(/private-project|final-shot|橘猫|白色尾巴|https:|file:|signature|sk-secret/);
      expect(JSON.stringify(input.project)).toBe(original);
    });

    it("queries lost replies by key before doing anything else", async () => {
      const { send, step, raw } = rehearsal(fixture(video));
      const pending = await send({ loseSubmitReply: true });
      expect(pending).toMatchObject({ status: "submit_unknown", billing: { acceptedSubmissions: 0 } });
      expect((await send()).status).toBe("accepted");
      expect((await step("query")).billing).toMatchObject({ acceptedSubmissions: 1, chargedCount: 0 });
      expect(JSON.parse(raw()).service).toMatchObject({ acceptedSubmissions: 1, submitAttempts: 1 });
    });

    it("keeps an unconfirmed timeout or offline submission at zero and never resends", async () => {
      for (const config of [{ simulateSubmitTimeout: true }, { simulateNetworkDown: true }]) {
        const { send, step, raw } = rehearsal(fixture(video));
        await send(config);
        await send();
        expect(await step("query")).toMatchObject({ status: "submit_unknown", billing: { acceptedSubmissions: 0, chargedCount: 0 } });
        expect(JSON.parse(raw()).service).toMatchObject({ acceptedSubmissions: 0, submitAttempts: 1 });
      }
    });

    it("only allows pending video cancellation and never revives a canceled job", async () => {
      const { send, step } = rehearsal(fixture(video));
      await send();
      const pending = await step("cancel");
      if (!video) { expect(pending.status).toBe("accepted"); return; }
      for (const action of ["query", "start", "finish"] as const) expect((await step(action)).status).toBe("cancel_pending");
      expect((await step("confirmCancel")).status).toBe("canceled");
      expect((await step("finish")).status).toBe("canceled");
      expect((await send()).billing.chargedCount).toBe(0);
    });

    it("does not extend a 24 h mock expiry or archive a missing result", async () => {
      const { send, step, runtime, key, raw } = rehearsal(fixture(video));
      await send();
      const ready = await step("finish");
      expect(ready.expiresAt).toBe("2026-12-26T00:00:00.000Z");
      const stored = JSON.parse(raw());
      stored.service.tasks = [];
      runtime.store.setItem("zsx.offline.web.v1", JSON.stringify(stored));
      expect((await step("download")).status).toBe("download_failed");
      const expired = await runOfflineOperation({ ...runtime, now: () => ready.expiresAt! }, { action: "download", key });
      expect(expired.status).toBe("expired");
      expect(expired.result).toBeUndefined();
    });

    it("reconciles a lost desktop reply through native lookup without a web fallback", async () => {
      const { runtime, submit, key, raw } = rehearsal(fixture(video));
      const { payload, digest } = offlineReceipt(submit.plan, submit.confirmedDigest);
      const initial = createTaskRecord(buildTaskDispatchBinding({ ...payload, requestFingerprint: digest }), now());
      const remote: TaskRecord = { ...initial, id: "task-" + digest, status: "accepted", remoteTaskId: "mock-remote-7",
        billing: { acceptedSubmissions: 1, chargedCount: 0 } };
      const native = nativeQueue();
      native.submit.mockRejectedValue(new Error("lost sensitive IPC error"));
      native.lookup.mockResolvedValue({ task: remote, acceptedSubmissions: 7 });
      native.advance.mockResolvedValue({ acceptedSubmissions: 7, task: {
        ...remote, status: "result_ready", remoteProgress: 100,
        result: { mediaUri: "mock://result/mock-remote-7", mediaKind: video ? "video" : "image", source: "mock_service" },
      } });
      const env = { ...runtime, native };
      expect((await runOfflineOperation(env, submit)).status).toBe("submit_unknown");
      expect((await runOfflineOperation(env, submit)).billing.acceptedSubmissions).toBe(1);
      expect(native.submit).toHaveBeenCalledExactlyOnceWith(payload);
      expect(native.lookup).toHaveBeenCalledExactlyOnceWith(key);
      expect((await runOfflineOperation(env, { key, action: "finish" })).status).toBe("result_ready");
      expect((await runOfflineOperation(env, { key, action: "download" })).status).toBe("archived");
      expect(raw()).toBeUndefined();
      expect(runtime.store.getItem("zsx.offline.native.v1")).not.toMatch(/sensitive|橘猫|private-project/);
    });
  });
}

it("rejects corrupted service counters and remote states before a restart can rewrite them", async () => {
  const { send, step, runtime, raw } = rehearsal(fixture(false));
  await send();
  const original = JSON.parse(raw());
  for (const patch of [
    { acceptedSubmissions: "1" }, { submitAttempts: -1 }, { peakConcurrency: null },
    { tasks: [{ ...original.service.tasks[0], status: "archived" }] },
    { tasks: [{ ...original.service.tasks[0], progress: 101 }] },
  ]) {
    const snapshot = JSON.stringify({ ...original, service: { ...original.service, ...patch } });
    runtime.store.setItem("zsx.offline.web.v1", snapshot);
    await expect(step("query")).rejects.toThrow("invalid_queue");
    expect(raw()).toBe(snapshot);
  }
});

it("keeps free-form credentials, signed links and private media out of C1 restart logs", () => {
  const binding = buildTaskDispatchBinding({ projectId: "p", shotId: "s", idempotencyKey: "opaque", targetModel: "wan",
    prompt: "Bearer PRIVATE", negative: "sk-PRIVATE", params: { nested: [{ apiKey: "PRIVATE" }], image: "data:image/PRIVATE" } });
  const task = createTaskRecord(binding, now());
  const raw = serializeTaskQueue([{ ...task, result: { mediaUri: "https://example.invalid/?sig=PRIVATE", outputPath: "/home/PRIVATE" },
    failureMessage: "PRIVATE", attempts: [{ kind: "submit", outcome: "error", at: now(), note: "PRIVATE" }] }]);
  expect(raw).not.toMatch(/PRIVATE|apiKey|sig=|\/home/);
  expect(task.binding.prompt).toBe("Bearer PRIVATE");
});

it("does not overwrite a confirmed native cancellation with a late response without Web Locks", async () => {
  vi.stubGlobal("navigator", {});
  const input = fixture(true);
  const { runtime, submit, key } = rehearsal(input);
  const { payload, digest } = offlineReceipt(submit.plan, submit.confirmedDigest);
  const initial = createTaskRecord(buildTaskDispatchBinding({ ...payload, requestFingerprint: digest }), now());
  const remote: TaskRecord = { ...initial, id: "task-" + digest, status: "accepted", remoteTaskId: "mock-remote-7",
    billing: { acceptedSubmissions: 1, chargedCount: 0 } };
  const native = nativeQueue();
  const reply = { task: remote, acceptedSubmissions: 1 };
  const env = { ...runtime, native };
  native.submit.mockResolvedValue({ ...reply, concurrency: 1 });
  let release = () => {};
  const lateReply = new Promise<typeof reply>((resolve) => { release = () => resolve(reply); });
  native.query.mockReturnValueOnce(lateReply).mockResolvedValueOnce({ ...reply, task: { ...remote, status: "cancel_pending" } });
  native.cancel.mockResolvedValue({ status: "cancel_pending", remoteTaskId: remote.remoteTaskId });
  native.advance.mockResolvedValue({ ...reply, task: { ...remote, status: "canceled" } });
  expect((await runOfflineOperation(env, submit)).status).toBe("accepted");
  const stale = runOfflineOperation(env, { key, action: "query" });
  expect((await runOfflineOperation(env, { key, action: "cancel" })).status).toBe("cancel_pending");
  const canceled = await runOfflineOperation(env, { key, action: "confirmCancel" });
  expect(canceled.status).toBe("canceled");
  release();
  expect(await stale).toEqual(canceled);
  expect(offlineHistory(env, input.project.id, input.shot.id)).toEqual([canceled]);
  expect(native.submit).toHaveBeenCalledTimes(1);
});

it("refuses mismatched scope and missing or malformed expiry on restart without rewriting the record", async () => {
  const { send, step, runtime, raw } = rehearsal(fixture(false));
  await send();
  const ready = await step("finish");
  const original = JSON.parse(raw());
  const scope = ready.binding.authorizationScope;
  for (const patch of [
    { binding: { ...ready.binding, authorizationScope: { ...scope, projectId: "other" } } },
    { binding: { ...ready.binding, authorizationScope: { ...scope, shotId: undefined } } },
    { expiresAt: "invalid" }, { expiresAt: undefined },
  ]) {
    const snapshot = JSON.stringify({ ...original, tasks: [{ ...ready, ...patch }] });
    runtime.store.setItem("zsx.offline.web.v1", snapshot);
    await expect(step("download")).rejects.toThrow("invalid_receipt");
    expect(raw()).toBe(snapshot);
  }
});
