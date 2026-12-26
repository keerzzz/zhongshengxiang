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
