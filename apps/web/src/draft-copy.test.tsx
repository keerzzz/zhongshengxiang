// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createCompiler, productionFailure } from "@zsx/compiler";
import { createLexiconRegistry } from "@zsx/lexicon";
import type { Spec } from "@zsx/spec";
import { TooltipProvider } from "@zsx/ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AssetDetailDialog, type InspectableAsset } from "./components/AssetDetailDialog.js";
import { SelectionDock } from "./components/SelectionDock.js";
import { StudioView } from "./components/StudioView.js";
import { STARTER_LEXICON_BUNDLE } from "./data/starter-lexicon.js";
import { createDefaultStudioProject } from "./store/local-project-store.js";

const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
const compiler = createCompiler(registry);
const specs: Spec = {
  id: "SPC.WORKBENCH.ACTIVE", layer: "spec", dimension: "D4", prompt_injection_allowed: false,
  input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 },
  rights_and_compliance: { commercial_license_tier: "commercial" },
};
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const writeText = vi.fn<(text: string) => Promise<void>>();
const button = (id: string) => screen.getByTestId<HTMLButtonElement>(id);
const copyIds = ["dock-copy-prompt-btn", "detail-copy-compiled-btn"];

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

function library(target: InspectableAsset, targetModel: "kling" | "hailuo") {
  const elementIds = target.kind === "element" ? [target.asset.id] : [];
  const recipes = target.kind === "recipe" ? [target.asset] : [];
  const recipeIds = recipes.map(recipe => recipe.id);
  const result = compiler.compile({ specs, targetModel, elementIds, recipeIds, language: "zh" });
  render(
    <TooltipProvider>
      <SelectionDock locale="zh-CN" registry={registry} alwaysVisible compileResult={result}
        activeRecipes={recipes} selectedElementIds={elementIds} onRemoveElement={vi.fn()}
        onRemoveRecipe={vi.fn()} onInspectElement={vi.fn()} onInspectRecipe={vi.fn()}
        onClearAll={vi.fn()} onOpenCompiler={vi.fn()} />
      <AssetDetailDialog open locale="zh-CN" registry={registry} compiler={compiler} specs={specs}
        selectedModel={targetModel} target={target} selectedElementIds={elementIds}
        activeRecipeIds={recipeIds} onClose={vi.fn()} />
    </TooltipProvider>,
  );
  return result;
}

it.each(["RCP.009", "RCP.001"])("blocks only compiled copies of a non-empty %s draft", async id => {
  const asset = registry.getRecipe(id)!;
  const result = library({ kind: "recipe", asset }, "kling");
  expect(result.prompt.trim()).not.toBe("");
  expect(result.blocked).toHaveLength(0);
  expect(result.productionIssues?.length).toBeGreaterThan(0);
  expect(screen.getByTestId("detail-model-preview").textContent).toContain(result.prompt);
  for (const key of copyIds) fireEvent.click(button(key));
  expect(writeText).not.toHaveBeenCalled();
  expect(copyIds.map(key => button(key).disabled)).toEqual([true, true]);
  expect(screen.queryByRole("textbox", { name: /未能复制/ })).toBeNull();
  const template = asset.native_templates?.default;
  if (!template || typeof template === "string" || !template.fallback_prompt) throw new Error("Missing fixture text");
  const original = template.fallback_prompt;
  for (const key of ["id", "zh", "en"]) {
    await act(async () => { fireEvent.click(button("detail-copy-" + key + "-btn")); });
  }
  expect(writeText.mock.calls).toEqual([[id], [original.zh], [original.en]]);
});

it.each(["zh-CN", "en-US"] as const)("keeps unrated terms visible and copyable in %s", locale => {
  const id = "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns";
  const elements = STARTER_LEXICON_BUNDLE.elements.map(el =>
    el.id === id ? { ...el, support: { veo: "prompt" as const } } : el,
  );
  const local = createLexiconRegistry({ ...STARTER_LEXICON_BUNDLE, elements });
  const review = locale === "zh-CN" ? "支持度未标注，请核对" : "Support is unrated. Check the output.";
  const { unmount } = render(
    <TooltipProvider>
      <AssetDetailDialog open locale={locale} registry={local} compiler={createCompiler(local)}
        specs={specs} selectedModel="kling" target={{ kind: "element", asset: local.getElement(id)! }}
        selectedElementIds={[id]} activeRecipeIds={[]} onClose={vi.fn()} />
    </TooltipProvider>,
  );
  const preview = screen.getByTestId("detail-model-preview");
  expect(preview.textContent).toContain(review);
  expect(button("detail-copy-compiled-btn").disabled).toBe(false);
  expect(document.querySelectorAll("button[data-matrix-model-id]")).toHaveLength(16);
  fireEvent.click(document.querySelector('button[data-matrix-model-id="veo"]')!);
  expect(preview.textContent).not.toContain(review);
  expect(preview.textContent).toContain(locale === "zh-CN" ? "提示词" : "prompt");
  unmount();

  render(<TooltipProvider>
    <StudioView project={createDefaultStudioProject()} locale={locale} registry={local} />
  </TooltipProvider>);
  const preflight = screen.getByTestId("studio-mode-preflight");
  const rows = Array.from(preflight.querySelectorAll('[data-preflight-destination="prompt"]'));
  const alley = rows.find(row => row.textContent?.includes(id));
  const missing = locale === "zh-CN" ? "未标注" : "Unannotated";
  expect(alley?.textContent).toContain(missing);
  expect(alley?.getAttribute("data-preflight-handling")).toBe("prompt");
  const cat = rows.find(row => row.textContent?.includes("D1.ROLE.ANIMAL.cat_orange"));
  expect(cat).toBeDefined();
  expect(cat?.textContent).not.toContain(missing);
  expect(screen.getAllByText(locale === "zh-CN" ? /未标注对 kling 的支持度/ : /unrated for kling/))
    .toHaveLength(1);
  expect(button("copy-prompt-btn").disabled).toBe(false);
});

