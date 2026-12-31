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

it("retries a confirmed full queue under the same key only after a slot is released", async () => {
  const first = rehearsal(fixture(true));
  const second = rehearsal(fixture(false));
  const third = rehearsal(fixture(true, "庭院飘起细雨"));
  const { runtime, raw } = first;
  const send = () => runOfflineOperation(runtime, third.submit);
  await first.send();
  await runOfflineOperation(runtime, second.submit);
  const pending = await send();
  expect(pending).toMatchObject({ failureCode: "concurrency_full", billing: { acceptedSubmissions: 0 } });
  await first.step("cancel");
  expect((await send()).billing.acceptedSubmissions).toBe(0);
  await first.step("confirmCancel");
  const attempts = JSON.parse(raw()).service.submitAttempts;
  expect((await runOfflineOperation(runtime, { action: "query", key: third.key })).remoteTaskId).toBeUndefined();
  await expect(runOfflineOperation(runtime, { ...third.submit, confirmedDigest: undefined })).rejects.toThrow();
  expect(JSON.parse(raw()).service.submitAttempts).toBe(attempts);
  const retry = await send();
  expect(retry).toMatchObject({ id: pending.id, status: "accepted", binding: pending.binding,
    billing: { acceptedSubmissions: 1, chargedCount: 0 } });
  expect((await send()).remoteTaskId).toBe(retry.remoteTaskId);
  expect(JSON.parse(raw()).service).toMatchObject({ acceptedSubmissions: 3, submitAttempts: attempts + 1, peakConcurrency: 2 });
  expect(first.history()).toHaveLength(3);
});

function desktopRehearsal() {
  const { runtime, key, submit } = rehearsal(fixture(true));
  const { payload, digest } = offlineReceipt(submit.plan, submit.confirmedDigest);
  const initial = createTaskRecord(buildTaskDispatchBinding({ ...payload, requestFingerprint: digest }), now());
  const pending = { ...initial, id: "task-" + digest, failureCode: "concurrency_full" };
  const accepted: TaskRecord = { ...initial, id: pending.id, status: "accepted", remoteTaskId: "mock-remote-3",
    billing: { acceptedSubmissions: 1, chargedCount: 0 } };
  const ready: TaskRecord = { ...accepted, status: "result_ready", remoteProgress: 100,
    updatedAt: "1798156800.123Z", result: { mediaKind: "video", source: "mock_service", mediaUri: "mock://result/mock-remote-3" } };
  const native = nativeQueue();
  native.submit.mockResolvedValue({ task: accepted, acceptedSubmissions: 3, concurrency: 2 });
  native.query.mockResolvedValue({ task: accepted, acceptedSubmissions: 3 });
  const env = { ...runtime, native };
  return { env, native, pending, accepted, ready, submit, key, send: () => runOfflineOperation(env, submit),
    step: (action: RehearsalAction) => runOfflineOperation(env, { key, action }) };
}

it("only retries confirmed native capacity or storage failures after checking the original receipt", async () => {
  for (const code of ["concurrency_full", "receipt_storage_unavailable", "ipc_unknown"]) {
    const { native, pending, accepted, send, step } = desktopRehearsal();
    if (code === "concurrency_full") {
      native.submit.mockResolvedValueOnce({ task: pending, acceptedSubmissions: 2, concurrency: 2 });
      native.lookup.mockResolvedValue({ task: pending, acceptedSubmissions: 2 });
    } else {
      native.submit.mockRejectedValueOnce({ code, message: "private error" });
      native.lookup.mockResolvedValue(null);
    }
    expect((await send()).failureCode).toBe(code);
    expect((await step("query")).billing.acceptedSubmissions).toBe(0);
    expect(native.submit).toHaveBeenCalledTimes(1);
    const retry = await send();
    expect(native.lookup).toHaveBeenCalledTimes(2);
    if (code === "ipc_unknown") {
      expect(retry.status).toBe("submit_unknown");
      expect(native.submit).toHaveBeenCalledTimes(1);
    } else {
      expect(retry.remoteTaskId).toBe(accepted.remoteTaskId);
      expect((await send()).billing).toMatchObject({ acceptedSubmissions: 1, chargedCount: 0 });
      expect(native.submit).toHaveBeenCalledTimes(2);
      expect(native.submit.mock.calls[1]).toEqual(native.submit.mock.calls[0]);
    }
  }
});

