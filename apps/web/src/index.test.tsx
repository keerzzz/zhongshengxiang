// @vitest-environment jsdom
import "../test/storage-locks.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { validateDropElementOnShot, ZSX_ELEMENT_DRAG_MIME } from "@zsx/canvas";
import { WAN_TEXT_VIDEO } from "@zsx/compiler";
import { createLexiconRegistry, validateLexiconIntegrity, type LexiconBundleInput } from "@zsx/lexicon";
import { ProjectSchema } from "@zsx/spec";
import { decodeDataUrlDimensions } from "@zsx/stage3d/headless";
import { TooltipProvider } from "@zsx/ui";
import type { Element, Project, Recipe } from "@zsx/spec";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BLOB_REVOKE_DELAY_MS, triggerFileDownload } from "./components/ExportView.js";
import { VIDEO_INTENT_PRESETS } from "./utils/video-reverse.js";
import { adoptRefineProposal, createRefineAdoptionProposal } from "./utils/refine-adoption.js";
import {
  ACTIVE_PROJECT_ID_STORAGE_KEY,
  AiRefineDrawer,
  DEFAULT_AI_REFINE_SETTINGS,
  ExportView,
  I18N_RESOURCES,
  LOCALE_STORAGE_KEY,
  SESSION_API_KEY_STORAGE_KEY,
  STARTER_LEXICON_BUNDLE,
  StudioView,
  USER_SETTINGS_STORAGE_KEY,
  Workbench,
  auditRefinedPrompt,
  buildDirectorRefineMessages,
  buildRecipeTaxonomy,
  computeLibraryFacets,
  createCustomCategory,
  createDefaultStudioProject,
  createLocalProjectStore,
  deleteCustomCategory,
  getElementSelectionMode,
  getElementTaxonomy,
  getExclusiveSlotGroup,
  getExclusiveSlotPrefix,
  getRecipeGroupInfo,
  isElementApplicableToModality,
  mergeElementSelections,
  mergeElementsWithCardinality,
  parseOpenAiSseLines,
  readActiveProjectId,
  readCustomCategories,
  readUserSettings,
  renameCustomCategory,
  resolveShotCompileBindings,
  saveCustomCategories,
  saveUserSettings,
  streamPromptRefine,
  stripLeakedD4Tokens,
  toggleElementSelection,
  toggleElementWithCardinality,
} from "./index.js";

class MockResizeObserver implements ResizeObserver {
  observe(_target: Element | globalThis.Element): void {}
  unobserve(_target: Element | globalThis.Element): void {}
  disconnect(): void {}
}

function selectRadixOption(trigger: HTMLElement, optionLabel: string | RegExp): void {
  fireEvent.keyDown(trigger, { key: "Enter" });
  const option = screen.getByRole("option", { name: optionLabel });
  fireEvent.click(option);
}

beforeAll(async () => {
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
  if (typeof Element !== "undefined" && typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
  if (typeof HTMLElement !== "undefined") {
    if (typeof HTMLElement.prototype.hasPointerCapture !== "function") {
      HTMLElement.prototype.hasPointerCapture = () => false;
    }
    if (typeof HTMLElement.prototype.releasePointerCapture !== "function") {
      HTMLElement.prototype.releasePointerCapture = () => {};
    }
  }
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };

  // Pre-resolve React.lazy view/dialog chunks once so synchronous test assertions stay deterministic
  const u1 = render(<Workbench skipAutoFetch initialView="studio" />);
  await waitFor(() => expect(screen.getByTestId("studio-view")).toBeTruthy(), { timeout: 5000 });
  u1.unmount();

  const u2 = render(<Workbench skipAutoFetch initialView="export" />);
  await waitFor(() => expect(screen.getByTestId("export-view")).toBeTruthy(), { timeout: 5000 });
  u2.unmount();

  const u3 = render(<Workbench skipAutoFetch initialView="settings" />);
  await waitFor(() => expect(screen.getByTestId("settings-view")).toBeTruthy(), { timeout: 5000 });
  u3.unmount();

  const u4 = render(<Workbench skipAutoFetch />);
  const catCard = document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]');
  if (catCard) {
    fireEvent.click(
      within(catCard as HTMLElement).getByRole("button", {
        name: /查看 D1\.ROLE\.ANIMAL\.cat_orange 详情/,
      }),
    );
    await waitFor(() => expect(screen.getByTestId("detail-toggle-select-btn")).toBeTruthy(), { timeout: 5000 });
  }
  fireEvent.keyDown(window, { key: "k", metaKey: true });
  await waitFor(() => expect(document.querySelector("[cmdk-input]")).toBeTruthy(), { timeout: 5000 });
  u4.unmount();
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
}, 30000);

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
afterEach(() => {
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

describe("@zsx/web v0.1 workbench", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("validates STARTER_LEXICON_BUNDLE against validateLexiconIntegrity", () => {
    const result = validateLexiconIntegrity(STARTER_LEXICON_BUNDLE);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.stats.modelsCount).toBe(16);
    expect(result.stats.recipesCount).toBeGreaterThanOrEqual(4);
  });

  it("compiles cat preset via @zsx/compiler with zero D4 spec leakage into prompt", () => {
    render(<Workbench skipAutoFetch />);

    fireEvent.click(screen.getByRole("button", { name: /一键试用「古镇雪夜橘猫」/ }));

    const promptText = screen.getByTestId("compiled-prompt").textContent ?? "";
    const paramsText = screen.getByTestId("compiled-params").textContent ?? "";

    expect(promptText.length).toBeGreaterThan(20);
    expect(promptText).toContain("橘猫");
    // D4 specs must NEVER appear in compiled prompt text
    expect(promptText).not.toContain("9:16");
    expect(promptText).not.toContain("16:9");
    expect(promptText).not.toContain("t2v");
    expect(promptText).not.toContain("commercial");

    // Params JSON holds structured D4 spec fields (Kling 4.0 nests under settings)
    const parsedParams = JSON.parse(paramsText) as {
      model?: string;
      settings?: { aspect_ratio?: string; duration?: number };
    };
    expect(parsedParams.model).toBe("kling-4.0");
    expect(parsedParams.settings?.aspect_ratio).toBe("9:16");
  });

  it("switches target model to midjourney and renders cli_flags in Params JSON", () => {
    render(
      <Workbench
        skipAutoFetch
        initialSelectedElementIds={["D1.ROLE.ANIMAL.cat_orange", "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"]}
      />,
    );

    fireEvent.mouseDown(screen.getByRole("tab", { name: "6 图片模型" }), {
      button: 0,
      ctrlKey: false,
    });
    const mjBtn = document.querySelector('button[data-model-id="midjourney"]') as HTMLButtonElement;
    expect(mjBtn).toBeTruthy();
    fireEvent.click(mjBtn);

    const promptText = screen.getByTestId("compiled-prompt").textContent ?? "";
    const paramsText = screen.getByTestId("compiled-params").textContent ?? "";
    const parsedParams = JSON.parse(paramsText) as Record<string, unknown>;

    expect(promptText).toContain("orange tabby cat");
    expect(promptText).not.toContain("16:9");
    expect(parsedParams["model"]).toBe("midjourney-v7");
    expect(Array.isArray(parsedParams["cli_flags"])).toBe(true);
    expect(String(parsedParams["cli_flags_string"])).toContain("--ar 16:9");
  });

  it("marks FORBID elements aria-disabled when recipe is active and disables copy buttons on blocked conflicts", () => {
    render(
      <Workbench
        skipAutoFetch
        initialRecipeIds={["RCP.001"]}
      />,
    );

    // Switch to D3 tab where D3.MOVE.ORBIT.360 and D3.LIGHT.* reside
    fireEvent.click(screen.getByTestId("l0-tab-D3"));

    // RCP.001 forbids "orbit", so D3.MOVE.ORBIT.360 card's toggle button must have aria-disabled="true"
    const orbitCard = document.querySelector('[data-element-id="D3.MOVE.ORBIT.360"]');
    expect(orbitCard).toBeTruthy();
    const orbitToggle = orbitCard?.querySelector("button[aria-pressed]") as HTMLButtonElement | null;
    expect(orbitToggle?.getAttribute("aria-disabled")).toBe("true");

    // Select conflicting lighting polarity elements to trigger compiler `blocked`
    const noonCard = document.querySelector('[data-element-id="D3.LIGHT.SUN.noon_hard"]');
    const moonCard = document.querySelector('[data-element-id="D3.LIGHT.NIGHT.cool_moonlight"]');
    fireEvent.click(noonCard?.querySelector("button[aria-pressed]") as HTMLButtonElement);
    fireEvent.click(moonCard?.querySelector("button[aria-pressed]") as HTMLButtonElement);

    expect(document.querySelector('[data-compiler-blocked="true"]')).toBeTruthy();
    const copyPromptBtn = screen.getByTestId("copy-prompt-btn") as HTMLButtonElement;
    expect(copyPromptBtn.textContent).toContain("复制 Prompt");
    const copyParamsBtn = screen.getByTestId("copy-params-btn") as HTMLButtonElement;
    expect(copyParamsBtn.textContent).toContain("复制参数 JSON");
    const copyFullBtn = screen.getByRole("button", { name: /复制完整 JSON/ }) as HTMLButtonElement;
    expect(copyPromptBtn.disabled).toBe(true);
    expect(copyParamsBtn.disabled).toBe(true);
    expect(copyFullBtn.disabled).toBe(true);

    // Resolving the hard conflict still leaves the I2V frame and secondary subject missing.
    fireEvent.click(screen.getByRole("button", { name: /一键解除冲突/ }));
    expect(document.querySelector('[data-compiler-blocked="true"]')).toBeNull();
    expect(copyParamsBtn.disabled).toBe(true);
    expect(screen.getByTestId("production-missing").textContent).toContain("first_frame");
  });

  it("enforces strict single-language i18next localization and persists zsx-locale", () => {
    render(<Workbench skipAutoFetch />);

    // Default zh-CN: Chinese title ONLY (no English subtitle), Chinese document.title & <html lang>, semantic IDs hidden by default
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(document.title).toBe("众生相 — AI 短剧「人物 + 镜头」编译工作台");

    const catCardZh = document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]');
    expect(catCardZh).toBeTruthy();
    expect(within(catCardZh as HTMLElement).getByText("橘猫（红围巾）")).toBeTruthy();
    expect(within(catCardZh as HTMLElement).queryByText("Orange tabby cat (red scarf)")).toBeNull();
    expect(within(catCardZh as HTMLElement).queryByText("D1.ROLE.ANIMAL.cat_orange")).toBeNull();

    // Open /settings via left rail and toggle to en-US
    fireEvent.click(screen.getByTestId("view-tab-settings"));
    expect(screen.getByTestId("settings-view")).toBeTruthy();
    fireEvent.click(screen.getByTestId("language-toggle-btn"));

    expect(document.documentElement.lang).toBe("en-US");
    expect(document.title).toBe("ZhongShengXiang — Character + Camera Compiler");
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("en-US");

    // Return to library and confirm English card copy
    fireEvent.click(screen.getByTestId("view-tab-library"));
    const catCardEn = document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]');
    expect(catCardEn).toBeTruthy();
    expect(within(catCardEn as HTMLElement).getByText("Orange tabby cat (red scarf)")).toBeTruthy();
    expect(within(catCardEn as HTMLElement).queryByText("橘猫（红围巾）")).toBeNull();
  });

  it("supports cmdk keyboard search + Enter to switch target model to midjourney", async () => {
    render(
      <Workbench
        skipAutoFetch
        initialSelectedElementIds={["D1.ROLE.ANIMAL.cat_orange"]}
      />,
    );

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });

    const dialog = document.querySelector("dialog[open]");
    expect(dialog).toBeTruthy();
    const cmdInput = dialog?.querySelector("[cmdk-input]") as HTMLInputElement | null;
    expect(cmdInput).toBeTruthy();

    fireEvent.change(cmdInput!, { target: { value: "midjourney" } });
    await waitFor(() => {
      const selected = dialog?.querySelector('[cmdk-item][data-selected="true"]');
      expect(selected?.textContent).toContain("Midjourney");
    });

    fireEvent.keyDown(cmdInput!, { key: "Enter" });

    await waitFor(() => {
      const params = JSON.parse(screen.getByTestId("compiled-params").textContent ?? "{}") as {
        model?: string;
      };
      expect(params.model).toBe("midjourney-v7");
    });
  });

  it("virtualizes ElementGrid via @tanstack/react-virtual with zero loadMore button", () => {
    const baseEl = STARTER_LEXICON_BUNDLE.elements[0]!;
    const manyElements = Array.from({ length: 100 }, (_, index) => ({
      ...baseEl,
      id: `D1.ROLE.SYNTH.item_${index}`,
      name: {
        zh: `虚拟要素 ${index}`,
        en: `Virtual Element ${index}`,
      },
    }));
    const largeBundle: LexiconBundleInput = {
      ...STARTER_LEXICON_BUNDLE,
      elements: manyElements,
    };

    render(<Workbench skipAutoFetch initialBundle={largeBundle} />);

    expect(screen.getByTestId("element-grid-scroll")).toBeTruthy();
    expect(screen.getByText("共 100 条要素")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /加载更多|Load more/ })).toBeNull();

    // Virtualizer mounts only visible + overscan window cards rather than all 100
    const renderedCards = document.querySelectorAll("[data-element-id]");
    expect(renderedCards.length).toBeGreaterThan(0);
    expect(renderedCards.length).toBeLessThan(100);
  });
});

describe("@zsx/web v0.2 storyboard studio & local project persistence", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("saves, reads, lists, and deletes createDefaultStudioProject() validated by ProjectSchema", async () => {
    const store = createLocalProjectStore("zsx-test-projects-v1");
    const defaultProj = createDefaultStudioProject();

    expect(ProjectSchema.parse(defaultProj).id).toBe("proj-cat-snow-night");
    expect(defaultProj.shots).toHaveLength(3);
    expect(defaultProj.characters[0]?.id).toBe("char-orange-cat");
    expect(defaultProj.scenes[0]?.id).toBe("scene-jiangnan-alley");
    expect(defaultProj.timeline.clips).toHaveLength(3);

    await store.saveProject(defaultProj);
    const loaded = await store.getProject("proj-cat-snow-night");
    expect(loaded).toBeDefined();
    expect(loaded?.shots.map((s) => s.targetModel)).toEqual(["kling", "veo", "seedance"]);

    const list = await store.listProjects();
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe("proj-cat-snow-night");

    await store.deleteProject("proj-cat-snow-night");
    expect(await store.getProject("proj-cat-snow-night")).toBeUndefined();
    expect(await store.listProjects()).toEqual([]);
  });

  it("switches to studio view, renders compiled Prompt & Params JSON with zero D4 leakage, and mounts compact timeline", async () => {
    render(<Workbench skipAutoFetch />);

    fireEvent.click(screen.getByTestId("view-tab-studio"));

    expect(screen.getByTestId("studio-view")).toBeTruthy();
    expect(screen.getByTestId("storyboard-canvas")).toBeTruthy();

    // Compact timeline bar is mounted at the bottom
    const timelineSection = screen.getByLabelText("时间轴播放器");
    expect(timelineSection.getAttribute("data-timeline-mode")).toBe("compact");
    expect(screen.getByTestId("timeline-timecode").textContent).toBe("00:00.0 / 00:16.0");

    // Select shot-2 ("镜 2：橘猫特写", veo, 6s) and verify compiled prompt & params without D4 leakage
    fireEvent.click(screen.getByText("镜 2：橘猫特写"));

    const promptText = screen.getByTestId("compiled-prompt").textContent ?? "";
    const paramsText = screen.getByTestId("compiled-params").textContent ?? "";
    expect(promptText).toContain("orange tabby cat");
    expect(promptText).not.toContain("9:16");
    expect(promptText).not.toContain("t2v");
    expect(promptText).not.toContain("6s");

    const parsedParams = JSON.parse(paramsText) as Record<string, unknown>;
    expect(parsedParams["model"]).toBe("veo-3.1-generate-001");
    expect(parsedParams["aspectRatio"]).toBe("9:16");
    expect(parsedParams["durationSeconds"]).toBe(6);

    // Save project to LocalProjectStore and verify toast
    fireEvent.click(screen.getByTestId("studio-save-project-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("studio-save-toast")).toBeTruthy();
    });

    // Switch back to library, apply preset, and send to studio as a new shot
    fireEvent.click(screen.getByTestId("view-tab-library"));
    fireEvent.click(screen.getByRole("button", { name: /一键试用「古镇雪夜橘猫」/ }));
    fireEvent.click(screen.getByTestId("send-to-studio-btn"));
    expect(screen.getByTestId("studio-view")).toBeTruthy();
    expect(screen.getByTestId("shot-node-shot-4")).toBeTruthy();
  });

  it("clamps 12s shot to 8s with R8_DURATION_CLAMPED when switching to veo and blocks FORBID element drops", () => {
    render(<Workbench skipAutoFetch initialView="studio" />);

    // Expand timeline and grow shot-1 from 5s -> 12s on kling
    fireEvent.click(screen.getByTestId("timeline-expand-toggle"));
    const incBtn = screen.getByTestId("resize-inc-shot-1");
    for (let i = 0; i < 7; i += 1) {
      fireEvent.click(incBtn);
    }
    expect(screen.getByTestId("studio-shot-duration-badge").textContent).toBe("12s");

    // Switch shot-1 targetModel to veo -> clamped to 8s + R8_DURATION_CLAMPED warning
    const veoBtn = document.querySelector('button[data-model-id="veo"]') as HTMLButtonElement;
    expect(veoBtn).toBeTruthy();
    fireEvent.click(veoBtn);

    expect(screen.getByTestId("studio-shot-duration-badge").textContent).toBe("8s");
    expect(screen.getByTestId("timeline-clip-shot-1").textContent).toContain("8s");
    expect(screen.getByTestId("timeline-warning-pill").textContent).toContain("1");
    const r8Warning = screen
      .getByTestId("studio-inspector")
      .querySelector('[data-warning-code="R8_DURATION_CLAMPED"]');
    expect(r8Warning).toBeTruthy();
    expect(r8Warning?.textContent).toMatch(/veo/i);
    expect(r8Warning?.textContent).toContain("8 秒");
    expect(r8Warning?.textContent).not.toContain("R8_DURATION_CLAMPED:");

    // Bind RCP.001 (which FORBIDs "orbit") to shot-1
    const recipeSelect = screen.getByTestId("studio-recipe-select");
    selectRadixOption(recipeSelect, /RCP\.001/);

    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const defaultProj = createDefaultStudioProject();
    const forbidVerdict = validateDropElementOnShot(
      "D3.MOVE.ORBIT.360",
      { ...defaultProj.shots[0]!, recipeId: "RCP.001" },
      registry,
    );
    expect(forbidVerdict.allowed).toBe(false);
    expect(forbidVerdict.ruleId).toBe("RECIPE_FORBID_VIOLATION");

    // Drag-drop D3.MOVE.ORBIT.360 onto shot-node-shot-1 on canvas -> blocked by guardrail
    const shotNode = screen.getByTestId("shot-node-shot-1");
    fireEvent.drop(shotNode, {
      dataTransfer: {
        types: [ZSX_ELEMENT_DRAG_MIME],
        getData: (mime: string) =>
          mime === ZSX_ELEMENT_DRAG_MIME ? "D3.MOVE.ORBIT.360" : "",
      },
    });

    expect(screen.getByTestId("studio-drop-guardrail-alert").textContent).toContain(
      "RECIPE_FORBID_VIOLATION",
    );
    expect(shotNode.querySelector('[data-element-tag="D3.MOVE.ORBIT.360"]')).toBeNull();
  });
});

