// @vitest-environment jsdom
import "../test/storage-locks.js";
import { ProjectSchema, type CharacterPack, type Element, type Project } from "@zsx/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_ASSET_SELECTION_STATE,
  RefImageUploader,
  STARTER_LEXICON_BUNDLE,
  Workbench,
  applyAssetAction,
  createDefaultStudioProject,
  createLocalProjectStore,
  extractActiveSubjectPackElements,
  extractScenePackElements,
  extractStyleBibleElements,
  inspectAssetUsages,
  mergeUpdatedCharacterPack,
  resolveUnifiedElementAction,
  validateRefImageFile,
  validateRefImageUri,
  type LexiconBundleInput,
} from "./index.js";

const PUBLIC_DUAL_ACTOR_ELEMENTS: Element[] = [
  {
    id: "D1.ROLE.HUMAN.GENDER.man",
    layer: "element",
    dimension: "D1",
    field: "1.1_role",
    path: ["人物", "角色", "人类", "性别"],
    name: { zh: "男性", en: "Man" },
    prompt: { zh: "一个男人", en: "a man" },
    prompt_injection_allowed: true,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  },
  {
    id: "D1.ROLE.HUMAN.JOB_FOOD.barista",
    layer: "element",
    dimension: "D1",
    field: "1.1_role",
    path: ["人物", "角色", "人类", "职业"],
    name: { zh: "咖啡师", en: "Barista" },
    prompt: { zh: "一位系着围裙的咖啡师", en: "a barista wearing an apron" },
    prompt_injection_allowed: true,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  },
  {
    id: "D1.ROLE.HUMAN.AGE.young_adult",
    layer: "element",
    dimension: "D1",
    field: "1.1_role",
    path: ["人物", "角色", "人类", "年龄段"],
    name: { zh: "青年", en: "Young Adult" },
    prompt: { zh: "一位二十出头的年轻人", en: "a young adult" },
    prompt_injection_allowed: true,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  },
  {
    id: "D1.ROLE.HUMAN.AGE.adult_30s",
    layer: "element",
    dimension: "D1",
    field: "1.1_role",
    path: ["人物", "角色", "人类", "年龄段"],
    name: { zh: "壮年", en: "Adult 30s" },
    prompt: { zh: "一位三十多岁的成年人", en: "an adult in their thirties" },
    prompt_injection_allowed: true,
    tier: "extended",
    lifecycle: "active",
    version: "0.1.0",
  },
  {
    id: "SND.VOICE.whisper_soft",
    layer: "element",
    dimension: "SND",
    field: "A.3_voice",
    path: ["声音", "人声", "音色"],
    name: { zh: "轻声耳语", en: "Soft Whisper" },
    prompt: { zh: "轻声耳语", en: "soft whispering voice" },
    prompt_injection_allowed: true,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  },
  {
    id: "D1.ACT.INTERACT.DUO.handshake",
    layer: "element",
    dimension: "D1",
    field: "1.3_action",
    path: ["人物", "动作", "互动"],
    name: { zh: "握手", en: "Handshake" },
    prompt: { zh: "两人握手", en: "shaking hands" },
    prompt_injection_allowed: true,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  },
  {
    id: "SND.VOICE.multi_char",
    layer: "element",
    dimension: "SND",
    field: "A.3_voice",
    path: ["声音", "人声", "多角色"],
    name: { zh: "多角色对白", en: "Multi-character Dialogue" },
    prompt: { zh: "多角色交替对白", en: "multi-character alternating dialogue" },
    prompt_injection_allowed: true,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  },
  {
    id: "D3.MAT.FILM.halftone_ext",
    layer: "element",
    dimension: "D3",
    field: "3.6_quality",
    path: ["美学", "画质", "胶片"],
    name: { zh: "半调网点质感", en: "Halftone Grain" },
    alias_ids: ["EXT_HALFTONE_ALIAS"],
    prompt: { zh: "复古半调网点质感", en: "vintage halftone grain texture" },
    prompt_injection_allowed: true,
    tier: "extended",
    lifecycle: "active",
    version: "0.1.0",
  },
];

