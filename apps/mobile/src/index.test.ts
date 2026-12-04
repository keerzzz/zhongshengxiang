import { describe, expect, it } from "vitest";
import {
  MOBILE_READONLY_CAPABILITY_SCOPE,
  MOBILE_SHELL_STATUS,
  parseMobileReadonlyProject,
} from "./index.js";

describe("@zsx/mobile planned-v0.2 contract", () => {
  it("exposes planned-v0.2 status and enforces 4-tab readonly capability boundaries", () => {
    expect(MOBILE_SHELL_STATUS).toBe("planned-v0.2");
    expect(MOBILE_READONLY_CAPABILITY_SCOPE.status).toBe("planned-v0.2");
    expect(MOBILE_READONLY_CAPABILITY_SCOPE.tabs).toEqual([
      "lexicon",
      "recipes",
      "storyboard",
      "preview",
    ]);
    expect(MOBILE_READONLY_CAPABILITY_SCOPE.canEditNodeGraph).toBe(false);
    expect(MOBILE_READONLY_CAPABILITY_SCOPE.canEdit3DStage).toBe(false);
    expect(MOBILE_READONLY_CAPABILITY_SCOPE.canBrowseLexicon).toBe(true);
    expect(MOBILE_READONLY_CAPABILITY_SCOPE.canPlayTimelinePreview).toBe(true);
  });

  it("validates readonly storyboard project payloads via @zsx/spec ProjectSchema", () => {
    const shotSpec = {
      id: "SPC.MOBILE.VERTICAL_9_16",
      layer: "spec" as const,
      dimension: "D4" as const,
      prompt_injection_allowed: false as const,
      input_mode: "t2v" as const,
      aspect_ratio: "9:16",
      duration_and_fps: { duration_sec: 5 },
    };

    const project = parseMobileReadonlyProject({
      id: "PRJ.MOBILE.PREVIEW_01",
      name: "古镇雪夜分镜预演",
      version: "0.1.0",
      characters: [],
      scenes: [],
      defaultSpecs: shotSpec,
      shots: [
        {
          id: "SHOT.001",
          index: 0,
          title: "开场推镜",
          elements: ["D1.ROLE.ANIMAL.MAMMAL.cat_orange", "D3.MOVE.DOLLY.push_in"],
          recipes: [],
          specs: shotSpec,
          durationSec: 5,
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "9:16",
        tracks: [],
        clips: [],
      },
    });

    expect(project.id).toBe("PRJ.MOBILE.PREVIEW_01");
    expect(project.shots).toHaveLength(1);
    expect(project.defaultSpecs?.prompt_injection_allowed).toBe(false);

    expect(() =>
      parseMobileReadonlyProject({
        id: "PRJ.INVALID",
        name: "",
        shots: "not-an-array",
      }),
    ).toThrow();
  });
});
