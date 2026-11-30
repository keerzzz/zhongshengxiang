// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createLexiconRegistry, type LexiconRegistry } from "@zsx/lexicon";
import type { Element, ModelProfile, Recipe, Shot, SpecItem } from "@zsx/spec";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CANVAS_CONNECTION_RULES,
  CANVAS_PORT_LABELS,
  StoryboardCanvas,
  ZSX_ELEMENT_DRAG_MIME,
  createStoryboardStore,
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
        imageUri: "https://example.com/snow.png",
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
    expect(previewImg.getAttribute("src")).toBe("https://example.com/snow.png");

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
});
