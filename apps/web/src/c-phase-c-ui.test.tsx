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
  const [project] = useState<Project>(() => createDefaultStudioProject());
  return (
    <TaskQueuePanel
      locale="zh-CN"
      project={project}
      registry={registry}
      {...(client !== undefined ? { client } : {})}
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
  it("keeps the current queue on malformed restart data and only offers download when ready", () => {
    render(<TaskHarness />);
    fireEvent.click(screen.getByTestId("task-queue-dispatch-btn"));
    expect(screen.getByTestId(/^task-download-/).hasAttribute("disabled")).toBe(true);
    for (const value of ["{invalid", "null", '{"tasks":[{}]}']) {
      fireEvent.change(screen.getByTestId("task-queue-restart-json"), { target: { value } });
      fireEvent.click(screen.getByTestId("task-queue-resume-btn"));
      expect(screen.getByTestId("task-queue-notice").textContent).toContain("保留当前队列");
      expect(screen.getByTestId(/^task-status-/).textContent).toContain("已接单");
    }
    fireEvent.click(screen.getByTestId(/^task-advance-/));
    expect(screen.getByTestId(/^task-download-/).hasAttribute("disabled")).toBe(false);
  });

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
    expect(cancelBtn.hasAttribute("disabled")).toBe(true);
    // Download after advancing to result_ready
    fireEvent.click(screen.getByTestId(/^task-advance-/));
    fireEvent.click(screen.getByTestId(/^task-download-/));
    expect(screen.getByTestId(/^task-status-/).textContent).toContain("已归档");
    expect(cancelBtn.hasAttribute("disabled")).toBe(true);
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
  it("keeps the clip trim independent of analysis and leaves an implicit out point speed-dependent", () => {
    const project = buildUmbrellaHandoverProject();
    const shot = project.shots[0]!;
    const clip = project.timeline.clips[0]!;
    clip.inSec = 2.5 / 24;
    clip.speed = 0.75;
    delete clip.outSec;
    shot.videoAnalysis = {
      cutPoints: [], keyframes: [], manualSupplements: [], sourceDurationSec: 6,
      sourceInSec: 0, sourceOutSec: 6, timebase: { fps: 25, ticksPerSecond: 1000 },
      originalFileRetained: true, originalEditAborted: false, decodeFailed: false, fallbackMode: "none",
    };
    let saved = project;
    const panel = () => (
      <VideoReversePanel locale="zh-CN" project={saved} shot={saved.shots[0]!} onProjectChange={(update) => { saved = update(saved); }} />
    );
    const { rerender } = render(panel());
    fireEvent.change(screen.getByTestId("video-speed-input"), { target: { value: "0.5" } });
    fireEvent.click(screen.getByTestId("video-save-timing-btn"));
    expect.soft(saved.timeline.clips[0]).toEqual({ ...clip, speed: 0.5 });
    rerender(panel());
    expect((screen.getByTestId("video-out-sec-input") as HTMLInputElement).value).toBe(String(clip.inSec + 2));
    fireEvent.click(screen.getByTestId("video-manual-supplement-btn"));
    expect.soft(saved.shots[0]!.videoAnalysis?.timebase).toEqual(shot.videoAnalysis.timebase);
    expect.soft(saved.shots[0]!.videoAnalysis?.fps).toBe(25);
    rerender(panel());
    fireEvent.change(screen.getByTestId("video-out-sec-input"), { target: { value: "3.125" } });
    fireEvent.click(screen.getByTestId("video-save-timing-btn"));
    expect(saved.timeline.clips[0]!.outSec).toBe(3.125);
    expect(saved.shots[0]!.videoAnalysis?.manualSupplements).toEqual([3.75]);
  });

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

describe("P1-4 cross-shot & cross-project isolation regression tests", () => {
  function TwoShotProjectHarness() {
    const base = buildUmbrellaHandoverProject();
    const [project, setProject] = useState<Project>(base);
    const [shotId, setShotId] = useState("shot-1");
    const shot = project.shots.find((s) => s.id === shotId) ?? project.shots[0]!;
    return (
      <div>
        <button type="button" data-testid="pick-shot-1" onClick={() => setShotId("shot-1")}>shot-1</button>
        <button type="button" data-testid="pick-shot-2" onClick={() => setShotId("shot-2")}>shot-2</button>
        <VideoReversePanel locale="zh-CN" project={project} shot={shot} onProjectChange={(updater) => setProject(updater)} />
        <div data-testid="project-state-json">{JSON.stringify(project.shots.map((s) => ({ id: s.id, inSec: project.timeline.clips.find((c) => c.shotId === s.id)?.inSec, speed: project.timeline.clips.find((c) => c.shotId === s.id)?.speed, intent: s.videoIntent })))}</div>
      </div>
    );
  }

  it("switching shots without key does not write previous shot's fields into the next shot", async () => {
    render(<TwoShotProjectHarness />);
    // On shot-1, change inSec and speed, then SAVE to shot-1.
    fireEvent.change(screen.getByTestId("video-in-sec-input"), { target: { value: "0.75" } });
    fireEvent.change(screen.getByTestId("video-speed-input"), { target: { value: "1.5" } });
    fireEvent.click(screen.getByTestId("video-save-timing-btn"));
    await waitFor(() => expect(screen.getByTestId("video-timing-summary").textContent).toContain("src: 18-"));

    // Switch to shot-2 (its persisted inSec=0, speed=1). Inputs must immediately reflect shot-2, NOT shot-1.
    fireEvent.change(screen.getByTestId("video-manual-time-input"), { target: { value: "2.5" } });
    fireEvent.click(screen.getByTestId("pick-shot-2"));
    expect((screen.getByTestId("video-manual-time-input") as HTMLInputElement).value).toBe("3.75");
    await waitFor(() => expect((screen.getByTestId("video-in-sec-input") as HTMLInputElement).value).toBe("0"));
    expect((screen.getByTestId("video-speed-input") as HTMLInputElement).value).toBe("1");

    // Click save on shot-2 without edits -> must write shot-2's own values, and NEVER touch shot-1.
    fireEvent.click(screen.getByTestId("video-save-timing-btn"));
    await waitFor(() => {
      const state = JSON.parse(screen.getByTestId("project-state-json").textContent ?? "[]") as Array<{ id: string; inSec: number; speed: number }>;
      const s1 = state.find((x) => x.id === "shot-1")!;
      const s2 = state.find((x) => x.id === "shot-2")!;
      expect(s1.inSec).toBe(0.75);
      expect(s1.speed).toBe(1.5);
      expect(s2.inSec).toBe(0);
      expect(s2.speed).toBe(1);
    });
  });

  it("TaskQueuePanel resets backfillShotId and backfills on project change without leaking to other projects", () => {
    function SwitchProjectHarness() {
      const [proj, setProj] = useState<Project>(() => buildUmbrellaHandoverProject());
      return (
        <div>
          <button type="button" data-testid="switch-proj-btn" onClick={() => setProj({ ...createDefaultStudioProject(), id: "proj-b" })}>switch</button>
          <TaskQueuePanel locale="zh-CN" project={proj} registry={registry} />
        </div>
      );
    }
    render(<SwitchProjectHarness />);
    const initialSelect = screen.getByTestId("task-queue-shot-select") as HTMLSelectElement;
    expect(initialSelect.value).toBe("shot-1");
    fireEvent.change(initialSelect, { target: { value: "shot-3" } });
    fireEvent.change(screen.getByTestId("offline-backfill-uri"), { target: { value: "https://cdn.example.com/a.mp4" } });
    fireEvent.click(screen.getByTestId("offline-backfill-btn"));
    expect(screen.getByTestId("offline-delivery-summary").textContent).toContain("backfilled: 1");

    fireEvent.change(initialSelect, { target: { value: "shot-2" } });
    expect((screen.getByTestId("offline-backfill-uri") as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByTestId("switch-proj-btn"));
    const nextSelect = screen.getByTestId("task-queue-shot-select") as HTMLSelectElement;
    // New project is proj-b; selected shot resets to its own first shot (not shot-3 from old project) and old backfill is not counted.
    expect(nextSelect.value).toBe(createDefaultStudioProject().shots[0]!.id);
    expect(screen.getByTestId("offline-delivery-summary").textContent).toContain("backfilled: 0");
  });

  it("EpisodicAssetPanel derives default asset & version dynamically from current project.assetVersions", () => {
    function CustomAssetHarness() {
      const [proj, setProj] = useState<Project>(() => {
        const base = buildUmbrellaHandoverProject();
        return {
          ...base,
          id: "proj-custom-assets",
          assetVersions: [
            { id: "char-x@v1", assetId: "char-x", assetKind: "character" as const, version: "v1", createdAt: FIXED_NOW, elements: ["D1.ROLE.HUMAN.AGE.young_adult"] },
            { id: "char-x@v2", assetId: "char-x", assetKind: "character" as const, version: "v2", createdAt: FIXED_NOW, elements: ["D1.ROLE.HUMAN.AGE.young_adult"] },
          ],
        };
      });
      return (
        <div>
          <button type="button" data-testid="strip-assets-btn" onClick={() => setProj((p) => ({ ...p, assetVersions: [] }))}>strip</button>
          <EpisodicAssetPanel locale="zh-CN" project={proj} registry={registry} />
        </div>
      );
    }
    render(<CustomAssetHarness />);
    expect((screen.getByTestId("asset-select") as HTMLSelectElement).value).toBe("char-x");
    expect((screen.getByTestId("asset-target-version-select") as HTMLSelectElement).value).toBe("char-x@v2");
    // Removing assets clears selection cleanly (no stale invalid assetId crash).
    fireEvent.click(screen.getByTestId("strip-assets-btn"));
    expect((screen.getByTestId("asset-select") as HTMLSelectElement).value).toBe("");
  });

  it("VideoReversePanel passes caller registry to compile check (no hardcoded supplemental-only prompt dependency)", () => {
    render(<EpisodicHarness />);
    expect(screen.getByTestId("episodic-d4-check").textContent).toContain("D4 isolated: yes");
  });
});

describe("P2-1 EpisodicAssetPanel uses the passed registry prop", () => {
  it("invokes the exact registry instance supplied via props during compile check", () => {
    let getElementCalls = 0;
    const tracked = new Proxy(registry, {
      get(target, prop, receiver) {
        if (prop === "getElement") {
          return (id: string) => {
            getElementCalls += 1;
            return target.getElement(id);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    render(<EpisodicAssetPanel locale="zh-CN" project={buildUmbrellaHandoverProject()} registry={tracked} onProjectChange={() => {}} />);
    expect(getElementCalls).toBeGreaterThan(0);
  });
});
