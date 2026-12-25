// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { createLexiconRegistry } from "@zsx/lexicon";
import type { Project } from "@zsx/spec";
import { STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import { createDefaultStudioProject } from "./store/local-project-store.js";
import { TaskQueuePanel } from "./components/TaskQueuePanel.js";
import { EpisodicAssetPanel, VideoReversePanel } from "./components/EpisodicVideoPanels.js";
import { buildUmbrellaHandoverProject } from "./utils/episodic-assets.js";
import { createMockTaskQueueClient } from "./utils/task-queue-client.js";
import { createMockServiceState } from "./utils/task-queue.js";

afterEach(() => cleanup());

const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
const FIXED_NOW = "2026-12-25T00:00:00.000Z";

function TaskHarness({ client }: { readonly client?: ReturnType<typeof createMockTaskQueueClient> }) {
  const [project, setProject] = useState<Project>(() => createDefaultStudioProject());
  return (
    <TaskQueuePanel
      locale="zh-CN"
      project={project}
      registry={registry}
      {...(client !== undefined ? { client } : {})}
      onProjectChange={(updater) => setProject(updater)}
    />
  );
}

function EpisodicHarness() {
  const [project, setProject] = useState<Project>(() => buildUmbrellaHandoverProject());
  return (
    <EpisodicAssetPanel
      locale="zh-CN"
      project={project}
      registry={registry}
      onProjectChange={(updater) => setProject(updater)}
    />
  );
}

function VideoHarness() {
  const [project, setProject] = useState<Project>(() => buildUmbrellaHandoverProject());
  const shot = project.shots[0]!;
  return (
    <VideoReversePanel
      locale="zh-CN"
      project={project}
      shot={shot}
      onProjectChange={(updater) => setProject(updater)}
    />
  );
}

describe("C1/T16 TaskQueuePanel UI", () => {
  it("dispatches mock tasks, shows cancel_pending, downloads and records manual external backfill", async () => {
    const service = createMockServiceState();
    const client = createMockTaskQueueClient({ tasks: [], service }, { config: { simulateCancelPending: true }, now: () => FIXED_NOW });
    render(<TaskHarness client={client} />);
    expect(screen.getByTestId("task-queue-concurrency").textContent).toBe("0/2");
    fireEvent.click(screen.getByTestId("task-queue-dispatch-btn"));
    await waitFor(() => expect(screen.getByTestId("task-queue-list").children.length).toBe(1));
    expect(screen.getByTestId("task-queue-concurrency").textContent).toBe("1/2");
    expect(screen.getByTestId("task-queue-notice").textContent).toContain("已接单");
    // Cancel -> cancel_pending is visible
    const cancelBtn = screen.getByTestId(/^task-cancel-/);
    fireEvent.click(cancelBtn);
    expect(screen.getByTestId(/^task-status-/).textContent).toContain("取消待确认");
    expect(screen.getByTestId("task-queue-list").textContent).toContain("等待远端确认");
    // Download after advancing to result_ready
    fireEvent.click(screen.getByTestId(/^task-advance-/));
    fireEvent.click(screen.getByTestId(/^task-download-/));
    expect(screen.getByTestId(/^task-status-/).textContent).toContain("已归档");
    // Manual external backfill
    fireEvent.change(screen.getByTestId("offline-backfill-uri"), { target: { value: "https://cdn.example.com/result.mp4" } });
    fireEvent.click(screen.getByTestId("offline-backfill-btn"));
    await waitFor(() => expect(screen.getByTestId("offline-delivery-summary").textContent).toContain("backfilled: 1"));
  });

  it("shows submit_unknown feedback and resumes after restart without double charge", async () => {
    const service = createMockServiceState();
    const client = createMockTaskQueueClient({ tasks: [], service }, { config: { simulateSubmitTimeout: true }, now: () => FIXED_NOW });
    render(<TaskHarness client={client} />);
    fireEvent.click(screen.getByTestId("task-queue-dispatch-btn"));
    await waitFor(() => expect(screen.getByTestId(/^task-status-/).textContent).toContain("提交未知"));
    expect(screen.getByTestId("task-queue-list").textContent).toContain("禁止盲目重发");
    expect(screen.getByTestId(/^task-billing-/).textContent).toContain("charged: 0");
    fireEvent.click(screen.getByTestId("task-queue-resume-btn"));
    expect(screen.getByTestId("task-queue-notice").textContent).toContain("续查期间新增扣费：0");
  });
});

describe("C2/T17 EpisodicAssetPanel UI", () => {
  it("shows episode -> scene hierarchy, previews update impact and protects finalized shots", async () => {
    render(<EpisodicHarness />);
    expect(screen.getByTestId("episodic-consistency-badge").textContent).toBe("一致");
    expect(screen.getByTestId("episode-node-ep-1").textContent).toContain("ns-handover");
    expect(screen.getByTestId("narrative-scene-ns-lookback").textContent).toContain("flashback");
    // Finalize shot-1
    fireEvent.click(screen.getByTestId("finalize-shot-shot-1"));
    await waitFor(() => expect(screen.getByTestId("asset-update-scope-shot-1").textContent).toContain("finalized"));
    // Preview impact for asset-rain@v2: affected shots, finalized skipped
    fireEvent.click(screen.getByTestId("asset-preview-impact-btn"));
    expect(screen.getByTestId("asset-impact-summary").textContent).toContain("finalized skipped: shot-1");
    expect(screen.getByTestId("episodic-notice").textContent).toContain("已定版跳过 1 镜");
    // Apply to selected (shot-1 is finalized and must stay unchanged)
    fireEvent.click(screen.getByTestId("asset-apply-update-btn"));
    await waitFor(() => expect(screen.getByTestId("episodic-notice").textContent).toContain("跳过已定版 1 镜"));
    // Dependency manifest toggle
    fireEvent.click(screen.getByTestId("asset-manifest-toggle"));
    expect(screen.getByTestId("asset-manifest-json").textContent).toContain("asset-umbrella");
    // D4 isolation check in compile
    expect(screen.getByTestId("episodic-d4-check").textContent).toContain("D4 isolated: yes");
  });

  it("allows choosing a separate continuity anchor for flashback scenes", async () => {
    render(<EpisodicHarness />);
    const select = screen.getByTestId("continuity-anchor-select-ns-lookback") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "" } });
    await waitFor(() => expect(screen.getByTestId("continuity-resolved-ns-lookback").textContent).toBe("explicit_required"));
    fireEvent.change(select, { target: { value: "ns-handover" } });
    await waitFor(() => expect(screen.getByTestId("continuity-resolved-ns-lookback").textContent).toBe("ns-handover"));
  });
});

