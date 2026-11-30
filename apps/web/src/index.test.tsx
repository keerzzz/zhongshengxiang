// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { validateDropElementOnShot, ZSX_ELEMENT_DRAG_MIME } from "@zsx/canvas";
import { createLexiconRegistry, validateLexiconIntegrity } from "@zsx/lexicon";
import { ProjectSchema } from "@zsx/spec";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  STARTER_LEXICON_BUNDLE,
  Workbench,
  createDefaultStudioProject,
  createLocalProjectStore,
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

describe("@zsx/web v0.1 workbench", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    window.localStorage.clear();
    window.location.hash = "#/library";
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

    fireEvent.click(screen.getByRole("button", { name: "6 图片模型" }));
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
    const copyPromptBtn = screen.getByRole("button", { name: /复制 Prompt/ }) as HTMLButtonElement;
    const copyParamsBtn = screen.getByRole("button", { name: /复制 Params/ }) as HTMLButtonElement;
    const copyFullBtn = screen.getByRole("button", { name: /复制完整 JSON/ }) as HTMLButtonElement;
    expect(copyPromptBtn.disabled).toBe(true);
    expect(copyParamsBtn.disabled).toBe(true);
    expect(copyFullBtn.disabled).toBe(true);

    // Resolve conflict button restores valid state
    fireEvent.click(screen.getByRole("button", { name: /一键解除冲突/ }));
    expect(document.querySelector('[data-compiler-blocked="true"]')).toBeNull();
    expect(copyParamsBtn.disabled).toBe(false);
  });
});

describe("@zsx/web v0.2 storyboard studio & local project persistence", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    window.localStorage.clear();
    window.location.hash = "#/library";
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
    expect(screen.getByTestId("studio-inspector").textContent).toContain("R8_DURATION_CLAMPED");

    // Bind RCP.001 (which FORBIDs "orbit") to shot-1
    const recipeSelect = screen.getByTestId("studio-recipe-select") as HTMLSelectElement;
    fireEvent.change(recipeSelect, { target: { value: "RCP.001" } });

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