describe("@zsx/web v0.3 2D/3D director stage & camera-to-D3 sync", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    window.localStorage.clear();
    window.history.replaceState(null, "", "/studio");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("switches to 3D director stage, applies camera preset to D3 elements with live compile & zero D4 leakage, and supports 2D+3D split", async () => {
    render(<Workbench skipAutoFetch initialView="studio" />);

    // Switch from default 2D canvas to 3D director stage via unified left activity rail
    fireEvent.click(screen.getByTestId("view-tab-stage3d"));
    expect(window.location.pathname).toBe("/stage3d");
    expect(window.location.hash).toBe("");
    expect(screen.getByTestId("studio-stage3d-pane")).toBeTruthy();
    expect(await screen.findByTestId("stage3d-svg-fallback", {}, { timeout: 10000 })).toBeTruthy();

    const hud = screen.getByTestId("camera-analysis-hud");
    expect(hud.textContent).toContain("D3.MOVE.DOLLY.push_in");

    // Select "左弧绕" (orbit_left) preset -> HUD recognizes D3.MOVE.ORBIT.arc_left
    const orbitLeftBtn = document.querySelector('button[data-preset-id="orbit_left"]') as HTMLButtonElement;
    expect(orbitLeftBtn).toBeTruthy();
    fireEvent.click(orbitLeftBtn);
    expect(hud.textContent).toContain("D3.MOVE.ORBIT.arc_left");

    // Apply recognized camera elements to current shot
    fireEvent.click(screen.getByRole("button", { name: "应用运镜到镜头" }));

    expect(screen.getByTestId("studio-camera-sync-toast").textContent).toContain(
      "D3.MOVE.ORBIT.arc_left",
    );

    // Inspector & live @zsx/compiler update immediately with new D3 move and zero D4 leakage
    const inspector = screen.getByTestId("studio-inspector");
    expect(inspector.textContent).toContain("左弧绕");
    expect(inspector.querySelector('button[data-remove-element-id="D3.MOVE.DOLLY.push_in"]')).toBeNull();
    expect(inspector.querySelector('button[data-remove-element-id="D3.MOVE.ORBIT.arc_left"]')).toBeTruthy();

    const promptText = screen.getByTestId("compiled-prompt").textContent ?? "";
    expect(promptText).toContain("左弧");
    expect(promptText).not.toContain("9:16");
    expect(promptText).not.toContain("720");
    expect(promptText).not.toContain("1280");
    expect(promptText).not.toContain("t2v");
    expect(promptText).not.toContain("commercial");

    // Switch to 2D+3D Split mode -> both StoryboardCanvas and Stage3DViewport mount simultaneously
    fireEvent.click(screen.getByTestId("studio-mode-split"));
    expect(screen.getByTestId("studio-split-pane")).toBeTruthy();
    expect(screen.getByTestId("storyboard-canvas")).toBeTruthy();
    expect(await screen.findByTestId("stage3d-svg-fallback", {}, { timeout: 10000 })).toBeTruthy();
    expect(
      screen.getByTestId("shot-node-shot-1").querySelector('[data-element-tag="D3.MOVE.ORBIT.arc_left"]'),
    ).toBeTruthy();
  }, 15000);

  it("exports control pack matching current shot D4 aspect ratio (9:16 -> 720x1280, 16:9 -> 1280x720) with zero prompt leakage", async () => {
    render(<Workbench skipAutoFetch initialView="studio" />);
    fireEvent.click(screen.getByTestId("view-tab-stage3d"));

    // Shot 1 defaults to D4 aspect_ratio = "9:16" -> 720x1280
    const exportBtn = await screen.findByRole("button", { name: "导出控制包" }, { timeout: 5000 });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(screen.getByTestId("control-pack-preview")).toBeTruthy();
    });

    const preview9x16 = screen.getByTestId("control-pack-preview");
    const imgs9x16 = Array.from(preview9x16.querySelectorAll("img"));
    expect(imgs9x16).toHaveLength(4);
    expect(preview9x16.textContent).toContain("720×1280");
    for (const img of imgs9x16) {
      const src = img.getAttribute("src") ?? "";
      expect(decodeDataUrlDimensions(src)).toEqual({ width: 720, height: 1280 });
    }

    // Switch Shot 1 D4 aspect ratio to 16:9 and export again -> 1280x720
    const aspectSelect = screen.getByTestId("studio-d4-aspect");
    selectRadixOption(aspectSelect, "16:9");

    fireEvent.click(screen.getByRole("button", { name: "导出控制包" }));

    await waitFor(() => {
      expect(screen.getByTestId("control-pack-preview").textContent).toContain("1280×720");
    });

    const imgs16x9 = Array.from(screen.getByTestId("control-pack-preview").querySelectorAll("img"));
    expect(imgs16x9).toHaveLength(4);
    for (const img of imgs16x9) {
      const src = img.getAttribute("src") ?? "";
      expect(decodeDataUrlDimensions(src)).toEqual({ width: 1280, height: 720 });
    }

    const promptText = screen.getByTestId("compiled-prompt").textContent ?? "";
    expect(promptText).not.toContain("16:9");
    expect(promptText).not.toContain("9:16");
    expect(promptText).not.toContain("1280");
    expect(promptText).not.toContain("720");
  });

  it("persists stageBlocking across route switches and binds exported control pack to shot I2V/FLF2V", async () => {
    render(<Workbench skipAutoFetch initialView="studio" />);
    fireEvent.click(screen.getByTestId("view-tab-stage3d"));
    expect(await screen.findByTestId("stage3d-svg-fallback", {}, { timeout: 10000 })).toBeTruthy();

    // Update actor X and Yaw
    const xInput = screen.getByTestId("actor-pos-x-input") as HTMLInputElement;
    const yawInput = screen.getByTestId("actor-rot-y-input") as HTMLInputElement;
    fireEvent.change(xInput, { target: { value: "1.4" } });
    fireEvent.change(yawInput, { target: { value: "35" } });

    // Switch away to 2D canvas and back to 3D stage -> stageBlocking must persist
    fireEvent.click(screen.getByTestId("view-tab-studio"));
    expect(screen.getByTestId("storyboard-canvas")).toBeTruthy();
    fireEvent.click(screen.getByTestId("view-tab-stage3d"));
    expect(await screen.findByTestId("stage3d-svg-fallback", {}, { timeout: 10000 })).toBeTruthy();

    expect((screen.getByTestId("actor-pos-x-input") as HTMLInputElement).value).toBe("1.4");
    expect((screen.getByTestId("actor-rot-y-input") as HTMLInputElement).value).toBe("35");

    // Export control pack and bind to current shot
    fireEvent.click(screen.getByRole("button", { name: "导出控制包" }));
    const bindBtn = await screen.findByTestId("bind-control-pack-btn", {}, { timeout: 5000 });
    fireEvent.click(bindBtn);

    expect(screen.getByTestId("studio-camera-sync-toast").textContent).toContain("FLF2V");
  });
});

describe("@zsx/web Studio shared asset bindings to @zsx/compiler (P0)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it("resolveShotCompileBindings merges linked elements, recipes, and reference images without duplicates", () => {
    const project = createDefaultStudioProject();
    const shot = project.shots[0]!;
    const existingEl = shot.elements[0]!;
    const resolved = resolveShotCompileBindings(
      shot,
      [
        {
          id: "asset-extra",
          kind: "asset",
          label: "额外角色动作卡",
          elementIds: [existingEl, "D1.ACT.HUMAN.walk_slow"],
          position: { x: 0, y: 0 },
        },
        {
          id: "asset-recipe",
          kind: "recipe",
          label: "配方卡",
          recipeId: "REC.TEST.CUSTOM",
          position: { x: 0, y: 120 },
        },
        {
          id: "asset-ref",
          kind: "image",
          label: "主角三视图",
          imageUri: "zsx://test/char-sheet.png",
          position: { x: 0, y: 240 },
        },
      ],
      [
        {
          id: "e-asset",
          source: "asset-extra",
          target: shot.id,
          portType: "subject",
        },
        {
          id: "e-recipe",
          source: "asset-recipe",
          target: shot.id,
          portType: "canonical_prompt",
        },
        {
          id: "e-ref",
          source: "asset-ref",
          target: shot.id,
          portType: "ref_image",
        },
      ],
    );

    expect(resolved.inheritedElementIds).toEqual(["D1.ACT.HUMAN.walk_slow"]);
    expect(resolved.mergedElementIds).toContain("D1.ACT.HUMAN.walk_slow");
    expect(resolved.mergedElementIds.filter((id) => id === existingEl)).toHaveLength(1);
    expect(resolved.mergedRecipeIds).toContain("REC.TEST.CUSTOM");
    expect(resolved.hasReferenceAssets).toBe(true);
    expect(resolved.references).toEqual([
      {
        role: "reference_image",
        uri: "zsx://test/char-sheet.png",
        label: "主角三视图",
        keep: "主角三视图",
      },
    ]);
    expect(resolved.linkedAssets).toHaveLength(3);
  });

  it("links and unlinks a real reference image in StudioView to drive Kling @Image1, Seedance @图片1, and Veo 8s lock (zero placeholder on cancel)", async () => {
    const view = render(<Workbench skipAutoFetch initialView="studio" />);

    const linkedSection = screen.getByTestId("studio-linked-assets");
    expect(linkedSection.textContent).toContain("橘猫（红围巾）");
    expect(linkedSection.textContent).toContain("江南古镇雪夜石板巷");

    // Clicking without selecting a file must NOT fabricate @Image1 or empty asset cards
    fireEvent.click(screen.getByTestId("studio-quick-link-ref-btn"));
    expect(screen.getByTestId("compiled-prompt").textContent ?? "").not.toContain("@Image1");
    expect(document.querySelector('[data-testid^="asset-node-ref-img-"]')).toBeNull();

    // Selecting a real PNG file binds real Data URL and drives @Image1 / @图片1 / Veo 8s
    const pngBytes = Uint8Array.from(
      atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="),
      (c) => c.charCodeAt(0),
    );
    const realFile = new File([pngBytes], "ref-cat.png", { type: "image/png" });
    fireEvent.change(screen.getByTestId("studio-frame-upload-input"), {
      target: { files: [realFile] },
    });

    await waitFor(() => {
      const prompt = screen.getByTestId("compiled-prompt").textContent ?? "";
      expect(prompt).toContain("[Asset Roles]");
      expect(prompt).toContain("@Image1");
    });

    const inspectorEl = screen.getByTestId("studio-inspector");
    const seedanceBtn = inspectorEl.querySelector<HTMLButtonElement>(
      'button[data-model-id="seedance"]',
    );
    expect(seedanceBtn).toBeTruthy();
    fireEvent.click(seedanceBtn!);

    await waitFor(() => {
      expect(screen.getByTestId("compiled-prompt").textContent ?? "").toContain("@图片1");
    });

    const veoBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-testid="studio-inspector"] button[data-model-id="veo"]',
    );
    expect(veoBtn).toBeTruthy();
    fireEvent.click(veoBtn!);

    await waitFor(() => {
      expect(screen.getByTestId("studio-shot-duration-badge").textContent).toBe("8s");
      expect(screen.getByTestId("compiled-params").textContent ?? "").toContain('"durationSeconds": 8');
    });

    const unlinkRefBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-testid^="unlink-edge-edge:ref-img-"]',
    );
    expect(unlinkRefBtn).toBeTruthy();
    fireEvent.click(unlinkRefBtn!);

    const klingBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-testid="studio-inspector"] button[data-model-id="kling"]',
    );
    expect(klingBtn).toBeTruthy();
    fireEvent.click(klingBtn!);

    await waitFor(() => {
      expect(screen.getByTestId("compiled-prompt").textContent ?? "").not.toContain("@Image1");
    });
  });

  const pixelUri = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  function renderBoundStudio(initial: Project) {
    let latest = initial;
    function StatefulStudio() {
      const [project, setProject] = useState(initial);
      return (
        <TooltipProvider>
          <StudioView project={project} onProjectChange={(next) => { latest = next; setProject(next); }} />
        </TooltipProvider>
      );
    }
    render(<StatefulStudio />);
    fireEvent.click(screen.getByTestId("shot-node-shot-2"));
    fireEvent.click(screen.getByTestId("timeline-expand-toggle"));
    return () => latest;
  }

  function verifyRepeatedTimeline(actual: Project["timeline"], original: Project["timeline"]) {
    const ids = actual.clips.filter(c => c.shotId === "shot-2").map(c => c.clipId);
    expect(ids).toHaveLength(2);
    expect(ids.every(id => Boolean(id))).toBe(true);
    expect(new Set(ids).size).toBe(2);
    expect({ ...actual, clips: actual.clips.map(({ clipId: _clipId, ...clip }) => clip) }).toEqual(original);
    return ids;
  }

  it.each(["uncut", "finalized", "trim", "speed", "original", "repeat", "request", "blocked"])(
    "switches Vidu to Luma without overwriting %s timing",
    (kind) => {
      const project = createDefaultStudioProject();
      const shot = project.shots[1]!;
      shot.targetModel = "vidu";
      shot.keyframes = [{ timeSec: 0.125 }, { timeSec: 5.75 }];
      const clip = project.timeline.clips[1]!;
      project.timeline.clips.reverse();
      if (kind === "finalized") shot.finalized = true;
      if (kind === "trim") Object.assign(clip, { inSec: 1, outSec: 4, durationSec: 3 });
      if (kind === "speed") clip.speed = 0.5;
      if (kind === "original") {
        shot.videoIntent = VIDEO_INTENT_PRESETS.keepOriginal;
        project.timeline.clips = [];
      }
      if (kind === "repeat") project.timeline.clips.push({ ...clip, startSec: 22 });
      if (kind === "request") shot.specs.duration_and_fps = { duration_sec: 8 };
      if (kind === "blocked") {
        shot.specs.ai_reusability = { loop_mode: "seamless" };
        shot.durationSec = clip.durationSec = shot.specs.duration_and_fps!.duration_sec = 7.5;
      }
      const current = renderBoundStudio(project);
      fireEvent.click(document.querySelector('[data-model-id="luma"]')!);
      if (kind === "finalized") {
        expect(current()).toEqual(project);
        expect(JSON.parse(screen.getByTestId("compiled-params").textContent!)).toMatchObject({
          model: "viduq3-pro", duration: 6,
        });
        expect(document.querySelectorAll('[data-warning-code="R8_DURATION_CLAMPED"]')).toHaveLength(0);
        return;
      }
      const follows = kind === "uncut";
      expect(current().shots[1]).toEqual({
        ...shot, targetModel: "luma",
        ...(follows ? {
          durationSec: 5, specs: { ...shot.specs, duration_and_fps: { duration_sec: 5 } },
          keyframes: [{ timeSec: 0.125 }, { timeSec: 5 }],
        } : {}),
      });
      if (kind === "repeat") verifyRepeatedTimeline(current().timeline, project.timeline);
      else expect(current().timeline.clips).toEqual(project.timeline.clips.map((c) =>
        follows && c === clip ? { ...c, durationSec: 5 } : c));
      if (kind === "blocked") {
        expect(document.querySelector('[data-blocked-rule="LUMA_LOOP_MUTEX"]')).toBeTruthy();
        expect(screen.getByTestId("copy-params-btn").hasAttribute("disabled")).toBe(true);
      } else {
        expect(JSON.parse(screen.getByTestId("compiled-params").textContent!).video.duration)
          .toBe(kind === "request" ? "10s" : "5s");
      }
      expect(document.querySelectorAll('[data-warning-code="R8_DURATION_CLAMPED"]')).toHaveLength(kind === "blocked" ? 0 : 1);
    },
  );

  it("keeps Luma timing on reselect and unlink, and manually resizes just the first placement", () => {
    const project = createDefaultStudioProject();
    const shot = project.shots[1]!;
    delete shot.targetModel;
    shot.specs.model_compatibility = { primary_routed_model: "luma", compatible_models: ["luma"] };
    shot.keyframes = [{ timeSec: 0.125 }];
    project.timeline.clips.reverse();
    const clip = project.timeline.clips[1]!;
    Object.assign(clip, { inSec: 1, outSec: 4, durationSec: 3, volume: 0.6 });
    project.timeline.clips.push({ ...clip, startSec: 22 });
    project.canvasBindings = {
      assets: [{ id: "pixel", kind: "image", label: "Pixel", imageUri: pixelUri }],
      edges: [{ id: "ref", source: "pixel", target: shot.id, portType: "ref_image" }],
    };
    const current = renderBoundStudio(project);
    fireEvent.click(document.querySelector('[data-model-id="luma"]')!);
    expect(current().shots[1]).toEqual(shot);
    fireEvent.click(screen.getByTestId("unlink-edge-ref"));
    expect(current().shots[1]).toEqual(shot);
    const ids = verifyRepeatedTimeline(current().timeline, project.timeline);
    fireEvent.click(screen.getByTestId("resize-inc-shot-2"));
    expect(current().shots[1]).toEqual(shot);
    expect(verifyRepeatedTimeline(current().timeline, {
      ...project.timeline, clips: project.timeline.clips.map(c => c === clip ? { ...c, durationSec: 5 } : c),
    })).toEqual(ids);
    fireEvent.change(screen.getByTestId("studio-clip-select"), { target: { value: ids[1] } });
    fireEvent.click(screen.getByTestId("resize-inc-shot-2"));
    fireEvent.click(screen.getByTestId("resize-inc-shot-2"));
    expect(verifyRepeatedTimeline(current().timeline, {
      ...project.timeline, clips: project.timeline.clips.map(c => c === clip ? { ...c, durationSec: 5 } :
        c.shotId === shot.id ? { ...c, durationSec: 10 } : c),
    })).toEqual(ids);
    expect(current().shots[1]).toEqual(shot);
  });

  it("uses the retired route's actual Luma request for capture and export despite a direct model preference", () => {
    const project = createDefaultStudioProject();
    const shot = project.shots[1]!;
    delete shot.targetModel;
    shot.specs.model_compatibility = {
      primary_routed_model: "sora_2", compatible_models: ["luma"], retired_fallback_map: { sora_2: "luma" },
    };
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const refinedPrompt = "An orange tabby cat wearing a red scarf crosses the snowy lane.";
    const proposal = createRefineAdoptionProposal({
      project, registry, shotId: shot.id, targetModel: "luma", language: "zh", source: "manual",
      baselinePrompt: "A cat.", refinedPrompt,
    });
    const adopted = adoptRefineProposal(project, proposal);
    if (!adopted.ok) throw new Error("Expected a valid refinement");
    const modelVersions = { luma: "Ray-3.2" };
    let latest = adopted.project;
    const studio = render(<TooltipProvider>
      <StudioView project={latest} modelVersions={modelVersions} onProjectChange={(next) => { latest = next; }} />
    </TooltipProvider>);
    fireEvent.click(screen.getByTestId("shot-node-shot-2"));
    fireEvent.click(screen.getByTestId("generation-capture-btn"));
    const request = latest.generationRecords?.at(-1)?.request;
    expect.soft(request).toMatchObject({ targetModel: "luma", routedModel: "luma", prompt: refinedPrompt });
    expect.soft(request?.modelVersion).toBe("Ray-3.2");
    studio.unmount();
    const props = { locale: "zh-CN" as const, project: latest, registry,
      onBackToStudio: vi.fn(), onJumpToShot: vi.fn(), onImportProject: vi.fn() };
    const view = render(<ExportView {...props} />);
    const exported = () => within(screen.getByTestId("export-shot-row-shot-2")).getByTestId("export-compiled-prompt").textContent;
    expect(exported()).toBe(refinedPrompt);
    view.rerender(<ExportView {...props} modelVersions={modelVersions} />);
    expect(exported()).toBe(refinedPrompt);
  });

  it("keeps Wan timing and direct bindings while repairing and removing a reference", () => {
    const project = createDefaultStudioProject();
    const shot = project.shots[1]!;
    shot.targetModel = "wan";
    shot.specs = { input_mode: "t2v", duration_and_fps: { duration_sec: 6, fps: 24 } };
    shot.durationSec = 6;
    shot.keyframes = [{ timeSec: 0.125 }];
    project.canvasBindings = {
      assets: [{ id: "pixel", kind: "image", label: "Pixel", imageUri: "unresolved://pixel" }],
      edges: [{ id: "ref", source: "pixel", target: shot.id, portType: "ref_image" }],
    };
    const current = renderBoundStudio(project);
    fireEvent.click(screen.getByTestId("compiler-version-opt-" + WAN_TEXT_VIDEO));
    expect(screen.getByTestId("linked-asset-rebind-pixel")).toBeTruthy();
    expect(screen.getByTestId("offline-reason").textContent).toContain("仅限纯文本");
    expect(screen.queryByTestId("offline-budget")).toBeNull();
    expect(screen.getByTestId("timeline-clip-shot-2").textContent).toContain("2-15s");
    fireEvent.click(screen.getByTestId("asset-node-pixel"));
    fireEvent.change(screen.getByTestId("studio-image-uri-input"), { target: { value: pixelUri } });
    fireEvent.click(screen.getByTestId("shot-node-shot-2"));
    expect(screen.getByTestId("tier-shot-2-10")).toBeTruthy();
    fireEvent.click(screen.getByTestId("unlink-edge-ref"));
    expect(screen.getByTestId("timeline-clip-shot-2").textContent).toContain("2-15s");
    expect(current().shots[1]).toEqual({ ...shot, modelVersion: WAN_TEXT_VIDEO });
    expect(current().timeline).toEqual(project.timeline);
  });

  it.each(["control", "keyframe", "layer", "original", "placeholder"])(
    "uses the actual Wan %s media when offering snapshot durations without relaxing preflight",
    (kind) => {
      const project = createDefaultStudioProject();
      const shot = project.shots[1]!;
      shot.targetModel = "wan";
      if (kind === "original") shot.videoIntent = VIDEO_INTENT_PRESETS.keepOriginal;
      if (kind === "keyframe") shot.keyframes[0]!.imageUri = pixelUri;
      if (kind === "layer") shot.semanticLayers = [{ id: "cat", name: "Cat", order: 0, referenceUri: pixelUri }];
      if (kind === "control" || kind === "placeholder") {
        shot.controlPack = {
          firstFrameUri: kind === "control" ? pixelUri : "unresolved://frame",
          width: 720, height: 1280, aspectRatio: "9:16",
        };
      }
      const current = renderBoundStudio(project);
      fireEvent.click(screen.getByTestId("compiler-version-opt-" + WAN_TEXT_VIDEO));
      expect(screen.getByTestId("timeline-clip-shot-2").textContent).toContain(kind === "placeholder" ? "2-15s" : "5s/10s");
      expect(screen.queryByTestId("offline-budget")).toBeNull();
      expect(current().shots[1]).toEqual({ ...shot, modelVersion: WAN_TEXT_VIDEO });
    },
  );

  it.each(["implicit", "retired", "edited", "repeated", "kept"])(
    "respects the %s placement when selecting Wan",
    (kind) => {
      const project = createDefaultStudioProject();
      const shot = project.shots[1]!;
      shot.targetModel = "kling";
      shot.keyframes = [{ timeSec: 0.125 }];
      delete shot.specs.duration_and_fps;
      project.defaultSpecs = { duration_and_fps: { duration_sec: 6, fps: 24 } };
      if (kind === "retired") {
        delete shot.targetModel;
        shot.specs.model_compatibility = {
          primary_routed_model: "sora_2", compatible_models: ["wan"], retired_fallback_map: { sora_2: "wan" },
        };
      }
      if (kind === "implicit" || kind === "kept") project.timeline.clips = [];
      if (kind === "kept") shot.videoIntent = VIDEO_INTENT_PRESETS.keepOriginal;
      if (kind === "edited") project.timeline.clips[1]!.speed = 1.5;
      if (kind === "repeated") project.timeline.clips.push({ shotId: shot.id, startSec: 25, durationSec: 6 });
      const current = renderBoundStudio(project);
      fireEvent.click(document.querySelector('[data-model-id="wan"]')!);
      const selected = current().shots[1]!;
      if (kind === "repeated") verifyRepeatedTimeline(current().timeline, project.timeline);
      else expect(current().timeline).toEqual(project.timeline);
      expect(selected.keyframes).toEqual(shot.keyframes);
      if (kind === "implicit") {
        expect(selected).toMatchObject({ targetModel: "wan", durationSec: 5, specs: { duration_and_fps: { duration_sec: 5 } } });
      } else {
        expect(selected.durationSec).toBe(6);
        expect(selected.specs).toEqual(shot.specs);
      }
    },
  );

  it("unlocks Veo after unlinking a reference that shares its URI with the first frame", () => {
    const project = createDefaultStudioProject();
    project.shots[1]!.specs.input_mode = "i2v";
    project.canvasBindings = {
      assets: [{ id: "pixel", kind: "image", label: "Pixel", imageUri: pixelUri }],
      edges: [
        { id: "start", source: "pixel", target: "shot-2", portType: "first_frame" },
        { id: "ref", source: "pixel", target: "shot-2", portType: "ref_image" },
      ],
    };
    renderBoundStudio(project);
    expect(screen.getByTestId("compiled-params").textContent).toContain('"durationSeconds": 8');
    expect(screen.queryByTestId("tier-shot-2-6")).toBeNull();

    fireEvent.click(screen.getByTestId("unlink-edge-ref"));
    expect(screen.getByTestId("unlink-edge-start")).toBeTruthy();
    fireEvent.click(screen.getByTestId("tier-shot-2-4"));
    expect(screen.getByTestId("compiled-params").textContent).toContain('"durationSeconds": 4');
  });

  it("updates Veo tiers when a placeholder URI is repaired in place and the port changes", () => {
    const project = createDefaultStudioProject();
    project.shots[1]!.specs.input_mode = "i2v";
    project.canvasBindings = {
      assets: [
        { id: "pixel", kind: "image", label: "Pixel", imageUri: "unresolved://pixel" },
        { id: project.scenes[0]!.id, kind: "asset", label: "Alley" },
      ],
      edges: [
        { id: "ref", source: "pixel", target: "shot-2", portType: "ref_image" },
        { id: "world", source: project.scenes[0]!.id, target: "shot-2", portType: "world" },
      ],
    };
    const current = renderBoundStudio(project);
    expect(screen.getByTestId("linked-asset-rebind-pixel")).toBeTruthy();
    expect(screen.getByTestId("compiled-params").textContent).toContain('"durationSeconds": 6');
    expect(screen.getByTestId("tier-shot-2-4")).toBeTruthy();

    fireEvent.click(screen.getByTestId("asset-node-pixel"));
    fireEvent.change(screen.getByTestId("studio-image-uri-input"), { target: { value: pixelUri } });
    expect(current().shots[1]).toMatchObject({
      durationSec: 8, specs: { duration_and_fps: { duration_sec: 8 } }, characterPackIds: ["char-orange-cat"],
    });
    expect(current().timeline.clips).toEqual(project.timeline.clips.map((clip) =>
      clip.shotId === "shot-2" ? { ...clip, durationSec: 8 } : clip));
    expect(screen.queryByTestId("tier-shot-2-4")).toBeNull();
    expect(screen.getByTestId("tier-shot-2-8")).toBeTruthy();
    fireEvent.click(screen.getByTestId("shot-node-shot-2"));
    expect(screen.getByTestId("compiled-params").textContent).toContain('"durationSeconds": 8');

    fireEvent.click(screen.getByTestId("asset-node-pixel"));
    selectRadixOption(within(screen.getByTestId("studio-image-inspector")).getByRole("combobox"), "首帧");
    expect(screen.getByTestId("tier-shot-2-6")).toBeTruthy();
  });

  it("releases the Veo lock when only the control frame remains after unlinking a character pack", () => {
    const project = createDefaultStudioProject();
    project.characters[0]!.refs = [{ id: "cat", kind: "image", uri: pixelUri }];
    const shot = project.shots[1]!;
    shot.specs.input_mode = "i2v";
    shot.controlPack = { firstFrameUri: pixelUri, width: 720, height: 1280, aspectRatio: "9:16" };
    renderBoundStudio(project);
    expect(screen.getByTestId("compiled-params").textContent).toContain('"durationSeconds": 8');
    expect(screen.queryByTestId("tier-shot-2-6")).toBeNull();

    fireEvent.click(screen.getByTestId("unlink-edge-edge:char-orange-cat->shot-2:subject"));
    expect(screen.getByTestId("tier-shot-2-6")).toBeTruthy();
    expect(screen.getByTestId("compiled-params").textContent).toContain('"durationSeconds": 6');
  });

  it("releases the Veo lock when deleting a shared pack bound without a canvas edge", () => {
    const project = createDefaultStudioProject();
    const pack = project.characters[0]!;
    pack.refs = [{ id: "cat", kind: "image", uri: pixelUri }];
    project.canvasBindings = { assets: [{ id: pack.id, kind: "asset", label: "Cat", characterPackId: pack.id }], edges: [] };
    const current = renderBoundStudio(project);
    expect(screen.queryByTestId("tier-shot-2-6")).toBeNull();
    fireEvent.click(screen.getByTestId("asset-node-" + pack.id));
    fireEvent.click(screen.getByTestId("studio-delete-asset-btn"));
    expect(current().shots[1]!.characterPackIds).toEqual([]);
    expect(screen.getByTestId("tier-shot-2-6")).toBeTruthy();
    expect(current().timeline).toEqual(project.timeline);
  });

  it("deleting a Veo image leaves same-ID characters, scenes and other shots intact", () => {
    const project = createDefaultStudioProject();
    const id = project.characters[0]!.id;
    project.scenes[0]!.id = id;
    project.shots[1]!.sceneSpecId = id;
    project.canvasBindings = {
      assets: [{ id, kind: "image", label: "Pixel", imageUri: pixelUri }],
      edges: [{ id: "ref", source: id, target: "shot-2", portType: "ref_image" }],
    };
    const current = renderBoundStudio(project);
    const image = screen.getByTestId("asset-node-" + id);
    expect(image.getAttribute("data-node-kind")).toBe("image");
    fireEvent.click(image);
    fireEvent.click(screen.getByTestId("studio-delete-asset-btn"));
    // React Flow's main view collapses duplicate IDs, but its minimap renders every node.
    expect(document.querySelectorAll(".react-flow__minimap-node")).toHaveLength(project.shots.length);
    expect(screen.queryAllByTestId("asset-node-" + id)).toHaveLength(0);
    expect(current().canvasBindings).toEqual({ assets: [], edges: [] });
    expect(current().characters).toEqual(project.characters);
    expect(current().scenes).toEqual(project.scenes);
    expect(current().shots).toEqual(project.shots);
    expect(current().timeline).toEqual(project.timeline);
    expect(screen.getByTestId("tier-shot-2-6")).toBeTruthy();
  });

  it("navigates cleanly across /, /studio, /stage3d via left rail and normalizes legacy #/studio URLs", async () => {
    window.history.replaceState(null, "", "/#/studio");
    render(<Workbench skipAutoFetch />);

    // Legacy hash URL auto-normalizes cleanly to /studio with zero #
    expect(window.location.pathname).toBe("/studio");
    expect(window.location.hash).toBe("");
    expect(screen.getByTestId("app-activity-rail")).toBeTruthy();
    expect(screen.getByTestId("studio-view")).toBeTruthy();

    fireEvent.click(screen.getByTestId("view-tab-stage3d"));
    expect(window.location.pathname).toBe("/stage3d");
    expect(window.location.hash).toBe("");
    expect(screen.getByTestId("studio-stage3d-pane")).toBeTruthy();
    expect(await screen.findByTestId("stage3d-svg-fallback", {}, { timeout: 10000 })).toBeTruthy();

    fireEvent.click(screen.getByTestId("view-tab-library"));
    expect(window.location.pathname).toBe("/");
    expect(window.location.hash).toBe("");
    expect(screen.getByRole("button", { name: /一键试用「古镇雪夜橘猫」/ })).toBeTruthy();
  });
});