function buildPublicDualActorBundle(): LexiconBundleInput {
  const customIds = new Set(PUBLIC_DUAL_ACTOR_ELEMENTS.map((e) => e.id));
  return {
    ...STARTER_LEXICON_BUNDLE,
    elements: [
      ...PUBLIC_DUAL_ACTOR_ELEMENTS,
      ...STARTER_LEXICON_BUNDLE.elements.filter((e) => !customIds.has(e.id)),
    ],
  };
}

describe("Stage 1 overhaul: scoped actions, durable persistence, legacy refs, and search restore", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("extracts only active subject elements + defaultVoiceId and never falls back to other subjects or global items", () => {
    let state = EMPTY_ASSET_SELECTION_STATE;
    state = applyAssetAction(state, "D1.ROLE.HUMAN.GENDER.man", "select").nextState;
    state = applyAssetAction(state, "D1.ROLE.HUMAN.JOB_FOOD.barista", "insert").nextState;
    state = applyAssetAction(state, "SND.VOICE.whisper_soft", "insert").nextState;
    state = applyAssetAction(state, "D1.ROLE.HUMAN.GENDER.man", "new_subject").nextState;
    state = applyAssetAction(state, "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns", "select").nextState;
    state = applyAssetAction(state, "D3.LIGHT.PRACTICAL.lantern_warm", "insert").nextState;

    // Active is subject-2 (only "man") -> must NOT mix barista or whisper_soft from subject-1
    const sub2Pack = extractActiveSubjectPackElements(state);
    expect(sub2Pack.elements).toEqual(["D1.ROLE.HUMAN.GENDER.man"]);
    expect(sub2Pack.defaultVoiceId).toBeUndefined();

    // Switch active to subject-1 -> gets man + barista + defaultVoiceId, no scene/style leak
    const sub1Pack = extractActiveSubjectPackElements({
      ...state,
      activeSubjectId: state.subjects[0]!.id,
    });
    expect(sub1Pack.elements).toEqual([
      "D1.ROLE.HUMAN.GENDER.man",
      "D1.ROLE.HUMAN.JOB_FOOD.barista",
    ]);
    expect(sub1Pack.defaultVoiceId).toBe("SND.VOICE.whisper_soft");

    expect(extractScenePackElements(state)).toEqual(["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"]);
    expect(extractStyleBibleElements(state)).toEqual(["D3.LIGHT.PRACTICAL.lantern_warm"]);
  });

  it("scopes single-button removal to activeSubjectId and respects compiler scopes for interaction/global voice", () => {
    let state = EMPTY_ASSET_SELECTION_STATE;
    state = applyAssetAction(state, "D1.ROLE.HUMAN.GENDER.man", "select").nextState;
    state = applyAssetAction(state, "D1.ROLE.HUMAN.JOB_FOOD.barista", "insert").nextState;
    state = applyAssetAction(state, "D1.ROLE.HUMAN.GENDER.man", "new_subject").nextState;
    expect(state.subjects).toHaveLength(2);
    expect(state.activeSubjectId).toBe("subject-2");

    // Removing "man" while subject-2 is active must only remove from subject-2, preserving subject-1
    const removeRes = resolveUnifiedElementAction(state, "D1.ROLE.HUMAN.GENDER.man");
    expect(removeRes.action).toBe("remove");
    expect(removeRes.targetSubjectId).toBe("subject-2");

    const afterRemove = applyAssetAction(
      state,
      "D1.ROLE.HUMAN.GENDER.man",
      removeRes.action,
      removeRes.targetSubjectId,
    ).nextState;
    expect(afterRemove.subjects).toHaveLength(1);
    expect(afterRemove.subjects[0]?.id).toBe("subject-1");
    expect(afterRemove.subjects[0]?.anchorId).toBe("D1.ROLE.HUMAN.GENDER.man");
    expect(afterRemove.subjects[0]?.traitIds).toContain("D1.ROLE.HUMAN.JOB_FOOD.barista");

    // Compiler scope rules: D1.ACT.INTERACT.* -> scene, SND.VOICE.multi_char -> audio (globalElementIds)
    const interactRes = resolveUnifiedElementAction(afterRemove, "D1.ACT.INTERACT.DUO.handshake");
    expect(interactRes.desc.scope).toBe("scene");
    expect(interactRes.targetSubjectId).toBeUndefined();

    const voiceRes = resolveUnifiedElementAction(afterRemove, "SND.VOICE.multi_char");
    expect(voiceRes.desc.scope).toBe("audio");
    expect(voiceRes.targetSubjectId).toBeUndefined();
  });

  it("keeps AssetDetailDialog selection state scoped to active subject and supports undo on exclusive replacement", async () => {
    render(<Workbench skipAutoFetch initialBundle={buildPublicDualActorBundle()} />);

    // Default tab is D1 ("人物与动作")
    expect(screen.getByTestId("l0-tab-D1").getAttribute("aria-selected")).toBe("true");

    // Subject #1: man + barista + young_adult
    fireEvent.click(
      document.querySelector('[data-element-id="D1.ROLE.HUMAN.GENDER.man"] button[aria-pressed]') as HTMLButtonElement,
    );
    fireEvent.click(
      document.querySelector('[data-element-id="D1.ROLE.HUMAN.JOB_FOOD.barista"] button[aria-pressed]') as HTMLButtonElement,
    );
    fireEvent.click(
      document.querySelector('[data-element-id="D1.ROLE.HUMAN.AGE.young_adult"] button[aria-pressed]') as HTMLButtonElement,
    );

    // Replace young_adult with adult_30s -> triggers Undo button -> clicking Undo restores young_adult cleanly
    fireEvent.click(
      document.querySelector('[data-element-id="D1.ROLE.HUMAN.AGE.adult_30s"] button[aria-pressed]') as HTMLButtonElement,
    );
    expect(screen.getByTestId("compiled-prompt").textContent).toContain("三十多岁");
    const undoBtn = screen.getByTestId("undo-cardinality-replace-btn");
    fireEvent.click(undoBtn);
    expect(screen.getByTestId("compiled-prompt").textContent).toContain("二十出头");
    expect(screen.getByTestId("compiled-prompt").textContent).not.toContain("三十多岁");

    // Create Subject #2 with "man" only -> inspect "barista" in AssetDetailDialog -> must NOT show as selected for Subject #2
    fireEvent.click(screen.getByTestId("new-subject-action-D1.ROLE.HUMAN.GENDER.man"));
    const baristaCard = document.querySelector('[data-element-id="D1.ROLE.HUMAN.JOB_FOOD.barista"]') as HTMLElement;
    fireEvent.click(
      within(baristaCard).getByRole("button", { name: /查看 D1\.ROLE\.HUMAN\.JOB_FOOD\.barista 详情/ }),
    );
    expect((await screen.findByTestId("detail-toggle-select-btn", {}, { timeout: 5000 })).textContent).not.toContain("取消选择");
  });

  it("detects legacy canvas binding (edge.source = cardId without explicit characterPackId) and preserves untouched fields on in-place edit", () => {
    const base = createDefaultStudioProject();
    const legacyChar: CharacterPack = {
      id: "char-legacy-hero",
      name: { zh: "旧版主角", en: "Legacy Hero" },
      elements: ["D1.ROLE.HUMAN.GENDER.man"],
      refs: [
        { id: "ref-front", kind: "image", uri: "https://example.com/front.png", role: "front" },
        { id: "ref-side", kind: "image", uri: "https://example.com/side.png", role: "side" },
      ],
      defaultVoiceId: "SND.VOICE.whisper_soft",
      vrmParams: {
        ageStage: "adult",
        heightMeters: 1.75,
        shoulderRatio: 1.12,
        bodyMassRatio: 0.95,
        vrmUrl: "https://cdn.example.com/hero.vrm",
      },
      version: "0.2.0",
    };

    const legacyProject: Project = ProjectSchema.parse({
      ...base,
      characters: [...base.characters, legacyChar],
      canvasBindings: {
        assets: [
          {
            id: "char-legacy-hero",
            kind: "asset",
            label: "旧版主角",
            elementIds: ["D1.ROLE.HUMAN.GENDER.man"],
            // Deliberately omit explicit `characterPackId` to simulate legacy saved format
          },
        ],
        edges: [
          {
            id: "edge:char-legacy-hero->shot-1:subject",
            source: "char-legacy-hero",
            target: "shot-1",
            portType: "subject",
          },
        ],
      },
    });

    const usages = inspectAssetUsages(legacyProject, "character", "char-legacy-hero", "zh-CN");
    expect(usages.length).toBeGreaterThanOrEqual(2);
    expect(usages.some((u) => u.sourceKind === "canvas_edge" && u.shotId === "shot-1")).toBe(true);

    // In-place update preserves stable id, side ref, defaultVoiceId, vrmUrl, ratios, and does not auto-set license_verified
    const updated = mergeUpdatedCharacterPack(legacyChar, {
      name: "新版主角",
      ageStage: "teen",
      refImageUri: "data:image/png;base64,AAAA",
    });
    expect(updated.id).toBe("char-legacy-hero");
    expect(updated.defaultVoiceId).toBe("SND.VOICE.whisper_soft");
    expect(updated.vrmParams?.ageStage).toBe("teen");
    expect(updated.vrmParams?.vrmUrl).toBe("https://cdn.example.com/hero.vrm");
    expect(updated.vrmParams?.shoulderRatio).toBe(1.12);
    expect(updated.refs).toHaveLength(2);
    expect(updated.refs.find((r) => r.role === "side")?.uri).toBe("https://example.com/side.png");
    expect(updated.refs.find((r) => r.role === "front")?.license_verified).toBeUndefined();
  });

  it("reports quota_exceeded non-durable status when IndexedDB is unavailable and localStorage throws QuotaExceededError", async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      const err = new DOMException("Storage quota exceeded", "QuotaExceededError");
      throw err;
    });

    const store = createLocalProjectStore("zsx-quota-test-ns");
    const project = createDefaultStudioProject();
    const res = await store.saveProjectWithStatus(project);

    expect(res.ok).toBe(false);
    expect(res.durable).toBe(false);
    expect(res.backend).toBe("memory");
    expect(res.reason).toBe("quota_exceeded");
    setItemSpy.mockRestore();
  });

  it("validates RefImageUploader file MIME/size/Data URL and keeps previous valid image when replacement fails", () => {
    expect(validateRefImageFile({ type: "image/png", size: 1024 }).ok).toBe(true);
    expect(validateRefImageFile({ type: "application/pdf", size: 1024 }).error).toBe(
      "unsupported_type",
    );
    expect(validateRefImageFile({ type: "image/png", size: 6 * 1024 * 1024 }).error).toBe(
      "file_too_large",
    );
    expect(validateRefImageUri("javascript:alert(1)").error).toBe("invalid_uri");
    expect(validateRefImageUri("https://example.com/pic.webp")).toEqual({
      ok: true,
      isExternalUrl: true,
    });
    expect(validateRefImageUri("data:image/png;base64,iVBORw0KGgo=").ok).toBe(true);

    const onChange = vi.fn();
    render(
      <RefImageUploader
        value="data:image/png;base64,iVBORw0KGgo="
        onChange={onChange}
        testIdPrefix="test-ref"
      />,
    );

    // Attempt replacing with invalid MIME -> error shown, existing image stays intact, onChange not called
    const fileInput = screen.getByTestId("test-ref-file-input") as HTMLInputElement;
    const badFile = new File(["hello"], "bad.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });

    expect(screen.getByTestId("test-ref-error")).toBeTruthy();
    expect(screen.getByTestId("test-ref-preview-img")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("supports cross-library search from D1 to D3 extended alias and restores prior tab/category on clear, plus starter fallback", () => {
    render(<Workbench skipAutoFetch initialBundle={buildPublicDualActorBundle()} />);

    // Navigate to D2 first
    fireEvent.click(screen.getByTestId("l0-tab-D2"));
    expect(screen.getByTestId("l0-tab-D2").getAttribute("aria-selected")).toBe("true");

    // Search for D3 extended element by alias -> hits across dimensions and shows dimension badge
    const searchInput = document.querySelector("#zsx-element-search") as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: "EXT_HALFTONE_ALIAS" } });
    expect(screen.getByTestId("cross-search-banner")).toBeTruthy();
    expect(document.querySelector('[data-element-id="D3.MAT.FILM.halftone_ext"]')).toBeTruthy();

    // Clear search -> restores D2 tab (does NOT jump back to D1)
    fireEvent.click(screen.getByTestId("search-restore-scope-btn"));
    expect(screen.getByTestId("l0-tab-D2").getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector('[data-element-id="D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"]')).toBeTruthy();
  });
});
