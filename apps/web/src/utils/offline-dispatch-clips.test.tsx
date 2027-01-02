// @vitest-environment jsdom
import { createCompiler, QWEN_TEXT_IMAGE, WAN_TEXT_VIDEO } from "@zsx/compiler";
import { ProjectSchema, type Project } from "@zsx/spec";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OfflineDispatchPanel } from "../components/OfflineDispatchPanel.js";
import { buildLexiconMetadata, STARTER_LEXICON_BUNDLE } from "../data/starter-lexicon.js";
import { createC2LexiconRegistry } from "./episodic-assets.js";
import { analyzeModePreflight } from "./mode-preflight.js";
import { offlineReceipt, prepareOfflineDispatch, type OfflineInput } from "./offline-dispatch.js";
import { runOfflineOperation } from "./offline-queue.js";
import { compileShotWithSpatial } from "./shot-spatial-compile.js";

const registry = createC2LexiconRegistry();
const compiler = createCompiler(registry);
const fetchMock = vi.fn(() => { throw new Error("unexpected network"); });
beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  expect(fetchMock).not.toHaveBeenCalled();
});

function fixture(video = true, identical = false): Project {
  return ProjectSchema.parse({
    id: "private-project", name: { zh: "庭院", en: "Courtyard" }, version: "0.1.0", characters: [], scenes: [],
    shots: [{ id: "private-shot", elements: [], keyframes: [], durationSec: 5, freeText: { zh: "橘猫穿过庭院" },
      targetModel: video ? "wan" : "qwen_image",
      specs: { input_mode: video ? "t2v" : "t2i", aspect_ratio: "16:9",
        resolution_and_quality: { resolution: "720p" } } }],
    timeline: { fps: 24, clips: [
      { clipId: "private-clip-a", shotId: "private-shot", startSec: 0, durationSec: 5, inSec: 1, outSec: 6 },
      { clipId: "private-clip-b", shotId: "private-shot", startSec: identical ? 0 : 5,
        durationSec: identical ? 5 : 8, inSec: identical ? 1 : 2, outSec: identical ? 6 : 10 },
    ] },
  });
}

function input(project: Project, clipId = "private-clip-b"): OfflineInput {
  const shot = project.shots[0]!;
  const targetModel = shot.targetModel!;
  const video = targetModel === "wan";
  const modelVersion = video ? WAN_TEXT_VIDEO : QWEN_TEXT_IMAGE;
  const mode = video ? "t2v" : "t2i";
  const { result, built } = compileShotWithSpatial(compiler, project, shot, registry, {
    clipId, alignedDurationSec: project.timeline.clips.find(clip => clip.clipId === clipId)?.durationSec,
    language: "zh", modelVersions: { [targetModel]: modelVersion },
  });
  const preflight = analyzeModePreflight({ registry, elementIds: shot.elements, specs: built.specs,
    mode, targetModel, modelVersion, compileResult: result, language: "zh" });
  return { project, shot, clipId, preflight, compiledLexicon: buildLexiconMetadata(STARTER_LEXICON_BUNDLE, "starter"),
    language: "zh", hasReferences: false, copies: 1, budgetFen: 1000 };
}

function plan(value: OfflineInput) {
  const result = prepareOfflineDispatch(value);
  if ("error" in result) throw new Error(result.error);
  return result;
}