describe("@zsx/web Stage 3 Plan A + Plan B taxonomy, exclude-own-facet & recipe browser", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("unifies core + extended dual trees, maps pure English labels, groups recipes, and computes exclude-own-facet counts", () => {
    const baseEl = STARTER_LEXICON_BUNDLE.elements[0]!;
    const coreHuman: Element = {
      ...baseEl,
      id: "D1.ROLE.HUMAN.AGE.toddler",
      path: ["人物和表演", "角色", "人类", "年龄段"],
      name: { zh: "幼儿", en: "Toddler" },
      prompt: { zh: "幼儿", en: "toddler" },
      support: { kling: "native" },
      tier: "core",
    };
    const extHuman: Element = {
      ...baseEl,
      id: "D1.ROLE.EXT_PROF.engineer",
      path: ["角色主体", "人类", "现代与当代职业身份"],
      name: { zh: "工程师", en: "Engineer" },
      prompt: { zh: "工程师", en: "engineer" },
      support: { kling: "prompt" },
      tier: "extended",
    };
    const unmappedL3: Element = {
      ...baseEl,
      id: "D1.ROLE.CUSTOM_ARCHETYPE.mystic_monk",
      path: ["角色主体", "人类", "未映射冷门子目录"],
      name: { zh: "神秘僧侣", en: "Mystic Monk" },
      prompt: { zh: "神秘僧侣", en: "mystic monk" },
      support: { kling: "prompt-weak" },
      tier: "extended",
    };
    const camShot: Element = {
      ...baseEl,
      dimension: "D3",
      id: "D3.CAM.GROUP.extreme_wide",
      path: ["摄影与运镜", "景别", "环境与全景尺度"],
      name: { zh: "大远景", en: "Extreme Wide" },
      prompt: { zh: "大远景", en: "extreme wide shot" },
      support: { kling: "prompt" },
      tier: "extended",
    };
    const coreShot: Element = {
      ...baseEl,
      dimension: "D3",
      id: "D3.SHOT.STD.close_up",
      path: ["视听和镜头", "景别", "标准景别"],
      name: { zh: "特写", en: "Close-up" },
      prompt: { zh: "特写", en: "close-up" },
      support: { kling: "native" },
      tier: "core",
    };

    const taxCore = getElementTaxonomy(coreHuman);
    const taxExt = getElementTaxonomy(extHuman);
    const taxUnmapped = getElementTaxonomy(unmappedL3);
    expect(taxCore.l1.key).toBe("D1.ROLE");
    expect(taxExt.l1.key).toBe("D1.ROLE");
    expect(taxCore.l2.key).toBe("人类");
    expect(taxExt.l2.key).toBe("人类");
    expect(taxUnmapped.l3?.labelEn).toBe("Custom Archetype");
    expect(taxUnmapped.l3?.labelEn).not.toMatch(/[\u4e00-\u9fff]/);

    // D3.SHOT + D3.CAM unify into D3_CAMERA -> "景别"
    expect(getElementTaxonomy(camShot).l1.key).toBe("D3_CAMERA");
    expect(getElementTaxonomy(coreShot).l1.key).toBe("D3_CAMERA");
    expect(getElementTaxonomy(camShot).l2.key).toBe("景别");
    expect(getElementTaxonomy(coreShot).l2.key).toBe("景别");

    const baseRecipe = STARTER_LEXICON_BUNDLE.recipes[0]!;
    const rcp1: Recipe = { ...baseRecipe, id: "RCP.TEST.001", path: ["配方层", "01 双人互动", "拥抱"] };
    const rcp2: Recipe = { ...baseRecipe, id: "RCP.TEST.002", path: ["配方层", "01 双人互动", "牵手"] };
    const rcp3: Recipe = { ...baseRecipe, id: "RCP.TEST.003", path: ["配方层", "04 变身变装", "机甲"] };
    const recipeGroups = buildRecipeTaxonomy([rcp1, rcp2, rcp3]);
    expect(recipeGroups.map((g) => ({ key: g.key, en: g.labelEn, count: g.count }))).toEqual([
      { key: "双人互动", en: "Duo Interactions", count: 2 },
      { key: "变身变装", en: "Transform & Dress-Up", count: 1 },
    ]);

    // Exclude-own-facet counting: filtering tier="core" still preserves extended count,
    // filtering support="native" still preserves prompt/prompt-weak counts, and filtering l3 preserves sibling L3 counts
    const facets = computeLibraryFacets({
      elements: [coreHuman, extHuman, unmappedL3, camShot, coreShot],
      recipes: [rcp1, rcp2, rcp3],
      targetModel: "kling",
      scope: "D1",
      l1Key: "D1.ROLE",
      l2Key: "人类",
      l3Key: "年龄段",
      recipeGroupKey: null,
      tierFilter: "core",
      supportFilter: "native",
      searchText: "",
    });

    expect(facets.filteredElements.map((e) => e.id)).toEqual(["D1.ROLE.HUMAN.AGE.toddler"]);
    expect(facets.dimensionCounts).toEqual({
      ALL: 2,
      RCP: 3,
      D1: 1,
      D2: 0,
      D3: 1,
      SND: 0,
    });
    expect(facets.l3Options.map((o) => ({ key: o.key, count: o.count }))).toEqual([
      { key: "年龄段", count: 1 },
    ]);
    // With tierFilter="core" & supportFilter="native" & l3Key="年龄段", tierCounts excludes tierFilter
    expect(facets.tierCounts).toEqual({ core: 1, extended: 0 });
    // Now broaden l3Key to null and keep tierFilter="extended", supportFilter="prompt" to verify exclude-own-facet
    const facetsExtended = computeLibraryFacets({
      elements: [coreHuman, extHuman, unmappedL3, camShot, coreShot],
      recipes: [rcp1, rcp2, rcp3],
      targetModel: "kling",
      scope: "D1",
      l1Key: "D1.ROLE",
      l2Key: "人类",
      l3Key: null,
      recipeGroupKey: null,
      tierFilter: "extended",
      supportFilter: "prompt",
      searchText: "",
    });
    expect(facetsExtended.filteredElements.map((e) => e.id)).toEqual(["D1.ROLE.EXT_PROF.engineer"]);
    expect(facetsExtended.tierCounts).toEqual({ core: 0, extended: 1 });
    expect(facetsExtended.supportCounts).toEqual({
      native: 0,
      prompt: 1,
      "prompt-weak": 1,
      unsupported: 0,
      unannotated: 0,
    });
    expect(facetsExtended.l3Options.map((o) => ({ key: o.key, count: o.count }))).toEqual([
      { key: "现代与当代职业身份", count: 1 },
    ]);
  });

  it("filters missing support separately from explicit prompt support and keeps both in All", () => {
    const cat = STARTER_LEXICON_BUNDLE.elements.find((el) => el.id === "D1.ROLE.ANIMAL.cat_orange")!;
    const bundle: LexiconBundleInput = {
      ...STARTER_LEXICON_BUNDLE,
      elements: [
        { ...cat, support: { kling: "prompt" } },
        { ...cat, id: "D1.ROLE.ANIMAL.cat_gray", alias_ids: [], support: { veo: "native" } },
      ],
    };
    render(<Workbench skipAutoFetch initialBundle={bundle} initialTargetModel="kling" />);
    fireEvent.click(screen.getByTestId("facet-filter-btn"));
    expect(screen.getByTestId("facet-support-option-ALL").textContent).toMatch(/2$/);
    const prompt = screen.getByTestId("facet-support-option-prompt");
    expect(prompt.textContent).toMatch(/1$/);
    const missing = screen.getByTestId("facet-support-option-unannotated");
    expect(missing.textContent).toBe("未标注1");
    fireEvent.click(missing);
    expect(screen.getByTestId("active-chip-support").textContent).toContain("未标注");
    expect(document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]')).toBeNull();
    expect(document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_gray"]')).toBeTruthy();
    fireEvent.click(prompt);
    expect(document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]')).toBeTruthy();
    expect(document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_gray"]')).toBeNull();
    fireEvent.click(screen.getByTestId("facet-support-option-ALL"));
    expect(document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_gray"]')).toBeTruthy();
    expect(document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]')).toBeTruthy();
  });

  it("supports Plan A taxonomy tree + L3 pills, Plan B facet popovers + chips, density toggle, and RCP recipe browser", async () => {
    render(<Workbench skipAutoFetch />);

    // Disconnected header version select is removed; D4 lives inside right CompilerPanel, not left FilterSidebar
    expect(screen.queryByTestId("compiler-model-version-select")).toBeNull();
    const leftAside = document.querySelector('aside[aria-label="目录筛选"]');
    const rightAside = document.querySelector('aside[aria-label="编译台"]');
    expect(leftAside).toBeTruthy();
    expect(rightAside).toBeTruthy();
    expect(leftAside?.querySelector('[data-testid="d4-collapsible-trigger"]')).toBeNull();
    expect(rightAside?.querySelector('[data-testid="d4-collapsible-trigger"]')).toBeTruthy();

    // D4 section starts collapsed by default; expanding shows #zsx-d4-mode inside right compiler
    expect(document.querySelector("#zsx-d4-mode")).toBeNull();
    fireEvent.click(screen.getByTestId("d4-collapsible-trigger"));
    expect(rightAside?.querySelector("#zsx-d4-mode")).toBeTruthy();
    fireEvent.click(screen.getByTestId("d4-collapsible-trigger"));

    // Select D1 -> D1.ROLE -> 动物 -> 猫 (L3 pill)
    fireEvent.click(screen.getByTestId("l0-tab-D1"));
    fireEvent.click(screen.getByTestId("taxonomy-l1-D1.ROLE"));
    fireEvent.click(screen.getByTestId("taxonomy-l2-动物"));
    expect(screen.getByTestId("taxonomy-l3-bar")).toBeTruthy();
    fireEvent.click(screen.getByTestId("taxonomy-l3-猫"));
    expect(document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]')).toBeTruthy();

    // Active filter bar shows directory chip and clear-all button
    expect(screen.getByTestId("active-filter-bar")).toBeTruthy();
    expect(screen.getByTestId("active-chip-directory")).toBeTruthy();

    // Consolidated Filter Popover: Support = native, Tier = core
    fireEvent.click(screen.getByTestId("facet-filter-btn"));
    fireEvent.click(screen.getByTestId("facet-support-option-native"));
    expect(screen.getByTestId("active-chip-support")).toBeTruthy();

    fireEvent.click(screen.getByTestId("facet-tier-option-core"));
    expect(screen.getByTestId("active-chip-tier")).toBeTruthy();
    fireEvent.click(screen.getByTestId("facet-filter-btn"));

    // Compact list density toggle preserves data-element-id & aria-pressed
    fireEvent.click(screen.getByTestId("view-density-list"));
    const listView = screen.getByTestId("element-list-view");
    expect(listView.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]')).toBeTruthy();
    fireEvent.click(screen.getByTestId("view-density-grid"));
    expect(screen.queryByTestId("element-list-view")).toBeNull();

    // Clear all filters restores unfiltered active tab view
    fireEvent.click(screen.getByTestId("clear-all-filters-btn"));
    expect(screen.queryByTestId("active-filter-bar")).toBeNull();

    // Switch to RCP scope -> RecipeGrid mounts and toggling RCP.009 auto-opens D4 locked mode
    fireEvent.click(screen.getByTestId("l0-tab-RCP"));
    const recipeGrid = screen.getByTestId("recipe-browser-grid");
    expect(recipeGrid.querySelector('[data-recipe-id="RCP.009"]')).toBeTruthy();
    const rcpToggle = recipeGrid.querySelector(
      '[data-recipe-id="RCP.009"] button[aria-pressed]',
    ) as HTMLButtonElement;
    fireEvent.click(rcpToggle);

    const modeSelect = document.querySelector("#zsx-d4-mode") as HTMLButtonElement | null;
    expect(modeSelect).toBeTruthy();
    expect(modeSelect?.disabled).toBe(true);
    expect(modeSelect?.getAttribute("data-value")).toBe("i2v");
  });

  it("wraps taxonomy-l3-bar with flex-wrap and expands via taxonomy-l3-expand-btn when > 12 items", () => {
    const baseEl = STARTER_LEXICON_BUNDLE.elements[0]!;
    const manyL3Elements: Element[] = Array.from({ length: 15 }, (_, index) => ({
      ...baseEl,
      id: `D1.ROLE.HUMAN.CAT_${index}.item_${index}`,
      path: ["人物和表演", "角色", "人类", `细分分类 ${index + 1}`],
      name: { zh: `角色 ${index + 1}`, en: `Role ${index + 1}` },
      prompt: { zh: `角色 ${index + 1}`, en: `role ${index + 1}` },
      tier: "core",
    }));
    const customBundle: LexiconBundleInput = {
      ...STARTER_LEXICON_BUNDLE,
      elements: [
        ...manyL3Elements,
        { ...baseEl, id: "D1.ROLE.HUMAN.general", path: ["人物和表演", "角色", "人类"] },
      ],
    };

    render(<Workbench skipAutoFetch initialBundle={customBundle} />);

    fireEvent.click(screen.getByTestId("l0-tab-D1"));
    fireEvent.click(screen.getByTestId("taxonomy-l1-D1.ROLE"));
    fireEvent.click(screen.getByTestId("taxonomy-l2-人类"));

    const l3Bar = screen.getByTestId("taxonomy-l3-bar");
    expect(l3Bar.className).toContain("flex-wrap");
    expect(screen.queryByTestId("taxonomy-l3-细分分类 15")).toBeNull();

    const expandBtn = screen.getByTestId("taxonomy-l3-expand-btn");
    expect(expandBtn.textContent).toContain("+3");
    fireEvent.click(expandBtn);

    expect(screen.getByTestId("taxonomy-l3-细分分类 15")).toBeTruthy();
    // All includes the element with no L3 label, even while filtering by a single label.
    fireEvent.click(screen.getByTestId("taxonomy-l3-细分分类 15"));
    expect(screen.getByTestId("taxonomy-l3-ALL").textContent).toMatch(/16$/);
    fireEvent.click(screen.getByTestId("taxonomy-l3-ALL"));
    expect(screen.getByTestId("taxonomy-l3-ALL").textContent).toMatch(/16$/);
  });
});

describe("@zsx/web Stage 3 cardinality, /settings, interactive AssetDetailDialog & Studio inspectors", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("selection-cardinality enforces orthogonal slot stacking, cross-prefix D3.SHOT.SCALE replacement, multi-select, and modality applicability", () => {
    const exclusivePairs: ReadonlyArray<readonly [string, string, string]> = [
      ["D3.SHOT.SCALE", "D3.SHOT.STD.close_up", "D3.SHOT.STD.medium"],
      ["D3.SHOT.SCALE", "D3.SHOT.STD.close_up", "D3.SHOT.BODY.cowboy"],
      ["D3.ANGLE.VERT", "D3.ANGLE.VERT.low", "D3.ANGLE.VERT.high"],
      ["D2.TIME.SEASON", "D2.TIME.SEASON.winter", "D2.TIME.SEASON.summer"],
      ["D2.TIME.DAYPART", "D2.TIME.DAYPART.dusk", "D2.TIME.DAYPART.noon"],
      ["D2.TIME.WEATHER", "D2.TIME.WEATHER.snow", "D2.TIME.WEATHER.rain"],
      ["D2.ERA", "D2.ERA.ANCIENT.tang", "D2.ERA.MODERN.cyberpunk"],
      ["D3.ART", "D3.ART.REAL.cinematic", "D3.ART.ANIME.cel"],
      ["D3.COLOR.TONE", "D3.COLOR.TONE.warm", "D3.COLOR.TONE.cool"],
      ["D3.COLOR.SAT", "D3.COLOR.SAT.muted", "D3.COLOR.SAT.vivid"],
      ["D3.COLOR.GRADE", "D3.COLOR.GRADE.teal_orange", "D3.COLOR.GRADE.bleach_bypass"],
      ["D3.SPEED", "D3.SPEED.SLOW.two_x", "D3.SPEED.FAST.timelapse"],
    ];

    for (const [slotGroup, firstId, secondId] of exclusivePairs) {
      expect(getExclusiveSlotGroup(firstId)).toBe(slotGroup);
      expect(getExclusiveSlotPrefix(firstId)).toBe(slotGroup);
      expect(getElementSelectionMode(firstId)).toBe("single");

      const step1 = toggleElementSelection([], firstId);
      expect(step1.nextIds).toEqual([firstId]);
      expect(step1.replacedId).toBeUndefined();

      const step2 = toggleElementWithCardinality(step1.nextIds, secondId);
      expect(step2.nextIds).toEqual([secondId]);
      expect(step2.replacedId).toBe(firstId);

      // Toggling already-selected item removes it
      const step3 = toggleElementSelection(step2.nextIds, secondId);
      expect(step3.nextIds).toEqual([]);
      expect(step3.replacedId).toBeUndefined();
    }

    // Orthogonal sub-slots coexist: D2.TIME.SEASON + DAYPART + WEATHER; D3.COLOR.TONE + SAT + GRADE; D3.SHOT.STD + FRAMING
    let stacked: string[] = [];
    for (const id of [
      "D2.TIME.SEASON.winter",
      "D2.TIME.DAYPART.night",
      "D2.TIME.WEATHER.light_snow",
      "D3.COLOR.TONE.warm",
      "D3.COLOR.SAT.muted",
      "D3.COLOR.GRADE.teal_orange",
      "D3.SHOT.STD.close_up",
      "D3.SHOT.FRAMING.two_shot",
    ]) {
      const res = toggleElementSelection(stacked, id);
      expect(res.replacedId).toBeUndefined();
      stacked = res.nextIds;
    }
    expect(stacked).toHaveLength(8);

    // D3.SHOT.BODY replaces D3.SHOT.STD while keeping D3.SHOT.FRAMING
    const bodyReplace = toggleElementSelection(stacked, "D3.SHOT.BODY.cowboy");
    expect(bodyReplace.replacedId).toBe("D3.SHOT.STD.close_up");
    expect(bodyReplace.nextIds).toContain("D3.SHOT.BODY.cowboy");
    expect(bodyReplace.nextIds).toContain("D3.SHOT.FRAMING.two_shot");
    expect(bodyReplace.nextIds).not.toContain("D3.SHOT.STD.close_up");

    // Single-shot main scene replacement (D2.SCENE)
    expect(getExclusiveSlotGroup("D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns")).toBe("D2.SCENE");
    expect(getElementSelectionMode("D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns")).toBe("single");
    const sceneSwap = toggleElementWithCardinality(
      ["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"],
      "D2.SCENE.FOREST.bamboo",
    );
    expect(sceneSwap.replacedId).toBe("D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns");
    expect(sceneSwap.nextIds).toEqual(["D2.SCENE.FOREST.bamboo"]);

    // Multi-select open slots (D1.ROLE, D3.LIGHT.SOURCE, D3.MOVE, SND.AMB, etc.)
    const additiveIds = [
      "D1.ROLE.ANIMAL.cat_orange",
      "D1.ROLE.HUMAN.girl",
      "D1.LOOK.WEAR.red_scarf",
      "D1.ACT.LOCOMOTION.trot_and_look_back",
      "D2.FX.WEATHER.snowflakes",
      "D3.LIGHT.SOURCE.lantern",
      "D3.LIGHT.SOURCE.moonlight",
      "D3.MOVE.DOLLY.push_in",
      "SND.AMB.SNOW_CHIME",
    ];

    let acc: string[] = [];
    for (const id of additiveIds) {
      expect(getExclusiveSlotGroup(id)).toBeNull();
      expect(getElementSelectionMode(id)).toBe("multi");
      const res = toggleElementWithCardinality(acc, id);
      expect(res.replacedId).toBeUndefined();
      acc = res.nextIds;
    }
    expect(acc).toEqual(additiveIds);

    const merged = mergeElementSelections(
      ["D1.ROLE.ANIMAL.cat_orange", "D3.SHOT.STD.close_up", "D3.SHOT.FRAMING.two_shot"],
      ["D1.ROLE.ANIMAL.cat_orange", "D3.SHOT.BODY.cowboy", "D3.LIGHT.SOURCE.lantern"],
    );
    expect(merged).toEqual([
      "D1.ROLE.ANIMAL.cat_orange",
      "D3.SHOT.FRAMING.two_shot",
      "D3.SHOT.BODY.cowboy",
      "D3.LIGHT.SOURCE.lantern",
    ]);
    expect(
      mergeElementsWithCardinality(["D3.SHOT.STD.close_up"], ["D3.SHOT.STD.medium"]),
    ).toEqual(["D3.SHOT.STD.medium"]);

    // Modality applicability filtering for "image" vs "video"
    expect(isElementApplicableToModality("D1.ROLE.ANIMAL.cat_orange", "image")).toBe(true);
    expect(isElementApplicableToModality("D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns", "image")).toBe(true);
    expect(isElementApplicableToModality("D3.SHOT.STD.close_up", "image")).toBe(true);
    expect(isElementApplicableToModality("D3.MOVE.DOLLY.push_in", "image")).toBe(false);
    expect(isElementApplicableToModality("D3.SPEED.SLOW.two_x", "image")).toBe(false);
    expect(isElementApplicableToModality("D3.EDIT.CUT.match_cut", "image")).toBe(false);
    expect(isElementApplicableToModality("D1.ACT.MOTION_QUALITY.fluid", "image")).toBe(false);
    expect(isElementApplicableToModality("SND.AMB.SNOW_CHIME", "image")).toBe(false);
    expect(isElementApplicableToModality("D3.MOVE.DOLLY.push_in", "video")).toBe(true);
    expect(isElementApplicableToModality("SND.AMB.SNOW_CHIME", "video")).toBe(true);
  });

  it("propagates single/replace card labels, Midjourney modality soft notice + image-applicable filter, and excludes deprecated SND.SYNTAX.*", () => {
    const baseSnd = STARTER_LEXICON_BUNDLE.elements.find((e) => e.dimension === "SND")!;
    const bundleWithDeprecated: LexiconBundleInput = {
      ...STARTER_LEXICON_BUNDLE,
      elements: [
        ...STARTER_LEXICON_BUNDLE.elements.filter(
          (item) => item.id !== "D1.ROLE.HUMAN.AGE.young_adult",
        ),
        {
          ...baseSnd,
          id: "SND.SYNTAX.veo_dialogue",
          name: { zh: "Veo 对白语法", en: "Veo Dialogue Syntax" },
          prompt: { zh: "Veo 对白语法", en: "veo dialogue syntax" },
          lifecycle: "deprecated",
        },
      ],
    };

    render(<Workbench skipAutoFetch initialBundle={bundleWithDeprecated} />);

    // Deprecated SND.SYNTAX.* never appears in active library search/browsing
    expect(document.querySelector('[data-element-id="SND.SYNTAX.veo_dialogue"]')).toBeNull();
    const searchInput = document.querySelector("#zsx-element-search") as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: "SND.SYNTAX" } });
    expect(document.querySelectorAll("[data-element-id]")).toHaveLength(0);
    fireEvent.change(searchInput, { target: { value: "" } });

    // Simplified single-button primary label is "添加"; exclusive D3.SHOT.STD transitions "添加" -> "替换"
    const catToggle = document.querySelector(
      '[data-element-id="D1.ROLE.ANIMAL.cat_orange"] button[aria-pressed]',
    ) as HTMLButtonElement;
    expect(catToggle.textContent).toContain("添加");

    // Switch to D3 tab to test exclusive D3.SHOT.STD and Midjourney video-only modality notice
    fireEvent.click(screen.getByTestId("l0-tab-D3"));

    const closeUpBtn = document.querySelector(
      '[data-element-id="D3.SHOT.STD.close_up"] button[aria-pressed]',
    ) as HTMLButtonElement;
    const mediumBtn = document.querySelector(
      '[data-element-id="D3.SHOT.STD.medium"] button[aria-pressed]',
    ) as HTMLButtonElement;
    expect(closeUpBtn.textContent).toContain("添加");
    expect(mediumBtn.textContent).toContain("添加");

    fireEvent.click(closeUpBtn);
    expect(closeUpBtn.textContent).toContain("已选");
    expect(mediumBtn.textContent).toContain("替换");

    // Inspecting D3.SHOT.STD.medium in AssetDetailDialog shows "替换同类" on footer CTA
    fireEvent.click(
      within(
        document.querySelector('[data-element-id="D3.SHOT.STD.medium"]') as HTMLElement,
      ).getByRole("button", { name: /查看 D3\.SHOT\.STD\.medium 详情/ }),
    );
    expect(screen.getByTestId("detail-toggle-select-btn").textContent).toContain("替换同类");
    fireEvent.click(screen.getByTestId("detail-close-footer-btn"));

    // Switch target model to midjourney -> video-only card shows soft notice without disabling toggle
    fireEvent.mouseDown(screen.getByRole("tab", { name: "6 图片模型" }), {
      button: 0,
      ctrlKey: false,
    });
    const mjBtn = document.querySelector('button[data-model-id="midjourney"]') as HTMLButtonElement;
    fireEvent.click(mjBtn);

    const pushInCard = document.querySelector('[data-element-id="D3.MOVE.DOLLY.push_in"]') as HTMLElement;
    expect(pushInCard).toBeTruthy();
    const pushInNotice = pushInCard.querySelector('[data-modality-notice="true"]');
    expect(pushInNotice?.textContent).toContain("仅视频生效");
    const pushInToggle = pushInCard.querySelector("button[aria-pressed]") as HTMLButtonElement;
    expect(pushInToggle.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(pushInToggle);
    expect(pushInToggle.getAttribute("aria-pressed")).toBe("true");

    // Open Filter Popover and toggle filter-image-applicable-btn ON -> hides D3.MOVE.DOLLY.push_in
    fireEvent.click(screen.getByTestId("facet-filter-btn"));
    const imageFilterBtn = screen.getByTestId("filter-image-applicable-btn");
    fireEvent.click(imageFilterBtn);
    expect(imageFilterBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("active-chip-image-applicable")).toBeTruthy();
    expect(document.querySelector('[data-element-id="D3.MOVE.DOLLY.push_in"]')).toBeNull();
    expect(document.querySelector('[data-element-id="D3.SHOT.STD.close_up"]')).toBeTruthy();

    fireEvent.click(imageFilterBtn);
    expect(imageFilterBtn.getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector('[data-element-id="D3.MOVE.DOLLY.push_in"]')).toBeTruthy();
  });

  it("renders /settings view: toggles Developer Mode semantic IDs, language/theme, and bundle check-update card", () => {
    render(<Workbench skipAutoFetch />);

    // Semantic ID is hidden by default on library ElementCard
    const catCardBefore = document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]');
    expect(catCardBefore).toBeTruthy();
    expect(within(catCardBefore as HTMLElement).queryByText("D1.ROLE.ANIMAL.cat_orange")).toBeNull();

    // Navigate to /settings via left rail
    fireEvent.click(screen.getByTestId("view-tab-settings"));
    expect(window.location.pathname).toBe("/settings");
    expect(screen.getByTestId("settings-view")).toBeTruthy();

    // Toggle Developer Mode on -> persists to localStorage
    fireEvent.click(screen.getByTestId("settings-dev-mode-switch"));
    const savedSettings = JSON.parse(
      window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY) ?? "{}",
    ) as { showSemanticIds?: boolean };
    expect(savedSettings.showSemanticIds).toBe(true);

    // Switch theme and language inside /settings
    const metaScheme = document.querySelector('meta[name="color-scheme"]');
    const beforeScheme = metaScheme?.getAttribute("content");
    fireEvent.click(screen.getByRole("button", { name: /切换至|Switch to/ }));
    expect(metaScheme?.getAttribute("content")).not.toBe(beforeScheme);

    fireEvent.click(screen.getByTestId("settings-lang-en"));
    expect(document.documentElement.lang).toBe("en-US");

    // Bundle metadata & check-update card
    const bundleCard = screen.getByTestId("settings-bundle-card");
    expect(bundleCard.textContent).toContain("v0.1.0");
    fireEvent.click(screen.getByTestId("settings-check-update-btn"));
    expect(screen.getByTestId("settings-update-status").textContent).toContain("v0.1.0");

    // Switch language back to zh-CN and return to library -> semantic ID is now visible on card
    fireEvent.click(screen.getByTestId("settings-lang-zh"));
    fireEvent.click(screen.getByTestId("view-tab-library"));
    const catCardAfter = document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]');
    expect(within(catCardAfter as HTMLElement).getByText("D1.ROLE.ANIMAL.cat_orange")).toBeTruthy();
  });

  it.each(["copy-prompt-btn", "dock-copy-prompt-btn", "detail-copy-compiled-btn"])(
    "%s offers the attempted text on rejection or missing clipboard and reports only confirmed writes",
    async (id) => {
      const writeText = vi.fn().mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"))
        .mockResolvedValueOnce(undefined);
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
      render(<Workbench skipAutoFetch initialSelectedElementIds={["D1.ROLE.ANIMAL.cat_orange"]} />);
      if (id.startsWith("dock")) fireEvent.click(screen.getByTestId("toggle-right-inspector-btn"));
      if (id.startsWith("detail")) {
        fireEvent.click(document.querySelector('[data-inspect-element-id="D1.ROLE.ANIMAL.cat_orange"]')!);
      }
      const button = await screen.findByTestId(id);
      button.focus();
      fireEvent.click(button);
      const fallback = await screen.findByRole("textbox", { name: /未能复制/ }) as HTMLTextAreaElement;
      expect(fallback.readOnly).toBe(true);
      expect(fallback.value).toBe(writeText.mock.calls[0]![0]);
      expect(fallback.value.length).toBeGreaterThan(0);
      expect(screen.queryByText(/^已复制/)).toBeNull();
      expect(document.activeElement).toBe(button);
      fireEvent.click(button);
      await waitFor(() => expect(screen.queryAllByText(/^已复制/).length).toBeGreaterThan(0));
      expect(fallback.isConnected).toBe(false);
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
      fireEvent.click(button);
      expect(await screen.findByRole("textbox", { name: /未能复制/ })).toBeTruthy();
      expect(screen.queryByText(/^已复制/)).toBeNull();
      expect(writeText).toHaveBeenCalledTimes(2);
    },
  );

  it("keeps detail-copy-compiled-btn legible when disabled via local semantic-token overrides", () => {
    render(<Workbench skipAutoFetch initialSelectedElementIds={["SND.AMB.SNOW_CHIME"]} />);
    const inspectBtn = document.querySelector<HTMLButtonElement>(
      '[data-inspect-element-id="SND.AMB.SNOW_CHIME"]',
    );
    expect(inspectBtn).toBeTruthy();
    if (!inspectBtn) throw new Error("inspect button not found");
    fireEvent.click(inspectBtn);
    const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
    expect(dialog).toBeTruthy();
    if (!dialog) throw new Error("detail dialog not found");
    fireEvent.click(within(dialog).getByRole("button", { name: /Midjourney v7/ }));

    const detailCopy = screen.getByTestId<HTMLButtonElement>("detail-copy-compiled-btn");
    expect(detailCopy.disabled).toBe(true);
    expect(detailCopy.className).toContain("disabled:opacity-100");
    expect(detailCopy.className).toContain("disabled:text-[var(--zsx-text-secondary)]");
    expect(detailCopy.className).toContain("disabled:bg-[var(--zsx-bg-muted)]");
    expect(detailCopy.className).toContain("disabled:border-[var(--zsx-border-subtle)]");
    expect(detailCopy.className.split(/\s+/)).not.toContain("disabled:opacity-45");
    expect(detailCopy.querySelector("svg.lucide-copy")).toBeTruthy();
    expect(detailCopy.textContent).toContain("复制片段");
  });

  it("discards clipboard completions after a newer attempt or a changed compilation", async () => {
    let finish!: () => void;
    const writeText = vi.fn().mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<Workbench skipAutoFetch initialSelectedElementIds={["D1.ROLE.ANIMAL.cat_orange"]} />);
    fireEvent.click(screen.getByTestId("copy-prompt-btn"));
    expect(screen.queryByText(/^已复制/)).toBeNull();
    const first = finish;
    fireEvent.click(screen.getByTestId("copy-params-btn"));
    await act(async () => first());
    expect(screen.queryByText(/^已复制/)).toBeNull();
    fireEvent.change(screen.getByTestId("compiler-freetext-input"), { target: { value: "新镜头" } });
    await act(async () => finish());
    expect(screen.queryByText(/^已复制/)).toBeNull();
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it("supports interactive AssetDetailDialog model comparator, sync button, bilingual copy, pagination, and FORBID guardrails", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<Workbench skipAutoFetch />);

    // Open detail dialog for Orange Cat
    const catCard = document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]');
    expect(catCard).toBeTruthy();
    fireEvent.click(
      within(catCard as HTMLElement).getByRole("button", {
        name: /查看 D1\.ROLE\.ANIMAL\.cat_orange 详情/,
      }),
    );

    const dialog = document.querySelector("dialog[open]") as HTMLDialogElement;
    expect(dialog).toBeTruthy();
    expect(within(dialog).getByText("橘猫（红围巾）")).toBeTruthy();

    // Bilingual Chinese + English prompt blocks with copy buttons
    expect(within(dialog).getByText("一只戴着红色针织围巾的橘猫")).toBeTruthy();
    expect(
      within(dialog).getByText("exactly one orange tabby cat wearing a red knitted scarf"),
    ).toBeTruthy();
    fireEvent.click(screen.getByTestId("detail-copy-zh-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("detail-copy-zh-btn").textContent).toContain("已复制");
    });
    fireEvent.click(screen.getByTestId("detail-copy-en-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("detail-copy-en-btn").textContent).toContain("已复制");
    });

    expect(writeText.mock.calls).toEqual([
      ["一只戴着红色针织围巾的橘猫"],
      ["exactly one orange tabby cat wearing a red knitted scarf"],
    ]);

    // Click Midjourney in 16-model matrix -> preview updates live without changing main compiler targetModel
    const mjMatrixBtn = within(dialog).getByRole("button", { name: /Midjourney v7/ });
    fireEvent.click(mjMatrixBtn);
    expect(screen.getByTestId("detail-model-preview").textContent).toContain(
      "an orange tabby cat wearing a cozy red knitted scarf",
    );
    const mainParamsBefore = JSON.parse(
      screen.getByTestId("compiled-params").textContent ?? "{}",
    ) as { model?: string };
    expect(mainParamsBefore.model).toBe("kling-4.0");

    // Clicking detail-sync-model-btn syncs main compiler targetModel
    fireEvent.click(screen.getByTestId("detail-sync-model-btn"));
    const mainParamsAfter = JSON.parse(
      screen.getByTestId("compiled-params").textContent ?? "{}",
    ) as { model?: string };
    expect(mainParamsAfter.model).toBe("midjourney-v7");

    // Pagination buttons are removed
    expect(screen.queryByTestId("detail-next-btn")).toBeNull();
    expect(screen.queryByTestId("detail-prev-btn")).toBeNull();

    // Close dialog, activate RCP.001 (FORBIDs "orbit"), inspect D3.MOVE.ORBIT.360 -> footer CTA is disabled
    fireEvent.click(screen.getByTestId("detail-close-footer-btn"));
    fireEvent.click(screen.getByTestId("l0-tab-RCP"));
    const rcpToggle = document.querySelector(
      '[data-recipe-id="RCP.001"] button[aria-pressed]',
    ) as HTMLButtonElement;
    fireEvent.click(rcpToggle);

    fireEvent.click(screen.getByTestId("l0-tab-D3"));
    const orbitCard = document.querySelector('[data-element-id="D3.MOVE.ORBIT.360"]');
    expect(orbitCard).toBeTruthy();
    fireEvent.click(
      within(orbitCard as HTMLElement).getByRole("button", {
        name: /查看 D3\.MOVE\.ORBIT\.360 详情/,
      }),
    );

    const toggleSelectBtn = screen.getByTestId("detail-toggle-select-btn") as HTMLButtonElement;
    expect(toggleSelectBtn.disabled).toBe(true);
  });

  it("supports Studio 3-tab palette, Shared Asset node inspector editing synced to shots, and Reference Image inspector", async () => {
    render(<Workbench skipAutoFetch initialView="studio" />);

    // 3-tab palette switching
    expect(screen.getByTestId("studio-palette-project")).toBeTruthy();
    fireEvent.mouseDown(screen.getByTestId("studio-palette-tab-camera"), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByTestId("studio-palette-camera")).toBeTruthy();
    fireEvent.mouseDown(screen.getByTestId("studio-palette-tab-search"), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByTestId("studio-palette-search")).toBeTruthy();
    fireEvent.change(screen.getByTestId("studio-palette-search-input"), {
      target: { value: "橘猫" },
    });
    expect(
      screen.getByTestId("studio-palette-search").querySelector('[data-studio-element-id="D1.ROLE.ANIMAL.cat_orange"]'),
    ).toBeTruthy();

    // Click Shared Asset node char-orange-cat -> edits sync to downstream shot-1 compiled prompt
    fireEvent.click(screen.getByTestId("asset-node-char-orange-cat"));
    expect(screen.getByTestId("studio-asset-inspector")).toBeTruthy();
    fireEvent.change(screen.getByTestId("studio-asset-el-search"), {
      target: { value: "D1.ACT.LOCOMOTION.trot_and_look_back" },
    });
    fireEvent.click(screen.getByTestId("studio-asset-add-el-D1.ACT.LOCOMOTION.trot_and_look_back"));

    fireEvent.click(screen.getByTestId("shot-node-shot-1"));
    await waitFor(() => {
      expect(screen.getByTestId("compiled-prompt").textContent ?? "").toContain("小跑");
    });

    // Upload real Reference Image -> select created ref-img asset node -> opens Reference Image inspector
    fireEvent.click(screen.getByTestId("studio-quick-link-ref-btn"));
    const pngBytes = Uint8Array.from(
      atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="),
      (c) => c.charCodeAt(0),
    );
    fireEvent.change(screen.getByTestId("studio-frame-upload-input"), {
      target: { files: [new File([pngBytes], "ref-frame.png", { type: "image/png" })] },
    });
    let refAssetNode: HTMLElement | null = null;
    await waitFor(() => {
      refAssetNode = document.querySelector('[data-testid^="asset-node-ref-img-"]') as HTMLElement | null;
      expect(refAssetNode).toBeTruthy();
    });
    fireEvent.click(refAssetNode!);

    expect(screen.getByTestId("studio-image-inspector")).toBeTruthy();
    expect(screen.getByTestId("studio-image-label-input")).toBeTruthy();
    expect(screen.getByTestId("studio-image-uri-input")).toBeTruthy();
  });

  it("promotes selected chips above model switcher in CompilerPanel, supports collapsible right inspector & SelectionDock", () => {
    render(
      <Workbench
        skipAutoFetch
        initialRecipeIds={["RCP.001"]}
        initialSelectedElementIds={[
          "D1.ROLE.ANIMAL.cat_orange",
          "D3.LIGHT.SUN.noon_hard",
          "D3.LIGHT.NIGHT.cool_moonlight",
          "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
          "D3.MOVE.DOLLY.push_in",
        ]}
      />,
    );

    // Selected chips appear BEFORE 16-model switcher in CompilerPanel
    const selectedSection = screen.getByTestId("compiler-selected-section");
    const modelSwitcher = screen.getByTestId("compiler-model-switcher");
    expect(
      Boolean(selectedSection.compareDocumentPosition(modelSwitcher) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // Clicking a selected chip in CompilerPanel opens AssetDetailDialog
    const inspectCatBtn = selectedSection.querySelector(
      'button[data-inspect-element-id="D1.ROLE.ANIMAL.cat_orange"]',
    ) as HTMLButtonElement;
    expect(inspectCatBtn).toBeTruthy();
    fireEvent.click(inspectCatBtn);
    const dialogAfterPanelClick = document.querySelector("dialog[open]") as HTMLDialogElement;
    expect(dialogAfterPanelClick).toBeTruthy();
    expect(within(dialogAfterPanelClick).getByRole("heading", { level: 1 }).textContent).toContain("橘猫");
    fireEvent.click(screen.getByTestId("detail-close-footer-btn"));

    // Collapse desktop right inspector -> SelectionDock renders with 4 preview chips, +N overflow, and blocked state
    const toggleBtn = screen.getByTestId("toggle-right-inspector-btn");
    expect(toggleBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggleBtn);
    expect(toggleBtn.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("compiler-model-switcher")).toBeNull();

    const dock = screen.getByTestId("selection-dock");
    expect(dock).toBeTruthy();
    expect(dock.querySelectorAll("[data-dock-chip-id]")).toHaveLength(4);
    expect(screen.getByTestId("dock-overflow-count").textContent).toBe("+2");

    // Blocked conflict disables dock-copy-prompt-btn and shows blocked badge
    expect(screen.getByTestId("dock-blocked-badge")).toBeTruthy();
    const dockCopyBtn = screen.getByTestId("dock-copy-prompt-btn") as HTMLButtonElement;
    expect(dockCopyBtn.disabled).toBe(true);

    // Clicking a dock chip label opens AssetDetailDialog
    const dockInspectRecipeBtn = dock.querySelector(
      'button[data-dock-inspect-id="RCP.001"]',
    ) as HTMLButtonElement;
    expect(dockInspectRecipeBtn).toBeTruthy();
    fireEvent.click(dockInspectRecipeBtn);
    const dialogAfterDockClick = document.querySelector("dialog[open]") as HTMLDialogElement;
    expect(dialogAfterDockClick).toBeTruthy();
    fireEvent.click(screen.getByTestId("detail-close-footer-btn"));

    // Clicking × on conflicting element removes it, clears blocked state, and updates +N overflow
    const removeMoonBtn = dock.querySelector(
      'button[data-dock-remove-id="D3.LIGHT.NIGHT.cool_moonlight"]',
    ) as HTMLButtonElement;
    expect(removeMoonBtn).toBeTruthy();
    fireEvent.click(removeMoonBtn);
    expect(screen.queryByTestId("dock-blocked-badge")).toBeNull();
    expect(screen.getByTestId("dock-overflow-count").textContent).toBe("+1");

    // RCP.001 still requires an input frame after the lighting conflict is resolved.
    expect(dockCopyBtn.disabled).toBe(true);
    expect(dock.textContent).toContain("first_frame");
    fireEvent.click(dock.querySelector<HTMLButtonElement>('button[data-dock-remove-id="RCP.001"]')!);
    expect(screen.queryByTestId("dock-overflow-count")).toBeNull();
    expect(dockCopyBtn.disabled).toBe(false);

    // Clicking dock-open-compiler-btn restores the right compiler panel
    fireEvent.click(screen.getByTestId("dock-open-compiler-btn"));
    expect(toggleBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByTestId("compiler-model-switcher").length).toBeGreaterThanOrEqual(1);
  });

  it("hides raw warning/blocked codes by default in zh-CN and reveals prefixes when Developer Mode is enabled", () => {
    const { unmount } = render(
      <Workbench
        skipAutoFetch
        initialSelectedElementIds={["D3.ANGLE.VERT.low"]}
      />,
    );

    // Default mode (Developer Mode OFF): pure Chinese warning copy without raw code prefix
    const klingWarnOff = document.querySelector('[data-warning-code="KLING_V4_LEGACY_PARAMS_IGNORED"]');
    expect(klingWarnOff).toBeTruthy();
    expect(klingWarnOff?.textContent).toContain("可灵 4.0");
    expect(klingWarnOff?.textContent).not.toContain("KLING_V4_LEGACY_PARAMS_IGNORED:");
    expect(klingWarnOff?.textContent).not.toContain("Kling 4.0 ignores");

    // Enable Developer Mode in /settings -> warning prefix becomes visible
    fireEvent.click(screen.getByTestId("view-tab-settings"));
    fireEvent.click(screen.getByTestId("settings-dev-mode-switch"));
    fireEvent.click(screen.getByTestId("view-tab-library"));

    const klingWarnOn = document.querySelector('[data-warning-code="KLING_V4_LEGACY_PARAMS_IGNORED"]');
    expect(klingWarnOn).toBeTruthy();
    expect(klingWarnOn?.textContent).toContain("KLING_V4_LEGACY_PARAMS_IGNORED:");

    // Verify blocked rule prefix follows Developer Mode toggle as well
    unmount();
    window.localStorage.clear();
    render(
      <Workbench
        skipAutoFetch
        initialSelectedElementIds={[
          "D3.LIGHT.SUN.noon_hard",
          "D3.LIGHT.NIGHT.cool_moonlight",
        ]}
      />,
    );

    const blockedOff = document.querySelector("[data-blocked-rule]");
    expect(blockedOff).toBeTruthy();
    const ruleId = blockedOff?.getAttribute("data-blocked-rule") ?? "";
    expect(ruleId.length).toBeGreaterThan(0);
    expect(blockedOff?.textContent).not.toContain(`${ruleId}:`);

    fireEvent.click(screen.getByTestId("view-tab-settings"));
    fireEvent.click(screen.getByTestId("settings-dev-mode-switch"));
    fireEvent.click(screen.getByTestId("view-tab-library"));

    const blockedOn = document.querySelector(`[data-blocked-rule="${ruleId}"]`);
    expect(blockedOn).toBeTruthy();
    expect(blockedOn?.textContent).toContain(`${ruleId}:`);
  });

  it("synchronizes model button labels and compiled params via inline compiler-model-version-bar", () => {
    render(
      <Workbench
        skipAutoFetch
        initialSelectedElementIds={["D1.ROLE.ANIMAL.cat_orange"]}
      />,
    );

    expect(screen.queryByTestId("compiler-model-version-select")).toBeNull();

    const seedanceBtn = document.querySelector('button[data-model-id="seedance"]') as HTMLButtonElement;
    expect(seedanceBtn).toBeTruthy();
    expect(seedanceBtn.textContent?.trim()).toBe("即梦 2.5");
    fireEvent.click(seedanceBtn);

    const versionBar = screen.getByTestId("compiler-model-version-bar");
    expect(versionBar).toBeTruthy();

    const v20Btn = within(versionBar).getByTestId("compiler-version-opt-2.0");
    fireEvent.click(v20Btn);

    expect(seedanceBtn.textContent?.trim()).toBe("即梦 2.0");
    expect(v20Btn.getAttribute("aria-pressed")).toBe("true");
    const parsedParams = JSON.parse(screen.getByTestId("compiled-params").textContent ?? "{}") as {
      model?: string;
    };
    expect(parsedParams.model).toBe("seedance-2.0");
  });

  it("renders recipe native_templates.fallback_prompt in compiled-prompt with {subject} substituted and in AssetDetailDialog bilingual preview", () => {
    const venomRecipe: Recipe = {
      id: "RCP.027",
      layer: "recipe",
      dimension: "RCP",
      field: "R.04",
      path: ["配方层", "04 变身变装", "毒液变身"],
      name: { zh: "毒液变身", en: "Venom Transformation" },
      prompt_injection_allowed: false,
      tier: "extended",
      lifecycle: "active",
      version: "0.1.0",
      elements: { framing: ["D3.SHOT.STD.close_up"] },
      native_templates: {
        kling: {
          mode: "native_template+prompt",
          template_name: "黑蜘蛛 / venomous_spider",
          params: { duration: 5, aspect_ratio: "9:16" },
          fallback_prompt: {
            zh: "{subject}身上突然涌出黑色油亮的黏液，迅速包裹全身变成毒液式的共生体怪物",
            en: "Glossy black ooze erupts from {subject} and rapidly engulfs the body, transforming it into a Venom-like symbiote monster",
          },
        },
        default: {
          mode: "prompt",
          fallback_prompt: {
            zh: "{subject}身上突然涌出黑色油亮的黏液，迅速包裹全身变成毒液式的共生体怪物",
            en: "Glossy black ooze erupts from {subject} and rapidly engulfs the body, transforming it into a Venom-like symbiote monster",
          },
        },
      },
    };

    const customBundle: LexiconBundleInput = {
      ...STARTER_LEXICON_BUNDLE,
      recipes: [...STARTER_LEXICON_BUNDLE.recipes, venomRecipe],
    };

    render(
      <Workbench
        skipAutoFetch
        initialBundle={customBundle}
        initialSelectedElementIds={["D1.ROLE.ANIMAL.cat_orange"]}
      />,
    );

    // Switch to RCP tab and select RCP.027
    fireEvent.click(screen.getByTestId("l0-tab-RCP"));
    const rcpCard = document.querySelector('[data-recipe-id="RCP.027"]') as HTMLElement;
    expect(rcpCard).toBeTruthy();
    fireEvent.click(rcpCard.querySelector("button[aria-pressed]") as HTMLButtonElement);

    // Compiled prompt renders the actual recipe prompt with {subject} substituted cleanly
    const compiled = screen.getByTestId("compiled-prompt").textContent ?? "";
    expect(compiled).toContain("一只戴着红色针织围巾的橘猫，毛发蓬松清晰身上突然涌出黑色油亮的黏液");
    expect(compiled).not.toContain("{subject}");
    expect(compiled).not.toContain("9:16");

    // Inspect RCP.027 in AssetDetailDialog -> bilingual standard prompt + live 16-model comparator render clean fallback_prompt
    fireEvent.click(
      within(rcpCard).getByRole("button", { name: /查看 RCP\.027 详情/ }),
    );
    expect(screen.getByTestId("detail-prompt-zh-text").textContent).toBe(
      "{subject}身上突然涌出黑色油亮的黏液，迅速包裹全身变成毒液式的共生体怪物",
    );
    expect(screen.getByTestId("detail-prompt-en-text").textContent).toBe(
      "Glossy black ooze erupts from {subject} and rapidly engulfs the body, transforming it into a Venom-like symbiote monster",
    );
    const previewBox = screen.getByTestId("detail-model-preview");
    expect(previewBox.textContent).toContain("画面中的主体身上突然涌出黑色油亮的黏液");
    expect(previewBox.textContent).not.toContain("{subject}");
  });

  it("supports dual select/insert buttons on D1.ROLE, multi-subject 4-character compilation, active-subject-bar, and freeText", () => {
    const customElements: LexiconBundleInput["elements"] = [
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
        id: "D1.ROLE.HUMAN.GENDER.woman",
        layer: "element",
        dimension: "D1",
        field: "1.1_role",
        path: ["人物", "角色", "人类", "性别"],
        name: { zh: "女性", en: "Woman" },
        prompt: { zh: "一个女人", en: "a woman" },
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
        name: { zh: "青年(18-25岁)", en: "Young Adult (18-25)" },
        prompt: { zh: "一位二十出头的年轻人", en: "a young adult in their early twenties" },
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
        name: { zh: "壮年(30-40岁)", en: "Adult (30-40s)" },
        prompt: { zh: "一位三十多岁的成年人", en: "an adult in their thirties" },
        prompt_injection_allowed: true,
        tier: "extended",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D1.ROLE.HUMAN.AGE.toddler_1_3",
        layer: "element",
        dimension: "D1",
        field: "1.1_role",
        path: ["人物", "角色", "人类", "年龄段"],
        name: { zh: "幼儿/学步儿(1-3岁)", en: "Toddler (1-3y)" },
        prompt: { zh: "一个蹒跚学步的幼儿", en: "a toddling toddler" },
        prompt_injection_allowed: true,
        tier: "core",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D1.ROLE.ANIMAL.cat_orange",
        layer: "element",
        dimension: "D1",
        field: "1.1_role",
        path: ["人物", "角色", "动物", "猫"],
        name: { zh: "橘猫", en: "Orange tabby cat" },
        prompt: { zh: "一只橘猫", en: "an orange tabby cat" },
        prompt_injection_allowed: true,
        tier: "core",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D1.LOOK.ETHNIC_CN.hanfu",
        layer: "element",
        dimension: "D1",
        field: "1.2_look",
        path: ["人物", "服化道", "中华传统", "汉服"],
        name: { zh: "汉服", en: "Hanfu" },
        prompt: { zh: "穿着汉服", en: "wearing a traditional hanfu" },
        prompt_injection_allowed: true,
        tier: "extended",
        lifecycle: "active",
        version: "0.1.0",
      },
    ];
    const customIds = new Set(customElements.map((item) => item.id));
    const customBundle: LexiconBundleInput = {
      ...STARTER_LEXICON_BUNDLE,
      elements: [
        ...customElements,
        ...STARTER_LEXICON_BUNDLE.elements.filter((item) => !customIds.has(item.id)),
      ],
    };

    render(<Workbench skipAutoFetch initialBundle={customBundle} />);

    // Simplified 3-layer cards hide engineering badges by default and expose single-button merge + explicit new character
    const manCard = document.querySelector(
      '[data-element-id="D1.ROLE.HUMAN.GENDER.man"]',
    ) as HTMLElement;
    expect(manCard.querySelector('[data-category-label="true"]')?.textContent).toBeTruthy();
    expect(manCard.querySelector('[data-role-badge]')).toBeNull();
    expect(manCard.querySelector('[data-tier-badge]')).toBeNull();
    expect(manCard.querySelector('[data-attach-hint]')).toBeNull();

    // Before any subject exists: no "另建新角色" overflow button; primary button is "添加"
    expect(screen.queryByTestId("new-subject-action-D1.ROLE.HUMAN.AGE.adult_30s")).toBeNull();

    const manSelectBtn = document.querySelector(
      '[data-element-id="D1.ROLE.HUMAN.GENDER.man"] button[aria-pressed]',
    ) as HTMLButtonElement;
    expect(manSelectBtn.textContent).toContain("添加");

    // 1. Select 男性 as Subject #1 (single subject does not clutter grid with active-subject-bar)
    fireEvent.click(manSelectBtn);
    expect(screen.queryByTestId("active-subject-bar")).toBeNull();
    expect(screen.getByTestId("selected-assets-tree")).toBeTruthy();
    expect(screen.getByTestId("subject-group-subject-1")).toBeTruthy();

    // 2. Clicking 青年 then 壮年 single-button merges into Subject #1 and replaces exclusive age trait cleanly
    fireEvent.click(
      document.querySelector(
        '[data-element-id="D1.ROLE.HUMAN.AGE.young_adult"] button[aria-pressed]',
      ) as HTMLButtonElement,
    );
    let prompt = screen.getByTestId("compiled-prompt").textContent ?? "";
    expect(prompt).toContain("一位二十出头的男人");

    const adultBtn = document.querySelector(
      '[data-element-id="D1.ROLE.HUMAN.AGE.adult_30s"] button[aria-pressed]',
    ) as HTMLButtonElement;
    expect(adultBtn.textContent).toContain("替换");
    fireEvent.click(adultBtn);
    prompt = screen.getByTestId("compiled-prompt").textContent ?? "";
    expect(prompt).toContain("一位三十多岁的男人");
    expect(prompt).not.toContain("二十出头");

    // 3. Click "添加新角色（同框）" in compiler -> select 女性 as Subject #2, then add 汉服 onto Subject #2
    fireEvent.click(screen.getByTestId("add-new-subject-btn"));
    expect(screen.getByTestId("pending-new-subject-banner")).toBeTruthy();
    fireEvent.click(
      document.querySelector(
        '[data-element-id="D1.ROLE.HUMAN.GENDER.woman"] button[aria-pressed]',
      ) as HTMLButtonElement,
    );
    expect(screen.getByTestId("subject-group-subject-2")).toBeTruthy();
    // With >= 2 subjects, active-subject-bar appears for quick switching
    expect(screen.getByTestId("active-subject-bar")).toBeTruthy();

    const hanfuBtn = document.querySelector(
      '[data-element-id="D1.LOOK.ETHNIC_CN.hanfu"] button[aria-pressed]',
    ) as HTMLButtonElement;
    expect(hanfuBtn.textContent).toContain("添加");
    fireEvent.click(hanfuBtn);

    // 4. Use overflow "另建新角色" on 幼儿/学步儿 and 橘猫 -> creates Subject #3 and Subject #4 (4 independent characters)
    fireEvent.click(screen.getByTestId("new-subject-action-D1.ROLE.HUMAN.AGE.toddler_1_3"));
    fireEvent.click(screen.getByTestId("new-subject-action-D1.ROLE.ANIMAL.cat_orange"));
    expect(screen.getByTestId("subject-group-subject-3")).toBeTruthy();
    expect(screen.getByTestId("subject-group-subject-4")).toBeTruthy();

    prompt = screen.getByTestId("compiled-prompt").textContent ?? "";
    expect(prompt).toContain("主体1：一位三十多岁的男人");
    expect(prompt).toContain("主体2：一个女人，穿着汉服");
    expect(prompt).toContain("主体3：一个蹒跚学步的幼儿");
    expect(prompt).toContain("主体4：一只橘猫");
    expect(prompt).not.toMatch(/一位.*一位/);

    // 5. Enter freeText story supplement -> compiled live with zero D4 leakage
    const freeInput = screen.getByTestId("compiler-freetext-input") as HTMLTextAreaElement;
    fireEvent.change(freeInput, { target: { value: "手持一盏熄灭的纸灯笼" } });
    prompt = screen.getByTestId("compiled-prompt").textContent ?? "";
    expect(prompt).toContain("手持一盏熄灭的纸灯笼");
    expect(prompt).not.toContain("16:9");
  });

  it("parses split SSE streams, routes Mode 3 proxy vs direct BYOK, and audits/strips D4 leaks", async () => {
    // 1. Split-chunk SSE parsing
    const c1 = parseOpenAiSseLines('data: {"choices":[{"delta":{"content":"银白雪夜"}}]}\ndata: {"chi');
    expect(c1.deltas).toEqual(["银白雪夜"]);
    expect(c1.done).toBe(false);

    const c2 = parseOpenAiSseLines('oces":[{"delta":{"content":"，古镇巷口"}}]}\ndata: [DONE]\n', c1.remainingCarry);
    // Test malformed partial recovery + valid next chunk
    const valid = parseOpenAiSseLines(
      'data: {"choices":[{"delta":{"content":"，"}}]}\ndata: {"choices":[{"delta":{"content":"橘猫回眸"}}]}\ndata: [DONE]\n',
      "",
    );
    expect(valid.deltas).toEqual(["，", "橘猫回眸"]);
    expect(valid.done).toBe(true);
    expect(c2.done).toBe(true);
    const mixed = parseOpenAiSseLines(
      [
        'data: null',
        'data: {"choices":[null]}',
        'data: {"choices":[{"delta":{"content":42}}]}',
        'data: {"delta":"雨"}',
        'data: {"choices":[{"message":{"content":"夜"}}]}',
        'data: [DONE]',
        '',
      ].join("\n"),
    );
    expect(mixed.deltas).toEqual(["雨", "夜"]);
    expect(mixed.done).toBe(true);

    // 2. D4 post-audit & cleanup
    const dirty = "橘猫在雪夜古镇回眸，16:9，1080p，--ar 16:9，24fps，5s";
    const audit = auditRefinedPrompt(dirty, 500, "zh-CN");
    expect(audit.clean).toBe(false);
    expect(audit.issues.some((i) => i.code === "D4_SPEC_LEAK")).toBe(true);
    const cleaned = stripLeakedD4Tokens(dirty);
    expect(cleaned).not.toContain("16:9");
    expect(cleaned).not.toContain("1080p");
    expect(cleaned).not.toContain("--ar");
    expect(cleaned).not.toContain("24fps");
    expect(auditRefinedPrompt(cleaned, 500, "zh-CN").clean).toBe(true);

    // 3. Build director messages with D4 isolation rules
    const msgs = buildDirectorRefineMessages({
      baselinePrompt: "一只橘猫走在雪夜古镇",
      targetModel: "kling",
      targetModelLabel: "可灵 4.0",
      language: "zh",
      maxLengthChars: 11000,
      subjectSummary: "Subject #1: 橘猫",
      presets: ["cinematic"],
      userNote: "强调红灯笼暖光",
    });
    expect(msgs.systemPrompt).toContain("严禁出现任何 D4 规格参数");
    expect(msgs.userPrompt).toContain("强调红灯笼暖光");

    // 4. Stream via Mode 3 proxy & direct BYOK
    const makeSseStream = (chunks: string[]) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          for (const ch of chunks) {
            controller.enqueue(encoder.encode(ch));
          }
          controller.close();
        },
      });

    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          makeSseStream([
            'data: {"choices":[{"delta":{"content":"[Sequence of Events]\\n"}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"雪夜古镇，橘猫回眸"}}]}\n\n',
            "data: [DONE]\n\n",
          ]),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          makeSseStream([
            'data: {"choices":[{"delta":{"content":"Direct stream OK"}}]}\n\n',
            "data: [DONE]\n\n",
          ]),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const seenProxy: string[] = [];
      const proxyOut = await streamPromptRefine(
        {
          baselinePrompt: "一只橘猫",
          targetModel: "kling",
          targetModelLabel: "可灵 4.0",
          language: "zh",
          maxLengthChars: 11000,
          subjectSummary: "Subject #1: 橘猫",
          presets: ["cinematic"],
        },
        { ...DEFAULT_AI_REFINE_SETTINGS, mode: "proxy", apiKey: "sk-proxy-test" },
        { onDelta: (d) => seenProxy.push(d) },
      );
      expect(proxyOut).toContain("雪夜古镇，橘猫回眸");
      expect(seenProxy).toHaveLength(2);
      expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/ai/refine");

      const directOut = await streamPromptRefine(
        {
          baselinePrompt: "an orange cat",
          targetModel: "veo",
          targetModelLabel: "Veo 3.1",
          language: "en",
          maxLengthChars: 4000,
          subjectSummary: "Subject #1: cat",
          presets: ["concise"],
        },
        {
          ...DEFAULT_AI_REFINE_SETTINGS,
          mode: "direct",
          directBaseUrl: "https://api.example.com/v1/",
          apiKey: "sk-direct-test",
        },
        { onDelta: () => {} },
      );
      expect(directOut).toBe("Direct stream OK");
      expect(fetchMock.mock.calls[1]?.[0]).toBe("https://api.example.com/v1/chat/completions");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("supports /settings dual-mode AI config and AiRefineDrawer SSE streaming, D4 strip, explicit confirmation and restore", async () => {
    const encoder = new TextEncoder();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                'data: {"choices":[{"delta":{"content":"一只戴红围巾的橘猫在灯笼暖光下缓步回眸，16:9"}}]}\n\n',
              ),
            );
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      render(
        <Workbench
          skipAutoFetch
          initialSelectedElementIds={["D1.ROLE.ANIMAL.cat_orange"]}
        />,
      );

      // 1. Open /settings, configure AI Refine mode & key, validate config
      fireEvent.click(screen.getByTestId("view-tab-settings"));
      expect(screen.getByTestId("settings-ai-card")).toBeTruthy();
      fireEvent.click(screen.getByTestId("settings-ai-mode-direct"));
      fireEvent.change(screen.getByTestId("settings-ai-apikey-input"), {
        target: { value: "sk-test-123" },
      });
      fireEvent.click(screen.getByTestId("settings-ai-mode-proxy"));
      fireEvent.click(screen.getByTestId("settings-ai-validate-btn"));
      expect(screen.getByTestId("settings-ai-status").textContent).toContain("有效");

      // 2. Return to Library and launch AiRefineDrawer
      fireEvent.click(screen.getByTestId("view-tab-library"));
      const refineBtn = screen.getByTestId("compiler-ai-refine-btn");
      fireEvent.click(refineBtn);
      expect(screen.getByTestId("ai-refine-drawer-body")).toBeTruthy();

      // 3. Stream SSE tokens, detect 16:9 D4 leak, strip it cleanly, and adopt
      fireEvent.click(screen.getByTestId("ai-refine-start-btn"));
      await waitFor(() => {
        expect(screen.getByTestId("ai-refine-stream-output").textContent).toContain(
          "一只戴红围巾的橘猫在灯笼暖光下缓步回眸",
        );
      });
      expect(screen.getByTestId("ai-refine-strip-d4-btn")).toBeTruthy();
      fireEvent.click(screen.getByTestId("ai-refine-strip-d4-btn"));
      expect(screen.getByTestId("ai-refine-stream-output").textContent).not.toContain("16:9");

      expect((screen.getByTestId("ai-refine-adopt-btn") as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByTestId("ai-refine-confirm-final"));
      fireEvent.click(screen.getByTestId("ai-refine-adopt-btn"));
      await waitFor(() => expect(screen.getByTestId("compiler-ai-adopted-badge")).toBeTruthy());
      expect(screen.getByTestId("compiled-prompt").textContent).toContain(
        "一只戴红围巾的橘猫在灯笼暖光下缓步回眸",
      );

      fireEvent.click(screen.getByTestId("compiler-ai-restore-btn"));
      await waitFor(() => expect(screen.queryByTestId("compiler-ai-adopted-badge")).toBeNull());
      expect(screen.getByTestId("compiled-prompt").textContent).not.toContain("缓步回眸");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("isolates audio into global-audio-group, ensemble D1.ACT.INTERACT into global-interaction-group, D2.SCENE mutex, and D3.MAT attachments", () => {
    const p02Elements: LexiconBundleInput["elements"] = [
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
        id: "D1.ROLE.HUMAN.GENDER.woman",
        layer: "element",
        dimension: "D1",
        field: "1.1_role",
        path: ["人物", "角色", "人类", "性别"],
        name: { zh: "女性", en: "Woman" },
        prompt: { zh: "一个女人", en: "a woman" },
        prompt_injection_allowed: true,
        tier: "core",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D1.ACT.INTERACT.DUO.AFFECTION.hug",
        layer: "element",
        dimension: "D1",
        field: "1.3_action",
        path: ["人物", "动作", "互动", "亲密"],
        name: { zh: "拥抱", en: "Hug" },
        prompt: { zh: "两人张开双臂紧紧拥抱", en: "two people hugging tightly" },
        prompt_injection_allowed: true,
        tier: "extended",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D2.SCENE.CN.old_town",
        layer: "element",
        dimension: "D2",
        field: "2.1_scene",
        path: ["世界", "场景", "中国", "古镇"],
        name: { zh: "古镇", en: "Old Town" },
        prompt: { zh: "江南水乡古镇", en: "ancient water town" },
        prompt_injection_allowed: true,
        tier: "extended",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D2.SCENE.FUTURE.cyberpunk",
        layer: "element",
        dimension: "D2",
        field: "2.1_scene",
        path: ["世界", "场景", "科幻", "赛博都市"],
        name: { zh: "赛博都市", en: "Cyberpunk City" },
        prompt: { zh: "霓虹赛博朋克都市", en: "neon cyberpunk city" },
        prompt_injection_allowed: true,
        tier: "extended",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "D3.MAT.METAL.chrome",
        layer: "element",
        dimension: "D3",
        field: "3.6_texture",
        path: ["美学", "质感", "金属", "镜面铬"],
        name: { zh: "镜面铬", en: "Chrome Metal" },
        prompt: { zh: "镜面铬金属", en: "mirror chrome metal" },
        prompt_injection_allowed: true,
        tier: "extended",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "SND.MIX.no_bgm",
        layer: "element",
        dimension: "SND",
        field: "A.1_bgm",
        path: ["声音", "混音", "无配乐"],
        name: { zh: "无背景音乐", en: "No BGM" },
        prompt: { zh: "无背景音乐", en: "no background music" },
        prompt_injection_allowed: true,
        tier: "extended",
        lifecycle: "active",
        version: "0.1.0",
      },
      {
        id: "SND.AMB.SNOW_CHIME",
        layer: "element",
        dimension: "SND",
        field: "A.2_sfx",
        path: ["声音", "环境音", "雪风"],
        name: { zh: "落雪风铃", en: "Snow & Wind Chimes" },
        prompt: { zh: "雪落风铃声", en: "soft wind chimes in snow" },
        prompt_injection_allowed: true,
        tier: "extended",
        lifecycle: "active",
        version: "0.1.0",
      },
    ];
    const p02Ids = new Set(p02Elements.map((item) => item.id));
    const p02Bundle: LexiconBundleInput = {
      ...STARTER_LEXICON_BUNDLE,
      elements: [
        ...p02Elements,
        ...STARTER_LEXICON_BUNDLE.elements.filter((item) => !p02Ids.has(item.id)),
      ],
    };

    render(<Workbench skipAutoFetch initialBundle={p02Bundle} />);

    // D3.MAT is classified as attachment under D3 tab with unified "添加" label
    fireEvent.click(screen.getByTestId("l0-tab-D3"));
    const chromeCard = document.querySelector('[data-element-id="D3.MAT.METAL.chrome"]') as HTMLElement;
    expect(chromeCard).toBeTruthy();
    expect((chromeCard.querySelector("button[aria-pressed]") as HTMLButtonElement).textContent).toContain("添加");

    // SND.MIX.no_bgm + SND.AMB go into global-audio-group and never light up D3 camera skeleton pill
    fireEvent.click(screen.getByTestId("l0-tab-SND"));
    fireEvent.click(
      document.querySelector('[data-element-id="SND.MIX.no_bgm"] button[aria-pressed]') as HTMLButtonElement,
    );
    fireEvent.click(
      document.querySelector('[data-element-id="SND.AMB.SNOW_CHIME"] button[aria-pressed]') as HTMLButtonElement,
    );
    const audioGroup = screen.getByTestId("global-audio-group");
    expect(audioGroup.textContent).toContain("声音与配乐");
    expect(audioGroup.textContent).toContain("无背景音乐");
    expect(audioGroup.textContent).toContain("落雪风铃");
    const camSkeleton = document.querySelector('[data-skeleton-dim="D3"]') as HTMLElement;
    expect(camSkeleton.getAttribute("data-skeleton-ready")).toBe("false");

    // D2.SCENE mutex: selecting 古镇 switches 赛博都市 button to "替换"
    fireEvent.click(screen.getByTestId("l0-tab-D2"));
    fireEvent.click(
      document.querySelector('[data-element-id="D2.SCENE.CN.old_town"] button[aria-pressed]') as HTMLButtonElement,
    );
    const cyberBtn = document.querySelector(
      '[data-element-id="D2.SCENE.FUTURE.cyberpunk"] button[aria-pressed]',
    ) as HTMLButtonElement;
    expect(cyberBtn.textContent).toContain("替换");
    fireEvent.click(cyberBtn);
    expect(screen.getByTestId("compiled-prompt").textContent).toContain("霓虹赛博朋克都市");
    expect(screen.getByTestId("compiled-prompt").textContent).not.toContain("江南水乡古镇");

    // Ensemble D1.ACT.INTERACT with 2 subjects goes into global-interaction-group and compiles after subjects
    fireEvent.click(screen.getByTestId("l0-tab-D1"));
    fireEvent.click(
      document.querySelector('[data-element-id="D1.ROLE.HUMAN.GENDER.man"] button[aria-pressed]') as HTMLButtonElement,
    );
    fireEvent.click(screen.getByTestId("new-subject-action-D1.ROLE.HUMAN.GENDER.woman"));
    fireEvent.click(
      document.querySelector('[data-element-id="D1.ACT.INTERACT.DUO.AFFECTION.hug"] button[aria-pressed]') as HTMLButtonElement,
    );
    const interactGroup = screen.getByTestId("global-interaction-group");
    expect(interactGroup.textContent).toContain("多主体互动");
    expect(interactGroup.textContent).toContain("拥抱");
    const prompt = screen.getByTestId("compiled-prompt").textContent ?? "";
    expect(prompt).toContain("主体1：一个男人；主体2：一个女人");
    expect(prompt).toContain("两人张开双臂紧紧拥抱");
  });

  it("replaces untouched demo studio nodes when sending from library via send-to-studio-btn, then appends subsequent shots", () => {
    render(<Workbench skipAutoFetch />);

    fireEvent.click(
      document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"] button[aria-pressed]') as HTMLButtonElement,
    );
    fireEvent.click(screen.getByTestId("send-to-studio-btn"));

    expect(screen.getByTestId("studio-view")).toBeTruthy();
    expect(screen.getByTestId("shot-node-shot-1")).toBeTruthy();
    expect(screen.queryByTestId("shot-node-shot-2")).toBeNull();
    expect(screen.queryByTestId("shot-node-shot-3")).toBeNull();
    expect(screen.queryByTestId("character-node-char-orange-cat")).toBeNull();
    expect(screen.queryByTestId("scene-node-scene-jiangnan-alley")).toBeNull();

    // Subsequent send-to-studio appends shot-2 alongside shot-1
    fireEvent.click(screen.getByTestId("view-tab-library"));
    fireEvent.click(screen.getByTestId("send-to-studio-btn"));
    expect(screen.getByTestId("shot-node-shot-1")).toBeTruthy();
    expect(screen.getByTestId("shot-node-shot-2")).toBeTruthy();
  });

  it("disables append-to-studio-btn until a shot & selection exist, and appends D1.ROLE without clobbering existing characters", () => {
    const customElements: LexiconBundleInput["elements"] = [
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
        id: "D1.ROLE.HUMAN.GENDER.woman",
        layer: "element",
        dimension: "D1",
        field: "1.1_role",
        path: ["人物", "角色", "人类", "性别"],
        name: { zh: "女性", en: "Woman" },
        prompt: { zh: "一个女人", en: "a woman" },
        prompt_injection_allowed: true,
        tier: "core",
        lifecycle: "active",
        version: "0.1.0",
      },
    ];
    const customIds = new Set(customElements.map((e) => e.id));
    render(
      <Workbench
        skipAutoFetch
        initialBundle={{
          ...STARTER_LEXICON_BUNDLE,
          elements: [
            ...customElements,
            ...STARTER_LEXICON_BUNDLE.elements.filter((e) => !customIds.has(e.id)),
          ],
        }}
      />,
    );

    const appendBefore = screen.getByTestId("append-to-studio-btn") as HTMLButtonElement;
    expect(appendBefore.disabled).toBe(true);

    // Send 男性 as shot-1
    fireEvent.click(
      document.querySelector('[data-element-id="D1.ROLE.HUMAN.GENDER.man"] button[aria-pressed]') as HTMLButtonElement,
    );
    fireEvent.click(screen.getByTestId("send-to-studio-btn"));
    expect(screen.getByTestId("shot-node-shot-1")).toBeTruthy();

    // Return to library, switch selection to 女性, and append to 镜 1
    fireEvent.click(screen.getByTestId("view-tab-library"));
    fireEvent.click(screen.getAllByRole("button", { name: "清空" })[0]!);
    const appendEmpty = screen.getByTestId("append-to-studio-btn") as HTMLButtonElement;
    expect(appendEmpty.disabled).toBe(true);

    fireEvent.click(
      document.querySelector('[data-element-id="D1.ROLE.HUMAN.GENDER.woman"] button[aria-pressed]') as HTMLButtonElement,
    );
    const appendReady = screen.getByTestId("append-to-studio-btn") as HTMLButtonElement;
    expect(appendReady.disabled).toBe(false);
    expect(appendReady.textContent).toContain("镜 1：编译台导入");

    fireEvent.click(appendReady);
    expect(screen.getByTestId("studio-view")).toBeTruthy();
    expect(screen.queryByTestId("shot-node-shot-2")).toBeNull();
    const shot1Node = screen.getByTestId("shot-node-shot-1");
    expect(shot1Node.textContent).toContain("男性");
    expect(shot1Node.textContent).toContain("女性");
  });

  it("opens ShotFocusDialog on double-clicking a shot card and syncs title, elements, and prompt live", () => {
    render(<Workbench skipAutoFetch initialView="studio" />);

    const shot2 = screen.getByTestId("shot-node-shot-2");
    fireEvent.doubleClick(shot2);

    const dialogBody = screen.getByTestId("shot-focus-dialog-body");
    expect(dialogBody).toBeTruthy();
    expect(screen.getByTestId("shot-focus-group-D1")).toBeTruthy();
    expect(screen.getByTestId("shot-focus-group-D2")).toBeTruthy();
    expect(screen.getByTestId("shot-focus-group-D3")).toBeTruthy();

    const titleInput = screen.getByTestId("shot-focus-title-input") as HTMLInputElement;
    expect(titleInput.value).toBe("镜 2：橘猫特写");
    fireEvent.change(titleInput, { target: { value: "镜 2：橘猫大特写精修" } });
    expect(screen.getByTestId("shot-node-shot-2").textContent).toContain("镜 2：橘猫大特写精修");

    const promptPreview = screen.getByTestId("shot-focus-prompt-preview").textContent ?? "";
    expect(promptPreview.length).toBeGreaterThan(0);

    const dialogEl = dialogBody.closest("dialog") as HTMLDialogElement;
    expect(dialogEl.hasAttribute("open")).toBe(true);

    fireEvent.click(screen.getByTestId("shot-focus-done-btn"));
    expect(dialogEl.hasAttribute("open")).toBe(false);
  });
});

