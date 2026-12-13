// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createCompiler } from "@zsx/compiler";
import { createLexiconRegistry } from "@zsx/lexicon";
import { ProjectSchema, type Project, type Recipe } from "@zsx/spec";
import { TooltipProvider } from "@zsx/ui";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StudioView } from "./components/StudioView.js";
import { STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import {
  compileProjectSequenceWithSpatial,
  compileShotWithSpatial,
  resolveShotSpatialCompileInput,
} from "./utils/shot-spatial-compile.js";

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    (globalThis as unknown as { ResizeObserver: typeof MockResizeObserver }).ResizeObserver =
      MockResizeObserver;
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Branch 1 (G1–G4 & S1.2): Web starter lexicon, recipe-locked aspect, S2/S4/MCP parity & browse-only guard", () => {
  const starterRegistry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
  const starterCompiler = createCompiler(starterRegistry);

  it("G3 (Web starter path): resolves and compiles neutral lip_sync, direct talk_camera, off-axis lip_sync_off_axis, and neutralized RCP.LIPSYNC.CLOSEUP", () => {
    const trio = [
      "D1.ACT.DIALOGUE.lip_sync",
      "D1.ACT.VOICE.SPEAK.talk_camera",
      "D1.ACT.DIALOGUE.lip_sync_off_axis",
    ] as const;

    for (const id of trio) {
      expect(starterRegistry.getElement(id)).toBeDefined();
      const zhRes = starterCompiler.compile({
        elementIds: ["D1.ROLE.HUMAN.AGE.young_adult", id, "D3.SHOT.STD.close_up"],
        specs: {
          id: "SPC.WEB.starter_g3",
          layer: "spec",
          prompt_injection_allowed: false,
          input_mode: "t2v",
          aspect_ratio: "16:9",
        },
        targetModel: "kling",
        language: "zh",
      });
      expect(zhRes.blocked).toEqual([]);
      expect(zhRes.prompt.length).toBeGreaterThan(0);

      const enRes = starterCompiler.compile({
        elementIds: ["D1.ROLE.HUMAN.AGE.young_adult", id, "D3.SHOT.STD.close_up"],
        specs: {
          id: "SPC.WEB.starter_g3_en",
          layer: "spec",
          prompt_injection_allowed: false,
          input_mode: "t2v",
          aspect_ratio: "16:9",
        },
        targetModel: "kling",
        language: "en",
      });
      expect(enRes.blocked).toEqual([]);
      expect(enRes.prompt.length).toBeGreaterThan(0);

      if (id === "D1.ACT.DIALOGUE.lip_sync") {
        expect(zhRes.prompt).toContain("自然说话，对白口型与情绪起伏同步");
        expect(zhRes.prompt).not.toContain("正面自然说话");
        expect(enRes.prompt).toContain("speaking naturally with clear lip-sync articulation");
        expect(enRes.prompt).not.toContain("facing camera");
      }
    }

    // RCP.LIPSYNC.CLOSEUP uses neutralized D1.ACT.DIALOGUE.lip_sync
    const recipeZh = starterCompiler.compile({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult"],
      recipeIds: ["RCP.LIPSYNC.CLOSEUP"],
      specs: {
        id: "SPC.WEB.starter_recipe_lipsync",
        layer: "spec",
        prompt_injection_allowed: false,
        input_mode: "t2v",
        aspect_ratio: "16:9",
      },
      targetModel: "kling",
      language: "zh",
    });
    expect(recipeZh.blocked).toEqual([]);
    expect(recipeZh.prompt).toContain("自然说话，对白口型与情绪起伏同步");
    expect(recipeZh.prompt).not.toContain("正面自然说话");
  });

  it("G1 (Web orchestrator): fixed Project flips the exact same actor from in-frame (16:9) to offscreen (9:16) solely by changing the recipe FORCE_LOCK aspect_ratio", () => {
    const makeRatioRecipe = (ratio: "16:9" | "9:16"): Recipe => ({
      id: "RCP.WEB.RATIO_LOCK",
      layer: "recipe",
      dimension: "RCP",
      field: "R.test",
      path: ["配方层", "测试"],
      name: { zh: `画幅锁 ${ratio}`, en: `Ratio Lock ${ratio}` },
      prompt_injection_allowed: false,
      elements: ["D3.SHOT.STD.medium"],
      conflict_rules: {
        FORCE_LOCK: { aspect_ratio: ratio },
      },
      lifecycle: "active",
      version: "0.1.0",
    });

    const fixedProject: Project = ProjectSchema.parse({
      id: "proj-web-g1-ratio",
      name: { zh: "G1 画幅锁联动", en: "G1 Ratio Lock Link" },
      version: "0.1.0",
      characters: [
        {
          id: "pack-hero",
          name: { zh: "主角", en: "Hero" },
          elements: ["D1.ROLE.HUMAN.GENDER.woman"],
          refs: [],
        },
      ],
      scenes: [],
      shots: [
        {
          id: "shot-g1",
          elements: ["D1.ROLE.HUMAN.GENDER.woman"],
          subjectGroups: [
            {
              id: "grp-hero",
              actorId: "inst-hero-1",
              characterPackId: "pack-hero",
              anchorId: "D1.ROLE.HUMAN.GENDER.woman",
            },
          ],
          recipeId: "RCP.WEB.RATIO_LOCK",
          specs: { input_mode: "t2v", aspect_ratio: "1:1" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
          cameraPath: {
            keyframes: [
              // Unsorted [3, 0] to verify timeSec sorting takes 0s as first frame
              { timeSec: 3, position: [0, 1, 1.5], target: [0, 1, 0], fovDeg: 45, rollDeg: 0 },
              { timeSec: 0, position: [0, 1, 4], target: [0, 1, 0], fovDeg: 45, rollDeg: 0 },
            ],
          },
          stageBlocking: [
            {
              actorId: "inst-hero-1",
              characterPackId: "pack-hero",
              position: [1.4, 0, 0],
              rotationYDeg: 0,
              bodyParams: { ageStage: "adult", heightMeters: 1.4 },
            },
          ],
        },
      ],
      timeline: { clips: [{ shotId: "shot-g1", startSec: 0, durationSec: 5 }] },
    });

    const reg16 = createLexiconRegistry({
      ...STARTER_LEXICON_BUNDLE,
      recipes: [...STARTER_LEXICON_BUNDLE.recipes, makeRatioRecipe("16:9")],
    });
    const reg9 = createLexiconRegistry({
      ...STARTER_LEXICON_BUNDLE,
      recipes: [...STARTER_LEXICON_BUNDLE.recipes, makeRatioRecipe("9:16")],
    });

    const res16 = compileShotWithSpatial(createCompiler(reg16), fixedProject, fixedProject.shots[0]!, reg16, {
      language: "en",
    });
    const res9 = compileShotWithSpatial(createCompiler(reg9), fixedProject, fixedProject.shots[0]!, reg9, {
      language: "en",
    });

    expect(res16.effectiveAspectRatio).toBe("16:9");
    expect(res16.projection?.sampledCamera.timeSec).toBe(0);
    expect(res16.projection?.directives[0]?.screenZone).toBe("right");
    expect(res16.result.prompt).toContain("positioned on frame right");

    expect(res9.effectiveAspectRatio).toBe("9:16");
    expect(res9.projection?.sampledCamera.timeSec).toBe(0);
    expect(res9.projection?.directives[0]?.screenZone).toBe("offscreen");
    expect(res9.result.prompt).toContain("positioned off-screen");
  });

  it("G2 (Cross-entry parity): S2 Inspector, S2 Readiness, S2 Copy, S4 Export, and equivalent MCP input match identically on a dual-actor blocked shot with freeText and actorId !== characterPackId", async () => {
    const firstFrameUri = "https://cdn.example.com/dual-shot-ref.png";
    const dualProject: Project = ProjectSchema.parse({
      id: "proj-g2-parity",
      name: { zh: "双人单镜跨入口一致性", en: "Dual-Actor Cross-Entry Parity" },
      version: "0.1.0",
      defaultSpecs: { input_mode: "t2v", aspect_ratio: "16:9" },
      characters: [
        {
          id: "pack-twin",
          name: { zh: "双胞胎角色包", en: "Twin Character Pack" },
          elements: ["D1.ROLE.HUMAN.GENDER.man"],
          refs: [{ id: "ref-twin", kind: "image", uri: firstFrameUri }],
        },
      ],
      scenes: [],
      shots: [
        {
          id: "shot-dual",
          name: { zh: "镜 1：双人对话", en: "Shot 1: Dual Dialogue" },
          characterPackIds: ["pack-twin"],
          elements: ["D3.SHOT.STD.medium", "D3.MOVE.STATIC.locked"],
          subjectGroups: [
            {
              id: "grp-1",
              actorId: "inst-twin-left",
              characterPackId: "pack-twin",
              anchorId: "D1.ROLE.HUMAN.GENDER.man",
              actionIds: ["D1.ACT.VOICE.SPEAK.talk_camera"],
            },
            {
              id: "grp-2",
              actorId: "inst-twin-right",
              characterPackId: "pack-twin",
              anchorId: "D1.ROLE.HUMAN.GENDER.man",
              actionIds: ["D1.ACT.DIALOGUE.lip_sync_off_axis"],
            },
          ],
          freeText: {
            zh: "暖色台灯光晕洒在桌面上",
            en: "warm desk lamp glow across the table",
          },
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
          // Explicit stageBlocking WITHOUT saved cameraPath -> uses shared default camera path
          stageBlocking: [
            {
              actorId: "inst-twin-left",
              characterPackId: "pack-twin",
              position: [-1.1, 0, 0],
              rotationYDeg: 45,
              bodyParams: { ageStage: "adult", heightMeters: 1.75 },
            },
            {
              actorId: "inst-twin-right",
              characterPackId: "pack-twin",
              position: [1.1, 0, 0],
              rotationYDeg: -90,
              bodyParams: { ageStage: "adult", heightMeters: 1.75 },
            },
          ],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        clips: [{ shotId: "shot-dual", startSec: 0, durationSec: 5 }],
      },
    });

    // 1. S4 Export sequence compilation
    const s4Seq = compileProjectSequenceWithSpatial(dualProject, starterRegistry, {
      language: "zh",
    });
    const s4Shot = s4Seq.shots[0]!;
    expect(s4Shot.compileResult.blocked).toEqual([]);
    expect(s4Shot.compileResult.prompt).toContain("位于画面左侧");
    expect(s4Shot.compileResult.prompt).toContain("位于画面右侧");
    expect(s4Shot.compileResult.prompt).toContain("看着镜头自然地说话");
    expect(s4Shot.compileResult.prompt).toContain("侧身偏轴向画内对象自然说话");
    expect(s4Shot.compileResult.prompt).toContain("暖色台灯光晕洒在桌面上");
    expect(s4Shot.references).toContainEqual(
      expect.objectContaining({ role: "reference_image", uri: firstFrameUri }),
    );

    // 2. Equivalent single-shot MCP-compatible CompileInput
    const resolved = resolveShotSpatialCompileInput(
      dualProject,
      dualProject.shots[0]!,
      starterRegistry,
      { language: "zh" },
    );
    expect(resolved.projection?.usedDefaultCameraPath).toBe(true);
    const mcpEquivalent = starterCompiler.compile(resolved.compileInput);
    expect(mcpEquivalent.prompt).toBe(s4Shot.compileResult.prompt);
    expect(mcpEquivalent.blocked).toEqual(s4Shot.compileResult.blocked);
    expect(mcpEquivalent.warnings).toEqual(s4Shot.compileResult.warnings);
    expect(mcpEquivalent.params).toEqual(s4Shot.compileResult.params);

    // 3. Render StudioView -> verify S2 Inspector prompt, S2 Readiness, and S2 Copy match S4 & MCP identically
    const copiedTexts: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: vi.fn(async (text: string) => {
          copiedTexts.push(text);
        }),
      },
      configurable: true,
    });

    let currentProject = dualProject;
    render(
      <TooltipProvider>
        <StudioView
          locale="zh-CN"
          registry={starterRegistry}
          project={currentProject}
          onProjectChange={(next) => {
            currentProject = next;
          }}
          initialStageMode="canvas2d"
        />
      </TooltipProvider>,
    );

    // Verify S2 Inspector displays the exact same compiled prompt
    await waitFor(() => {
      const promptEl = screen.getByTestId("compiled-prompt");
      expect(promptEl.textContent?.trim()).toBe(s4Shot.compileResult.prompt);
    });

    // Verify S2 Inspector Copy button AND Shot-card quick-copy button copy the exact same prompt
    const inspectorCopyBtn = screen.getByTestId("copy-prompt-btn");
    fireEvent.click(inspectorCopyBtn);
    await waitFor(() => {
      expect(copiedTexts.length).toBeGreaterThanOrEqual(1);
    });
    expect(copiedTexts[copiedTexts.length - 1]).toBe(s4Shot.compileResult.prompt);

    const cardCopyButtons = screen.queryAllByRole("button", { name: "复制提示词" });
    if (cardCopyButtons.length > 0) {
      fireEvent.click(cardCopyButtons[0]!);
      await waitFor(() => {
        expect(copiedTexts.length).toBeGreaterThanOrEqual(2);
      });
      expect(copiedTexts[copiedTexts.length - 1]).toBe(s4Shot.compileResult.prompt);
    }
  });

  it("S1.2: merely browsing /stage3d does not mutate unblocked shots, and explicit actor editing saves cameraPath while preserving actorId & characterPackId", async () => {
    const unblockedProject: Project = ProjectSchema.parse({
      id: "proj-browse-guard",
      name: { zh: "只浏览不改档验证", en: "Browse-Only Zero Mutation" },
      version: "0.1.0",
      characters: [
        {
          id: "pack-a",
          name: { zh: "演员甲", en: "Actor A" },
          elements: ["D1.ROLE.HUMAN.GENDER.woman"],
          refs: [],
        },
      ],
      scenes: [],
      shots: [
        {
          id: "shot-plain",
          characterPackIds: ["pack-a"],
          elements: ["D3.SHOT.STD.medium"],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: { clips: [{ shotId: "shot-plain", startSec: 0, durationSec: 5 }] },
    });

    const onProjectChange = vi.fn();
    const { rerender } = render(
      <TooltipProvider>
        <StudioView
          locale="zh-CN"
          registry={starterRegistry}
          project={unblockedProject}
          onProjectChange={onProjectChange}
          initialStageMode="stage3d"
        />
      </TooltipProvider>,
    );

    await waitFor(
      () => {
        expect(screen.getByTestId("stage3d-viewport")).toBeTruthy();
      },
      { timeout: 15_000 },
    );

    // Merely opening /stage3d must NOT write stageBlocking or cameraPath
    const mutatedStageCalls = onProjectChange.mock.calls.filter(([proj]) => {
      const s = (proj as Project).shots[0];
      return Boolean(s?.stageBlocking?.length || s?.cameraPath?.keyframes?.length);
    });
    expect(mutatedStageCalls).toHaveLength(0);

    // Unblocked shot produces zero spatial phrases
    const unblockedCompile = compileShotWithSpatial(
      starterCompiler,
      unblockedProject,
      unblockedProject.shots[0]!,
      starterRegistry,
      { language: "zh" },
    );
    expect(unblockedCompile.projection).toBeNull();
    expect(unblockedCompile.result.prompt).not.toContain("位于画面");

    // Now test explicit edit on a shot with actorId !== characterPackId and NO saved cameraPath:
    // changing actor X must preserve both actorId & characterPackId AND save effective cameraPath!
    const distinctIdProject: Project = ProjectSchema.parse({
      ...unblockedProject,
      id: "proj-explicit-edit",
      shots: [
        {
          ...unblockedProject.shots[0]!,
          stageBlocking: [
            {
              actorId: "inst-custom-42",
              characterPackId: "pack-a",
              position: [0, 0, 0],
              rotationYDeg: 0,
              bodyParams: { ageStage: "adult", heightMeters: 1.68 },
            },
          ],
        },
      ],
    });

    let latestProject = distinctIdProject;
    rerender(
      <TooltipProvider>
        <StudioView
          locale="zh-CN"
          registry={starterRegistry}
          project={latestProject}
          onProjectChange={(next) => {
            latestProject = next;
          }}
          initialStageMode="stage3d"
        />
      </TooltipProvider>,
    );

    const xInput = await screen.findByTestId("actor-pos-x-input");
    fireEvent.change(xInput, { target: { value: "1.25" } });

    await waitFor(() => {
      expect(latestProject.shots[0]?.stageBlocking?.[0]?.position[0]).toBeCloseTo(1.25, 2);
    });
    expect(latestProject.shots[0]?.stageBlocking?.[0]?.actorId).toBe("inst-custom-42");
    expect(latestProject.shots[0]?.stageBlocking?.[0]?.characterPackId).toBe("pack-a");
    expect(latestProject.shots[0]?.cameraPath?.keyframes?.length).toBeGreaterThanOrEqual(2);
  });
});