it("copies the exact prompt at both library exits when only a template warning remains", async () => {
  const asset = registry.getElement("D1.ROLE.HUMAN.AGE.young_adult")!;
  const result = library({ kind: "element", asset }, "hailuo");
  expect(result.warnings.map(w => w.code)).toContain("TEMPLATE_AMBIENCE_IN_PROMPT");
  expect(productionFailure(result)).toBeUndefined();
  for (const key of copyIds) {
    await act(async () => { fireEvent.click(button(key)); });
    expect(button(key).textContent).toContain("已复制");
  }
  expect(writeText.mock.calls).toEqual([[result.prompt], [result.prompt]]);
});

function openShot(project = createDefaultStudioProject()) {
  render(<TooltipProvider><StudioView project={project} registry={registry} /></TooltipProvider>);
  fireEvent.doubleClick(screen.getByTestId("shot-node-shot-2"));
  return button("shot-focus-copy-btn");
}

it("disables focus copy for a missing frame and never claims success", () => {
  const project = createDefaultStudioProject();
  project.shots[1]!.recipeId = "RCP.009";
  const copy = openShot(project);
  fireEvent.click(copy);
  expect(writeText).not.toHaveBeenCalled();
  expect(copy.disabled).toBe(true);
  expect(copy.textContent).not.toContain("已复制");
  expect(screen.getByTestId("shot-focus-dialog-body").textContent).toContain("first_frame");
});

it("does not report a rejected clipboard write as a focused copy", async () => {
  const copy = openShot();
  writeText.mockRejectedValueOnce(new Error("denied"));
  await act(async () => { fireEvent.click(copy); });
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(copy.textContent).not.toContain("已复制");
});

it.each([false, true])("keeps inspector and focus copies identical with explicit scene binding = %s", async bound => {
  // Shot 2 shares only the snow element with the alley scene.
  const project = createDefaultStudioProject();
  if (bound) project.shots[1]!.sceneSpecId = project.scenes[0]!.id;
  const copy = openShot(project);
  const prompt = screen.getByTestId("shot-focus-prompt-preview").textContent;
  expect(prompt?.includes("stone-paved alley")).toBe(bound);
  await act(async () => { fireEvent.click(copy); });
  fireEvent.click(button("shot-focus-done-btn"));
  await act(async () => { fireEvent.click(button("copy-prompt-btn")); });
  expect(writeText.mock.calls).toEqual([[prompt], [prompt]]);
});

it("preserves an unplaced shot's preview without offering to copy a missing clip", () => {
  const project = createDefaultStudioProject();
  project.timeline.clips = project.timeline.clips.filter(clip => clip.shotId !== "shot-2");
  const copy = openShot(project);
  expect(screen.getByTestId("shot-focus-prompt-preview").textContent).toContain("orange tabby");
  expect(copy.disabled).toBe(true);
  fireEvent.click(copy);
  expect(writeText).not.toHaveBeenCalled();
});

it("reports a focused copy only once the actual clipboard write succeeds", async () => {
  const copy = openShot();
  const prompt = screen.getByTestId("shot-focus-prompt-preview").textContent;
  let succeed!: () => void;
  writeText.mockReturnValueOnce(new Promise<void>(resolve => { succeed = resolve; }));
  fireEvent.click(copy);
  expect(writeText).toHaveBeenCalledWith(prompt);
  expect(copy.textContent).not.toContain("已复制");
  await act(async () => { succeed(); });
  expect(copy.textContent).toContain("已复制");
  writeText.mockRejectedValueOnce(new Error("denied"));
  await act(async () => { fireEvent.click(copy); });
  expect(copy.textContent).not.toContain("已复制");
  expect(writeText.mock.calls).toEqual([[prompt], [prompt]]);
});

it("does not apply a late copy confirmation to the next focused shot", async () => {
  const copy = openShot();
  let succeed!: () => void;
  writeText.mockReturnValueOnce(new Promise<void>(resolve => { succeed = resolve; }));
  fireEvent.click(copy);
  expect(writeText).toHaveBeenCalledTimes(1);
  fireEvent.click(button("shot-focus-done-btn"));
  fireEvent.doubleClick(screen.getByTestId("shot-node-shot-1"));
  await act(async () => { succeed(); });
  expect(button("shot-focus-copy-btn").textContent).not.toContain("已复制");
});