describe("D1 clip selection", () => {
  it.each([false, true])("rejects unspecified, absent and duplicate clip identities, video %s", (video) => {
    const project = fixture(video, true);
    const value = input(project);
    expect(prepareOfflineDispatch({ ...value, clipId: undefined })).toEqual({ error: "target" });
    expect(prepareOfflineDispatch({ ...value, clipId: "missing" })).toEqual({ error: "target" });
    project.timeline.clips[0]!.clipId = value.clipId;
    expect(prepareOfflineDispatch(value)).toEqual({ error: "target" });
    project.timeline.clips[0]!.shotId = "other-shot";
    expect(prepareOfflineDispatch(value)).toEqual({ error: "target" });
  });

  it("uses each selected duration, source trim and quote and rejects stale first-clip parameters", () => {
    const project = fixture();
    const first = input(project, "private-clip-a");
    const second = input(project);
    const a = plan(first);
    const b = plan(second);
    expect(a).toMatchObject({ quoteFen: 300, binding: { durationSec: 5, params: { source_in_frame: 24 } } });
    expect(b).toMatchObject({ quoteFen: 480, binding: { durationSec: 8,
      params: { duration: 8, timeline_start_frame: 120, source_in_frame: 48, source_out_frame: 240 } } });
    expect(b.request.body.parameters).toMatchObject({ duration: 8 });
    expect(prepareOfflineDispatch({ ...second, preflight: first.preflight })).toEqual({ error: "parameters" });
    expect(prepareOfflineDispatch({ ...second, budgetFen: 479 })).toEqual({ error: "budget", quoteFen: 480 });
  });

  it.each([false, true])("distinguishes identical copies and preserves identity on reorder and reopen, video %s", (video) => {
    const original = fixture(video, true);
    const a = plan(input(original, "private-clip-a"));
    const b = plan(input(original));
    expect(a.binding.requestFingerprint).not.toBe(b.binding.requestFingerprint);
    expect(() => offlineReceipt(b, a.binding.requestFingerprint)).toThrow("offline_authorization_required");
    const reopened = ProjectSchema.parse(JSON.parse(JSON.stringify({
      ...original, timeline: { ...original.timeline, clips: [...original.timeline.clips].reverse() },
    })));
    expect(plan(input(reopened)).binding.requestFingerprint).toBe(b.binding.requestFingerprint);
    reopened.timeline.clips.push({ ...reopened.timeline.clips[0]!, clipId: "private-copy" });
    expect(plan(input(reopened, "private-copy")).binding.requestFingerprint).not.toBe(b.binding.requestFingerprint);
  });

  it("keeps an unambiguous legacy placement and an unplaced draft usable", () => {
    const project = fixture();
    project.timeline.clips = [project.timeline.clips[0]!];
    delete project.timeline.clips[0]!.clipId;
    const value = input({ ...project, timeline: { ...project.timeline, clips: [
      { ...project.timeline.clips[0]!, clipId: "temporary-compile-id" },
    ] } }, "temporary-compile-id");
    const legacy = { ...value, project, shot: project.shots[0]!, clipId: undefined };
    expect(plan(legacy).quoteFen).toBe(300);
    project.timeline.clips = [];
    expect(plan(legacy).quoteFen).toBe(300);
  });

  it("stores only a receipt digest and never modifies the project", async () => {
    const project = fixture();
    const before = structuredClone(project);
    const current = plan(input(project));
    await runOfflineOperation({ store: localStorage, native: null }, { action: "submit",
      plan: current, confirmedDigest: current.binding.requestFingerprint });
    const stored = localStorage.getItem("zsx.offline.web.v1")!;
    expect(stored).toContain(current.binding.requestFingerprint);
    expect(stored).not.toMatch(/private-project|private-shot|private-clip|橘猫|source_in_frame|timeline_start_frame/);
    expect(JSON.parse(stored).tasks[0].binding).toMatchObject({
      prompt: "offline:" + current.binding.requestFingerprint,
      params: { model: WAN_TEXT_VIDEO, copies: 1, scope: "offline_text_only" },
      authorizationScope: { allowPaid: false, allowNetwork: false },
    });
    expect(project).toEqual(before);
  });

  it("invalidates panel confirmation when only the selected identical clip changes", () => {
    const value = input(fixture(true, true), "private-clip-a");
    const props = { ...value, locale: "zh-CN" as const };
    const { rerender } = render(<OfflineDispatchPanel {...props} />);
    fireEvent.change(screen.getByTestId("offline-budget"), { target: { value: "10" } });
    fireEvent.click(screen.getByTestId("offline-approve"));
    expect((screen.getByTestId("offline-submit") as HTMLButtonElement).disabled).toBe(false);
    rerender(<OfflineDispatchPanel {...props} clipId="private-clip-b" />);
    expect((screen.getByTestId("offline-approve") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId("offline-submit") as HTMLButtonElement).disabled).toBe(true);
    expect(localStorage.getItem("zsx.offline.web.v1")).toBeNull();
  });
});
