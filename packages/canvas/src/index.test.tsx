// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { buildShotCompileInput } from "@zsx/compiler";
import { createLexiconRegistry, type LexiconRegistry } from "@zsx/lexicon";
import { ProjectSchema } from "@zsx/spec";
import type { Element, ModelProfile, Recipe, Shot, SpecItem } from "@zsx/spec";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CANVAS_CONNECTION_RULES,
  CANVAS_PORT_LABELS,
  clearRemovedFrameBindings,
  StoryboardCanvas,
  ZSX_ELEMENT_DRAG_MIME,
  applyCanvasEdgeWithCardinality,
  computeSwimlaneAssetPosition,
  computeSwimlaneShotPosition,
  createStoryboardStore,
  resolveAllowedAssetPorts,
  resolveAssetDimensionCategory,
  resolveShotPortAvailability,
  validateCanvasConnection,
  validateDropElementOnShot,
  type CanvasEdgeRecord,
  type SharedCanvasAsset,
} from "./index.js";

class MockResizeObserver implements ResizeObserver {
  observe(_target: Element | globalThis.Element): void {}
  unobserve(_target: Element | globalThis.Element): void {}
  disconnect(): void {}
}

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  }
  if (typeof globalThis.DOMMatrixReadOnly === "undefined") {
    globalThis.DOMMatrixReadOnly = class {
      m11 = 1;
      m22 = 1;
      m41 = 0;
      m42 = 0;
    } as unknown as typeof DOMMatrixReadOnly;
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function createTestRegistry(): LexiconRegistry {
  const elements: Element[] = [
    {
      id: "D1.ROLE.ANIMAL.cat_orange",
      alias_ids: ["ELM_1_1_CAT"],
      layer: "element",
      dimension: "D1",
      field: "1.1_role",
      path: ["角色", "动物"],
      name: { zh: "橘猫", en: "Orange tabby cat" },
      prompt: { zh: "一只戴红围巾的橘猫", en: "an orange tabby cat wearing a red scarf" },
      prompt_injection_allowed: true,
      lifecycle: "active",
      version: "0.1.0",
    },
    {
      id: "D3.MOVE.DOLLY.push_in",
      alias_ids: ["ELM_3_5_001"],
      layer: "element",
      dimension: "D3",
      field: "3.5_camera_movement",
      path: ["运镜", "推拉"],
      name: { zh: "推镜头", en: "Dolly push-in" },
      prompt: { zh: "镜头缓缓推进", en: "slow dolly push-in toward the subject" },
      prompt_injection_allowed: true,
      lifecycle: "active",
      version: "0.1.0",
    },
    {
      id: "D3.MOVE.STATIC.locked",
      alias_ids: ["ELM_3_5_013"],
      layer: "element",
      dimension: "D3",
      field: "3.5_camera_movement",
      path: ["运镜", "固定"],
      name: { zh: "固定机位", en: "Static camera" },
      prompt: { zh: "固定机位不动", en: "locked-off static camera" },
      prompt_injection_allowed: true,
      lifecycle: "active",
      version: "0.1.0",
    },
  ];

  const specs: SpecItem[] = [
    {
      id: "SPC.RATIO.16_9",
      layer: "spec",
      dimension: "D4",
      field: "4.3_aspect_ratio",
      path: ["规格", "画幅"],
      name: { zh: "16:9 横屏", en: "16:9 landscape" },
      prompt_injection_allowed: false,
      lifecycle: "active",
      version: "0.1.0",
    },
  ];

  const recipes: Recipe[] = [
    {
      id: "RCP.TIME_FREEZE.001",
      layer: "recipe",
      dimension: "RCP",
      field: "5.1_recipe",
      path: ["配方", "特效"],
      name: { zh: "时间冻结环绕", en: "Time Freeze Orbit" },
      elements: ["D3.MOVE.DOLLY.push_in"],
      conflict_rules: {
        FORCE_LOCK: {
          "SPC.4_1.INPUT(i2v)": "i2v",
        },
        FORBID: ["D3.MOVE.STATIC.locked", "static"],
      },
      prompt_injection_allowed: false,
      lifecycle: "active",
      version: "0.1.0",
    },
  ];

  const models: ModelProfile[] = [];

  return createLexiconRegistry({ elements, specs, recipes, models });
}

function makeShot(overrides?: Partial<Shot>): Shot {
  return {
    id: "shot-1",
    name: { zh: "镜头 1：雪夜初见", en: "Shot 1: Snowy Alley" },
    elements: ["D1.ROLE.ANIMAL.cat_orange"],
    specs: {
      input_mode: "t2v",
      aspect_ratio: "16:9",
      duration_and_fps: { duration_sec: 5 },
    },
    durationSec: 5,
    targetModel: "kling",
    keyframes: [],
    ...overrides,
  };
}

describe("@zsx/canvas port validation matrix", () => {
  it("allows every declared rule in CANVAS_CONNECTION_RULES", () => {
    for (const rule of CANVAS_CONNECTION_RULES) {
      const verdict = validateCanvasConnection({
        sourceId: `${rule.sourceKind}-node-1`,
        sourceKind: rule.sourceKind,
        targetId: "shot-1",
        targetKind: rule.targetKind,
        portType: rule.portType,
      });
      expect(verdict.valid).toBe(true);
    }
  });

  it("rejects shot->asset, self-loop, duplicate, and mismatched portType connections", () => {
    // shot -> asset
    const reverseRes = validateCanvasConnection({
      sourceId: "shot-1",
      sourceKind: "shot",
      targetId: "asset-1",
      targetKind: "asset",
      portType: "subject",
    });
    expect(reverseRes.valid).toBe(false);
    expect(reverseRes.reason).toContain('must target a "shot"');

    // self-loop
    const selfLoopRes = validateCanvasConnection({
      sourceId: "shot-1",
      sourceKind: "shot",
      targetId: "shot-1",
      targetKind: "shot",
      portType: "subject",
    });
    expect(selfLoopRes.valid).toBe(false);
    expect(selfLoopRes.reason).toContain("Self-loop");

    // wrong portType for sourceKind
    const wrongPortAsset = validateCanvasConnection({
      sourceId: "asset-1",
      sourceKind: "asset",
      targetId: "shot-1",
      targetKind: "shot",
      portType: "first_frame",
    });
    expect(wrongPortAsset.valid).toBe(false);

    const wrongPortImage = validateCanvasConnection({
      sourceId: "img-1",
      sourceKind: "image",
      targetId: "shot-1",
      targetKind: "shot",
      portType: "subject",
    });
    expect(wrongPortImage.valid).toBe(false);

    const wrongPortRecipe = validateCanvasConnection({
      sourceId: "rcp-1",
      sourceKind: "recipe",
      targetId: "shot-1",
      targetKind: "shot",
      portType: "sound",
    });
    expect(wrongPortRecipe.valid).toBe(false);

    // duplicate edge on same source + target + targetHandle
    const existing: CanvasEdgeRecord[] = [
      {
        id: "edge:asset-1->shot-1:subject",
        source: "asset-1",
        target: "shot-1",
        portType: "subject",
        targetHandle: "subject",
      },
    ];
    const dupRes = validateCanvasConnection({
      sourceId: "asset-1",
      sourceKind: "asset",
      targetId: "shot-1",
      targetKind: "shot",
      portType: "subject",
      existingEdges: existing,
    });
    expect(dupRes.valid).toBe(false);
    expect(dupRes.reason).toContain("Duplicate");

    // same source + target on a DIFFERENT valid port is allowed
    const differentPortRes = validateCanvasConnection({
      sourceId: "asset-1",
      sourceKind: "asset",
      targetId: "shot-1",
      targetKind: "shot",
      portType: "world",
      existingEdges: existing,
    });
    expect(differentPortRes.valid).toBe(true);
  });

  it("enforces connection rules inside Zustand store.connectNodes", () => {
    const asset: SharedCanvasAsset = {
      id: "pack-1",
      kind: "asset",
      label: "橘猫角色包",
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      position: { x: 40, y: 40 },
    };
    const store = createStoryboardStore({
      shots: [makeShot()],
      sharedAssets: [asset],
    });

    const bad = store.getState().connectNodes({
      sourceId: "pack-1",
      targetId: "shot-1",
      portType: "first_frame",
    });
    expect(bad.valid).toBe(false);
    expect(store.getState().edges).toHaveLength(0);
    expect(store.getState().lastAlert?.ruleId).toBe("INVALID_CANVAS_CONNECTION");

    const good = store.getState().connectNodes({
      sourceId: "pack-1",
      targetId: "shot-1",
      portType: "subject",
    });
    expect(good.valid).toBe(true);
    expect(store.getState().edges).toHaveLength(1);
    expect(store.getState().lastAlert).toBeNull();
  });
});

describe("@zsx/canvas FORBID and SPC isolation guardrails", () => {
  it("blocks dropping FORBID elements and SPC.* onto a recipe-bound shot without polluting shot.elements", () => {
    const registry = createTestRegistry();
    const lockedShot = makeShot({
      id: "shot-locked",
      recipeId: "RCP.TIME_FREEZE.001",
      elements: ["D1.ROLE.ANIMAL.cat_orange"],
    });

    // 1. Direct primary ID forbidden by recipe
    const forbidPrimary = validateDropElementOnShot(
      "D3.MOVE.STATIC.locked",
      lockedShot,
      registry,
    );
    expect(forbidPrimary.allowed).toBe(false);
    expect(forbidPrimary.ruleId).toBe("RECIPE_FORBID_VIOLATION");

    // 2. Alias ID forbidden via normalized token / alias lookup
    const forbidAlias = validateDropElementOnShot("ELM_3_5_013", lockedShot, registry);
    expect(forbidAlias.allowed).toBe(false);

    // 3. Spec ID (D4) strictly forbidden from entering shot.elements
    const forbidSpec = validateDropElementOnShot("SPC.RATIO.16_9", lockedShot, registry);
    expect(forbidSpec.allowed).toBe(false);
    expect(forbidSpec.ruleId).toBe("SPEC_IN_ELEMENTS_FORBIDDEN");

    // 4. Store mutation keeps shot.elements completely unpolluted
    const store = createStoryboardStore({ shots: [lockedShot] });
    const dropRes = store
      .getState()
      .addElementToShot("shot-locked", "D3.MOVE.STATIC.locked", registry);
    expect(dropRes.allowed).toBe(false);
    expect(store.getState().shots[0]?.elements).toEqual(["D1.ROLE.ANIMAL.cat_orange"]);
    expect(store.getState().lastAlert?.ruleId).toBe("RECIPE_FORBID_VIOLATION");

    const dropSpecRes = store
      .getState()
      .addElementToShot("shot-locked", "SPC.RATIO.16_9", registry);
    expect(dropSpecRes.allowed).toBe(false);
    expect(store.getState().shots[0]?.elements).toEqual(["D1.ROLE.ANIMAL.cat_orange"]);
    expect(store.getState().lastAlert?.ruleId).toBe("SPEC_IN_ELEMENTS_FORBIDDEN");

    // 5. Compatible element succeeds
    const okRes = store
      .getState()
      .addElementToShot("shot-locked", "D3.MOVE.DOLLY.push_in", registry);
    expect(okRes.allowed).toBe(true);
    expect(store.getState().shots[0]?.elements).toEqual([
      "D1.ROLE.ANIMAL.cat_orange",
      "D3.MOVE.DOLLY.push_in",
    ]);
  });
});

describe("@zsx/canvas <StoryboardCanvas /> jsdom rendering", () => {
  it("mounts React Flow canvas, selects shot on click, and guards HTML5 element drops", () => {
    const registry = createTestRegistry();
    const onSelectShot = vi.fn();
    const onAddElementToShot = vi.fn();
    const onGuardrailBlocked = vi.fn();
    const onShotsChange = vi.fn();

    const shot = makeShot({
      id: "shot-1",
      recipeId: "RCP.TIME_FREEZE.001",
    });

    const sharedAssets: SharedCanvasAsset[] = [
      {
        id: "pack-cat",
        kind: "asset",
        label: "橘猫主角包",
        elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
        position: { x: 40, y: 80 },
      },
    ];

    const edges: CanvasEdgeRecord[] = [
      {
        id: "edge:pack-cat->shot-1:subject",
        source: "pack-cat",
        target: "shot-1",
        portType: "subject",
        targetHandle: "subject",
      },
    ];

    render(
      <StoryboardCanvas
        projectId="proj-zsx"
        shots={[shot]}
        sharedAssets={sharedAssets}
        edges={edges}
        registry={registry}
        onSelectShot={onSelectShot}
        onAddElementToShot={onAddElementToShot}
        onGuardrailBlocked={onGuardrailBlocked}
        onShotsChange={onShotsChange}
      />,
    );

    expect(screen.getByTestId("storyboard-canvas")).toBeTruthy();
    expect(screen.getByText("镜头 1：雪夜初见")).toBeTruthy();
    expect(screen.getByText("橘猫主角包")).toBeTruthy();
    expect(screen.getByRole("status", { name: "FORCE_LOCK RCP.TIME_FREEZE.001" })).toBeTruthy();

    // Clicking shot card fires onSelectShot
    fireEvent.click(screen.getByText("镜头 1：雪夜初见"));
    expect(onSelectShot).toHaveBeenCalledWith("shot-1");

    // Dropping a FORBID element onto ShotNodeCard is blocked
    const shotNode = screen.getByTestId("shot-node-shot-1");
    fireEvent.drop(shotNode, {
      dataTransfer: {
        types: [ZSX_ELEMENT_DRAG_MIME],
        getData: (mime: string) =>
          mime === ZSX_ELEMENT_DRAG_MIME ? "D3.MOVE.STATIC.locked" : "",
      },
    });
    expect(onGuardrailBlocked).toHaveBeenCalledTimes(1);
    expect(onAddElementToShot).not.toHaveBeenCalled();
    const blockedStatus = screen
      .getAllByRole("status")
      .find((el) => el.getAttribute("data-guardrail-mode") === "blocked");
    expect(blockedStatus?.textContent).toContain("RECIPE_FORBID_VIOLATION");

    // Dismiss alert banner explicitly
    fireEvent.click(screen.getByRole("button", { name: "关闭拦截提示" }));
    expect(
      screen.queryAllByRole("status").some((el) => el.getAttribute("data-guardrail-mode") === "blocked"),
    ).toBe(false);

    // Dropping an allowed element onto ShotNodeCard succeeds
    fireEvent.drop(shotNode, {
      dataTransfer: {
        types: [ZSX_ELEMENT_DRAG_MIME],
        getData: (mime: string) =>
          mime === ZSX_ELEMENT_DRAG_MIME ? "D3.MOVE.DOLLY.push_in" : "",
      },
    });
    expect(onAddElementToShot).toHaveBeenCalledWith("shot-1", "D3.MOVE.DOLLY.push_in");
    expect(onShotsChange).toHaveBeenCalledTimes(1);
    expect(onShotsChange.mock.calls[0]?.[0]?.[0]?.elements).toEqual([
      "D1.ROLE.ANIMAL.cat_orange",
      "D3.MOVE.DOLLY.push_in",
    ]);
  });

  it("supports uncontrolled store-backed toolbar actions and element removal", () => {
    const registry = createTestRegistry();
    const store = createStoryboardStore({
      shots: [
        makeShot({
          id: "shot-1",
          elements: ["D1.ROLE.ANIMAL.cat_orange", "D3.MOVE.DOLLY.push_in"],
        }),
      ],
    });

    render(<StoryboardCanvas projectId="proj-uncontrolled" store={store} registry={registry} />);

    fireEvent.click(screen.getByRole("button", { name: "新建镜头卡" }));
    expect(store.getState().shots).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "新增角色包" }));
    fireEvent.click(screen.getByRole("button", { name: "新增参考图" }));
    expect(store.getState().sharedAssets).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "移除要素 D3.MOVE.DOLLY.push_in" }));
    expect(store.getState().shots[0]?.elements).toEqual(["D1.ROLE.ANIMAL.cat_orange"]);
  });

  it("supports onSelectAsset, showSemanticIds toggling, localized edge labels, and shot quick-action callbacks", () => {
    const registry = createTestRegistry();
    const onSelectShot = vi.fn();
    const onSelectAsset = vi.fn();
    const onCopyShotPrompt = vi.fn();
    const onDuplicateShot = vi.fn();
    const onDeleteShot = vi.fn();
    const onOpenShotStage3D = vi.fn();
    const onDoubleClickShot = vi.fn();

    const shot = makeShot({
      id: "shot-1",
      elements: ["D1.ROLE.ANIMAL.cat_orange"],
    });
    const sharedAssets: SharedCanvasAsset[] = [
      {
        id: "pack-cat",
        kind: "asset",
        label: "橘猫主角包",
        elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
        position: { x: 40, y: 80 },
      },
      {
        id: "img-ref",
        kind: "image",
        label: "雪夜参考帧",
        imageUri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgcPgPAAGDAUDj26nXAAAAAElFTkSuQmCC",
        position: { x: 40, y: 240 },
      },
    ];
    const edges: CanvasEdgeRecord[] = [
      {
        id: "edge:pack-cat->shot-1:subject",
        source: "pack-cat",
        target: "shot-1",
        portType: "subject",
        targetHandle: "subject",
      },
    ];

    const { rerender, container } = render(
      <StoryboardCanvas
        projectId="proj-actions"
        shots={[shot]}
        sharedAssets={sharedAssets}
        edges={edges}
        selectedAssetId="pack-cat"
        registry={registry}
        onSelectShot={onSelectShot}
        onSelectAsset={onSelectAsset}
        onCopyShotPrompt={onCopyShotPrompt}
        onDuplicateShot={onDuplicateShot}
        onDeleteShot={onDeleteShot}
        onOpenShotStage3D={onOpenShotStage3D}
        onDoubleClickShot={onDoubleClickShot}
      />,
    );

    // Semantic IDs and fake bottom port row hidden by default
    expect(screen.queryByText("pack-cat")).toBeNull();
    expect(screen.queryByText("cat_orange")).toBeNull();
    expect(screen.queryByText("世界")).toBeNull();

    // Localized edge port label map matches zh/en contract
    expect(CANVAS_PORT_LABELS).toEqual({
      subject: { zh: "主体", en: "Subject" },
      world: { zh: "世界", en: "World" },
      style: { zh: "风格", en: "Style" },
      sound: { zh: "声音", en: "Sound" },
      first_frame: { zh: "首帧", en: "First" },
      last_frame: { zh: "尾帧", en: "Last" },
      ref_image: { zh: "参考图", en: "Ref" },
      canonical_prompt: { zh: "语义", en: "Prompt" },
    });

    // Image thumbnail preview visible
    const previewImg = screen.getByRole("img", { name: "雪夜参考帧" }) as HTMLImageElement;
    expect(previewImg.getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgcPgPAAGDAUDj26nXAAAAAElFTkSuQmCC");

    // Clicking shared asset selects asset and clears shot
    fireEvent.click(screen.getByText("橘猫主角包"));
    expect(onSelectShot).toHaveBeenCalledWith(null);
    expect(onSelectAsset).toHaveBeenCalledWith("pack-cat");

    // Clicking shot selects shot and clears asset
    fireEvent.click(screen.getByText("镜头 1：雪夜初见"));
    expect(onSelectAsset).toHaveBeenCalledWith(null);
    expect(onSelectShot).toHaveBeenCalledWith("shot-1");

    // Clicking pane clears both selections
    const pane = container.querySelector(".react-flow__pane");
    expect(pane).toBeTruthy();
    if (pane) {
      fireEvent.click(pane);
    }
    expect(onSelectShot).toHaveBeenLastCalledWith(null);
    expect(onSelectAsset).toHaveBeenLastCalledWith(null);

    // Double-clicking shot node fires onDoubleClickShot
    fireEvent.doubleClick(screen.getByTestId("shot-node-shot-1"));
    expect(onDoubleClickShot).toHaveBeenCalledWith("shot-1");

    // Quick actions fire with shotId and stop propagation
    const selectShotCallsBeforeActions = onSelectShot.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "复制提示词" }));
    fireEvent.click(screen.getByRole("button", { name: "复制镜头" }));
    fireEvent.click(screen.getByRole("button", { name: "打开 3D 舞台" }));
    fireEvent.click(screen.getByRole("button", { name: "删除镜头" }));
    expect(onCopyShotPrompt).toHaveBeenCalledWith("shot-1");
    expect(onDuplicateShot).toHaveBeenCalledWith("shot-1");
    expect(onOpenShotStage3D).toHaveBeenCalledWith("shot-1");
    expect(onDeleteShot).toHaveBeenCalledWith("shot-1");
    expect(onSelectShot).toHaveBeenCalledTimes(selectShotCallsBeforeActions);

    // showSemanticIds=true reveals raw asset ID and element suffix; locale=en-US localizes quick actions & handles
    rerender(
      <StoryboardCanvas
        projectId="proj-actions"
        shots={[shot]}
        sharedAssets={sharedAssets}
        edges={edges}
        locale="en-US"
        showSemanticIds
        readOnly
        registry={registry}
        onSelectShot={onSelectShot}
        onSelectAsset={onSelectAsset}
        onCopyShotPrompt={onCopyShotPrompt}
        onDuplicateShot={onDuplicateShot}
        onDeleteShot={onDeleteShot}
        onOpenShotStage3D={onOpenShotStage3D}
        onDoubleClickShot={onDoubleClickShot}
      />,
    );

    expect(screen.getByText("pack-cat")).toBeTruthy();
    expect(screen.getByText("cat_orange")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy prompt" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Duplicate shot" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open 3D Stage" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete shot" })).toBeNull();
    expect(container.querySelector('[aria-label="Port subject"]')?.getAttribute("title")).toBe(
      "Subject",
    );
  });

  it("enforces asset dimension port matching, shot mode port visibility, and single-slot edge replacement", () => {
    expect(resolveAssetDimensionCategory(["D1.ROLE.ANIMAL.cat_orange"])).toBe("subject");
    expect(resolveAssetDimensionCategory(["D2.SCENE.CN.old_town"])).toBe("world");
    expect(resolveAssetDimensionCategory(["D3.LIGHT.SOURCE.lantern"])).toBe("style");
    expect(resolveAssetDimensionCategory(["SND.AMB.SNOW_CHIME"])).toBe("sound");
    expect(resolveAssetDimensionCategory(["D1.ROLE.ANIMAL.cat_orange", "D2.SCENE.CN.old_town"])).toBe(
      "mixed",
    );
    expect(resolveAllowedAssetPorts(["D2.SCENE.CN.old_town"])).toEqual(["world"]);

    const t2vShot: Shot = {
      id: "shot-t2v",
      name: { zh: "文生镜头", en: "T2V Shot" },
      elements: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
      durationSec: 5,
      targetModel: "kling",
      keyframes: [],
    };
    const imgShot: Shot = {
      id: "shot-img",
      name: { zh: "静帧镜头", en: "IMG Shot" },
      elements: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: { input_mode: "t2v", aspect_ratio: "1:1" },
      durationSec: 1,
      targetModel: "midjourney",
      keyframes: [],
    };
    const flfShot: Shot = {
      id: "shot-flf",
      name: { zh: "首尾帧镜头", en: "FLF2V Shot" },
      elements: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: { input_mode: "flf2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
      durationSec: 5,
      targetModel: "kling",
      keyframes: [],
    };

    expect(resolveShotPortAvailability(t2vShot)).toMatchObject({
      subject: true,
      world: true,
      sound: true,
      first_frame: false,
      last_frame: false,
      ref_image: false,
    });
    expect(resolveShotPortAvailability(imgShot).sound).toBe(false);
    expect(resolveShotPortAvailability(flfShot)).toMatchObject({
      first_frame: true,
      last_frame: true,
      ref_image: true,
    });

    // Reject D2 asset -> subject port & D1 asset -> world port
    expect(
      validateCanvasConnection({
        sourceId: "scene-1",
        sourceKind: "asset",
        sourceElementIds: ["D2.SCENE.CN.old_town"],
        targetId: "shot-t2v",
        targetKind: "shot",
        targetShot: t2vShot,
        portType: "subject",
      }).valid,
    ).toBe(false);
    expect(
      validateCanvasConnection({
        sourceId: "cat-1",
        sourceKind: "asset",
        sourceElementIds: ["D1.ROLE.ANIMAL.cat_orange"],
        targetId: "shot-t2v",
        targetKind: "shot",
        targetShot: t2vShot,
        portType: "world",
      }).valid,
    ).toBe(false);

    // Reject first_frame on t2v & sound on midjourney image shot
    expect(
      validateCanvasConnection({
        sourceId: "img-1",
        sourceKind: "image",
        targetId: "shot-t2v",
        targetKind: "shot",
        targetShot: t2vShot,
        portType: "first_frame",
      }).valid,
    ).toBe(false);
    expect(
      validateCanvasConnection({
        sourceId: "snd-1",
        sourceKind: "asset",
        sourceElementIds: ["SND.AMB.SNOW_CHIME"],
        targetId: "shot-img",
        targetKind: "shot",
        targetShot: imgShot,
        portType: "sound",
      }).valid,
    ).toBe(false);

    // Single-slot world/first_frame/last_frame replacement vs multi-slot subject stacking
    const replacedWorld = applyCanvasEdgeWithCardinality(
      [
        { source: "world-a", target: "shot-t2v", targetHandle: "world" },
        { source: "cat-a", target: "shot-t2v", targetHandle: "subject" },
      ],
      { source: "world-b", target: "shot-t2v", targetHandle: "world" },
    );
    expect(replacedWorld).toEqual([
      { source: "cat-a", target: "shot-t2v", targetHandle: "subject" },
      { source: "world-b", target: "shot-t2v", targetHandle: "world" },
    ]);

    const stackedSubject = applyCanvasEdgeWithCardinality(replacedWorld, {
      source: "cat-b",
      target: "shot-t2v",
      targetHandle: "subject",
    });
    expect(stackedSubject).toHaveLength(3);

    // UI verification: dimension category badges & shot mode badges & dynamic handles
    render(
      <StoryboardCanvas
        projectId="proj-modes"
        shots={[t2vShot, imgShot, flfShot]}
        sharedAssets={[
          {
            id: "asset-cat",
            kind: "asset",
            label: "橘猫",
            elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
            position: computeSwimlaneAssetPosition(0),
          },
          {
            id: "asset-alley",
            kind: "asset",
            label: "古镇巷",
            elementIds: ["D2.SCENE.CN.old_town"],
            position: computeSwimlaneAssetPosition(1),
          },
        ]}
      />,
    );

    const catAssetNode = screen.getByTestId("asset-node-asset-cat");
    expect(catAssetNode.getAttribute("data-asset-category")).toBe("subject");
    expect(catAssetNode.textContent).toContain("共享主体");

    const alleyAssetNode = screen.getByTestId("asset-node-asset-alley");
    expect(alleyAssetNode.getAttribute("data-asset-category")).toBe("world");
    expect(alleyAssetNode.textContent).toContain("共享世界");

    const t2vNode = screen.getByTestId("shot-node-shot-t2v");
    expect(t2vNode.textContent).toContain("T2V 文生");
    expect(t2vNode.querySelector('[aria-label="Port first_frame"]')).toBeNull();

    const imgNode = screen.getByTestId("shot-node-shot-img");
    expect(imgNode.textContent).toContain("IMG 静帧");
    expect(imgNode.querySelector('[aria-label="Port sound"]')).toBeNull();

    const flfNode = screen.getByTestId("shot-node-shot-flf");
    expect(flfNode.textContent).toContain("FLF2V 首尾帧");
    expect(flfNode.querySelector('[aria-label="Port first_frame"]')).toBeTruthy();
    expect(flfNode.querySelector('[aria-label="Port last_frame"]')).toBeTruthy();
    expect(flfNode.querySelector('[aria-label="Source shot"]')).toBeTruthy();

    // Shot -> Shot continuity connections (canonical_prompt + i2v first_frame) and DAG cycle rejection
    expect(
      validateCanvasConnection({
        sourceId: "shot-t2v",
        sourceKind: "shot",
        targetId: "shot-flf",
        targetKind: "shot",
        targetShot: flfShot,
        portType: "canonical_prompt",
      }).valid,
    ).toBe(true);
    expect(
      validateCanvasConnection({
        sourceId: "shot-t2v",
        sourceKind: "shot",
        targetId: "shot-flf",
        targetKind: "shot",
        targetShot: flfShot,
        portType: "first_frame",
      }).valid,
    ).toBe(true);
    expect(
      validateCanvasConnection({
        sourceId: "shot-flf",
        sourceKind: "shot",
        targetId: "shot-t2v",
        targetKind: "shot",
        targetShot: t2vShot,
        portType: "canonical_prompt",
        existingEdges: [
          { source: "shot-t2v", target: "shot-flf", targetHandle: "canonical_prompt" },
        ],
      }).valid,
    ).toBe(false);
  });

  it("lays out shots left-to-right in a horizontal swimlane and renders sequence, timecode, readiness, and playing highlight", () => {
    const shots: Shot[] = [
      {
        id: "shot-1",
        name: { zh: "第一镜", en: "Shot 1" },
        elements: ["D1.ROLE.ANIMAL.cat_orange"],
        specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
        durationSec: 5,
        targetModel: "kling",
        keyframes: [],
      },
      {
        id: "shot-2",
        name: { zh: "第二镜", en: "Shot 2" },
        elements: ["D1.ROLE.ANIMAL.cat_orange"],
        specs: { input_mode: "i2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 4 } },
        durationSec: 4,
        targetModel: "kling",
        keyframes: [],
      },
      {
        id: "shot-3",
        name: { zh: "第三镜", en: "Shot 3" },
        elements: ["D1.ROLE.ANIMAL.cat_orange"],
        specs: { input_mode: "flf2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 3 } },
        durationSec: 3,
        targetModel: "kling",
        keyframes: [],
      },
    ];

    const store = createStoryboardStore({
      shots,
      sharedAssets: [
        {
          id: "asset-1",
          kind: "asset",
          label: "共享主角",
          elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
          position: { x: 200, y: 300 },
        },
      ],
    });

    const initialPositions = store.getState().shotPositions;
    expect(initialPositions["shot-1"]).toEqual(computeSwimlaneShotPosition(0));
    expect(initialPositions["shot-2"]).toEqual(computeSwimlaneShotPosition(1));
    expect(initialPositions["shot-3"]).toEqual(computeSwimlaneShotPosition(2));
    expect(initialPositions["shot-1"]!.y).toBe(initialPositions["shot-2"]!.y);
    expect(initialPositions["shot-2"]!.x).toBeGreaterThan(initialPositions["shot-1"]!.x);
    expect(initialPositions["shot-3"]!.x).toBeGreaterThan(initialPositions["shot-2"]!.x);

    store.getState().setShotPosition("shot-1", { x: 999, y: 999 });
    store.getState().autoLayout();
    expect(store.getState().shotPositions["shot-1"]).toEqual(computeSwimlaneShotPosition(0));
    expect(store.getState().sharedAssets[0]?.position).toEqual(computeSwimlaneAssetPosition(0));

    // Shot -> Shot continuity rules: first_frame allowed for i2v, rejected for t2v
    expect(
      validateCanvasConnection({
        sourceId: "shot-1",
        sourceKind: "shot",
        targetId: "shot-2",
        targetKind: "shot",
        targetShot: shots[1],
        portType: "first_frame",
      }).valid,
    ).toBe(true);
    expect(
      validateCanvasConnection({
        sourceId: "shot-2",
        sourceKind: "shot",
        targetId: "shot-1",
        targetKind: "shot",
        targetShot: shots[0],
        portType: "first_frame",
      }).valid,
    ).toBe(false);

    render(
      <StoryboardCanvas
        projectId="proj-swimlane"
        shots={shots}
        playingShotId="shot-2"
        shotReadinessById={{
          "shot-1": "ready",
          "shot-2": "missing_frame",
          "shot-3": "blocked",
        }}
      />,
    );

    expect(screen.getByTestId("shot-seq-shot-1").textContent).toBe("#1 · 0.0s–5.0s");
    expect(screen.getByTestId("shot-seq-shot-2").textContent).toBe("#2 · 5.0s–9.0s");
    expect(screen.getByTestId("shot-seq-shot-3").textContent).toBe("#3 · 9.0s–12.0s");

    const node1 = screen.getByTestId("shot-node-shot-1");
    const node2 = screen.getByTestId("shot-node-shot-2");
    const node3 = screen.getByTestId("shot-node-shot-3");
    expect(node1.querySelector('[data-shot-readiness="ready"]')?.textContent).toBe("就绪");
    expect(node2.querySelector('[data-shot-readiness="missing_frame"]')?.textContent).toBe("缺帧");
    expect(node3.querySelector('[data-shot-readiness="blocked"]')?.textContent).toBe("阻断");
    expect(node2.getAttribute("data-playing")).toBe("true");
    expect(node1.getAttribute("data-playing")).toBeNull();
  });

  it("blocks connecting FORBID asset/recipe nodes and disables copy button when shot readiness is blocked", () => {
    const registry = createTestRegistry();
    const lockedShot = makeShot({
      id: "shot-locked",
      recipeId: "RCP.TIME_FREEZE.001",
      elements: ["D1.ROLE.ANIMAL.cat_orange"],
    });
    const staticCameraShot = makeShot({
      id: "shot-static",
      elements: ["D3.MOVE.STATIC.locked"],
    });

    const forbidAsset: SharedCanvasAsset = {
      id: "asset-static",
      kind: "asset",
      label: "固定机位资产",
      elementIds: ["D3.MOVE.STATIC.locked"],
      position: { x: 40, y: 40 },
    };
    const specLeakAsset: SharedCanvasAsset = {
      id: "asset-spec-leak",
      kind: "asset",
      label: "违规规格卡",
      elementIds: ["SPC.RATIO.16_9"],
      position: { x: 40, y: 120 },
    };
    const recipeAsset: SharedCanvasAsset = {
      id: "rcp-freeze",
      kind: "recipe",
      label: "时间冻结配方",
      recipeId: "RCP.TIME_FREEZE.001",
      position: { x: 40, y: 200 },
    };

    const store = createStoryboardStore({
      shots: [lockedShot, staticCameraShot],
      sharedAssets: [forbidAsset, specLeakAsset, recipeAsset],
    });

    // 1. Connecting FORBID asset into recipe-locked shot is blocked
    const forbidConn = store.getState().connectNodes(
      {
        sourceId: "asset-static",
        targetId: "shot-locked",
        portType: "style",
      },
      registry,
    );
    expect(forbidConn.valid).toBe(false);
    expect(forbidConn.ruleId).toBe("RECIPE_FORBID_VIOLATION");
    expect(store.getState().edges).toHaveLength(0);

    // 2. Connecting SPC.* asset is blocked even without registry
    const specConn = store.getState().connectNodes({
      sourceId: "asset-spec-leak",
      targetId: "shot-static",
      portType: "style",
    });
    expect(specConn.valid).toBe(false);
    expect(specConn.ruleId).toBe("SPEC_IN_ELEMENTS_FORBIDDEN");

    // 3. Connecting conflicting recipe node or binding conflicting recipe onto shot with FORBID element is blocked
    const recipeConn = store.getState().connectNodes(
      {
        sourceId: "rcp-freeze",
        targetId: "shot-static",
        portType: "canonical_prompt",
      },
      registry,
    );
    expect(recipeConn.valid).toBe(false);
    expect(recipeConn.ruleId).toBe("RECIPE_FORBID_VIOLATION");

    const bindRes = store
      .getState()
      .bindRecipeToShot("shot-static", "RCP.TIME_FREEZE.001", registry);
    expect(bindRes.allowed).toBe(false);
    expect(store.getState().shots.find((s) => s.id === "shot-static")?.recipeId).toBeUndefined();

    // 4. Quick copy prompt button on blocked shot node is disabled
    const onCopy = vi.fn();
    render(
      <StoryboardCanvas
        projectId="proj-blocked-copy"
        shots={[lockedShot]}
        shotReadinessById={{ "shot-locked": "blocked" }}
        onCopyShotPrompt={onCopy}
      />,
    );
    const copyBtn = screen.getByRole("button", { name: "复制提示词" }) as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(true);
    fireEvent.click(copyBtn);
    expect(onCopy).not.toHaveBeenCalled();
  });
});

describe("effective shot modes and bindings", () => {
  const base = createTestRegistry();
  const template = base.listRecipes()[0]!;
  const registry = createLexiconRegistry({
    elements: base.searchElements({}),
    specs: [],
    models: [],
    recipes: [
      template,
      { ...template, id: "RCP.009", elements: [], conflict_rules: {
        FORCE_LOCK: { "SPC_4_1_002(i2v)": true }, FORBID: ["fpv"],
      } },
      { ...template, id: "RCP.ends", elements: [], conflict_rules: { FORCE_LOCK: { input_mode: "flf2v" } } },
      { ...template, id: "RCP.fixed", elements: [], conflict_rules: { FORCE_LOCK: { camera_move: "D3.MOVE.STATIC.locked" } } },
      { ...template, id: "RCP.light", elements: [], conflict_rules: {} },
    ],
  });
  const position = { x: 0, y: 0 };
  const assets: SharedCanvasAsset[] = [
    { id: "macro", kind: "recipe", recipeId: "RCP.009", label: "Test lock", position },
    { id: "both", kind: "recipe", recipeId: "RCP.ends", label: "Two frames", position },
    { id: "first", kind: "image", label: "Start", position },
    { id: "other", kind: "image", label: "Replacement", position },
    { id: "move", kind: "asset", elementIds: ["D3.MOVE.AERIAL.fpv"], label: "FPV", position },
  ];
  const recipeEdge: CanvasEdgeRecord = {
    id: "macro-edge", source: "macro", target: "shot-1", portType: "style",
  };
  const firstEdge: CanvasEdgeRecord = {
    id: "frame-edge", source: "first", target: "shot-1", portType: "first_frame",
  };
  const controlPack: Shot["controlPack"] = {
    firstFrameUri: "old-start.png", lastFrameUri: "old-end.png", openPoseUri: "pose.png",
    depthMapUri: "depth.png", width: 100, height: 100, aspectRatio: "1:1",
  };

  it("accepts a frame before a locked t2v draft can be delivered", () => {
    const shot = makeShot({ recipeId: "RCP.009" });
    expect(resolveShotPortAvailability(shot, undefined, registry).first_frame).toBe(true);
    expect(validateCanvasConnection({
      registry, sourceKind: "image", sourceId: "first", targetId: shot.id,
      targetKind: "shot", portType: "first_frame", targetShot: shot,
    })).toEqual({ valid: true });
    expect(shot.specs.input_mode).toBe("t2v");
  });

  it("uses the routed image model for badge, ports and validation", () => {
    const shot = makeShot({ targetModel: undefined, specs: {
      input_mode: "t2i",
      model_compatibility: {
        primary_routed_model: "sora_2", compatible_models: ["seedream"],
        retired_fallback_map: { sora_2: "seedream" },
      },
    } });
    render(<StoryboardCanvas projectId="routed" shots={[shot]} registry={registry} />);
    const node = screen.getByTestId("shot-node-shot-1");
    expect(node.textContent).toContain("seedream");
    expect(node.querySelector('[aria-label="Port sound"]')).toBeNull();
    expect(validateCanvasConnection({
      registry, sourceKind: "asset", sourceId: "ambience", targetId: shot.id,
      targetKind: "shot", portType: "sound", targetShot: shot,
    }).valid).toBe(false);
  });

  it("keeps recipe and image bindings in sync with the compiler across save and unlink", () => {
    const current = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAF0lEQVR4nGP4y8BAEiJN9aiGUQ1DSgMAfsz9ATa/hGgAAAAASUVORK5CYII=";
    const project = ProjectSchema.parse({
      id: "bound", name: "Bound", version: "0.1.0", scenes: [], characters: [],
      timeline: { clips: [] },
      shots: [makeShot({ recipeId: "RCP.light", recipeIds: ["RCP.TIME_FREEZE.001"], controlPack })],
      canvasBindings: {
        edges: [recipeEdge, firstEdge],
        assets: assets.map(asset => asset.id === "first" ? { ...asset, imageUri: current } : asset),
      },
    });
    const built = buildShotCompileInput(project, project.shots[0]!, registry);
    expect(built.inputMode).toBe("i2v");
    expect(built.compileInput.recipeIds).toEqual(["RCP.light", "RCP.TIME_FREEZE.001", "RCP.009"]);
    expect(built.references.find(r => r.role === "first_frame")?.uri).toBe(current);
    expect(built.controlPack?.firstFrameUri).toBe(current);
    const edges = [recipeEdge];
    const shots = clearRemovedFrameBindings(project.shots, project.canvasBindings!.edges, edges);
    const saved = ProjectSchema.parse(JSON.parse(JSON.stringify({
      ...project, shots, canvasBindings: { ...project.canvasBindings, edges },
    })));
    const reopened = buildShotCompileInput(saved, saved.shots[0]!, registry);
    expect(reopened.references.some(r => r.role === "first_frame")).toBe(false);
    expect(reopened.controlPack?.firstFrameUri).toBeUndefined();
    expect(reopened.controlPack?.openPoseUri).toBe("pose.png");
    expect(project.shots[0]?.controlPack).toEqual(controlPack);
  });

  it("shows edge locks and applies FORBID when dropping in controlled mode", () => {
    const shot = makeShot({ recipeId: "RCP.light", recipeIds: ["RCP.TIME_FREEZE.001", "RCP.light"] });
    const onShotsChange = vi.fn();
    const onGuardrailBlocked = vi.fn();
    const props = { projectId: "project", registry, sharedAssets: assets, onShotsChange, onGuardrailBlocked };
    const { rerender } = render(<StoryboardCanvas {...props} shots={[shot]} edges={[recipeEdge]} />);
    const node = screen.getByTestId("shot-node-shot-1");
    expect(node.textContent).toContain("I2V 首帧");
    expect(node.querySelector('[aria-label="Port first_frame"]')).toBeTruthy();
    expect(node.textContent).toContain("RCP.light → RCP.TIME_FREEZE.001 → RCP.009");
    fireEvent.drop(node, { dataTransfer: {
      types: [ZSX_ELEMENT_DRAG_MIME], getData: () => "D3.MOVE.AERIAL.fpv",
    } });
    expect(onGuardrailBlocked).toHaveBeenCalledWith(expect.objectContaining({ ruleId: "RECIPE_FORBID_VIOLATION" }));
    expect(onShotsChange).not.toHaveBeenCalled();
    rerender(<StoryboardCanvas {...props} shots={[makeShot()]} edges={[firstEdge]} />);
    expect(node.textContent).toContain("T2V 文生");
    expect(node.querySelector('[aria-label="Port first_frame"]')?.getAttribute("data-port-orphaned")).toBe("true");
    rerender(<StoryboardCanvas {...props} shots={[makeShot()]} edges={[]} />);
    expect(node.querySelector('[aria-label="Port first_frame"]')).toBeNull();
  });

  it("keeps ordered direct recipes, validates edge locks and uses the active mode after removal", () => {
    const store = createStoryboardStore({ shots: [makeShot()], sharedAssets: assets });
    const { bindRecipeToShot, connectNodes, addElementToShot, removeEdge } = store.getState();
    for (const recipe of ["RCP.light", "RCP.TIME_FREEZE.001", "RCP.light"]) {
      expect(bindRecipeToShot("shot-1", recipe, registry).allowed).toBe(true);
    }
    expect(store.getState().shots[0]).toMatchObject({
      recipeId: "RCP.light", recipeIds: ["RCP.TIME_FREEZE.001"],
    });
    const connect = (sourceId: string, portType: CanvasEdgeRecord["portType"]) =>
      connectNodes({ sourceId, targetId: "shot-1", portType }, registry);
    expect(connect("both", "style").ruleId).toBe("RECIPE_LOCK_CONFLICT");
    expect(connect("macro", "style").valid).toBe(true);
    expect(connect("move", "style").ruleId).toBe("RECIPE_FORBID_VIOLATION");
    expect(addElementToShot("shot-1", "D3.MOVE.AERIAL.fpv", registry).allowed).toBe(false);
    expect(connect("first", "first_frame").valid).toBe(true);
    removeEdge(store.getState().edges[0]!.id);
    expect(addElementToShot("shot-1", "D3.MOVE.AERIAL.fpv", registry).allowed).toBe(true);
    expect(store.getState().shots[0]?.recipeIds).toEqual(["RCP.TIME_FREEZE.001"]);
  });

  it("rejects a forbidden existing edge when a new recipe is attached", () => {
    const store = createStoryboardStore({
      shots: [makeShot()], sharedAssets: assets, edges: [{ ...recipeEdge, source: "move" }],
    });
    const result = store.getState().connectNodes({
      sourceId: "macro", targetId: "shot-1", portType: "style",
    }, registry);
    expect(result.ruleId).toBe("RECIPE_FORBID_VIOLATION");
    expect(store.getState().edges).toHaveLength(1);
  });

  it("does not replace a locked camera by dropping a conflicting movement", () => {
    const shot = makeShot({ recipeIds: ["RCP.fixed"] });
    expect(validateDropElementOnShot("D3.MOVE.DOLLY.push_in", shot, registry).allowed).toBe(false);
    expect(validateDropElementOnShot("D3.MOVE.STATIC.locked", shot, registry).allowed).toBe(true);
  });

  it("keeps the current frame and its source on a finalized shot", () => {
    const shot = makeShot({ specs: { input_mode: "i2v" }, controlPack, finalized: true });
    const store = createStoryboardStore({ shots: [shot], sharedAssets: assets, edges: [firstEdge] });
    store.getState().removeEdge(firstEdge.id);
    store.getState().removeSharedAsset(firstEdge.source);
    expect(store.getState().connectNodes({
      sourceId: "other", targetId: shot.id, portType: "first_frame",
    }, registry).valid).toBe(false);
    expect(store.getState().edges).toEqual([firstEdge]);
    expect(store.getState().sharedAssets).toEqual(assets);
    expect(store.getState().shots[0]).toBe(shot);
  });

  it("replaces a persisted edge without a handle, and unlinks only its control role", () => {
    const shot = makeShot({ specs: { input_mode: "flf2v" }, controlPack });
    const store = createStoryboardStore({
      shots: [shot], sharedAssets: assets, edges: [firstEdge, {
        id: "end", source: "other", target: shot.id, portType: "last_frame",
      }],
    });
    const { connectNodes, removeEdge, updateShot, removeSharedAsset } = store.getState();
    expect(connectNodes({ sourceId: "other", targetId: shot.id, portType: "first_frame" }, registry).valid).toBe(true);
    expect(store.getState().edges.map(e => e.source)).toEqual(["other", "other"]);
    updateShot(shot.id, { specs: { input_mode: "t2v" } });
    removeEdge("end");
    updateShot(shot.id, { specs: { input_mode: "flf2v" } });
    expect(store.getState().shots[0]?.controlPack?.lastFrameUri).toBeUndefined();
    removeSharedAsset("other");
    expect(store.getState().edges).toEqual([]);
    const saved = JSON.parse(JSON.stringify(store.getState().shots[0]));
    expect(saved.controlPack).toEqual({
      width: 100, height: 100, aspectRatio: "1:1", openPoseUri: "pose.png", depthMapUri: "depth.png",
    });
    expect(shot.controlPack?.lastFrameUri).toBe("old-end.png");
  });

  it("does not revive the old first frame when the upstream shot is deleted", () => {
    const store = createStoryboardStore({
      shots: [makeShot({ id: "upstream" }), makeShot({ specs: { input_mode: "i2v" }, controlPack })],
      edges: [{ ...firstEdge, source: "upstream" }],
    });
    store.getState().removeShot("upstream");
    expect(store.getState().shots[0]?.controlPack?.firstFrameUri).toBeUndefined();
    expect(store.getState().shots[0]?.controlPack?.lastFrameUri).toBe("old-end.png");
  });
});
