// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { validateLexiconIntegrity } from "@zsx/lexicon";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STARTER_LEXICON_BUNDLE, Workbench } from "./index.js";

describe("@zsx/web v0.1 workbench", () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
    window.localStorage.clear();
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