describe("C3/T18 VideoReversePanel UI", () => {
  it("supports decoupled intents, manual supplement, decode-failure fallback and timing persistence", async () => {
    render(<VideoHarness />);
    expect(screen.getByTestId("video-analysis-summary").textContent).toContain("cuts:");
    // Decoupled intent: borrow camera + change style only
    fireEvent.click(screen.getByTestId("video-intent-borrow-camera-rain-night-btn"));
    await waitFor(() => expect((screen.getByTestId("video-intent-borrow-camera") as HTMLInputElement).checked).toBe(true));
    expect((screen.getByTestId("video-intent-change-style") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId("video-intent-keep-original") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId("video-intent-borrow-motion") as HTMLInputElement).checked).toBe(false);
    // Manual supplement for fast-action scene
    fireEvent.change(screen.getByTestId("video-manual-time-input"), { target: { value: "3.75" } });
    fireEvent.click(screen.getByTestId("video-manual-supplement-btn"));
    await waitFor(() => expect(screen.getByTestId("video-analysis-summary").textContent).toContain("3.75*"));
    // Persist timing fields
    fireEvent.change(screen.getByTestId("video-in-sec-input"), { target: { value: "0.5" } });
    fireEvent.change(screen.getByTestId("video-out-sec-input"), { target: { value: "3.5" } });
    fireEvent.change(screen.getByTestId("video-speed-input"), { target: { value: "0.75" } });
    fireEvent.change(screen.getByTestId("video-volume-input"), { target: { value: "0.8" } });
    fireEvent.change(screen.getByTestId("video-interpolation-select"), { target: { value: "ease_out" } });
    fireEvent.change(screen.getByTestId("video-color-grade-input"), { target: { value: "rain_night" } });
    fireEvent.click(screen.getByTestId("video-save-timing-btn"));
    await waitFor(() => expect(screen.getByTestId("video-reverse-notice").textContent).toContain("已保存多轨道时间参数"));
    expect(screen.getByTestId("video-timing-summary").textContent).toContain("src: 12-84f");
    expect(screen.getByTestId("video-timing-summary").textContent).toContain("clip 0/action 1/camera 2/audio 3/subtitle 4");
    // Decode failure fallback
    fireEvent.click(screen.getByTestId("video-decode-failure-btn"));
    await waitFor(() => expect(screen.getByTestId("video-reverse-notice").textContent).toContain("保留原文件可回看"));
    expect(screen.getByTestId("video-analysis-summary").textContent).toContain("decodeFailed: true");
  });
});