describe("@zsx/web Phase 2: creator taxonomy, custom categories CRUD, project asset packing & 4-step rail", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("maps creator-centric 6 L1 element categories and dedicated narrative recipe group", () => {
    const baseEl = STARTER_LEXICON_BUNDLE.elements[0]!;
    const lookEl: Element = { ...baseEl, id: "D1.LOOK.COSTUME.hanfu", dimension: "D1" };
    const actEl: Element = { ...baseEl, id: "D1.ACT.DAILY.walk", dimension: "D1" };
    const eraEl: Element = { ...baseEl, id: "D2.ERA.DYNASTY.tang", dimension: "D2" };
    const lightEl: Element = { ...baseEl, id: "D3.LIGHT.SUN.golden", dimension: "D3" };
    const editEl: Element = { ...baseEl, id: "D3.EDIT.CUT.match", dimension: "D3" };
    const sndEl: Element = { ...baseEl, id: "SND.MUSIC.guzheng", dimension: "SND" };

    expect(getElementTaxonomy(lookEl).l1.labelZh).toBe("人物与造型");
    expect(getElementTaxonomy(actEl).l1.labelZh).toBe("动作与表演");
    expect(getElementTaxonomy(eraEl).l1.labelZh).toBe("场景与时空");
    expect(getElementTaxonomy(lightEl).l1.labelZh).toBe("美术与光影");
    expect(getElementTaxonomy(editEl).l1.labelZh).toBe("镜头与视听");
    expect(getElementTaxonomy(sndEl).l1.labelZh).toBe("声音与对白");

    const baseRcp = STARTER_LEXICON_BUNDLE.recipes[0]!;
    const narrativeIds = [
      "RCP.establishing_wide",
      "RCP.two_shot_dialogue",
      "RCP.character_reveal_push",
      "RCP.flashback_transition",
    ];
    for (const id of narrativeIds) {
      const group = getRecipeGroupInfo({ ...baseRcp, id });
      expect(group).toEqual({
        key: "narrative",
        labelZh: "剧情叙事",
        labelEn: "Narrative Drama",
      });
    }
  });

  it("supports custom category create, add selected elements, filter, rename, and delete", () => {
    // Unit-level persistence check
    const { next: afterCreate, created } = createCustomCategory([], "武侠常用", [
      "D1.ROLE.ANIMAL.cat_orange",
    ]);
    saveCustomCategories(afterCreate);
    expect(readCustomCategories()).toHaveLength(1);
    const renamed = renameCustomCategory(afterCreate, created.id, "古装角色");
    expect(renamed[0]?.name).toBe("古装角色");
    expect(deleteCustomCategory(renamed, created.id)).toHaveLength(0);

    window.localStorage.clear();
    render(
      <Workbench
        skipAutoFetch
        initialSelectedElementIds={["D1.ROLE.ANIMAL.cat_orange"]}
      />,
    );

    // Create custom category in FilterSidebar
    fireEvent.click(screen.getByTestId("custom-category-create-btn"));
    fireEvent.change(screen.getByTestId("custom-category-new-input"), {
      target: { value: "我的主角池" },
    });
    fireEvent.click(screen.getByTestId("custom-category-confirm-create-btn"));

    const createdItem = screen.getByRole("button", { name: /我的主角池/ });
    const catId = createdItem
      .getAttribute("data-testid")!
      .replace("custom-category-item-", "");

    // Add selected element to the category
    fireEvent.click(screen.getByTestId(`custom-category-add-selected-${catId}`));
    expect(screen.getByTestId(`custom-category-item-${catId}`).textContent).toContain("1");

    // Filter S1 by custom category
    fireEvent.click(screen.getByTestId(`custom-category-item-${catId}`));
    expect(screen.getByTestId("active-chip-custom-category")).toBeTruthy();
    expect(document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]')).toBeTruthy();
    expect(document.querySelector('[data-element-id="D3.MOVE.DOLLY.push_in"]')).toBeNull();

    // Rename custom category
    fireEvent.click(screen.getByTestId(`custom-category-rename-${catId}`));
    fireEvent.change(screen.getByTestId(`custom-category-rename-input-${catId}`), {
      target: { value: "古镇主角组" },
    });
    fireEvent.click(screen.getByTestId(`custom-category-rename-save-${catId}`));
    expect(screen.getByTestId(`custom-category-item-${catId}`).textContent).toContain("古镇主角组");

    // Delete custom category
    fireEvent.click(screen.getByTestId(`custom-category-delete-${catId}`));
    expect(screen.queryByTestId(`custom-category-item-${catId}`)).toBeNull();
    expect(screen.queryByTestId("active-chip-custom-category")).toBeNull();
  });

  it("packs selected active subject via unified SaveProjectPackDialog into project.characters and displays in ProjectAssetsView", async () => {
    render(
      <Workbench
        skipAutoFetch
        initialSelectedElementIds={["D1.ROLE.ANIMAL.cat_orange"]}
      />,
    );

    // Top壓顶 ProjectBibleBar is removed; save trigger now lives in right compiler panel
    expect(screen.queryByTestId("project-bible-bar")).toBeNull();
    fireEvent.click(screen.getByTestId("save-character-pack-btn"));
    expect(screen.getByTestId("save-pack-dialog-body")).toBeTruthy();

    fireEvent.change(screen.getByTestId("pack-name-input"), {
      target: { value: "雪夜灵猫" },
    });
    // Select age stage via Radix Select inside NativeDialog Top Layer
    fireEvent.keyDown(screen.getByTestId("pack-age-stage-select"), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "青少年 (teen)" }));

    // Apply URL via collapsible fallback inside RefImageUploader
    fireEvent.click(screen.getByTestId("pack-ref-url-toggle"));
    fireEvent.change(screen.getByTestId("pack-ref-uri-input"), {
      target: { value: "https://example.com/cat.png" },
    });
    fireEvent.click(screen.getByTestId("pack-ref-uri-apply-btn"));

    fireEvent.click(screen.getByTestId("pack-confirm-btn"));

    await waitFor(() => {
      expect(screen.queryByTestId("save-pack-dialog-body")).toBeNull();
    });

    // Switch to "我的项目资产" tab and verify card appears with image and age stage
    fireEvent.click(screen.getByTestId("l0-tab-PROJECT"));
    const assetsView = screen.getByTestId("project-assets-view");
    expect(assetsView.textContent).toContain("雪夜灵猫");
    // R10: non-human subjects (animals) do not persist human age/body defaults.
    expect(assetsView.textContent).not.toContain("青少年");
    expect(assetsView.textContent).not.toContain("成人 (adult)");

    // Switching to S4 Export reflects the updated character count (default 1 + 1 = 2)
    fireEvent.click(screen.getByTestId("view-tab-export"));
    expect(screen.getByTestId("export-view").textContent).toContain("角色 2");
  });

  it("supports 4-step rail navigation including /export and step-back-btn memory return", () => {
    render(<Workbench skipAutoFetch />);

    // Step numbers on 4-step rail
    expect(screen.getByTestId("view-tab-library").textContent).toContain("1 资产");
    expect(screen.getByTestId("view-tab-studio").textContent).toContain("2 分镜");
    expect(screen.getByTestId("view-tab-stage3d").textContent).toContain("3 3D");
    expect(screen.getByTestId("view-tab-export").textContent).toContain("4 导出");

    // Initially no step-back-btn
    expect(screen.queryByTestId("step-back-btn")).toBeNull();

    // Navigate S1 -> S2 (/studio) and select shot-2
    fireEvent.click(screen.getByTestId("view-tab-studio"));
    expect(window.location.pathname).toBe("/studio");
    expect(screen.getByTestId("step-back-btn")).toBeTruthy();
    fireEvent.click(screen.getByTestId("shot-node-shot-2"));

    // Navigate S2 -> S4 (/export)
    fireEvent.click(screen.getByTestId("view-tab-export"));
    expect(window.location.pathname).toBe("/export");
    expect(screen.getByTestId("export-view")).toBeTruthy();

    // Return via step-back-btn -> S2 (/studio) with selectedShotId preserved on shot-2
    fireEvent.click(screen.getByTestId("step-back-btn"));
    expect(window.location.pathname).toBe("/studio");
    expect(screen.getByTestId("studio-view")).toBeTruthy();
    expect(screen.getByTestId("studio-inspector").textContent).toContain("镜 2：橘猫特写");

    // Return again -> S1 (/) and step-back-btn disappears
    fireEvent.click(screen.getByTestId("step-back-btn"));
    expect(window.location.pathname).toBe("/");
    expect(screen.queryByTestId("step-back-btn")).toBeNull();
  });
});

