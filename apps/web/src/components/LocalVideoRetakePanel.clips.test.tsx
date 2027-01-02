// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { contentSha256OfDataUrl, ProjectSchema, type Project, type VideoRetakeReceipt } from "@zsx/spec";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyVideoRetake, buildVideoJob, videoTarget } from "../utils/video-retake.js";
import { LocalVideoRetakePanel } from "./LocalVideoRetakePanel.js";

const fetchMock = vi.fn(() => { throw new Error("unexpected network"); });
const mp4 = (label: string) => "data:video/mp4;base64," + Buffer.from("0000ftypisom" + label).toString("base64");

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", fetchMock.mockClear());
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(160);
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(96);
  vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(10);
  vi.spyOn(HTMLMediaElement.prototype, "src", "set").mockImplementation(function (this: HTMLMediaElement, value: string) {
    this.setAttribute("src", value);
    queueMicrotask(() => this.dispatchEvent(new Event("loadeddata")));
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(fetchMock).not.toHaveBeenCalled();
});

function fixture(): Project {
  return ProjectSchema.parse({ id: "project", name: { zh: "工程", en: "Project" }, version: "0.1.0",
    characters: [], scenes: [], shots: [{ id: "shot", specs: {}, elements: [], keyframes: [], durationSec: 5 }],
    timeline: { fps: 24, clips: [
      { clipId: "clip-a", shotId: "shot", startSec: 0, durationSec: 5, inSec: 0, outSec: 5 },
      { clipId: "clip-b", shotId: "shot", startSec: 5, durationSec: 8, inSec: 1, outSec: 9 },
    ] } });
}

async function withHistory() {
  const project = fixture();
  const target = videoTarget(project, "shot", "clip-b");
  const job = await buildVideoJob(project, target, { source: mp4("base"), replacement: mp4("patch"),
    startFrame: 24, endFrame: 25, authorized: true });
  const output = mp4("output");
  const receipt: VideoRetakeReceipt = { format: "zsx-video-result-v1", jobSha256: job.jobSha256,
    baseSha256: job.request.baseSha256, replacementSha256: job.request.replacementSha256,
    outputSha256: contentSha256OfDataUrl(output)!, startFrame: 24, endFrame: 25, changedFrames: 1,
    fps: 24, ticksPerSecond: 24000, frameCount: 240, width: 160, height: 96, audioPcmSha256: null };
  return applyVideoRetake(project, target, job, receipt, output);
}

const select = () => screen.getByTestId("video-retake-clip") as HTMLSelectElement;

describe("D2 panel clip selection and durable save", () => {
  it("starts from the Studio clip and keeps its local selector choice through reorder and copy", () => {
    const project = fixture();
    const props = { locale: "zh-CN" as const, project, shotId: "shot", clipId: "clip-b", onProjectChange: vi.fn() };
    const { rerender } = render(<LocalVideoRetakePanel {...props} />);
    expect(select().value).toBe("id:clip-b");
    expect((screen.getByTestId("video-retake-start") as HTMLInputElement).value).toBe("24");
    const moved = { ...project, timeline: { ...project.timeline, clips: [
      { ...project.timeline.clips[1]!, clipId: "clip-copy" }, ...[...project.timeline.clips].reverse(),
    ] } };
    rerender(<LocalVideoRetakePanel {...props} project={moved} />);
    expect(select().value).toBe("id:clip-b");
    fireEvent.change(select(), { target: { value: "id:clip-a" } });
    rerender(<LocalVideoRetakePanel {...props} project={project} />);
    expect(select().value).toBe("id:clip-a");
    expect((screen.getByTestId("video-retake-start") as HTMLInputElement).value).toBe("0");
    rerender(<LocalVideoRetakePanel {...props} clipId="clip-a" />);
    rerender(<LocalVideoRetakePanel {...props} clipId="clip-b" />);
    expect(select().value).toBe("id:clip-b");
  });

  it("keeps the selector available when an explicitly selected clip disappears", () => {
    const project = fixture();
    const props = { locale: "zh-CN" as const, project, shotId: "shot", clipId: "clip-b", onProjectChange: vi.fn() };
    const { rerender } = render(<LocalVideoRetakePanel {...props} />);
    rerender(<LocalVideoRetakePanel {...props} project={{ ...project, timeline: { ...project.timeline, clips: [project.timeline.clips[0]!] } }} />);
    expect(select().value).toBe("");
    expect(screen.getByRole("alert").textContent).toContain("片段");
    expect(screen.queryByTestId("video-retake-export")).toBeNull();
    fireEvent.change(select(), { target: { value: "id:clip-a" } });
    expect(screen.getByTestId("video-retake-export")).toBeTruthy();
  });

  it.each(["false", "reject"])("preserves both clips and history when commit returns %s", async (failure) => {
    const project = await withHistory();
    const original = structuredClone(project);
    const onProjectChange = vi.fn();
    const onCommitProject = vi.fn(async () => {
      if (failure === "reject") throw new Error("storage failure");
      return false;
    });
    render(<LocalVideoRetakePanel locale="zh-CN" project={project} shotId="shot" clipId="clip-b"
      onProjectChange={onProjectChange} onCommitProject={onCommitProject} />);
    fireEvent.click(screen.getByTestId("video-retake-undo"));
    await screen.findByTestId("video-retake-error");
    expect(onCommitProject).toHaveBeenCalledOnce();
    expect(onProjectChange).not.toHaveBeenCalled();
    expect(project).toEqual(original);
    expect(screen.getByTestId("video-retake-active").textContent).toContain("V1");
  });

  it("commits the selected clip snapshot once without an optimistic project update", async () => {
    const project = await withHistory();
    const onProjectChange = vi.fn();
    let saved: Project | undefined;
    const onCommitProject = vi.fn(async (previous: Project, next: Project) => {
      expect(previous).toBe(project);
      saved = next;
      return true;
    });
    const { rerender } = render(<LocalVideoRetakePanel locale="zh-CN" project={project} shotId="shot"
      clipId="clip-b" onProjectChange={onProjectChange} onCommitProject={onCommitProject} />);
    fireEvent.click(screen.getByTestId("video-retake-undo"));
    await waitFor(() => expect(saved).toBeDefined());
    expect(onCommitProject).toHaveBeenCalledOnce();
    expect(onProjectChange).not.toHaveBeenCalled();
    expect(saved!.timeline.clips[0]).toEqual(project.timeline.clips[0]);
    expect(saved!.timeline.clips[1]!.localVideoRetake?.activeId).toBeUndefined();
    expect(saved!.timeline.clips[1]!.localVideoRetake?.versions).toEqual(project.timeline.clips[1]!.localVideoRetake?.versions);
    rerender(<LocalVideoRetakePanel locale="zh-CN" project={saved!} shotId="shot"
      clipId="clip-b" onProjectChange={onProjectChange} onCommitProject={onCommitProject} />);
    expect(screen.getByTestId("video-retake-active").textContent).toContain("原片");
  });
});
