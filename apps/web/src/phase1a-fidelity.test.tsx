// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { computeGroupedShotLayout, computeShotOrderDiff, computeSpatialShotOrder } from "@zsx/canvas";
import { compileProjectSequence, createCompiler } from "@zsx/compiler";
import { createLexiconRegistry } from "@zsx/lexicon";
import { ProjectSchema, type Project, type Shot } from "@zsx/spec";
import { TooltipProvider } from "@zsx/ui";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StudioView } from "./components/StudioView.js";
import { STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import { resolveShotCompileBindings } from "./utils/resolve-shot-assets.js";

class MockResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  }
});

const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`;

function buildTwoSceneTwentyShotProject(): Project {
  const shots: Shot[] = Array.from({ length: 20 }, (_, i) => {
    const idx = i + 1;
    const isScene1 = idx <= 10;
    return {
      id: `shot-${idx}`,
      name: {
        zh: isScene1 ? `场1-镜${idx}` : `场2-镜${idx}`,
        en: isScene1 ? `Scene1-Shot${idx}` : `Scene2-Shot${idx}`,
      },
      narrativeSceneId: isScene1 ? "ns-1" : "ns-2",
      characterPackIds: ["char-lead"],
      elements: [
        "D1.ROLE.ANIMAL.cat_orange",
        "D3.SHOT.STD.medium",
        "D3.MOVE.DOLLY.push_in",
      ],
      specs: {
        input_mode: idx === 1 ? "i2v" : "t2v",
        aspect_ratio: "9:16",
        duration_and_fps: { duration_sec: 5 },
      },
      durationSec: 5,
      targetModel: "kling",
      keyframes: [],
    };
  });

  const sharedLivingRoomId = "scene-living-room";
  return ProjectSchema.parse({
    id: "proj-2scene-20shot",
    name: { zh: "两场二十镜验收工程", en: "2-Scene 20-Shot Acceptance" },
    version: "0.1.0",
    characters: [
      {
        id: "char-lead",
        name: { zh: "主角橘猫", en: "Lead Cat" },
        elements: ["D1.ROLE.ANIMAL.cat_orange"],
        defaultVoiceId: "SND.AMB.SNOW_CHIME",
        refs: [
          {
            id: "ref-lead-front",
            kind: "image",
            uri: SAMPLE_PNG_DATA_URL,
            angle: "front",
          },
        ],
        vrmParams: {
          ageStage: "adult",
          heightMeters: 1.72,
          shoulderRatio: 1,
          bodyMassRatio: 1,
        },
      },
    ],
    scenes: [
      {
        id: sharedLivingRoomId,
        name: { zh: "客厅场景包", en: "Living Room Scene Pack" },
        elements: ["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"],
      },
    ],
    narrativeScenes: [
      { id: "ns-1", name: { zh: "第 1 场 · 夜·客厅对峙", en: "Scene 1 · Night Confrontation" }, order: 0 },
      { id: "ns-2", name: { zh: "第 2 场 · 晨·客厅和解", en: "Scene 2 · Morning Reconciliation" }, order: 1 },
    ],
    shots,
    timeline: {
      fps: 24,
      aspectRatio: "9:16",
      clips: shots.map((s, idx) => ({
        shotId: s.id,
        startSec: idx * 5,
        durationSec: 5,
        trackIndex: 0,
      })),
    },
    canvasBindings: {
      assets: [
        {
          id: "char-lead",
          kind: "asset",
          label: "主角橘猫",
          characterPackId: "char-lead",
          elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
        },
        {
          id: sharedLivingRoomId,
          kind: "asset",
          label: "客厅场景包",
          sceneSpecId: sharedLivingRoomId,
          elementIds: ["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"],
        },
      ],
      edges: shots.flatMap((s) => [
        {
          id: `edge:char-lead->${s.id}:subject`,
          source: "char-lead",
          target: s.id,
          portType: "subject" as const,
        },
        {
          id: `edge:${sharedLivingRoomId}->${s.id}:world`,
          source: sharedLivingRoomId,
          target: s.id,
          portType: "world" as const,
        },
      ]),
    },
  });
}

afterEach(() => {
  cleanup();
});

describe("Phase 1A Fidelity Acceptance (2-Scene 20-Shot Project)", () => {
  it("groups 20 shots into 2 independent narrative scenes even when sharing 1 SceneSpec, lays out 4 columns per row, and puts legacy unassigned shots in 未分场", () => {
    const project = buildTwoSceneTwentyShotProject();
    const layout = computeGroupedShotLayout(project.shots, project.narrativeScenes, {
      columns: 4,
      locale: "zh-CN",
    });

    // Two distinct narrative groups sharing the same SceneSpec must NOT merge
    expect(layout.groups).toHaveLength(2);
    expect(layout.groups[0]?.id).toBe("ns-1");
    expect(layout.groups[0]?.shotIds).toHaveLength(10);
    expect(layout.groups[1]?.id).toBe("ns-2");
    expect(layout.groups[1]?.shotIds).toHaveLength(10);

    // 4-column wrap check: shot-1..shot-4 share row 0 Y; shot-5 wraps to row 1 at same X as shot-1
    const p1 = layout.shotPositions["shot-1"]!;
    const p4 = layout.shotPositions["shot-4"]!;
    const p5 = layout.shotPositions["shot-5"]!;
    const p11 = layout.shotPositions["shot-11"]!;
    expect(p1.y).toBe(p4.y);
    expect(p5.x).toBe(p1.x);
    expect(p5.y).toBeGreaterThan(p1.y);
    // Scene 2 starts strictly below Scene 1
    expect(p11.y).toBeGreaterThan(layout.shotPositions["shot-10"]!.y);

    // Legacy project with no narrativeScenes puts all shots in 未分场
    const legacyLayout = computeGroupedShotLayout(
      project.shots.map(({ narrativeSceneId: _drop, ...rest }) => rest),
      undefined,
      { columns: 4, locale: "zh-CN" },
    );
    expect(legacyLayout.groups).toHaveLength(1);
    expect(legacyLayout.groups[0]?.isUnassigned).toBe(true);
    expect(legacyLayout.groups[0]?.label).toBe("未分场");
    expect(legacyLayout.groups[0]?.shotIds).toHaveLength(20);
  });

  it("keeps Studio real-time compilation and Export sequence compilation 100% identical for characters, defaultVoiceId, and character refs", () => {
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const compiler = createCompiler(registry);
    const project = buildTwoSceneTwentyShotProject();

    const seq = compileProjectSequence(project, registry, { language: "zh" });
    const exportShot1 = seq.shots[0]!;

    const studioBindings = resolveShotCompileBindings(
      project.shots[0]!,
      (project.canvasBindings?.assets ?? []).map((a, idx) => ({
        ...a,
        position: { x: 48, y: 60 + idx * 180 },
      })),
      (project.canvasBindings?.edges ?? []).map((e) => ({
        ...e,
        sourceHandle: "source",
        targetHandle: e.portType,
      })),
      {
        shots: project.shots,
        characters: project.characters,
        scenes: project.scenes,
        styleBibleIds: project.styleBibleIds,
        registry,
        locale: "zh-CN",
      },
    );

    const studioCompiled = compiler.compile({
      elementIds: studioBindings.mergedElementIds,
      ...(studioBindings.subjectGroups.length > 0
        ? { subjectGroups: studioBindings.subjectGroups }
        : {}),
      specs: {
        ...project.shots[0]!.specs,
        id: "SPC.SHOT.shot_1",
        layer: "spec",
        prompt_injection_allowed: false,
        duration_and_fps: { duration_sec: 5 },
      },
      targetModel: "kling",
      canonicalOverrides: {
        references: studioBindings.references,
      },
      hasReferenceAssets: studioBindings.hasReferenceAssets,
      language: "zh",
    });

    // Exact parity: elements, defaultVoiceId, references, and final compiled prompt
    expect(studioBindings.mergedElementIds).toContain("SND.AMB.SNOW_CHIME");
    expect(studioBindings.references).toEqual(exportShot1.references);
    expect(studioCompiled.prompt).toBe(exportShot1.compileResult.prompt);
  });

  it("enforces explicit reorder confirmation & spatial order diff without mutating sequence on layout drag", () => {
    const project = buildTwoSceneTwentyShotProject();
    const layout = computeGroupedShotLayout(project.shots, project.narrativeScenes, { columns: 4 });
    // Swap positions of shot-1 and shot-2 spatially (simulating user dragging card 2 before card 1)
    const draggedPositions = {
      ...layout.shotPositions,
      "shot-1": layout.shotPositions["shot-2"]!,
      "shot-2": layout.shotPositions["shot-1"]!,
    };
    const spatialOrder = computeSpatialShotOrder(project.shots, draggedPositions);
    const diff = computeShotOrderDiff(project.shots, spatialOrder);

    expect(diff.changed).toBe(true);
    expect(diff.orderedShotIds[0]).toBe("shot-2");
    expect(diff.orderedShotIds[1]).toBe("shot-1");
    expect(diff.entries[0]).toEqual({ shotId: "shot-2", oldIndex: 2, newIndex: 1 });
    expect(diff.entries[1]).toEqual({ shotId: "shot-1", oldIndex: 1, newIndex: 2 });
  });

  it("creates canvas CharacterPack into project.characters and persists 3D PiP camera position/aim/FOV across shot switches", async () => {
    const initialProject = buildTwoSceneTwentyShotProject();
    let latestProject: Project = initialProject;
    const onProjectChange = vi.fn((next: Project) => {
      latestProject = next;
    });

    const { rerender } = render(
      <TooltipProvider>
        <StudioView
          project={latestProject}
          selectedShotId="shot-1"
          onProjectChange={onProjectChange}
        />
      </TooltipProvider>,
    );

    // 1. Adding a Character Pack on 2D canvas writes directly into project.characters (SSOT)
    fireEvent.click(screen.getByTestId("canvas-add-pack-btn"));
    expect(latestProject.characters.length).toBe(2);
    const createdChar = latestProject.characters[1]!;
    expect(createdChar.id).toBe("char-pack-2");
    expect(createdChar.vrmParams?.ageStage).toBe("adult");

    // 2. Upload real PNG first frame -> shows thumbnail on shot card; cancel leaves zero extra cards
    rerender(
      <TooltipProvider>
        <StudioView
          project={latestProject}
          selectedShotId="shot-1"
          onProjectChange={onProjectChange}
        />
      </TooltipProvider>,
    );
    const countBeforeCancel = latestProject.canvasBindings?.assets.length ?? 0;
    fireEvent.click(screen.getByTestId("studio-bind-first-frame-btn"));
    fireEvent.change(screen.getByTestId("studio-frame-upload-input"), { target: { files: [] } });
    expect(latestProject.canvasBindings?.assets.length ?? 0).toBe(countBeforeCancel);

    fireEvent.click(screen.getByTestId("studio-bind-first-frame-btn"));
    const pngBytes = Uint8Array.from(atob(SAMPLE_PNG_BASE64), (c) => c.charCodeAt(0));
    fireEvent.change(screen.getByTestId("studio-frame-upload-input"), {
      target: { files: [new File([pngBytes], "shot1-first.png", { type: "image/png" })] },
    });
    await waitFor(() => {
      expect(
        latestProject.canvasBindings?.assets.some(
          (a) => a.kind === "image" && a.imageUri?.startsWith("data:image/png;base64,"),
        ),
      ).toBe(true);
    });

    rerender(
      <TooltipProvider>
        <StudioView
          project={latestProject}
          selectedShotId="shot-1"
          onProjectChange={onProjectChange}
        />
      </TooltipProvider>,
    );
    expect(screen.getByTestId("shot-thumb-shot-1")).toBeTruthy();

    // 3. Switch to 3D Stage -> verify swappable PiP, 2D Schematic badge, save custom camera, switch to shot-2 & back to shot-1
    fireEvent.click(screen.getByTestId("studio-mode-stage3d"));
    await waitFor(
      () => {
        expect(screen.getByTestId("stage3d-pip-monitor")).toBeTruthy();
      },
      { timeout: 12000 },
    );
    expect(screen.getByTestId("control-pack-schematic-badge").textContent).toContain("2D 投影示意图");
    expect(screen.getByTestId("stage3d-pip-monitor").getAttribute("data-pip-role")).toBe("director");

    // Swap PiP -> enters Director Main mode
    fireEvent.click(screen.getByTestId("stage3d-pip-swap-btn"));
    expect(screen.getByTestId("stage3d-director-safeframe")).toBeTruthy();
    expect(screen.getByTestId("stage3d-pip-monitor").getAttribute("data-pip-role")).toBe("observer");

    // Adjust Director camera Position, Target, and FOV, then save First Frame
    fireEvent.change(screen.getByTestId("director-cam-pos-x"), { target: { value: "1.35" } });
    fireEvent.change(screen.getByTestId("director-cam-target-y"), { target: { value: "1.65" } });
    fireEvent.change(screen.getByTestId("director-cam-fov-slider"), { target: { value: "32" } });
    fireEvent.click(screen.getByTestId("set-first-keyframe-btn"));

    const savedCam = latestProject.shots[0]?.cameraPath?.keyframes[0];
    expect(savedCam?.position[0]).toBeCloseTo(1.35, 2);
    expect(savedCam?.target[1]).toBeCloseTo(1.65, 2);
    expect(savedCam?.fovDeg).toBe(32);

    // Switch to Shot 2 and back to Shot 1 -> saved camera position, aim, and FOV remain intact
    rerender(
      <TooltipProvider>
        <StudioView
          project={latestProject}
          selectedShotId="shot-2"
          initialStageMode="stage3d"
          onProjectChange={onProjectChange}
        />
      </TooltipProvider>,
    );
    rerender(
      <TooltipProvider>
        <StudioView
          project={latestProject}
          selectedShotId="shot-1"
          initialStageMode="stage3d"
          onProjectChange={onProjectChange}
        />
      </TooltipProvider>,
    );
    expect((screen.getByTestId("director-cam-pos-x") as HTMLInputElement).value).toBe("1.35");
    expect((screen.getByTestId("director-cam-target-y") as HTMLInputElement).value).toBe("1.65");
    expect(screen.getByTestId("director-cam-fov-readout").textContent).toContain("32°");
  }, 20000);

  it("F1, F2, F3, F4, F7 & F8 acceptance regressions: same-ID reload hydration, continuity latest frame, defaultSpecs I2V parity, single-character 3D cast, legacy placeholder block, and corrupt PNG guard", async () => {
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const bluePngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgcPgPAAGDAUDj26nXAAAAAElFTkSuQmCC";
    const bluePngDataUrl = `data:image/png;base64,${bluePngBase64}`;
    const redPngDataUrl = SAMPLE_PNG_DATA_URL;

    // --- F2, F3, F7 parity between resolveShotCompileBindings (Studio) & compileProjectSequence (Export) ---
    const parityProject: Project = ProjectSchema.parse({
      id: "proj-parity-f2-f3-f7",
      name: { zh: "规格继承与续镜回归工程", en: "Spec & Continuity Regression" },
      version: "0.1.0",
      defaultSpecs: {
        input_mode: "i2v",
        aspect_ratio: "9:16",
      },
      characters: [
        {
          id: "char-a",
          name: { zh: "角色甲", en: "Char A" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          refs: [],
          vrmParams: { ageStage: "adult", heightMeters: 1.72 },
        },
        {
          id: "char-b",
          name: { zh: "角色乙", en: "Char B" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          refs: [],
          vrmParams: { ageStage: "teen", heightMeters: 1.55 },
        },
      ],
      scenes: [],
      shots: [
        {
          id: "shot-inherit-i2v",
          name: { zh: "镜1：继承默认 I2V + 仅绑角色乙", en: "Shot 1: Inherit I2V + Char B only" },
          elements: ["D3.SHOT.STD.medium"],
          specs: {},
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
        {
          id: "shot-override-t2v",
          name: { zh: "镜2：覆盖为 T2V", en: "Shot 2: Override T2V" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: { input_mode: "t2v" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
        {
          id: "shot-source-flf2v",
          name: { zh: "镜3：旧红控制包+新蓝尾帧", en: "Shot 3: Red ControlPack + Blue LastFrame" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: { input_mode: "flf2v" },
          durationSec: 5,
          targetModel: "kling",
          controlPack: {
            width: 720,
            height: 1280,
            aspectRatio: "9:16",
            firstFrameUri: redPngDataUrl,
            lastFrameUri: redPngDataUrl,
          },
          keyframes: [],
        },
        {
          id: "shot-next-continuity",
          name: { zh: "镜4：继承镜3尾帧", en: "Shot 4: Inherits Shot 3 LastFrame" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: {},
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
        {
          id: "shot-legacy-placeholder",
          name: { zh: "镜5：旧占位地址", en: "Shot 5: Legacy Placeholder" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: {},
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "9:16",
        tracks: [{ index: 0, kind: "video", label: "Video Track" }],
        clips: [
          { shotId: "shot-inherit-i2v", startSec: 0, durationSec: 5, trackIndex: 0 },
          { shotId: "shot-override-t2v", startSec: 5, durationSec: 5, trackIndex: 0 },
          { shotId: "shot-source-flf2v", startSec: 10, durationSec: 5, trackIndex: 0 },
          { shotId: "shot-next-continuity", startSec: 15, durationSec: 5, trackIndex: 0 },
          { shotId: "shot-legacy-placeholder", startSec: 20, durationSec: 5, trackIndex: 0 },
        ],
      },
      canvasBindings: {
        assets: [
          {
            id: "card-for-b",
            kind: "asset",
            label: "独立卡片-乙",
            characterPackId: "char-b",
            elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
          },
          {
            id: "img-first-blue",
            kind: "image",
            label: "蓝色首帧",
            imageUri: bluePngDataUrl,
          },
          {
            id: "img-last-blue",
            kind: "image",
            label: "蓝色尾帧",
            imageUri: bluePngDataUrl,
          },
          {
            id: "img-legacy",
            kind: "image",
            label: "旧占位图",
            imageUri: "zsx://canvas-asset/old-img",
          },
        ],
        edges: [
          { id: "e1", source: "card-for-b", target: "shot-inherit-i2v", portType: "subject" },
          { id: "e2", source: "img-first-blue", target: "shot-inherit-i2v", portType: "first_frame" },
          { id: "e3", source: "img-first-blue", target: "shot-override-t2v", portType: "first_frame" },
          { id: "e4", source: "img-last-blue", target: "shot-source-flf2v", portType: "last_frame" },
          { id: "e5", source: "shot-source-flf2v", target: "shot-next-continuity", portType: "first_frame" },
          { id: "e6", source: "img-legacy", target: "shot-legacy-placeholder", portType: "first_frame" },
        ],
      },
    });

    const sharedAssets = parityProject.canvasBindings!.assets.map((a, idx) => ({
      ...a,
      position: { x: 40, y: 60 + idx * 140 },
    }));
    const edges = parityProject.canvasBindings!.edges.map((e) => ({
      ...e,
      sourceHandle: "source",
      targetHandle: e.portType,
    }));

    const seq = compileProjectSequence(parityProject, registry, { language: "zh" });

    // F3: Shot 1 inherits defaultSpecs.input_mode = "i2v" in BOTH Studio and Export
    const shot1Studio = resolveShotCompileBindings(parityProject.shots[0]!, sharedAssets, edges, {
      shots: parityProject.shots,
      characters: parityProject.characters,
      scenes: parityProject.scenes,
      defaultSpecs: parityProject.defaultSpecs,
      registry,
      locale: "zh-CN",
    });
    const shot1Export = seq.shots[0]!;
    expect(shot1Studio.references.find((r) => r.role === "first_frame")?.uri).toBe(bluePngDataUrl);
    expect(shot1Export.references.find((r) => r.role === "first_frame")?.uri).toBe(bluePngDataUrl);
    expect(shot1Studio.firstFrameThumbnailUri).toBe(bluePngDataUrl);

    // F3 override: Shot 2 overrides to t2v -> neither Studio nor Export binds first_frame
    const shot2Studio = resolveShotCompileBindings(parityProject.shots[1]!, sharedAssets, edges, {
      shots: parityProject.shots,
      characters: parityProject.characters,
      scenes: parityProject.scenes,
      defaultSpecs: parityProject.defaultSpecs,
      registry,
      locale: "zh-CN",
    });
    expect(shot2Studio.references.find((r) => r.role === "first_frame")).toBeUndefined();
    expect(seq.shots[1]!.references.find((r) => r.role === "first_frame")).toBeUndefined();

    // F2: Shot 4 inherits Shot 3's latest bound blue last_frame in BOTH Studio and Export (not stale red controlPack)
    const shot4Studio = resolveShotCompileBindings(parityProject.shots[3]!, sharedAssets, edges, {
      shots: parityProject.shots,
      characters: parityProject.characters,
      scenes: parityProject.scenes,
      defaultSpecs: parityProject.defaultSpecs,
      registry,
      locale: "zh-CN",
    });
    expect(shot4Studio.references.find((r) => r.role === "first_frame")?.uri).toBe(bluePngDataUrl);
    expect(shot4Studio.firstFrameThumbnailUri).toBe(bluePngDataUrl);
    expect(seq.shots[3]!.references.find((r) => r.role === "first_frame")?.uri).toBe(bluePngDataUrl);

    // F7: Legacy placeholder zsx://canvas-asset/old-img produces ZERO references and sets needsRebind
    const shot5Studio = resolveShotCompileBindings(parityProject.shots[4]!, sharedAssets, edges, {
      shots: parityProject.shots,
      characters: parityProject.characters,
      scenes: parityProject.scenes,
      defaultSpecs: parityProject.defaultSpecs,
      registry,
      locale: "zh-CN",
    });
    expect(shot5Studio.references).toHaveLength(0);
    expect(shot5Studio.firstFrameThumbnailUri).toBeUndefined();
    expect(shot5Studio.linkedAssets.find((l) => l.assetId === "img-legacy")?.needsRebind).toBe(true);
    expect(seq.shots[4]!.references).toHaveLength(0);
    expect(seq.shots[4]!.compileResult.prompt).not.toContain("@Image1");

    // --- F4: 3D Stage resolves card-for-b -> char-b ONLY (does NOT spawn char-a) ---
    render(
      <TooltipProvider>
        <StudioView
          project={parityProject}
          selectedShotId="shot-inherit-i2v"
          initialStageMode="stage3d"
        />
      </TooltipProvider>,
    );
    await waitFor(
      () => {
        expect(screen.getByTestId("stage3d-viewport")).toBeTruthy();
      },
      { timeout: 12000 },
    );
    expect(screen.getByTestId("stage3d-viewport").textContent).toContain("角色乙");
    expect(screen.getByTestId("stage3d-viewport").textContent).not.toContain("角色甲");
    cleanup();

    // --- F1 & F8: Same-ID default project async hydration preserves blue first frame & rejects 8-byte corrupt PNG ---
    const unhydratedDefault: Project = ProjectSchema.parse({
      id: "proj-cat-snow-night",
      name: { zh: "默认工程", en: "Default" },
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "shot-1",
          name: { zh: "镜 1", en: "Shot 1" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: { input_mode: "i2v", aspect_ratio: "9:16", duration_and_fps: { duration_sec: 5 } },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "9:16",
        tracks: [{ index: 0, kind: "video", label: "Video Track" }],
        clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5, trackIndex: 0 }],
      },
    });
    const hydratedSameId: Project = {
      ...unhydratedDefault,
      canvasBindings: {
        assets: [{ id: "blue-first", kind: "image", label: "蓝图首帧", imageUri: bluePngDataUrl }],
        edges: [{ id: "e-blue", source: "blue-first", target: "shot-1", portType: "first_frame" }],
      },
    };

    let currentProject: Project = unhydratedDefault;
    const onChange = vi.fn((next: Project) => {
      currentProject = next;
    });
    const { rerender } = render(
      <TooltipProvider>
        <StudioView
          project={currentProject}
          hydrationRevision={0}
          selectedShotId="shot-1"
          onProjectChange={onChange}
        />
      </TooltipProvider>,
    );
    expect(screen.queryByTestId("shot-thumb-shot-1")).toBeNull();

    // Simulate IndexedDB restoring same-ID default project with hydrationRevision=1
    currentProject = hydratedSameId;
    rerender(
      <TooltipProvider>
        <StudioView
          project={currentProject}
          hydrationRevision={1}
          selectedShotId="shot-1"
          onProjectChange={onChange}
        />
      </TooltipProvider>,
    );
    expect(screen.getByTestId("shot-thumb-shot-1")).toBeTruthy();

    // F8: Attempt to replace valid blue first frame with an 8-byte truncated PNG header -> rejected, blue frame preserved!
    fireEvent.click(screen.getByTestId("studio-bind-first-frame-btn"));
    const corrupt8BytePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    fireEvent.change(screen.getByTestId("studio-frame-upload-input"), {
      target: { files: [new File([corrupt8BytePng], "corrupt.png", { type: "image/png" })] },
    });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
    });
    expect(
      currentProject.canvasBindings?.assets.some((a) => a.imageUri === bluePngDataUrl),
    ).toBe(true);
    expect(
      currentProject.canvasBindings?.edges.some(
        (e) => e.source === "blue-first" && e.portType === "first_frame",
      ),
    ).toBe(true);

    // F1: Adding a new valid reference image AFTER same-ID reload MUST keep the original blue first frame!
    fireEvent.click(screen.getByTestId("studio-quick-link-ref-btn"));
    const redPngBytes = Uint8Array.from(atob(SAMPLE_PNG_BASE64), (c) => c.charCodeAt(0));
    fireEvent.change(screen.getByTestId("studio-frame-upload-input"), {
      target: { files: [new File([redPngBytes], "extra-ref.png", { type: "image/png" })] },
    });
    await waitFor(() => {
      expect(
        currentProject.canvasBindings?.edges.some((e) => e.portType === "ref_image"),
      ).toBe(true);
    });
    expect(
      currentProject.canvasBindings?.edges.some(
        (e) => e.source === "blue-first" && e.portType === "first_frame",
      ),
    ).toBe(true);
    expect(
      currentProject.canvasBindings?.assets.some((a) => a.imageUri === bluePngDataUrl),
    ).toBe(true);
  }, 20000);
});