describe("@zsx/web Phase 3: S2 continuity, canvasBindings persistence, dialogue & retakes", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("preserves shot->shot continuity edges, derives firstFrameShotHint, and triggers I2V_SHOT_BOUNDARY_EXCEEDED", () => {
    const baseProject = createDefaultStudioProject();
    const projectWithWideI2V = {
      ...baseProject,
      shots: [
        {
          ...baseProject.shots[0]!,
          id: "shot-1",
          elements: ["D1.ROLE.ANIMAL.cat_orange", "D3.SHOT.STD.close_up"],
        },
        {
          ...baseProject.shots[1]!,
          id: "shot-2",
          targetModel: "runway" as const,
          elements: ["D1.ROLE.ANIMAL.cat_orange", "D3.SHOT.STD.extreme_long"],
          specs: {
            ...baseProject.shots[1]!.specs,
            input_mode: "i2v" as const,
          },
        },
      ],
    };

    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    // Without a real frame on source shot, continuity never fabricates a zsx://shot-last-frame URI
    const emptyContinuityBindings = resolveShotCompileBindings(
      projectWithWideI2V.shots[1]!,
      [],
      [
        {
          id: "edge:shot-1->shot-2:first_frame",
          source: "shot-1",
          target: "shot-2",
          portType: "first_frame",
          sourceHandle: "source",
          targetHandle: "first_frame",
        },
      ],
      {
        shots: projectWithWideI2V.shots,
        styleBibleIds: ["D3.LIGHT.PRACTICAL.lantern_warm"],
        registry,
      },
    );
    expect(emptyContinuityBindings.firstFrameShotHint).toContain("D3.SHOT.STD.close_up");
    expect(emptyContinuityBindings.mergedElementIds).toContain("D3.LIGHT.PRACTICAL.lantern_warm");
    expect(emptyContinuityBindings.references).toHaveLength(0);

    // Only a source with an active last-frame port exposes the stored control frame.
    const shotsWithRealPrevFrame = [
      {
        ...projectWithWideI2V.shots[0]!,
        specs: { input_mode: "flf2v" as const },
        controlPack: {
          lastFrameUri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          width: 720,
          height: 1280,
          aspectRatio: "9:16",
        },
      },
      projectWithWideI2V.shots[1]!,
    ];
    const bindings = resolveShotCompileBindings(
      shotsWithRealPrevFrame[1]!,
      [],
      [
        {
          id: "edge:shot-1->shot-2:first_frame",
          source: "shot-1",
          target: "shot-2",
          portType: "first_frame",
          sourceHandle: "source",
          targetHandle: "first_frame",
        },
      ],
      {
        shots: shotsWithRealPrevFrame,
        styleBibleIds: ["D3.LIGHT.PRACTICAL.lantern_warm"],
        registry,
      },
    );

    expect(bindings.firstFrameShotHint).toContain("D3.SHOT.STD.close_up");
    expect(bindings.mergedElementIds).toContain("D3.LIGHT.PRACTICAL.lantern_warm");
    expect(bindings.references).toHaveLength(1);
    expect(bindings.references[0]?.role).toBe("first_frame");
    expect(bindings.references[0]?.uri.startsWith("data:image/png;base64,")).toBe(true);
    for (const input_mode of ["t2v", "i2v"] as const) {
      const inactive = { ...shotsWithRealPrevFrame[0]!, specs: { input_mode } };
      const next = shotsWithRealPrevFrame[1]!;
      const result = resolveShotCompileBindings(next, [], [
        { id: "inherit", source: inactive.id, target: next.id, portType: "first_frame" },
      ], { shots: [inactive, next], registry });
      expect(result.references).toHaveLength(0);
      expect(result.firstFrameShotHint).toContain("D3.SHOT.STD.close_up");
    }

    const onProjectChange = vi.fn();
    render(
      <TooltipProvider>
        <StudioView
          project={projectWithWideI2V}
          selectedShotId="shot-2"
          onProjectChange={onProjectChange}
        />
      </TooltipProvider>,
    );

    // Click "Inherit Prev Shot Last Frame" -> creates shot-1 -> shot-2 first_frame edge
    fireEvent.click(screen.getByTestId("studio-inherit-prev-frame-btn"));

    // Shot -> Shot edge must survive and trigger I2V_SHOT_BOUNDARY_EXCEEDED in Studio
    expect(screen.getByTestId("studio-linked-assets").textContent).toContain("镜 1");
    expect(document.querySelector('[data-compiler-blocked="true"]')).toBeTruthy();
    const lastCall = onProjectChange.mock.calls.at(-1)?.[0] as typeof projectWithWideI2V | undefined;
    expect(
      lastCall?.canvasBindings?.edges.some(
        (e) => e.source === "shot-1" && e.target === "shot-2" && e.portType === "first_frame",
      ),
    ).toBe(true);
  });

  it("persists canvasBindings in Project and filters orphaned frame ports when switching flf2v -> t2v", async () => {
    const baseProject = createDefaultStudioProject();
    const flfProject = {
      ...baseProject,
      shots: [
        {
          ...baseProject.shots[0]!,
          specs: {
            ...baseProject.shots[0]!.specs,
            input_mode: "flf2v" as const,
          },
        },
        ...baseProject.shots.slice(1),
      ],
    };

    const flfBindings = resolveShotCompileBindings(
      flfProject.shots[0]!,
      [
        {
          id: "img-first",
          kind: "image",
          label: "首帧图",
          imageUri: "zsx://first.png",
          position: { x: 48, y: 60 },
        },
        {
          id: "img-last",
          kind: "image",
          label: "尾帧图",
          imageUri: "zsx://last.png",
          position: { x: 48, y: 240 },
        },
      ],
      [
        {
          id: "edge:img-first->shot-1:first_frame",
          source: "img-first",
          target: "shot-1",
          portType: "first_frame",
        },
        {
          id: "edge:img-last->shot-1:last_frame",
          source: "img-last",
          target: "shot-1",
          portType: "last_frame",
        },
      ],
    );
    expect(flfBindings.references).toHaveLength(2);
    expect(flfBindings.hasReferenceAssets).toBe(true);

    const t2vShot = {
      ...flfProject.shots[0]!,
      specs: { ...flfProject.shots[0]!.specs, input_mode: "t2v" as const },
    };
    const t2vBindings = resolveShotCompileBindings(
      t2vShot,
      [
        {
          id: "img-first",
          kind: "image",
          label: "首帧图",
          imageUri: "zsx://first.png",
          position: { x: 48, y: 60 },
        },
      ],
      [
        {
          id: "edge:img-first->shot-1:first_frame",
          source: "img-first",
          target: "shot-1",
          portType: "first_frame",
        },
      ],
    );
    expect(t2vBindings.references).toHaveLength(0);
    expect(t2vBindings.hasReferenceAssets).toBe(false);

    const onProjectChange = vi.fn();
    render(
      <TooltipProvider>
        <StudioView project={flfProject} onProjectChange={onProjectChange} />
      </TooltipProvider>,
    );

    // Bind first frame inline via real file picker -> cancel leaves zero placeholder; real PNG persists in ProjectSchema-valid shape
    fireEvent.click(screen.getByTestId("studio-bind-first-frame-btn"));
    expect(onProjectChange).not.toHaveBeenCalled();

    const pngBytes = Uint8Array.from(
      atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="),
      (c) => c.charCodeAt(0),
    );
    fireEvent.change(screen.getByTestId("studio-frame-upload-input"), {
      target: { files: [new File([pngBytes], "first-frame.png", { type: "image/png" })] },
    });

    await waitFor(() => {
      const savedProject = onProjectChange.mock.calls.at(-1)?.[0];
      const boundAsset = savedProject?.canvasBindings?.assets.find((a: { id: string }) =>
        a.id.startsWith("first_frame-"),
      ) as { imageUri?: string } | undefined;
      expect(boundAsset?.imageUri?.startsWith("data:image/png;base64,")).toBe(true);
      expect(() => ProjectSchema.parse(savedProject)).not.toThrow();
    });
  });

  it("supports dialogue editing triggering LIP_SYNC_SHOT_PROTECTED and retake snapshot save/restore", () => {
    const baseProject = createDefaultStudioProject();
    const wideShotProject = {
      ...baseProject,
      shots: [
        {
          ...baseProject.shots[0]!,
          elements: ["D1.ROLE.ANIMAL.cat_orange", "D3.SHOT.STD.extreme_long"],
        },
        ...baseProject.shots.slice(1),
      ],
    };

    function StatefulStudio() {
      const [proj, setProj] = useState(wideShotProject);
      return (
        <TooltipProvider>
          <StudioView project={proj} onProjectChange={setProj} />
        </TooltipProvider>
      );
    }

    render(<StatefulStudio />);

    // Save initial retake snapshot
    fireEvent.click(screen.getByTestId("studio-save-retake-btn"));
    expect(screen.getByTestId("studio-retake-item-0")).toBeTruthy();

    // Add dialogue on extreme_long shot -> triggers LIP_SYNC_SHOT_PROTECTED
    fireEvent.change(screen.getByTestId("studio-dialogue-speaker-input"), {
      target: { value: "橘猫" },
    });
    fireEvent.change(screen.getByTestId("studio-dialogue-text-input"), {
      target: { value: "下雪了" },
    });
    fireEvent.click(screen.getByTestId("studio-dialogue-add-btn"));
    expect(screen.getByTestId("studio-dialogue-item-0").textContent).toContain("下雪了");
    expect(document.querySelector('[data-compiler-blocked="true"]')).toBeTruthy();

    // Remove dialogue to clear lip-sync block, switch to hailuo, then restore retake snapshot -> reverts to kling
    fireEvent.click(screen.getByTestId("studio-dialogue-remove-0"));
    expect(document.querySelector('[data-compiler-blocked="true"]')).toBeNull();

    const hailuoBtn = document.querySelector('button[data-model-id="hailuo"]') as HTMLButtonElement;
    expect(hailuoBtn).toBeTruthy();
    fireEvent.click(hailuoBtn);
    expect(screen.getByTestId("studio-retake-item-0").textContent).toContain("kling");

    fireEvent.click(screen.getByTestId("studio-restore-retake-btn-0"));
    const parsedParams = JSON.parse(screen.getByTestId("compiled-params").textContent ?? "{}") as {
      model?: string;
    };
    expect(parsedParams.model).toBe("kling-4.0");
  });
});

