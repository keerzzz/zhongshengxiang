import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CompileResult } from "@zsx/compiler";
import { describe, expect, it } from "vitest";
import {
  buildMobileTimelineClips,
  canCopyMobileCompiledResult,
  createDefaultMobileShareBridge,
  inspectMobileShotMedia,
  isDecodableEmbeddedImageUri,
  MOBILE_READONLY_CAPABILITY_SCOPE,
  MOBILE_SHELL_STATUS,
  parseMobileReadonlyProject,
} from "./contract.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("@zsx/mobile v0.2-beta readonly contract, timeline fidelity & media diagnostics", () => {
  it("exposes v0.2-beta status, enforces 4-tab readonly boundaries, and never depends on canvas/stage3d", () => {
    expect(MOBILE_SHELL_STATUS).toBe("v0.2-beta");
    expect(MOBILE_READONLY_CAPABILITY_SCOPE.status).toBe("v0.2-beta");
    expect(MOBILE_READONLY_CAPABILITY_SCOPE.tabs).toEqual([
      "lexicon",
      "recipes",
      "storyboard",
      "preview",
    ]);
    expect(MOBILE_READONLY_CAPABILITY_SCOPE.canEditNodeGraph).toBe(false);
    expect(MOBILE_READONLY_CAPABILITY_SCOPE.canEdit3DStage).toBe(false);

    const pkg = JSON.parse(readFileSync(resolve(__dirname, "../package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const forbidden of ["@zsx/canvas", "@zsx/stage3d", "@zsx/desktop", "three", "@xyflow/react"]) {
      expect(forbidden in allDeps).toBe(false);
    }
  });

  it("enforces fail-closed copy gate and rejects default clipboard bridge when Clipboard API is absent (F5)", async () => {
    const blocked: CompileResult = {
      model: "kling",
      prompt: "",
      params: {},
      warnings: [],
      blocked: [{ ruleId: "SPEC_IN_ELEMENTS_FORBIDDEN", message: "blocked" }],
    };
    expect(canCopyMobileCompiledResult(blocked).allowed).toBe(false);
    expect(canCopyMobileCompiledResult({ ...blocked, blocked: [] }).allowed).toBe(false);
    expect(
      canCopyMobileCompiledResult({ ...blocked, blocked: [], prompt: "一位青年微笑" }).allowed,
    ).toBe(true);

    const defaultBridge = createDefaultMobileShareBridge();
    await expect(defaultBridge.copyPromptToClipboard("hello", "kling")).rejects.toThrow(
      /Clipboard API is unavailable/i,
    );
  });

  it("F4 & F9: honors project.timeline.clips order/duration and flags corrupt embedded data URLs in both zh-CN and en-US", () => {
    expect(isDecodableEmbeddedImageUri(SAMPLE_PNG_DATA_URL)).toBe(true);
    expect(isDecodableEmbeddedImageUri("data:image/png;base64,NOT_AN_IMAGE")).toBe(false);
    expect(isDecodableEmbeddedImageUri("data:image/png;base64,iVBORw0KGgo=")).toBe(false);

    const shotSpec = {
      id: "SPC.MOBILE.VERTICAL_9_16",
      layer: "spec" as const,
      dimension: "D4" as const,
      prompt_injection_allowed: false as const,
      input_mode: "t2v" as const,
      aspect_ratio: "9:16",
    };

    const project = parseMobileReadonlyProject({
      id: "PRJ.MOBILE.TIMELINE_FIDELITY",
      name: { zh: "时间线保真工程", en: "Timeline Fidelity" },
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "s1",
          name: { zh: "镜头一", en: "Shot 1" },
          elements: ["D1.ROLE.HUMAN.AGE.young_adult"],
          specs: shotSpec,
          durationSec: 0.2,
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
          name: { zh: "镜头二", en: "Shot 2" },
          elements: ["D1.ROLE.HUMAN.AGE.young_adult"],
          specs: shotSpec,
          durationSec: 0.2,
          keyframes: [],
          controlPack: {
            firstFrameUri: "data:image/png;base64,NOT_AN_IMAGE",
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
          { shotId: "s2", startSec: 0, durationSec: 7 },
          { shotId: "s1", startSec: 7, durationSec: 3 },
        ],
      },
    });

    const clips = buildMobileTimelineClips(project, "en-US");
    expect(clips.map((c) => [c.shotId, c.durationSec])).toEqual([
      ["s2", 7],
      ["s1", 3],
    ]);

    expect(inspectMobileShotMedia(project.shots[0]!, project, "en-US").kind).toBe("ready");
    const keyframeOnly = { ...project.shots[1]!, keyframes: [{ timeSec: 0, imageUri: SAMPLE_PNG_DATA_URL }] };
    expect(inspectMobileShotMedia(keyframeOnly, project).previewUri).toBe(SAMPLE_PNG_DATA_URL);
    const sceneOnly = { ...project.shots[1]!, sceneSpecId: "room" };
    expect(inspectMobileShotMedia(sceneOnly, {
      ...project,
      scenes: [{ id: "room", name: "Room", elements: [], refs: [{ id: "ref", kind: "image", uri: SAMPLE_PNG_DATA_URL }] }],
    }).previewUri).toBe(SAMPLE_PNG_DATA_URL);
    expect(buildMobileTimelineClips({ ...project, timeline: { clips: [
      { shotId: "removed", startSec: 0, durationSec: 1 },
    ] } })).toEqual([]);
    expect(buildMobileTimelineClips({ ...project, timeline: { clips: [] } })).toHaveLength(2);
    const corruptZh = inspectMobileShotMedia(project.shots[1]!, project, "zh-CN");
    const corruptEn = inspectMobileShotMedia(project.shots[1]!, project, "en-US");
    expect(corruptZh.kind).toBe("corrupt");
    expect(corruptZh.message).toContain("损坏");
    expect(corruptEn.kind).toBe("corrupt");
    expect(corruptEn.message).toContain("corrupt");
  });
});
