import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type { CompileResult } from "@zsx/compiler";
import { describe, expect, it, vi } from "vitest";
import {
  createTauriTaskQueueBridge,
  DesktopTaskQueueError,
  DEFAULT_DESKTOP_SHELL_CONFIG,
} from "./index.js";

describe("C1/T16 desktop task queue bridge (Rust IPC contract)", () => {
  it("keeps maxConcurrentJobs <= 2 and paid dispatch disabled", () => {
    expect(DEFAULT_DESKTOP_SHELL_CONFIG.maxConcurrentJobs).toBeLessThanOrEqual(2);
    expect(DEFAULT_DESKTOP_SHELL_CONFIG.allowPaidApiDispatch).toBe(false);
  });

  it("routes submit/query/cancel/resume/ffmpeg preview through Tauri commands without secrets", async () => {
    const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
      if (cmd === "desktop_task_queue_submit") {
        return {
          task: {
            id: "task-1",
            projectId: "p1",
            shotId: "s1",
            status: "accepted",
            binding: {
              idempotencyKey: "idem-1",
              projectId: "p1",
              shotId: "s1",
              requestFingerprint: "fp",
              prompt: "雨夜",
              params: {},
              targetModel: "kling",
              budgetLimit: { known: false },
              authorizationScope: { projectId: "p1", shotId: "s1", allowPaid: false, allowNetwork: false, operator: "user" },
            },
            provider: "mock-local",
            remoteTaskId: "mock-remote-1",
            remoteProgress: 10,
            attempts: [],
            billing: { acceptedSubmissions: 1, chargedCount: 1 },
            createdAt: "2026-12-25T00:00:00.000Z",
            updatedAt: "2026-12-25T00:00:00.000Z",
          },
          acceptedSubmissions: 1,
          concurrency: 1,
        };
      }
      if (cmd === "desktop_task_queue_cancel") {
        return { status: "cancel_pending", remoteTaskId: "mock-remote-1" };
      }
      if (cmd === "desktop_task_queue_resume") {
        return { resumed: ["mock-remote-1"], chargedDuringResume: 0 };
      }
      if (cmd === "desktop_ffmpeg_probe") {
        return { available: true, durationSec: 4, width: 640, height: 360, fps: 24, hasAudio: true, audioChannels: 1 };
      }
      if (cmd === "desktop_ffmpeg_preview_compose") {
        return { ok: true, outputPath: "/tmp/preview.mp4", durationSec: 4, width: 640, height: 360, fps: 24, hasAudio: true, probe: { available: true, durationSec: 4, width: 640, height: 360, fps: 24, hasAudio: true } };
      }
      throw new Error(`Unexpected command ${cmd}`);
    });
    const bridge = createTauriTaskQueueBridge(invoke as never);
    const compiled: CompileResult = { model: "kling", prompt: "雨夜递伞", params: { duration: 4 }, warnings: [], blocked: [] };
    const submitted = await bridge.submit({
      compiled,
      projectId: "p1",
      shotId: "s1",
      idempotencyKey: "idem-1",
      targetModel: "kling",
    });
    expect(submitted.task.status).toBe("accepted");
    expect(submitted.task.billing.chargedCount).toBe(1);
    expect(submitted.concurrency).toBeLessThanOrEqual(2);
    const cancelled = await bridge.cancel("task-1");
    expect(cancelled.status).toBe("cancel_pending");
    const resumed = await bridge.resume();
    expect(resumed.chargedDuringResume).toBe(0);
    const probe = await bridge.ffmpegProbe("/tmp/preview.mp4");
    expect(probe.available).toBe(true);
    expect(probe.hasAudio).toBe(true);
    const composed = await bridge.composePreview({
      outputPath: "/tmp/preview.mp4",
      durationSec: 4,
      width: 640,
      height: 360,
      fps: 24,
      withAudio: true,
    });
    expect(composed.ok).toBe(true);
    expect(composed.probe?.durationSec).toBe(4);
    const submitArgs = invoke.mock.calls.find(([cmd]) => cmd === "desktop_task_queue_submit")?.[1] as Record<string, unknown>;
    expect(JSON.stringify(submitArgs)).not.toContain("apiKey");
    expect(JSON.stringify(submitArgs)).not.toContain("secret");
  });

  it("refuses blocked compiled jobs and paid dispatch scope before invoking IPC", async () => {
    const invoke = vi.fn(async () => {
      throw new Error("should not be called");
    });
    const bridge = createTauriTaskQueueBridge(invoke as never);
    const blocked: CompileResult = {
      model: "kling",
      prompt: "",
      params: {},
      warnings: [],
      blocked: [{ ruleId: "COMPLIANCE_BLOCKED", message: "blocked" }],
    };
    await expect(
      bridge.submit({ compiled: blocked, projectId: "p1", shotId: "s1", idempotencyKey: "k1", targetModel: "kling" }),
    ).rejects.toBeInstanceOf(DesktopTaskQueueError);
    expect(invoke).not.toHaveBeenCalled();
    const valid: CompileResult = { model: "kling", prompt: "雨夜", params: {}, warnings: [], blocked: [] };
    await expect(
      bridge.submit({ compiled: valid, projectId: "p1", shotId: "s1", idempotencyKey: "k2", targetModel: "kling", allowPaid: true }),
    ).rejects.toBeInstanceOf(DesktopTaskQueueError);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("refuses a non-empty draft before IPC but allows an ordinary warning", async () => {
    const invoke = vi.fn().mockResolvedValue({ taskId: "task-1" });
    const bridge = createTauriTaskQueueBridge(invoke);
    const job = { projectId: "p1", shotId: "s1", idempotencyKey: "draft-test", targetModel: "kling" } as const;
    const issue = { code: "REQUIRED_INPUT_MISSING", message: "i2v requires first_frame" };
    const compiled: CompileResult = {
      model: "kling", prompt: "雨夜递伞", params: {}, warnings: [issue], blocked: [], productionIssues: [issue],
    };
    await expect(bridge.submit({ ...job, compiled })).rejects.toMatchObject({ code: "dispatch_blocked" });
    expect(invoke).not.toHaveBeenCalled();
    await bridge.submit({
      ...job,
      compiled: { ...compiled, productionIssues: [], warnings: [{ code: "R8_DURATION_CLAMPED", message: "5s → 6s" }] },
    });
    expect(invoke).toHaveBeenCalledOnce();
  });

  it("allows canonical local drive paths but rejects shares, devices and traversal before IPC", async () => {
    const invoke = vi.fn().mockResolvedValue({ available: false });
    const bridge = createTauriTaskQueueBridge(invoke);
    for (const path of ["C:\\Temp\\clip.mp4", "\\\\?\\C:\\Temp\\clip.mp4"]) {
      await bridge.ffmpegProbe(path);
      expect(invoke).toHaveBeenLastCalledWith("desktop_ffmpeg_probe", { path });
    }
    for (const path of ["C:\\Temp\\..\\clip.mp4", "\\\\server\\share\\clip.mp4", "\\\\.\\PIPE\\clip.mp4"]) {
      await expect(bridge.ffmpegProbe(path)).rejects.toMatchObject({ code: "invalid_path" });
    }
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("normalizes structured Rust errors and never leaks secrets", async () => {
    const invoke = vi.fn(async () => {
      throw { code: "ffmpeg_missing", message: "ffmpeg not installed; retained original assets" };
    });
    const bridge = createTauriTaskQueueBridge(invoke as never);
    await expect(bridge.ffmpegProbe("/tmp/x.mp4")).rejects.toMatchObject({ code: "ffmpeg_missing" });
  });
});

describe("D1/T19 offline receipts", () => {
  const digest = "a".repeat(64);
  const receipt = {
    projectId: "b".repeat(64), shotId: "c".repeat(64), idempotencyKey: "d1:" + digest,
    targetModel: "qwen_image", prompt: "offline:" + digest,
    params: { model: "qwen-image-2.0-pro-2026-04-22", copies: 1, scope: "offline_text_only" },
    budgetAmount: 0.5, currency: "CNY", allowPaid: false, allowNetwork: false,
  } as const;

  it("submits only receipts and resolves lost acknowledgements by lookup without resubmitting", async () => {
    const accepted = { task: { id: "task-1", status: "accepted" }, acceptedSubmissions: 1 };
    const invoke = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(accepted)
      .mockResolvedValueOnce(accepted).mockResolvedValueOnce({ ...accepted, task: { id: "task-1", status: "result_ready" } });
    const bridge = createTauriTaskQueueBridge(invoke);
    const idempotencyKey = receipt.idempotencyKey;
    expect(await bridge.lookup(idempotencyKey)).toBeNull();
    await bridge.submit(receipt);
    expect(await bridge.lookup(idempotencyKey)).toEqual(accepted);
    expect((await bridge.advance("task-1", 100)).task.status).toBe("result_ready");
    expect(invoke.mock.calls).toEqual([
      ["desktop_task_queue_lookup", { idempotencyKey }],
      ["desktop_task_queue_submit", { payload: receipt }],
      ["desktop_task_queue_lookup", { idempotencyKey }],
      ["desktop_task_queue_advance", { taskId: "task-1", progress: 100 }],
    ]);
    const video = { ...receipt, targetModel: "wan", params: { ...receipt.params, model: "wan2.7-t2v-2026-06-12" }, budgetAmount: 6 } as const;
    await bridge.submit(video);
    expect(invoke).toHaveBeenLastCalledWith("desktop_task_queue_submit", { payload: video });
    await bridge.advance("task-2", 0);
    expect(invoke).toHaveBeenLastCalledWith("desktop_task_queue_advance", { taskId: "task-2", progress: 0 });
  });

  it("exposes lookup and advance in the actual WebView initialization script", async () => {
    const source = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
    const script = source.split('const DESKTOP_BRIDGE_INIT_SCRIPT: &str = r#"')[1]?.split('"#;')[0];
    if (!script) throw new Error("Desktop injection script missing");
    const invoke = vi.fn().mockResolvedValue(null);
    const window = { __TAURI_INTERNALS__: { invoke } };
    runInNewContext(script, { window });
    const { taskQueue } = Reflect.get(window, "__ZSX_PLATFORM_BRIDGE__");
    await taskQueue.submit(receipt);
    await taskQueue.lookup(receipt.idempotencyKey);
    await taskQueue.cancel("task-1");
    await taskQueue.advance("task-1", 0);
    await taskQueue.query("task-1");
    await taskQueue.resume();
    expect(invoke.mock.calls).toEqual([
      ["desktop_task_queue_submit", { payload: receipt }],
      ["desktop_task_queue_lookup", { idempotencyKey: receipt.idempotencyKey }],
      ["desktop_task_queue_cancel", { taskId: "task-1" }],
      ["desktop_task_queue_advance", { taskId: "task-1", progress: 0 }],
      ["desktop_task_queue_query", { taskId: "task-1" }],
      ["desktop_task_queue_resume", {}],
    ]);
  });

  it("rejects invalid receipt fields and progress before IPC", async () => {
    const invoke = vi.fn();
    const bridge = createTauriTaskQueueBridge(invoke);
    for (const patch of [
      { prompt: "private" }, { projectId: "p1" }, { shotId: digest.toUpperCase() }, { negative: "private" },
      { params: { ...receipt.params, url: "private" } }, { params: { ...receipt.params, copies: 2 } },
      { allowNetwork: true }, { allowPaid: true }, { budgetAmount: Number.NaN }, { budgetAmount: 0 },
      { targetModel: "wan" }, { idempotencyKey: "d1:" + "d".repeat(64) },
    ]) {
      // Simulate a WebView mutating a valid message before it crosses the IPC boundary.
      const malformed = { ...receipt };
      Object.assign(malformed, patch);
      await expect(bridge.submit(malformed)).rejects.toMatchObject({ code: "invalid_receipt" });
    }
    await expect(bridge.lookup("not-a-receipt")).rejects.toMatchObject({ code: "invalid_receipt" });
    for (const progress of [Number.NaN, -1, 101]) {
      await expect(bridge.advance("task-1", progress)).rejects.toMatchObject({ code: "invalid_progress" });
    }
    expect(invoke).not.toHaveBeenCalled();
  });
});