it("anchors expiry to native completion even after losing the reply or the WebView cache", async () => {
  const { native, env, key, ready, submit, send, step } = desktopRehearsal();
  await send();
  native.advance.mockRejectedValueOnce(new Error("reply lost"));
  expect((await step("finish")).failureCode).toBe("ipc_unknown");
  native.query.mockResolvedValue({ task: ready, acceptedSubmissions: 3 });
  const later = { ...env, now: () => "2026-12-26T00:00:00.123Z" };
  const expired = await runOfflineOperation(later, { key, action: "query" });
  expect(expired).toMatchObject({ status: "expired", expiresAt: later.now() });
  native.submit.mockResolvedValueOnce({ task: ready, acceptedSubmissions: 3, concurrency: 0 });
  const fresh = { ...later, store: rehearsal(fixture(true)).runtime.store };
  await runOfflineOperation(fresh, submit);
  expect((await runOfflineOperation(fresh, { key, action: "download" })).status).toBe("expired");
});

it("keeps valid native progress when a concurrent query only changed the attempt log", async () => {
  vi.stubGlobal("navigator", {});
  for (const action of ["start", "finish", "cancel"] as const) {
    const { native, accepted, ready, send, step } = desktopRehearsal();
    await send();
    const status = action === "finish" ? "result_ready" : action === "cancel" ? "cancel_pending" : "running";
    native.advance.mockResolvedValue({ task: action === "finish" ? ready : { ...accepted, status: "running", remoteProgress: 50 }, acceptedSubmissions: 3 });
    native.cancel.mockResolvedValue({ status: "cancel_pending", remoteTaskId: accepted.remoteTaskId });
    native.query.mockResolvedValueOnce({ task: accepted, acceptedSubmissions: 3 })
      .mockResolvedValueOnce({ task: { ...accepted, status: "cancel_pending" }, acceptedSubmissions: 3 });
    const [, changed] = await Promise.all([step("query"), step(action)]);
    expect(changed.status).toBe(status);
  }
});

it("reconciles native acceptance without resending on lookup failure, mismatch, or a missing capacity receipt", async () => {
  const { native, accepted, pending, submit, env, send } = desktopRehearsal();
  native.submit.mockResolvedValueOnce({ task: pending, acceptedSubmissions: 2, concurrency: 2 });
  await send();
  await expect(runOfflineOperation(env, { ...submit, confirmedDigest: undefined })).rejects.toThrow("offline_authorization_required");
  expect(native.lookup).not.toHaveBeenCalled();
  const mismatch = { ...pending, binding: { ...pending.binding, budgetLimit: { ...pending.binding.budgetLimit, maxAmount: 7 } } };
  native.lookup.mockRejectedValueOnce({ code: "receipt_storage_unavailable", message: "private" })
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ task: mismatch, acceptedSubmissions: 2 })
    .mockResolvedValueOnce({ task: accepted, acceptedSubmissions: 3 });
  for (const issue of ["ipc_unknown", "unconfirmed", "unconfirmed"]) {
    expect((await send()).failureCode).toBe(issue);
  }
  expect((await send()).remoteTaskId).toBe(accepted.remoteTaskId);
  expect(native.submit).toHaveBeenCalledTimes(1);
  expect(native.lookup).toHaveBeenCalledTimes(4);
  expect(env.store.getItem("zsx.offline.native.v1")).not.toContain("private");
});

it("recovers a lost native capacity rejection only after lookup and a new confirmation", async () => {
  const { native, pending, send, step } = desktopRehearsal();
  native.submit.mockRejectedValueOnce(new Error("reply lost"));
  native.lookup.mockResolvedValue({ task: pending, acceptedSubmissions: 2 });
  expect((await send()).failureCode).toBe("ipc_unknown");
  expect((await step("query")).failureCode).toBe("concurrency_full");
  expect(native.submit).toHaveBeenCalledTimes(1);
  expect((await send()).status).toBe("accepted");
  expect(native.lookup).toHaveBeenCalledTimes(2);
  expect(native.submit).toHaveBeenCalledTimes(2);
});