describe("@zsx/web Phase 5: S4 /export director overview, fail-closed gate & archive import/export", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders /export director shot matrix with timeline order, completeness pills, and per-shot copy", async () => {
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const project = createDefaultStudioProject();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(
      <ExportView
        locale="zh-CN"
        project={project}
        registry={registry}
        onBackToStudio={vi.fn()}
        onJumpToShot={vi.fn()}
        onImportProject={vi.fn()}
      />,
    );

    const matrix = screen.getByTestId("export-shot-matrix");
    expect(matrix).toBeTruthy();
    expect(screen.getByTestId("export-gate-status").textContent).toContain("门禁放行");
    expect(screen.queryByTestId("export-fail-closed-banner")).toBeNull();

    const shot1Row = screen.getByTestId("export-shot-row-shot-1");
    const shot2Row = screen.getByTestId("export-shot-row-shot-2");
    expect(shot1Row.textContent).toContain("#1");
    expect(shot1Row.textContent).toContain("0.0s–5.0s");
    expect(shot1Row.textContent).toContain("D1");
    expect(shot2Row.textContent).toContain("#2");
    expect(shot2Row.textContent).toContain("5.0s–11.0s");

    const manifestBtn = screen.getByTestId("export-download-manifest") as HTMLButtonElement;
    const batchPromptsBtn = screen.getByTestId("export-copy-batch-prompts") as HTMLButtonElement;
    expect(manifestBtn.disabled).toBe(false);
    expect(batchPromptsBtn.disabled).toBe(false);

    fireEvent.click(screen.getByTestId("export-shot-copy-prompt-shot-1"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(writeText.mock.calls[0]?.[0]).toContain("橘猫");
    expect(writeText.mock.calls[0]?.[0]).not.toContain("16:9");

    fireEvent.click(batchPromptsBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(2);
    });
    expect(writeText.mock.calls[1]?.[0]).toContain("[#1 shot-1");
    expect(writeText.mock.calls[1]?.[0]).toContain("[#2 shot-2");
  });

  it("enforces fail-closed manifest & batch-prompt lock when a shot is blocked and supports jump-back to studio", () => {
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const baseProject = createDefaultStudioProject();
    const blockedProject = {
      ...baseProject,
      shots: baseProject.shots.map((s, idx) =>
        idx === 1
          ? {
              ...s,
              elements: [...s.elements, "D3.SHOT.STD.extreme_long"],
              dialogue: [{ speaker: "橘猫", text: "下雪了" }],
            }
          : s,
      ),
    };

    const onJumpToShot = vi.fn();
    render(
      <ExportView
        locale="zh-CN"
        project={blockedProject}
        registry={registry}
        onBackToStudio={vi.fn()}
        onJumpToShot={onJumpToShot}
        onImportProject={vi.fn()}
      />,
    );

    expect(screen.getByTestId("export-gate-status").textContent).toContain("门禁锁定");
    const banner = screen.getByTestId("export-fail-closed-banner");
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain("shot-2");

    const manifestBtn = screen.getByTestId("export-download-manifest") as HTMLButtonElement;
    const batchPromptsBtn = screen.getByTestId("export-copy-batch-prompts") as HTMLButtonElement;
    expect(manifestBtn.disabled).toBe(true);
    expect(batchPromptsBtn.disabled).toBe(true);

    // Production downloads are batch-gated, a draft archive remains available.
    for (const kind of ["md", "csv", "fcpxml", "control-pack"]) {
      expect((screen.getByTestId("export-download-" + kind) as HTMLButtonElement).disabled).toBe(true);
    }
    expect((screen.getByTestId("export-download-archive") as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByTestId("export-jump-studio-shot-2"));
    expect(onJumpToShot).toHaveBeenCalledWith("shot-2", "canvas2d");

    fireEvent.click(screen.getByTestId("export-jump-stage3d-shot-2"));
    expect(onJumpToShot).toHaveBeenCalledWith("shot-2", "stage3d");
    const scope = screen.getByTestId("export-clip-select") as HTMLSelectElement;
    fireEvent.change(scope, { target: { value: scope.options[1]!.value } });
    expect(manifestBtn.disabled).toBe(false);
    expect(batchPromptsBtn.disabled).toBe(false);
    expect((screen.getByTestId("export-download-csv") as HTMLButtonElement).disabled).toBe(false);
  });

  it("imports a valid .zsx.json project archive in Workbench /export and restores shots & jump-back", async () => {
    render(<Workbench skipAutoFetch initialView="export" />);
    expect(screen.getByTestId("export-view")).toBeTruthy();

    const importedProject = ProjectSchema.parse({
      ...createDefaultStudioProject(),
      id: "proj-imported-phase5",
      name: { zh: "导入测试短剧", en: "Imported Test Drama" },
      shots: [
        {
          id: "shot-imported-1",
          name: { zh: "导入镜 1", en: "Imported Shot 1" },
          durationSec: 6,
          elements: [
            "D1.ROLE.ANIMAL.cat_orange",
            "D2.ENV.REAL.ancient_town_alley",
            "D3.MOVE.DOLLY.push_in",
          ],
          targetModel: "kling",
          specs: {
            input_mode: "t2v",
            aspect_ratio: "16:9",
            duration_and_fps: { duration_sec: 6 },
            rights_and_compliance: { commercial_license_tier: "commercial" },
          },
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        tracks: [{ index: 0, kind: "video", label: "Video Track" }],
        clips: [{ shotId: "shot-imported-1", startSec: 0, durationSec: 6, trackIndex: 0 }],
      },
    });

    const fileInput = screen.getByTestId("export-import-archive-input") as HTMLInputElement;
    const archiveFile = new File(
      [JSON.stringify(importedProject)],
      "proj-imported-phase5.zsx.json",
      { type: "application/json" },
    );
    Object.defineProperty(archiveFile, "text", {
      value: () => Promise.resolve(JSON.stringify(importedProject)),
    });
    fireEvent.change(fileInput, { target: { files: [archiveFile] } });

    await waitFor(() => {
      expect(screen.getByTestId("export-shot-row-shot-imported-1")).toBeTruthy();
    });
    expect(screen.getByTestId("export-view").textContent).toContain("导入测试短剧");

    // Jump from imported shot row to S2 Studio and confirm studio selects shot-imported-1
    fireEvent.click(screen.getByTestId("export-shot-jump-studio-shot-imported-1"));
    expect(screen.getByTestId("studio-view")).toBeTruthy();
    expect(screen.getByTestId("studio-inspector").textContent).toContain("导入镜 1");
  });

  it("enforces zh-CN / en-US translation key parity across I18N_RESOURCES including studioD3SyncLabel & studioStageMode2D", () => {
    const zhKeys = Object.keys(I18N_RESOURCES["zh-CN"].translation).sort();
    const enKeys = Object.keys(I18N_RESOURCES["en-US"].translation).sort();
    expect(zhKeys).toEqual(enKeys);
    expect(zhKeys).toContain("studioD3SyncLabel");
    expect(zhKeys).toContain("studioStageMode2D");
    expect(zhKeys).toContain("closeLabel");
  });

  it("stores BYOK apiKey in sessionStorage by default and clears localStorage plaintext unless rememberApiKey is opted in", () => {
    saveUserSettings({
      showSemanticIds: false,
      defaultModel: "kling",
      modelVersions: {},
      aiRefine: {
        ...DEFAULT_AI_REFINE_SETTINGS,
        apiKey: "sk-session-only-secret",
        rememberApiKey: false,
      },
    });

    const rawLocal = JSON.parse(window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY) ?? "{}") as {
      aiRefine?: { apiKey?: string };
    };
    expect(rawLocal.aiRefine?.apiKey).toBe("");
    expect(window.sessionStorage.getItem(SESSION_API_KEY_STORAGE_KEY)).toBe("sk-session-only-secret");
    expect(readUserSettings().aiRefine.apiKey).toBe("sk-session-only-secret");
  });

  it("hard-blocks AiRefineDrawer adopt button when streamed text leaks D4 tokens until stripped", async () => {
    const ssePayload =
      'data: {"choices":[{"delta":{"content":"橘猫穿过石巷 --ar 16:9 1080p"}}]}\n\ndata: [DONE]\n\n';
    const encoder = new TextEncoder();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(ssePayload));
            controller.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      ),
    );

    const onAdopt = vi.fn();
    render(
      <AiRefineDrawer
        open
        locale="zh-CN"
        baselinePrompt="一只橘猫走过古镇石巷"
        targetModel="kling"
        targetModelLabel="可灵 Kling 4.0"
        language="zh"
        maxLengthChars={2500}
        subjectSummary="橘猫"
        aiSettings={DEFAULT_AI_REFINE_SETTINGS}
        onClose={vi.fn()}
        onAdopt={onAdopt}
      />,
    );

    fireEvent.click(screen.getByTestId("ai-refine-start-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("ai-refine-strip-d4-btn")).toBeTruthy();
    });

    const adoptBtn = screen.getByTestId("ai-refine-adopt-btn") as HTMLButtonElement;
    expect(adoptBtn.disabled).toBe(true);
    fireEvent.click(adoptBtn);
    expect(onAdopt).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("ai-refine-strip-d4-btn"));
    await waitFor(() => {
      expect((screen.getByTestId("ai-refine-adopt-btn") as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getByTestId("ai-refine-adopt-btn"));
    expect(onAdopt).toHaveBeenCalledTimes(1);
    expect(onAdopt.mock.calls[0]?.[0]).not.toContain("--ar");
    expect(onAdopt.mock.calls[0]?.[0]).not.toContain("1080p");
  });

  it("disables control-pack, fcpxml, copy-params, and copy-json in ExportView when a shot is blocked", () => {
    const errors = vi.spyOn(console, "error");
    const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
    const blockedProject = ProjectSchema.parse({
      ...createDefaultStudioProject(),
      id: "proj-export-blocked-strict",
      shots: [
        {
          id: "shot-blocked-1",
          name: { zh: "阻断镜", en: "Blocked Shot" },
          durationSec: 5,
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          freeText: { zh: "橘猫特写 --ar 9:16 1080p", en: "cat --ar 9:16 1080p" },
          targetModel: "kling",
          specs: {
            input_mode: "t2v",
            aspect_ratio: "9:16",
            duration_and_fps: { duration_sec: 5 },
            rights_and_compliance: { commercial_license_tier: "commercial" },
          },
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "9:16",
        tracks: [{ index: 0, kind: "video", label: "Video Track" }],
        clips: [{ shotId: "shot-blocked-1", startSec: 0, durationSec: 5, trackIndex: 0 }],
      },
    });

    render(
      <ExportView
        project={blockedProject}
        locale="zh-CN"
        registry={registry}
        onBackToStudio={vi.fn()}
        onJumpToShot={vi.fn()}
        onImportProject={vi.fn()}
      />,
    );

    const row = within(screen.getByTestId("export-shot-row-shot-blocked-1"));
    expect(row.getByText(/canonicalOverrides\.freeText\.zh/)).toBeTruthy();
    expect(row.getByText(/canonicalOverrides\.freeText\.en/)).toBeTruthy();
    expect(errors.mock.calls.flat().join(" ")).not.toContain("same key");
    expect((screen.getByTestId("export-download-control-pack") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("export-download-fcpxml") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("export-shot-copy-params-shot-blocked-1") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("export-shot-copy-json-shot-blocked-1") as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends a two-second Wan text snapshot from the library to the studio without snapping", async () => {
    render(<Workbench skipAutoFetch />);
    fireEvent.change(screen.getByTestId("compiler-freetext-input"), { target: { value: "橘猫穿过庭院" } });
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[data-model-id="wan"]')!);
    fireEvent.click(screen.getByTestId("d4-collapsible-trigger"));
    const slider = document.querySelector<HTMLInputElement>("#zsx-d4-duration")!;
    expect([slider.min, slider.max, slider.step]).toEqual(["5", "10", "5"]);
    fireEvent.click(screen.getByTestId("compiler-version-opt-wan2.7-t2v-2026-06-12"));
    expect(slider.min).toBe("2");
    fireEvent.change(slider, { target: { value: "2" } });
    fireEvent.click(screen.getByTestId("send-to-studio-btn"));
    await waitFor(() => expect(screen.getByTestId("studio-shot-duration-badge").textContent).toBe("2s"));
  });

  it("preserves recipe order and rejects incompatible locks across models", async () => {
    render(<Workbench skipAutoFetch initialTargetModel="wan"
      initialRecipeIds={["RCP.009", "RCP.001", "RCP.LIPSYNC.CLOSEUP"]} />);
    const send = screen.getByTestId("send-to-studio-btn") as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(document.querySelector('[data-model-id="kling"]')!);
    const conflict = document.querySelector('[data-compiler-blocked="true"]');
    expect(conflict?.textContent).toContain("RCP.LIPSYNC.CLOSEUP");
    expect(conflict?.textContent).toContain("RCP.009");
    expect(send.disabled).toBe(true);
    fireEvent.click(document.querySelector('[data-model-id="wan"]')!);
    fireEvent.click(screen.getAllByLabelText("移除配方 RCP.LIPSYNC.CLOSEUP")[0]!);
    expect(document.querySelector('[data-compiler-blocked="true"]')).toBeNull();
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    await waitFor(() => expect(screen.getByTestId("studio-d4-mode").getAttribute("data-value")).toBe("i2v"));
    expect(screen.getByTestId("studio-recipe-select").getAttribute("data-value")).toBe("RCP.009");
  });

  it("uses the effective Wan duration for copying and keeps the raw request on model and mode switches", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<Workbench skipAutoFetch initialTargetModel="kling" />);
    fireEvent.change(screen.getByTestId("compiler-freetext-input"), { target: { value: "橘猫穿过庭院" } });
    fireEvent.click(screen.getByTestId("d4-collapsible-trigger"));
    const slider = document.querySelector<HTMLInputElement>("#zsx-d4-duration")!;
    const choose = (model: string) => fireEvent.click(document.querySelector('[data-model-id="' + model + '"]')!);
    const snapshot = () => fireEvent.click(screen.getByTestId("compiler-version-opt-" + WAN_TEXT_VIDEO));
    const params = () => JSON.parse(screen.getByTestId("compiled-params").textContent!);
    fireEvent.change(slider, { target: { value: "7" } });
    const kling = params();
    choose("wan");
    expect(params()).toMatchObject({ model: "wan-3.0", duration: 5 });
    expect(screen.getByTestId("d4-collapsible-trigger").textContent).toContain("5s");
    fireEvent.click(screen.getByTestId("copy-params-btn"));
    expect(JSON.parse(writeText.mock.calls[0]![0])).toEqual(params());
    fireEvent.click(screen.getByTestId("copy-full-btn"));
    expect(JSON.parse(writeText.mock.calls[1]![0]).params).toEqual(params());
    choose("kling");
    expect(params()).toEqual(kling);
    choose("wan");
    snapshot();
    expect(params().duration).toBe(7);
    fireEvent.change(slider, { target: { value: "8" } });
    selectRadixOption(document.getElementById("zsx-d4-mode")!, /I2V/);
    expect(params().duration).toBe(10);
    selectRadixOption(document.getElementById("zsx-d4-mode")!, /T2V/);
    expect(params().duration).toBe(8);
    expect(screen.getByTestId("compiled-prompt").textContent).not.toMatch(/duration|8s|10s|2026-|16:9/);
  });

  it("preserves freeText + subjectGroups across S1->S2 send-to-shot and restores active project on reload", async () => {
    const firstMount = render(
      <Workbench
        skipAutoFetch
        initialSelectedElementIds={["D1.ROLE.ANIMAL.cat_orange", "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"]}
      />,
    );

    const freeTextInput = screen.getByTestId("compiler-freetext-input") as HTMLTextAreaElement;
    fireEvent.change(freeTextInput, { target: { value: "屋檐积雪微光闪烁" } });
    fireEvent.click(screen.getByTestId("send-to-studio-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("studio-view")).toBeTruthy();
    });
    expect(readActiveProjectId()).toBeTruthy();
    expect(window.localStorage.getItem(ACTIVE_PROJECT_ID_STORAGE_KEY)).toBeTruthy();

    const studioPrompt = screen.getByTestId("compiled-prompt").textContent ?? "";
    expect(studioPrompt).toContain("屋檐积雪微光闪烁");

    firstMount.unmount();

    // Simulate page reload onto /studio and confirm persisted project restores shot with freeText
    render(<Workbench skipAutoFetch initialView="studio" />);
    await waitFor(() => {
      expect(screen.getByTestId("compiled-prompt").textContent ?? "").toContain("屋檐积雪微光闪烁");
    });
  });

  it("defers URL.revokeObjectURL during triggerFileDownload so async browser downloads do not abort", () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const createMock = vi.fn(() => "blob:http://localhost:5173/test-export");
    const revokeMock = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: createMock });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: revokeMock });
    vi.useFakeTimers();
    try {
      triggerFileDownload(
        "demo.zsx-manifest.json",
        JSON.stringify({ ok: true }),
        "application/json;charset=utf-8",
      );
      expect(createMock).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      // Must NOT revoke synchronously right after click()
      expect(revokeMock).not.toHaveBeenCalled();

      vi.advanceTimersByTime(BLOB_REVOKE_DELAY_MS - 1);
      expect(revokeMock).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(revokeMock).toHaveBeenCalledTimes(1);
      expect(revokeMock).toHaveBeenCalledWith("blob:http://localhost:5173/test-export");
    } finally {
      vi.useRealTimers();
      clickSpy.mockRestore();
      Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: origCreate });
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: origRevoke });
    }
  });

  it("imports a .zsx.json project archive directly from the top bar on Library and opens Studio", async () => {
    render(<Workbench skipAutoFetch initialView="library" />);
    expect(screen.getByTestId("topbar-import-project-btn")).toBeTruthy();

    const importedProject = ProjectSchema.parse({
      ...createDefaultStudioProject(),
      id: "proj-imported-topbar",
      name: { zh: "顶栏导入测试工程", en: "TopBar Imported Project" },
      shots: [
        {
          id: "shot-topbar-1",
          name: { zh: "顶栏导入首镜", en: "TopBar First Shot" },
          durationSec: 5,
          elements: ["D1.ROLE.ANIMAL.cat_orange", "D3.MOVE.DOLLY.push_in"],
          targetModel: "kling",
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        tracks: [{ index: 0, kind: "video", label: "Video Track" }],
        clips: [{ shotId: "shot-topbar-1", startSec: 0, durationSec: 5, trackIndex: 0 }],
      },
    });

    const input = screen.getByTestId("topbar-import-project-input") as HTMLInputElement;
    const archiveFile = new File(
      [JSON.stringify(importedProject)],
      "proj-imported-topbar.zsx.json",
      { type: "application/json" },
    );
    Object.defineProperty(archiveFile, "text", {
      value: () => Promise.resolve(JSON.stringify(importedProject)),
    });
    fireEvent.change(input, { target: { files: [archiveFile] } });

    await waitFor(() => {
      expect(screen.getByTestId("studio-view")).toBeTruthy();
      expect(screen.getByTestId("studio-project-title").textContent).toContain("顶栏导入测试工程");
      expect(screen.getByTestId("studio-save-toast").textContent).toContain("顶栏导入测试工程");
    });
  });
});
