// @vitest-environment jsdom
import { createLexiconRegistry, type LexiconBundleInput } from "@zsx/lexicon";
import sampleLexicon from "@zsx/lexicon/fixtures/sample-lexicon.json" with { type: "json" };
import { ProjectSchema, stringifyProjectArchive, type Project } from "@zsx/spec";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileShellApp } from "./MobileShellApp.js";
import type { MobileShareBridge } from "./contract.js";

const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function buildTwentyShotMobileProject(): Project {
  const shots = Array.from({ length: 20 }, (_, idx) => {
    const num = idx + 1;
    const isScene1 = num <= 10;
    return {
      id: `shot-${num}`,
      name: { zh: `场${isScene1 ? 1 : 2}-镜${num}`, en: `S${isScene1 ? 1 : 2}-Shot${num}` },
      narrativeSceneId: isScene1 ? "ns-1" : "ns-2",
      elements: ["D1.ROLE.HUMAN.AGE.young_adult", "D1.ACT.EXPR.BASIC.JOY.smile_soft"],
      specs: {
        input_mode: "t2v" as const,
        aspect_ratio: "9:16",
        duration_and_fps: { duration_sec: 5 },
      },
      durationSec: 5,
      targetModel: "kling" as const,
      keyframes: [],
      ...(num === 1
        ? {
            controlPack: {
              firstFrameUri: SAMPLE_PNG_DATA_URL,
              width: 540,
              height: 960,
              aspectRatio: "9:16",
            },
          }
        : num === 2
          ? {
              controlPack: {
                firstFrameUri: "file:///Users/missing/corrupt.png",
                width: 540,
                height: 960,
                aspectRatio: "9:16",
              },
            }
          : num === 4
            ? {
                controlPack: {
                  firstFrameUri: "data:image/png;base64,NOT_AN_IMAGE",
                  width: 540,
                  height: 960,
                  aspectRatio: "9:16",
                },
              }
            : {}),
    };
  });

  return ProjectSchema.parse({
    id: "proj-mobile-20shot",
    name: { zh: "移动端 20 镜只读验收", en: "Mobile 20-Shot Readonly" },
    version: "0.1.0",
    characters: [],
    scenes: [],
    narrativeScenes: [
      { id: "ns-1", name: { zh: "第 1 场", en: "Scene 1" }, order: 0 },
      { id: "ns-2", name: { zh: "第 2 场", en: "Scene 2" }, order: 1 },
    ],
    shots,
    timeline: {
      fps: 24,
      aspectRatio: "9:16",
      clips: shots.map((s, idx) => ({ shotId: s.id, startSec: idx * 5, durationSec: 5 })),
    },
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.localStorage.clear();
  document.head.querySelectorAll('meta[name="color-scheme"]').forEach((el) => el.remove());
});

describe("@zsx/mobile MobileShellApp F3-F9 behavioral acceptance", () => {
  const registry = createLexiconRegistry(sampleLexicon as unknown as LexiconBundleInput);

  it("F3 & F4: advances playback clock, auto-switches shots across clip boundaries, pauses, stops at end, replays, and honors timeline clip order/duration", () => {
    vi.useFakeTimers();

    // Edited timeline: s2 (0.2s) plays FIRST, then s1 (0.3s) -> total 0.5s
    const reorderedProject = ProjectSchema.parse({
      id: "proj-two-shot-playback",
      name: { zh: "双镜播放验证", en: "Two Shot Playback" },
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "s1",
          name: { zh: "首镜头S1", en: "Shot S1" },
          elements: ["D1.ROLE.HUMAN.AGE.young_adult"],
          specs: { input_mode: "t2v", aspect_ratio: "9:16" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
          controlPack: {
            firstFrameUri: SAMPLE_PNG_DATA_URL,
            width: 540,
            height: 960,
            aspectRatio: "9:16",
          },
        },
        {
          id: "s2",
          name: { zh: "重排镜头S2", en: "Reordered S2" },
          elements: ["D1.ROLE.HUMAN.AGE.young_adult"],
          specs: { input_mode: "t2v", aspect_ratio: "9:16" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
          controlPack: {
            firstFrameUri: SAMPLE_PNG_DATA_URL,
            width: 540,
            height: 960,
            aspectRatio: "9:16",
          },
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "9:16",
        clips: [
          { shotId: "s2", startSec: 0, durationSec: 0.2 },
          { shotId: "s1", startSec: 0.2, durationSec: 0.3 },
        ],
      },
    });

    render(
      <MobileShellApp
        registry={registry}
        initialProject={reorderedProject}
        initialTab="preview"
        initialLocale="en-US"
      />,
    );

    // F4: starts on reordered s2 with edited total duration 0.5s, and renders actual preview image
    expect(screen.getByTestId("mobile-preview-active-shot").textContent).toBe("Reordered S2");
    expect(screen.getByTestId("mobile-preview-timecode").textContent).toBe("0.0s / 0.5s");
    expect(screen.getByTestId("mobile-preview-media-img")).toBeTruthy();

    // F3: Start playback -> advance 250ms -> automatically switches from s2 to s1!
    fireEvent.click(screen.getByTestId("mobile-preview-play-toggle"));
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(screen.getByTestId("mobile-preview-active-shot").textContent).toBe("Shot S1");
    expect(screen.getByTestId("mobile-preview-timecode").textContent).not.toBe("0.0s / 0.5s");

    // Pause -> advancing 200ms MUST NOT move timecode
    fireEvent.click(screen.getByTestId("mobile-preview-play-toggle"));
    const pausedTime = screen.getByTestId("mobile-preview-timecode").textContent;
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByTestId("mobile-preview-timecode").textContent).toBe(pausedTime);

    // Resume -> advance past end (400ms) -> stops cleanly at 0.5s and returns button to Play
    fireEvent.click(screen.getByTestId("mobile-preview-play-toggle"));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByTestId("mobile-preview-timecode").textContent).toBe("0.5s / 0.5s");
    expect(screen.getByTestId("mobile-preview-play-toggle").textContent).toContain("Play");

    // Replay from end resets to 0.0s and plays s2 again
    fireEvent.click(screen.getByTestId("mobile-preview-play-toggle"));
    expect(screen.getByTestId("mobile-preview-active-shot").textContent).toBe("Reordered S2");
  });

  it("keeps the read-only keyframe track in sync when seeking and selecting a clip", () => {
    const project = buildTwentyShotMobileProject();
    project.shots[0]!.keyframes.push({ timeSec: 1, imageUri: SAMPLE_PNG_DATA_URL });
    project.shots[1]!.keyframes.push({ timeSec: 2, promptNote: "[pose] Turn" });
    render(<MobileShellApp registry={registry} initialProject={project} initialTab="preview" />);
    fireEvent.click(screen.getByTestId("timeline-expand-toggle"));
    expect(screen.getByTestId("keyframe-item-kf-0-1").textContent).toContain("image");
    fireEvent.change(screen.getByTestId("timeline-progress-slider"), { target: { value: "6" } });
    expect(screen.getByTestId("keyframe-item-kf-0-2").textContent).toContain("Turn");
    fireEvent.click(screen.getByText("场1-镜1"));
    expect(screen.getByTestId("mobile-preview-active-shot").textContent).toBe("场1-镜1");
    expect(screen.getByTestId("mobile-preview-timecode").textContent).toBe("0.0s / 100.0s");
    expect(screen.queryByTestId("add-keyframe-btn")).toBeNull();
  });

  it("pauses on leaving preview and cleans up playback on unmount", () => {
    vi.useFakeTimers();
    const { unmount } = render(<MobileShellApp registry={registry} initialProject={buildTwentyShotMobileProject()} initialTab="preview" />);
    fireEvent.click(screen.getByTestId("mobile-preview-play-toggle"));
    act(() => { vi.advanceTimersByTime(300); });
    const time = screen.getByTestId("mobile-preview-timecode").textContent;
    fireEvent.click(screen.getByTestId("mobile-tab-storyboard"));
    act(() => { vi.advanceTimersByTime(500); });
    fireEvent.click(screen.getByTestId("mobile-tab-preview"));
    expect(screen.getByTestId("mobile-preview-timecode").textContent).toBe(time);
    fireEvent.click(screen.getByTestId("mobile-preview-play-toggle"));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("expands verified v3 media in a read-only preview and refuses invalid bindings", async () => {
    const project = buildTwentyShotMobileProject();
    for (const shot of project.shots.slice(0, 2)) {
      shot.keyframes = [{ timeSec: 0, imageUri: SAMPLE_PNG_DATA_URL }];
    }
    const archive = stringifyProjectArchive(project);
    expect(archive).toContain("zsx://archive-media/");
    const openProjectSummary = vi.fn<MobileShareBridge["openProjectSummary"]>();
    const bridge: MobileShareBridge = {
      copyPromptToClipboard: vi.fn(),
      importPhotoFromAlbum: vi.fn(),
      openProjectSummary,
    };
    render(<MobileShellApp registry={registry} shareBridge={bridge} />);
    const input = screen.getByTestId("mobile-project-file-input");
    const load = async (text: string) => {
      await act(async () => {
        fireEvent.change(input, { target: { files: [{ text: async () => text }] } });
      });
    };
    await load(archive);
    const preview = openProjectSummary.mock.calls[0]![0];
    expect(preview.shots[1]!.keyframes[0]!.imageUri).toBe(SAMPLE_PNG_DATA_URL);
    await load(archive.replace("zsx://archive-media/", "zsx://archive-media/invalid/"));
    expect(openProjectSummary).toHaveBeenCalledOnce();
    await load(JSON.stringify({ ...JSON.parse(archive), version: "99.0.0" }));
    expect(openProjectSummary).toHaveBeenCalledTimes(2);
    await load(JSON.stringify({ ...JSON.parse(archive), formatVersion: 99 }));
    expect(openProjectSummary).toHaveBeenCalledTimes(2);
  });

  it("previews drafts but requires a first frame before copying an i2v recipe", async () => {
    const copyPromptToClipboard = vi.fn<MobileShareBridge["copyPromptToClipboard"]>().mockResolvedValue(undefined);
    const bridge: MobileShareBridge = {
      copyPromptToClipboard,
      importPhotoFromAlbum: vi.fn(),
      openProjectSummary: vi.fn(),
    };
    render(<MobileShellApp registry={registry} initialTab="recipes" shareBridge={bridge} />);
    const copy = screen.getByTestId<HTMLButtonElement>("mobile-copy-prompt-btn");
    const recipe = screen.getByTestId("mobile-recipe-card-RCP.009");
    expect(copy.disabled).toBe(false);
    fireEvent.click(recipe);
    expect(screen.getByTestId("mobile-compiled-prompt").textContent).toContain("微笑");
    fireEvent.click(copy);
    expect(copyPromptToClipboard).not.toHaveBeenCalled();
    expect(copy.disabled).toBe(true);
    expect(screen.getByTestId("mobile-blocked-alert").textContent).toContain("first_frame");
    fireEvent.click(recipe);
    fireEvent.click(screen.getByTestId("mobile-model-btn-midjourney"));
    expect(copy.disabled).toBe(false);
    await act(async () => { fireEvent.click(copy); });
    expect(copyPromptToClipboard).toHaveBeenCalledWith(expect.any(String), "midjourney");
  });

  it("localizes clipboard denial and album decode errors even after switching language", async () => {
    const bridge: MobileShareBridge = {
      copyPromptToClipboard: vi.fn(async () => { throw new DOMException("Denied", "NotAllowedError"); }),
      importPhotoFromAlbum: vi.fn(async () => ({ localUri: SAMPLE_PNG_DATA_URL, width: 1, height: 1 })),
      openProjectSummary: vi.fn(),
    };
    render(<MobileShellApp registry={registry} initialTab="recipes" shareBridge={bridge} />);
    fireEvent.click(screen.getByTestId("mobile-copy-prompt-btn"));
    await screen.findByTestId("mobile-manual-copy-box");
    expect(screen.getByTestId("mobile-status-banner").textContent).toContain("剪贴板");
    fireEvent.click(screen.getByTestId("mobile-lang-toggle"));
    expect(screen.getByTestId("mobile-status-banner").textContent).toContain("failed");
    fireEvent.click(screen.getByTestId("mobile-tab-storyboard"));
    fireEvent.click(screen.getByTestId("mobile-album-import-btn"));
    fireEvent.error(await screen.findByTestId("mobile-album-preview-img"));
    expect(screen.queryByTestId("mobile-album-preview-img")).toBeNull();
    expect(screen.getByTestId("mobile-album-note").textContent).toContain("image");
  });

  it("F5, F6, F7, F8 & F9: honest clipboard error + manual copy, real album preview & cancel, ThemeToggle color-scheme meta, en-US TimelinePlayer/media, and corrupt/onError media fallback", async () => {
    const meta = document.createElement("meta");
    meta.name = "color-scheme";
    meta.content = "dark";
    document.head.appendChild(meta);

    const project = buildTwentyShotMobileProject();

    // 1. Default bridge without navigator.clipboard MUST show error + manual copy box (never false Copied)
    const { rerender } = render(
      <MobileShellApp
        registry={registry}
        initialProject={project}
        initialTab="recipes"
        initialLocale="en-US"
      />,
    );
    fireEvent.click(screen.getByTestId("mobile-copy-prompt-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("mobile-status-banner").getAttribute("role")).toBe("alert");
    });
    expect(screen.getByTestId("mobile-status-banner").textContent).toContain("failed");
    expect(screen.getByTestId("mobile-manual-copy-box")).toBeTruthy();

    // 2. F7: ThemeToggle updates actual <meta name="color-scheme"> driving tokens.css light-dark()
    const themeBtn = screen.getByRole("button", { name: /switch to|theme|color/i });
    fireEvent.click(themeBtn);
    expect(meta.getAttribute("content")).toBe("light");

    // 3. F8: en-US mode propagates to TimelinePlayer (no Chinese "时间轴播放器") and media warnings
    fireEvent.click(screen.getByTestId("mobile-tab-preview"));
    expect(screen.queryByLabelText("时间轴播放器")).toBeNull();
    expect(screen.getByLabelText("Timeline player")).toBeTruthy();

    // 4. F9: Storyboard distinguishes valid PNG, unportable file://, missing, corrupt base64, and runtime img onError
    fireEvent.click(screen.getByTestId("mobile-tab-storyboard"));
    expect(screen.getByTestId("mobile-media-warning-shot-2").textContent).toContain("Relink");
    expect(screen.getByTestId("mobile-media-warning-shot-3").textContent).toContain("No image");
    expect(screen.getByTestId("mobile-media-warning-shot-4").textContent).toContain("Corrupt");

    // Simulate runtime decode failure on shot-1 valid PNG -> degrades gracefully to Corrupt warning
    fireEvent.error(screen.getByTestId("mobile-shot-img-shot-1"));
    expect(screen.getByTestId("mobile-media-warning-shot-1").textContent).toContain("Corrupt");

    // 5. F6: Album selection displays real local preview image & cancel/reject leaves project intact
    const copiedCalls: Array<{ text: string; model: string }> = [];
    const customBridge: MobileShareBridge = {
      copyPromptToClipboard: vi.fn(async (text, model) => {
        copiedCalls.push({ text, model });
      }),
      importPhotoFromAlbum: vi
        .fn()
        .mockResolvedValueOnce({ localUri: SAMPLE_PNG_DATA_URL, width: 540, height: 960 })
        .mockResolvedValueOnce(null),
      openProjectSummary: vi.fn(),
    };

    rerender(
      <MobileShellApp
        registry={registry}
        initialProject={project}
        initialTab="storyboard"
        initialLocale="en-US"
        shareBridge={customBridge}
      />,
    );

    fireEvent.click(screen.getByTestId("mobile-album-import-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("mobile-album-preview-img")).toBeTruthy();
    });
    expect(
      (screen.getByTestId("mobile-album-preview-img") as HTMLImageElement).getAttribute("src"),
    ).toBe(SAMPLE_PNG_DATA_URL);
    expect(screen.getByTestId("mobile-storyboard-list").children).toHaveLength(20);

    // Second click returns null (cancelled) -> notice shown, project still 20 shots
    fireEvent.click(screen.getByTestId("mobile-album-import-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("mobile-album-note").textContent).toContain("project unchanged");
    });
    expect(screen.getByTestId("mobile-storyboard-list").children).toHaveLength(20);

    // Working clipboard bridge writes and confirms success
    fireEvent.click(screen.getByTestId("mobile-tab-recipes"));
    fireEvent.click(screen.getByTestId("mobile-copy-prompt-btn"));
    await waitFor(() => {
      expect(copiedCalls).toHaveLength(1);
    });
    expect(screen.getByTestId("mobile-status-banner").textContent).toContain("Copied prompt");
  });
});