it("rejects malformed native completion times and never extends a deadline on a repeated reply", async () => {
  const { native, ready, send, step } = desktopRehearsal();
  await send();
  for (const updatedAt of ["not a timestamp", "1Z", "2026-02-30T00:00:00.000Z"]) {
    native.query.mockResolvedValueOnce({ task: { ...ready, updatedAt }, acceptedSubmissions: 3 });
    expect(await step("query")).toMatchObject({ status: "accepted", failureCode: "invalid_result" });
    expect((await step("download")).result).toBeUndefined();
  }
  native.query.mockResolvedValueOnce({ task: ready, acceptedSubmissions: 3 })
    .mockResolvedValueOnce({ task: { ...ready, updatedAt: "2026-12-25T02:00:00.000Z" }, acceptedSubmissions: 3 });
  const first = await step("query");
  expect(first.expiresAt).toBe("2026-12-26T00:00:00.123Z");
  expect((await step("query")).expiresAt).toBe(first.expiresAt);
});

it.each([false, true])("restores a missing native result cache with download first = %s", async (downloadFirst) => {
  const { native, env, ready, send, step } = desktopRehearsal();
  await send();
  native.query.mockResolvedValue({ task: ready, acceptedSubmissions: 1 });
  const { expiresAt } = await step("query");
  const name = "zsx.offline.native.v1";
  const snapshot = JSON.parse(env.store.getItem(name)!);
  expect(snapshot.service.tasks).toHaveLength(1);
  expect(snapshot.service.acceptedSubmissions).toBe(1);
  snapshot.service.tasks = [];
  env.store.setItem(name, JSON.stringify(snapshot));
  if (downloadFirst) {
    expect((await step("download")).status).toBe("download_failed");
    native.query.mockResolvedValueOnce({ task: { ...ready, remoteTaskId: "mock-remote-4" } });
    expect((await step("query")).failureCode).toBe("unconfirmed");
    native.query.mockResolvedValueOnce({ task: { ...ready, result: { ...ready.result, mediaKind: "image" } }, acceptedSubmissions: 1 });
    expect((await step("query")).failureCode).toBe("invalid_result");
    expect(JSON.parse(env.store.getItem(name)!).service.tasks).toHaveLength(0);
  }
  native.query.mockResolvedValue({ task: { ...ready, updatedAt: "2026-12-25T02:00:00.000Z" }, acceptedSubmissions: 1 });
  const status = downloadFirst ? "download_failed" : "result_ready";
  expect(await step("query")).toMatchObject({ status, expiresAt });
  expect(await step("query")).toMatchObject({ status, expiresAt });
  const restored = JSON.parse(env.store.getItem(name)!).service;
  expect(restored.tasks).toMatchObject([{ remoteTaskId: ready.remoteTaskId, acceptedSubmissionIndex: 3 }]);
  expect(restored.acceptedSubmissions).toBe(snapshot.service.acceptedSubmissions);
  expect(await step("download")).toMatchObject({ status: "archived", result: ready.result,
    billing: { acceptedSubmissions: 1, chargedCount: 0 } });
  expect(native.submit).toHaveBeenCalledTimes(1);
});

it("rejects an expired native result while recovering a failed download", async () => {
  const { native, ready, env, key, send, step } = desktopRehearsal();
  await send();
  native.query.mockResolvedValueOnce({ task: ready, acceptedSubmissions: 1 });
  const first = await step("query");
  const failed = await runOfflineOperation({ ...env, config: { simulateDownloadFailure: true } }, { key, action: "download" });
  expect(failed.status).toBe("download_failed");
  const expired = await runOfflineOperation({ ...env, now: () => first.expiresAt! }, { key, action: "query" });
  expect(expired.status).toBe("expired");
  expect((await step("download")).result).toBeUndefined();
  expect(native.query).toHaveBeenCalledTimes(1);
  expect(native.submit).toHaveBeenCalledTimes(1);
});
