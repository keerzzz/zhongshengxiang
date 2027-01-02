import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

const HAS_FULL_GENERATED_LEXICON = existsSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/generated/elements.json"),
);

function attachErrorCollector(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  return errors;
}

// The export title renders before the asynchronous import transaction finishes.
// Read the committed row before testing a reload, including after asset edits.
async function storedCharacters(page: Page, projectId: string) {
  return page.evaluate(async (id) => {
    if (localStorage.getItem("zsx-active-project-id-v1") !== id) return null;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("zsx-projects-v1", 1);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise<Array<{ id: string; elements: string[] }> | null>((resolve, reject) => {
        const request = db.transaction("projects", "readonly").objectStore("projects").get(id);
        request.onsuccess = () => resolve(request.result?.characters ?? null);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }, projectId);
}

async function maybeCaptureScreenshot(page: Page, fileName: string): Promise<void> {
  const outDir = process.env["ZSX_E2E_SCREENSHOT_DIR"]?.trim();
  if (!outDir) {
    return;
  }
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({
    path: path.join(outDir, fileName),
    fullPage: false,
  });
}

test.describe("ZhongShengXiang Real-Browser E2E Acceptance", () => {
  test("v0.1 library workbench: loads lexicon, compiles cat preset with zero D4 leakage, and copies real clipboard text", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");

    // Wait for Vite dev middleware local lexicon merge or starter fallback badge
    await expect(page.getByText(/本地全量词库|公开基础词库/)).toBeVisible();
    await expect(page.locator("#zsx-element-search")).toBeVisible();

    // Apply "古镇雪夜橘猫" one-click preset
    await page.getByRole("button", { name: /一键试用「古镇雪夜橘猫」/ }).click();

    const promptBox = page.getByTestId("compiled-prompt");
    const paramsBox = page.getByTestId("compiled-params");

    await expect(promptBox).toContainText("橘猫");
    const promptText = (await promptBox.textContent()) ?? "";
    expect(promptText.length).toBeGreaterThan(20);
    // Red Line #1: D4 spec metadata must NEVER leak into prompt text
    expect(promptText).not.toContain("9:16");
    expect(promptText).not.toContain("16:9");
    expect(promptText).not.toContain("t2v");
    expect(promptText).not.toContain("commercial");

    const paramsJson = JSON.parse((await paramsBox.textContent()) ?? "{}") as {
      model?: string;
      settings?: { aspect_ratio?: string; duration?: number };
    };
    expect(paramsJson.model).toBe("kling-4.0");
    expect(paramsJson.settings?.aspect_ratio).toBe("9:16");

    // Real clipboard copy + Toast feedback
    await page.getByRole("button", { name: /复制 Prompt/ }).click();
    await expect(page.getByText(/已复制 Prompt/)).toBeVisible();
    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardText).toContain("橘猫");
    expect(clipboardText).not.toContain("9:16");

    await maybeCaptureScreenshot(page, "e2e-v01-workbench.png");
    expect(pageErrors).toEqual([]);
  });

  test("v0.1 cross-model Midjourney cli_flags, native <dialog>, Cmd+K launcher, and Ink/Paper theme toggle", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");

    // Select Orange Cat element via search
    const searchInput = page.locator("#zsx-element-search");
    await searchInput.fill("D1.ROLE.ANIMAL.cat_orange");
    const catCard = page.locator('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]');
    await expect(catCard).toBeVisible();
    await catCard.locator("button[aria-pressed]").click();

    // Open native <dialog> inspector and verify native modal properties without aria-modal hack
    await catCard.getByRole("button", { name: /查看 D1\.ROLE\.ANIMAL\.cat_orange 详情/ }).click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toHaveAttribute("role", "dialog");
    await expect(dialog).not.toHaveAttribute("aria-modal", "true");
    await expect(dialog.locator("h1")).toContainText("橘猫");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Use Cmd/Ctrl+K quick command launcher to switch to Midjourney
    await page.keyboard.press("Control+k");
    const commandDialog = page.locator("dialog[open]");
    await expect(commandDialog).toBeVisible();
    await commandDialog.locator('input[type="search"], input[type="text"]').first().fill("midjourney");
    await expect(commandDialog.locator('[cmdk-item][data-selected="true"]')).toContainText("Midjourney");
    await page.keyboard.press("Enter");
    await expect(commandDialog).toBeHidden();

    const paramsJson = JSON.parse((await page.getByTestId("compiled-params").textContent()) ?? "{}") as {
      model?: string;
      cli_flags_string?: string;
    };
    expect(paramsJson.model).toBe("midjourney-v7");
    expect(paramsJson.cli_flags_string ?? "").toContain("--ar 16:9");

    // Theme toggle now lives inside /settings: updates <meta name="color-scheme"> and computed body background
    const metaColorScheme = page.locator('meta[name="color-scheme"]');
    const beforeBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.getByTestId("view-tab-settings").click();
    await expect(page.getByTestId("settings-view")).toBeVisible();
    await page.getByRole("button", { name: /切换至|Switch to/ }).click();
    const afterContent = await metaColorScheme.getAttribute("content");
    expect(["light", "dark"]).toContain(afterContent);
    const afterBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(afterBg).not.toBe(beforeBg);

    expect(pageErrors).toEqual([]);
  });

  test("v0.1 recipe FORBID aria-disabled and blocked guardrail copy lock + one-click conflict resolution", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    await expect(page.getByText(/本地全量词库|公开基础词库/)).toBeVisible();

    // Activate RCP.009 ("捏捏", which FORBIDs "orbit" & FORCE_LOCKs i2v) via Cmd+K
    await page.keyboard.press("Control+k");
    const cmdDialog = page.locator("dialog[open]");
    await expect(cmdDialog).toBeVisible();
    await cmdDialog.locator('input[type="search"], input[type="text"]').first().fill("RCP.009");
    await expect(cmdDialog.locator('[cmdk-item][data-selected="true"]')).toContainText("RCP.009");
    await page.keyboard.press("Enter");

    // D4 input_mode must reflect FORCE_LOCK
    const modeSelect = page.locator("#zsx-d4-mode");
    await expect(modeSelect).toBeDisabled();
    await expect(modeSelect).toHaveAttribute("data-value", "i2v");

    // Search for an orbit element and assert FORBID dimming + aria-disabled="true"
    const searchInput = page.locator("#zsx-element-search");
    await searchInput.fill("360");
    const orbitCard = page.locator('[data-element-id="D3.MOVE.ORBIT.orbit_360"], [data-element-id="D3.MOVE.ORBIT.360"]').first();
    await expect(orbitCard).toBeVisible();
    await expect(orbitCard).toHaveAttribute("data-forbidden", "true");
    await expect(orbitCard.locator("button[aria-pressed]")).toHaveAttribute("aria-disabled", "true");

    // Select noon_hard + cool_moonlight to trigger real compiler `blocked` guardrail
    await searchInput.fill("D3.LIGHT.SUN.noon_hard");
    await page.locator('[data-element-id="D3.LIGHT.SUN.noon_hard"] button[aria-pressed]').click();
    await searchInput.fill("D3.LIGHT.NIGHT.cool_moonlight");
    await page.locator('[data-element-id="D3.LIGHT.NIGHT.cool_moonlight"] button[aria-pressed]').click();

    await expect(page.locator('[data-compiler-blocked="true"]')).toBeVisible();
    await expect(page.getByRole("button", { name: /复制 Prompt/ })).toBeDisabled();
    await expect(page.getByTestId("copy-params-btn")).toBeDisabled();
    await expect(page.getByRole("button", { name: /复制完整 JSON/ })).toBeDisabled();

    // Resolving the lighting conflict does not supply the recipe's required first frame.
    await page.getByRole("button", { name: /一键解除冲突/ }).click();
    await expect(page.locator('[data-compiler-blocked="true"]')).toHaveCount(0);
    await expect(page.getByTestId("production-missing")).toContainText("first_frame");
    await expect(page.getByTestId("copy-params-btn")).toBeDisabled();
    await page.locator('[data-remove-recipe-id="RCP.009"]').click();
    await expect(page.getByTestId("copy-params-btn")).toBeDisabled();
    await searchInput.fill("D1.ROLE.ANIMAL.cat_orange");
    await page.locator('[data-element-id="D1.ROLE.ANIMAL.cat_orange"] button[aria-pressed]').click();
    await expect(page.getByTestId("compiled-prompt")).toContainText("橘猫");
    await expect(page.getByTestId("copy-params-btn")).toBeEnabled();

    expect(pageErrors).toEqual([]);
  });

  test("v0.2 storyboard studio: React Flow canvas, timeline 12s->Veo 8s clamping, and IndexedDB persistence across reload", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");

    // Switch to Studio view via top bar capsule
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("storyboard-canvas")).toBeVisible();
    await expect(page.getByTestId("shot-node-shot-1")).toBeVisible();

    // Expand timeline and grow shot-1 from 5s -> 12s on kling
    await page.getByTestId("timeline-expand-toggle").click();
    await expect(page.getByTestId("timeline-expanded-panel")).toBeVisible();
    const incBtn = page.getByTestId("resize-inc-shot-1");
    for (let i = 0; i < 7; i += 1) {
      await incBtn.click();
    }
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("12s");

    // Switch shot-1 model to veo -> automatically clamped to 8s + R8_DURATION_CLAMPED warning
    await page.locator('#zsx-studio, [data-testid="studio-inspector"] button[data-model-id="veo"]').first().click();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("8s");
    await expect(page.getByTestId("timeline-clip-shot-1")).toContainText("8s");
    const r8Warning = page
      .getByTestId("studio-inspector")
      .locator('[data-warning-code="R8_DURATION_CLAMPED"]');
    await expect(r8Warning).toBeVisible();
    await expect(r8Warning).toContainText(/veo/i);
    await expect(r8Warning).toContainText("8 秒");
    await expect(r8Warning).not.toContainText("R8_DURATION_CLAMPED:");

    // Verify prompt contains zero duration / aspect ratio specs
    const promptText = (await page.getByTestId("compiled-prompt").textContent()) ?? "";
    expect(promptText.length).toBeGreaterThan(10);
    expect(promptText).not.toContain("8s");
    expect(promptText).not.toContain("9:16");

    await maybeCaptureScreenshot(page, "e2e-v02-studio.png");

    // Save project to real browser IndexedDB and verify persistence after reading IDB directly
    await page.getByTestId("studio-save-project-btn").click();
    await expect(page.getByTestId("studio-save-toast")).toBeVisible();

    const savedInBrowser = await page.evaluate(async () => {
      return new Promise<{ id?: string; shot1Model?: string; shot1Duration?: number }>((resolve) => {
        const req = indexedDB.open("zsx-projects-v1", 1);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction("projects", "readonly");
          const getReq = tx.objectStore("projects").get("proj-cat-snow-night");
          getReq.onsuccess = () => {
            const proj = getReq.result as {
              id?: string;
              shots?: Array<{ targetModel?: string; durationSec?: number }>;
            } | undefined;
            db.close();
            resolve({
              id: proj?.id,
              shot1Model: proj?.shots?.[0]?.targetModel,
              shot1Duration: proj?.shots?.[0]?.durationSec,
            });
          };
          getReq.onerror = () => {
            db.close();
            resolve({});
          };
        };
        req.onerror = () => resolve({});
      });
    });

    expect(savedInBrowser.id).toBe("proj-cat-snow-night");
    expect(savedInBrowser.shot1Model).toBe("veo");
    expect(savedInBrowser.shot1Duration).toBe(8);

    expect(pageErrors).toEqual([]);
  });

  test("v0.3 3D director stage: WebGL/Stage3D mount, orbit preset -> D3 element sync, real PNG control pack dimensions, and 2D+3D split", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/studio");
    await expect(page.getByTestId("studio-view")).toBeVisible();

    // Switch to 3D director stage via unified left activity rail -> clean /stage3d path
    await page.getByTestId("view-tab-stage3d").click();
    expect(new URL(page.url()).pathname).toBe("/stage3d");
    expect(new URL(page.url()).hash).toBe("");
    await expect(page.getByTestId("studio-stage3d-pane")).toBeVisible();

    // Verify camera analysis HUD recognizes initial push_in preset
    const hud = page.getByTestId("camera-analysis-hud");
    await expect(hud).toContainText("D3.MOVE.DOLLY.push_in");

    // Switch to "orbit_left" preset and apply to shot
    await page.locator('button[data-preset-id="orbit_left"]').click();
    await expect(hud).toContainText("D3.MOVE.ORBIT.arc_left");
    await page.getByRole("button", { name: "应用运镜到镜头" }).click();

    await expect(page.getByTestId("studio-camera-sync-toast")).toContainText("D3.MOVE.ORBIT.arc_left");
    await expect(page.getByTestId("compiled-prompt")).toContainText("左弧");

    // Export control pack at 9:16 (720x1280) and inspect real rendered <img> natural dimensions
    await page.getByRole("button", { name: "导出控制包" }).click();
    const preview = page.getByTestId("control-pack-preview");
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("720×1280");

    const imgs9x16 = preview.locator("img");
    await expect(imgs9x16).toHaveCount(4);
    for (let i = 0; i < 4; i += 1) {
      const dims = await imgs9x16.nth(i).evaluate((img) => {
        const el = img as HTMLImageElement;
        return { w: el.naturalWidth, h: el.naturalHeight, srcPrefix: el.src.slice(0, 22) };
      });
      expect(dims.w).toBe(720);
      expect(dims.h).toBe(1280);
      expect(dims.srcPrefix.startsWith("data:image/")).toBe(true);
    }

    // Switch shot-1 D4 aspect ratio to 16:9 -> control pack updates to 1280x720 with zero D4 leakage in prompt
    await page.getByTestId("studio-d4-aspect").click();
    await page.getByRole("option", { name: "16:9", exact: true }).click();
    await page.getByRole("button", { name: "导出控制包" }).click();
    await expect(preview).toContainText("1280×720");

    const promptText = (await page.getByTestId("compiled-prompt").textContent()) ?? "";
    expect(promptText).not.toContain("16:9");
    expect(promptText).not.toContain("9:16");
    expect(promptText).not.toContain("1280");
    expect(promptText).not.toContain("720");

    await maybeCaptureScreenshot(page, "e2e-v03-stage3d.png");

    // Verify 2D+3D split mode renders both canvas and stage3d simultaneously
    await page.getByTestId("studio-mode-split").click();
    await expect(page.getByTestId("studio-split-pane")).toBeVisible();
    await expect(page.getByTestId("storyboard-canvas")).toBeVisible();
    await expect(page.getByTestId("stage3d-viewport")).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test("v0.2/v0.3 studio asset bindings: cancel leaves zero placeholder, real PNG upload links into Kling/Seedance prompts, locks Veo to 8s, and removes on unlink", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/studio");

    const linkedPanel = page.getByTestId("studio-linked-assets");
    await expect(linkedPanel).toBeVisible();
    await expect(linkedPanel).toContainText("橘猫");

    // Clicking quick-link without selecting a file MUST NOT fabricate a placeholder or @Image1
    await page.getByTestId("studio-quick-link-ref-btn").click();
    await expect(page.getByTestId("compiled-prompt")).not.toContainText("@Image1");
    await expect(linkedPanel).not.toContainText("参考图 1");

    // Upload a real 1x1 PNG via native file chooser -> thumbnail + Kling renders @Image1
    const samplePngBuffer = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const [fileChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByTestId("studio-quick-link-ref-btn").click(),
    ]);
    await fileChooser.setFiles({
      name: "hero-ref.png",
      mimeType: "image/png",
      buffer: samplePngBuffer,
    });
    await expect(linkedPanel).toContainText("hero-ref");
    await expect(page.getByTestId("shot-thumb-shot-1")).toBeVisible();
    await expect(page.getByTestId("compiled-prompt")).toContainText("[Asset Roles]");
    await expect(page.getByTestId("compiled-prompt")).toContainText("@Image1");

    // Switch to Seedance -> renders @图片1 reference token
    await page.locator('[data-testid="studio-inspector"] button[data-model-id="seedance"]').click();
    await expect(page.getByTestId("compiled-prompt")).toContainText("@图片1");

    // Switch to Veo -> reference lock forces 8s duration in Studio + compiled params
    await page.locator('[data-testid="studio-inspector"] button[data-model-id="veo"]').click();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("8s");
    await expect(page.getByTestId("compiled-params")).toContainText('"durationSeconds": 8');

    // Unlink reference image and switch back to Kling -> @Image1 disappears cleanly
    await page.locator('[data-testid^="unlink-edge-edge:ref-img-"]').click();
    await page.locator('[data-testid="studio-inspector"] button[data-model-id="kling"]').click();
    await expect(page.getByTestId("compiled-prompt")).not.toContainText("@Image1");

    expect(pageErrors).toEqual([]);
  });

  test("unified left rail + clean History routing (/, /studio, /stage3d) and legacy #/studio cleanup", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");

    const rail = page.getByTestId("app-activity-rail");
    await expect(rail).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");
    expect(new URL(page.url()).hash).toBe("");

    // Navigate via left rail: / -> /studio -> /stage3d
    await page.getByTestId("view-tab-studio").click();
    expect(new URL(page.url()).pathname).toBe("/studio");
    expect(new URL(page.url()).hash).toBe("");
    await expect(page.getByTestId("storyboard-canvas")).toBeVisible();

    await page.getByTestId("view-tab-stage3d").click();
    expect(new URL(page.url()).pathname).toBe("/stage3d");
    expect(new URL(page.url()).hash).toBe("");
    await expect(page.getByTestId("studio-stage3d-pane")).toBeVisible();

    // Browser Back/Forward works cleanly without #
    await page.goBack();
    expect(new URL(page.url()).pathname).toBe("/studio");
    await expect(page.getByTestId("storyboard-canvas")).toBeVisible();

    await page.goForward();
    expect(new URL(page.url()).pathname).toBe("/stage3d");
    await expect(page.getByTestId("studio-stage3d-pane")).toBeVisible();

    // Legacy hash link /#/studio auto-cleans to /studio
    await page.goto("/#/studio");
    await expect(page.getByTestId("studio-view")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/studio");
    expect(new URL(page.url()).hash).toBe("");

    expect(pageErrors).toEqual([]);
  });

  test("v0.3 strict single-language i18next switching persists across reload with zero bilingual leakage", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");

    const catSearch = page.locator("#zsx-element-search");
    await catSearch.fill("D1.ROLE.ANIMAL.cat_orange");
    const catCard = page.locator('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]');
    await expect(catCard).toBeVisible();

    // Default zh-CN: Chinese title ONLY, pure Chinese document.title and html[lang]
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(page).toHaveTitle("众生相 — AI 短剧「人物 + 镜头」编译工作台");
    await expect(catCard).toContainText("橘猫（红围巾）");
    await expect(catCard).not.toContainText("Orange tabby cat (red scarf)");

    // Switch to en-US inside /settings -> English title ONLY, persists across page.reload()
    await page.getByTestId("view-tab-settings").click();
    await expect(page.getByTestId("settings-view")).toBeVisible();
    await page.getByTestId("language-toggle-btn").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
    await expect(page).toHaveTitle("ZhongShengXiang — Character + Camera Compiler");
    await page.getByTestId("view-tab-library").click();
    await expect(catCard).toContainText("Orange tabby cat (red scarf)");
    await expect(catCard).not.toContainText("橘猫（红围巾）");

    await page.reload();
    await page.locator("#zsx-element-search").fill("D1.ROLE.ANIMAL.cat_orange");
    const catCardAfterReload = page.locator('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]');
    await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
    await expect(page).toHaveTitle("ZhongShengXiang — Character + Camera Compiler");
    await expect(catCardAfterReload).toContainText("Orange tabby cat (red scarf)");
    await expect(catCardAfterReload).not.toContainText("橘猫（红围巾）");

    // Switch back to zh-CN inside /settings
    await page.getByTestId("view-tab-settings").click();
    await page.getByTestId("language-toggle-btn").click();
    await page.getByTestId("view-tab-library").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(page).toHaveTitle("众生相 — AI 短剧「人物 + 镜头」编译工作台");
    await expect(catCardAfterReload).toContainText("橘猫（红围巾）");
    await expect(catCardAfterReload).not.toContainText("Orange tabby cat (red scarf)");

    expect(pageErrors).toEqual([]);
  });

  test("Stage 3 Plan A + Plan B: unified L1->L2->L3 taxonomy, exclude-own-facet popovers, chips, density toggle & 114-recipe browser", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");

    // Wait for full local lexicon when data/generated exists, or built-in starter lexicon in clean public clones
    await expect(
      page.getByText(HAS_FULL_GENERATED_LEXICON ? /本地全量词库/ : /公开基础词库/),
    ).toBeVisible();
    const rcpTabText = (await page.getByTestId("l0-tab-RCP").textContent()) ?? "";
    const rcpCount = Number(rcpTabText.replace(/\D+/g, ""));
    expect(rcpCount).toBeGreaterThanOrEqual(HAS_FULL_GENERATED_LEXICON ? 114 : 4);
    const d1TabText = (await page.getByTestId("l0-tab-D1").textContent()) ?? "";
    const d1Count = Number(d1TabText.replace(/\D+/g, ""));
    expect(d1Count).toBeGreaterThan(HAS_FULL_GENERATED_LEXICON ? 100 : 4);

    // D4 section starts collapsed by default with 1-line summary
    await expect(page.getByTestId("d4-collapsible-trigger")).toContainText("16:9");
    await expect(page.locator("#zsx-d4-mode")).toHaveCount(0);

    // 1. Recipe Browser (all recipes) + theme group filtering
    await page.getByTestId("l0-tab-RCP").click();
    const recipeGrid = page.getByTestId("recipe-browser-grid");
    await expect(recipeGrid).toBeVisible();
    await expect(recipeGrid).toContainText(`共 ${rcpCount} 条配方`);
    if (HAS_FULL_GENERATED_LEXICON) {
      await page.getByTestId("taxonomy-rcp-双人互动").click();
      await expect(recipeGrid).toContainText("共 8 条配方");
    }

    // 2. Unified D1 -> Characters -> Humans -> L3 grandchild pills (wrapped + expandable beyond 12 when full lexicon loaded)
    await page.getByTestId("l0-tab-D1").click();
    await page.getByTestId("taxonomy-l1-D1.ROLE").click();
    await page.getByTestId("taxonomy-l2-人类").click();
    const l3Bar = page.getByTestId("taxonomy-l3-bar");
    await expect(l3Bar).toBeVisible();
    await expect(l3Bar).toContainText("年龄段");
    if (HAS_FULL_GENERATED_LEXICON) {
      await expect(l3Bar).toContainText("职业·公共安全与军警");
      const expandL3Btn = page.getByTestId("taxonomy-l3-expand-btn");
      await expect(expandL3Btn).toBeVisible();
      await expandL3Btn.click();
      await expect(l3Bar).toContainText("收起");
    }
    await page.getByTestId("taxonomy-l3-年龄段").click();

    // 3. Active filter bar & consolidated Filter Popover (Support + Tier)
    const activeBar = page.getByTestId("active-filter-bar");
    await expect(activeBar).toBeVisible();
    await expect(page.getByTestId("active-chip-directory")).toBeVisible();

    await page.getByTestId("facet-filter-btn").click();
    await page.getByTestId("facet-tier-option-core").click();
    await expect(page.getByTestId("active-chip-tier")).toBeVisible();

    await page.getByTestId("facet-support-option-prompt").click();
    await expect(page.getByTestId("active-chip-support")).toBeVisible();
    await page.keyboard.press("Escape");

    // 4. Compact List / Grid density toggle
    await page.getByTestId("view-density-list").click();
    await expect(page.getByTestId("element-list-view")).toBeVisible();
    await page.getByTestId("view-density-grid").click();
    await expect(page.getByTestId("element-list-view")).toHaveCount(0);

    // 5. Switch to en-US inside /settings and verify pure English taxonomy & header copy (zero raw Chinese)
    await page.getByTestId("view-tab-settings").click();
    await page.getByTestId("language-toggle-btn").click();
    await page.getByTestId("view-tab-library").click();
    await expect(page.getByTestId("l0-tab-RCP")).toContainText("Recipes");
    await expect(page.getByTestId("taxonomy-l1-D1.ROLE")).toContainText("Characters");
    await expect(page.getByTestId("taxonomy-l2-人类")).toContainText("Humans");
    await expect(page.getByTestId("taxonomy-l3-年龄段")).toContainText("Age Groups");
    const l3TextEn = (await l3Bar.textContent()) ?? "";
    expect(l3TextEn).not.toMatch(/[\u4e00-\u9fff]/);
    const activeBarTextEn = (await activeBar.textContent()) ?? "";
    expect(activeBarTextEn).not.toMatch(/[\u4e00-\u9fff]/);

    // 6. Clear all filters & switch back to zh-CN
    await page.getByTestId("clear-all-filters-btn").click();
    await expect(page.getByTestId("active-filter-bar")).toHaveCount(0);
    await page.getByTestId("view-tab-settings").click();
    await page.getByTestId("language-toggle-btn").click();
    await page.getByTestId("view-tab-library").click();
    await expect(page.getByText(`共 ${d1Count} 条要素`)).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test("Stage 3: interactive AssetDetailDialog, D3.SHOT cardinality replacement, /settings Developer Mode & Studio Shared Asset editing", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");

    // 1. Open interactive AssetDetailDialog for D1.ROLE.ANIMAL.cat_orange
    const searchInput = page.locator("#zsx-element-search");
    await searchInput.fill("D1.ROLE.ANIMAL.cat_orange");
    const catCard = page.locator('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]');
    await expect(catCard).toBeVisible();
    // Semantic ID hidden by default
    await expect(catCard.locator(".zsx-mono", { hasText: "D1.ROLE.ANIMAL.cat_orange" })).toHaveCount(0);

    await catCard.getByRole("button", { name: /查看 D1\.ROLE\.ANIMAL\.cat_orange 详情/ }).click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();

    // Bilingual copy buttons
    await page.getByTestId("detail-copy-zh-btn").click();
    await expect(page.getByTestId("detail-copy-zh-btn")).toContainText("已复制");
    await page.getByTestId("detail-copy-en-btn").click();
    await expect(page.getByTestId("detail-copy-en-btn")).toContainText("已复制");

    // Model comparator click updates preview live without mutating main compiler targetModel until sync
    await dialog.locator('button[data-matrix-model-id="midjourney"]').click();
    await expect(page.getByTestId("detail-model-preview")).toContainText("orange tabby cat");
    const paramsBeforeSync = JSON.parse(
      (await page.getByTestId("compiled-params").textContent()) ?? "{}",
    ) as { model?: string };
    expect(paramsBeforeSync.model).toBe("kling-4.0");

    await page.getByTestId("detail-sync-model-btn").click();
    const paramsAfterSync = JSON.parse(
      (await page.getByTestId("compiled-params").textContent()) ?? "{}",
    ) as { model?: string };
    expect(paramsAfterSync.model).toBe("midjourney-v7");

    // Pagination buttons are removed from AssetDetailDialog
    await expect(page.getByTestId("detail-next-btn")).toHaveCount(0);
    await expect(page.getByTestId("detail-prev-btn")).toHaveCount(0);
    await page.getByTestId("detail-close-footer-btn").click();

    // 2. Single-select slot replacement (D3.SHOT.SCALE) + orthogonal D3.SHOT.FRAMING coexistence
    await searchInput.fill("D3.SHOT.STD");
    const closeUpBtn = page.locator('[data-element-id="D3.SHOT.STD.close_up"] button[aria-pressed]');
    const mediumBtn = page.locator('[data-element-id="D3.SHOT.STD.medium"] button[aria-pressed]');
    await expect(closeUpBtn).toContainText("添加");
    await closeUpBtn.click();
    await expect(closeUpBtn).toHaveAttribute("aria-pressed", "true");
    await expect(mediumBtn).toContainText("替换");
    await mediumBtn.click();
    await expect(mediumBtn).toHaveAttribute("aria-pressed", "true");
    await expect(closeUpBtn).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByTestId("cardinality-notice")).toBeVisible();

    await searchInput.fill("D3.SHOT.FRAMING.two_shot");
    const twoShotBtn = page.locator('[data-element-id="D3.SHOT.FRAMING.two_shot"] button[aria-pressed]');
    await twoShotBtn.click();
    await expect(twoShotBtn).toHaveAttribute("aria-pressed", "true");
    const selectedSection = page.getByTestId("compiler-selected-section");
    await expect(selectedSection.locator('button[data-inspect-element-id="D3.SHOT.STD.medium"]')).toBeVisible();
    await expect(selectedSection.locator('button[data-inspect-element-id="D3.SHOT.FRAMING.two_shot"]')).toBeVisible();

    // 2b. Collapse desktop right compiler -> SelectionDock appears with selected element -> inspect from dock -> restore
    await page.getByTestId("toggle-right-inspector-btn").click();
    const dock = page.getByTestId("selection-dock");
    await expect(dock).toBeVisible();
    await expect(dock).toContainText("中景");
    await dock.locator('button[data-dock-inspect-id="D3.SHOT.STD.medium"]').click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("h1")).toContainText("中景");
    await page.getByTestId("detail-close-footer-btn").click();
    await page.getByTestId("dock-open-compiler-btn").click();
    await expect(page.getByTestId("compiler-model-switcher")).toBeVisible();

    // 2b-2. Under midjourney (image model): video-only element shows soft badge without disabling toggle,
    // filter-image-applicable-btn hides/restores it on demand, and deprecated SND.SYNTAX.* returns 0 cards
    await searchInput.fill("D3.MOVE.DOLLY.push_in");
    const pushInCardMj = page.locator('[data-element-id="D3.MOVE.DOLLY.push_in"]');
    await expect(pushInCardMj).toBeVisible();
    await expect(pushInCardMj.locator('[data-modality-notice="true"]')).toContainText("仅视频生效");
    await expect(pushInCardMj.locator("button[aria-pressed]")).not.toHaveAttribute("aria-disabled", "true");

    await page.getByTestId("facet-filter-btn").click();
    const imageApplicableBtn = page.getByTestId("filter-image-applicable-btn");
    await imageApplicableBtn.click();
    await expect(imageApplicableBtn).toHaveAttribute("aria-pressed", "true");
    await expect(pushInCardMj).toHaveCount(0);
    await imageApplicableBtn.click();
    await expect(imageApplicableBtn).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Escape");
    await expect(pushInCardMj).toBeVisible();

    await searchInput.fill("SND.SYNTAX");
    await expect(page.locator("[data-element-id]")).toHaveCount(0);

    // 2c. Switch back from midjourney (image tab) to Kling 4.0 (video tab) and select D3.MOVE.DOLLY.push_in -> pure Chinese warning without raw code prefix
    const modelSwitcher = page.getByTestId("compiler-model-switcher").first();
    await modelSwitcher.getByRole("tab", { name: /10 视频模型|10 Video Models/ }).click();
    const klingBtn = modelSwitcher.locator('button[data-model-id="kling"]').first();
    await klingBtn.click();
    await expect(page.getByTestId("compiler-model-version-select")).toHaveCount(0);

    // Verify inline version bar updates Kling button label & compiled params, then switch back to 4.0
    const versionBar = modelSwitcher.getByTestId("compiler-model-version-bar");
    await expect(versionBar).toBeVisible();
    await versionBar.getByTestId("compiler-version-opt-3.0").click();
    await expect(klingBtn).toContainText("可灵 3.0");
    const kling3Params = JSON.parse(
      (await page.getByTestId("compiled-params").textContent()) ?? "{}",
    ) as { model?: string };
    expect(kling3Params.model).toBe("kling-3.0");
    await versionBar.getByTestId("compiler-version-opt-4.0").click();
    await expect(klingBtn).toContainText("可灵 4.0");

    await searchInput.fill("D3.MOVE.DOLLY.push_in");
    const pushInBtn = page.locator('[data-element-id="D3.MOVE.DOLLY.push_in"] button[aria-pressed]');
    await pushInBtn.click();
    await expect(pushInBtn).toHaveAttribute("aria-pressed", "true");
    const klingWarningOff = page.locator('[data-warning-code="KLING_V4_LEGACY_PARAMS_IGNORED"]').first();
    await expect(klingWarningOff).toBeVisible();
    await expect(klingWarningOff).toContainText("可灵 4.0");
    await expect(klingWarningOff).not.toContainText("Kling 4.0 ignores");
    await expect(klingWarningOff).not.toContainText("KLING_V4_LEGACY_PARAMS_IGNORED:");

    // 3. Toggle Developer Mode in /settings and confirm semantic ID appears on library card & compiler warnings
    await page.getByTestId("view-tab-settings").click();
    await expect(page.getByTestId("settings-view")).toBeVisible();
    await page.getByTestId("settings-dev-mode-switch").click();
    await page.getByTestId("view-tab-library").click();
    await expect(
      page.locator('[data-warning-code="KLING_V4_LEGACY_PARAMS_IGNORED"]').first(),
    ).toContainText("KLING_V4_LEGACY_PARAMS_IGNORED:");
    await page.locator("#zsx-element-search").fill("D1.ROLE.ANIMAL.cat_orange");
    await expect(
      page.locator('[data-element-id="D1.ROLE.ANIMAL.cat_orange"] .zsx-mono', {
        hasText: "D1.ROLE.ANIMAL.cat_orange",
      }),
    ).toBeVisible();

    // 4. Edit Shared Asset node in /studio and verify downstream shot prompt updates
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await page.getByTestId("asset-node-char-orange-cat").click();
    await expect(page.getByTestId("studio-asset-inspector")).toBeVisible();
    await page.getByTestId("studio-asset-el-search").fill("D1.ACT.LOCOMOTION.trot_and_look_back");
    await page.getByTestId("studio-asset-add-el-D1.ACT.LOCOMOTION.trot_and_look_back").click();

    await page.getByTestId("shot-node-shot-1").click();
    await expect(page.getByTestId("compiled-prompt")).toContainText("小跑");

    expect(pageErrors).toEqual([]);
  });

  test("4-step creator flow S1 -> S2 -> S3 -> S4 /export director overview & batch copy", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    await expect(page.getByText(/本地全量词库|公开基础词库/)).toBeVisible();

    // S1: Select Orange Cat and verify ProjectBibleBar is visible
    await page.locator("#zsx-element-search").fill("D1.ROLE.ANIMAL.cat_orange");
    const catCard = page.locator('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]');
    await expect(catCard).toBeVisible();
    await catCard.locator("button[aria-pressed]").click();

    // S2: Navigate to /studio and select shot-1
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await page.getByTestId("shot-node-shot-1").click();
    await expect(page.getByTestId("studio-inspector")).toBeVisible();

    // S3: Navigate to 3D Stage
    await page.getByTestId("view-tab-stage3d").click();
    await expect(page.getByTestId("studio-view")).toBeVisible();

    // S4: Navigate to /export Director Overview
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await expect(page.getByTestId("export-shot-matrix")).toBeVisible();
    await expect(page.getByTestId("export-shot-row-shot-1")).toBeVisible();
    await expect(page.getByTestId("export-shot-row-shot-2")).toBeVisible();

    // Gate is open and deliverables are enabled
    await expect(page.getByTestId("export-gate-status")).toContainText(/门禁放行|Gate Open/);
    await expect(page.getByTestId("export-download-manifest")).toBeEnabled();
    await expect(page.getByTestId("export-copy-batch-prompts")).toBeEnabled();

    // Batch copy prompts and verify clipboard contains both shots without D4 leakage
    await page.getByTestId("export-copy-batch-prompts").click();
    await expect(page.getByTestId("export-status-notice")).toBeVisible();
    const batchClipboard = await page.evaluate(() => navigator.clipboard.readText());
    expect(batchClipboard).toContain("[#1 shot-1");
    expect(batchClipboard).toContain("[#2 shot-2");
    expect(batchClipboard).not.toContain("16:9");

    // Jump back from shot-2 row to S2 Studio
    await page.getByTestId("export-shot-jump-studio-shot-2").click();
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("studio-inspector")).toContainText("镜 2");

    expect(pageErrors).toEqual([]);
  });

  test("Stage 1: Top-Layer Radix Select in NativeDialog (mouse + Esc + reload), local PNG upload with zero third-party requests, and in-place edit", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    const externalRequests: string[] = [];
    page.on("request", (req) => {
      const url = req.url();
      if (url.startsWith("http://") || url.startsWith("https://")) {
        const parsed = new URL(url);
        if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
          externalRequests.push(url);
        }
      }
    });

    await page.goto("/");
    await expect(page.getByText(/本地全量词库|公开基础词库/)).toBeVisible();
    // Default landing tab is D1 ("人物与动作")
    await expect(page.getByTestId("l0-tab-D1")).toHaveAttribute("aria-selected", "true");

    // Select Orange Cat and open Save Character Pack modal
    await page.locator("#zsx-element-search").fill("D1.ROLE.ANIMAL.cat_orange");
    await page.locator('[data-element-id="D1.ROLE.ANIMAL.cat_orange"] button[aria-pressed]').click();
    await page.getByTestId("save-character-pack-btn").click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();

    await page.getByTestId("pack-name-input").fill("本地定妆橘猫");

    // Open Radix Select inside NativeDialog -> verify option mounts inside dialog:modal -> real mouse click (no force!)
    const ageTrigger = page.getByTestId("pack-age-stage-select");
    await ageTrigger.click();
    const teenOption = dialog.getByTestId("pack-age-stage-option-teen");
    await expect(teenOption).toBeVisible();
    await teenOption.click();
    await expect(ageTrigger).toContainText("青少年");

    // Open Select again and press Escape -> only closes dropdown, keeps modal dialog open & returns focus
    await ageTrigger.click();
    await expect(dialog.getByTestId("pack-age-stage-content")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("pack-age-stage-content")).toHaveCount(0);

    // Upload a valid generated 1x1 PNG locally via file input
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    await page.getByTestId("pack-ref-file-input").setInputFiles({
      name: "cat-ref.png",
      mimeType: "image/png",
      buffer: Buffer.from(pngBase64, "base64"),
    });
    await expect(page.getByTestId("pack-ref-preview-img")).toBeVisible();

    // Save and confirm durable persistence across full page reload
    await page.getByTestId("pack-confirm-btn").click();
    await expect(dialog).toBeHidden();
    expect(externalRequests).toEqual([]);

    await page.reload();
    await expect(page.getByText(/本地全量词库|公开基础词库/)).toBeVisible();
    await page.getByTestId("l0-tab-PROJECT").click();
    const assetsView = page.getByTestId("project-assets-view");
    await expect(assetsView).toContainText("本地定妆橘猫");
    // R10: non-human subjects (animals) do not persist human age/body defaults.
    await expect(assetsView).not.toContainText("青少年");
    await expect(assetsView).not.toContainText("成人 (adult)");
    const savedCardImg = assetsView.locator('img[alt="本地定妆橘猫"]');
    await expect(savedCardImg).toBeVisible();
    expect(await savedCardImg.getAttribute("src")).toContain("data:image/png;base64,");

    // Verify first send-to-studio on persisted default-id project does NOT wipe characters or switch ID
    await page.getByTestId("l0-tab-D1").click();
    await page.locator("#zsx-element-search").fill("D1.ROLE.ANIMAL.cat_orange");
    await page.locator('[data-element-id="D1.ROLE.ANIMAL.cat_orange"] button[aria-pressed]').click();
    await page.getByTestId("send-to-studio-btn").click();
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await page.getByTestId("view-tab-library").click();
    await page.getByTestId("l0-tab-PROJECT").click();
    await expect(page.getByTestId("project-assets-view")).toContainText("本地定妆橘猫");

    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("Stage 1: Restores imported non-default project across reload and blocks deleting legacy edge-referenced character pack", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/export");
    await expect(page.getByTestId("export-view")).toBeVisible();

    const importedProject = {
      id: "proj-e2e-nondefault-legacy",
      name: { zh: "非默认旧绑定工程", en: "Non-default Legacy Bound Project" },
      version: "0.1.0",
      characters: [
        {
          id: "char-legacy-linked",
          name: { zh: "旧连线绑定角色", en: "Legacy Linked Character" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          refs: [],
          vrmParams: { ageStage: "adult", heightMeters: 1.72 },
        },
        {
          id: "char-unreferenced-temp",
          name: { zh: "未引用临时角色", en: "Unreferenced Temp Character" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          refs: [],
          vrmParams: { ageStage: "child", heightMeters: 1.25 },
        },
      ],
      scenes: [],
      shots: [
        {
          id: "shot-legacy-1",
          name: { zh: "旧绑定镜 1", en: "Legacy Shot 1" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          durationSec: 5,
          targetModel: "kling",
          specs: {
            input_mode: "t2v",
            aspect_ratio: "16:9",
            duration_and_fps: { duration_sec: 5 },
          },
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        tracks: [{ index: 0, kind: "video", label: "Video Track" }],
        clips: [{ shotId: "shot-legacy-1", startSec: 0, durationSec: 5, trackIndex: 0 }],
      },
      canvasBindings: {
        assets: [
          {
            id: "char-legacy-linked",
            kind: "asset",
            label: "旧连线绑定角色",
            elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
          },
        ],
        edges: [
          {
            id: "edge:char-legacy-linked->shot-legacy-1:subject",
            source: "char-legacy-linked",
            target: "shot-legacy-1",
            portType: "subject",
          },
        ],
      },
    };

    await page.getByTestId("export-import-archive-input").setInputFiles({
      name: "legacy.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(importedProject), "utf8"),
    });
    await expect(page.getByTestId("export-view")).toContainText("非默认旧绑定工程");

    await expect.poll(() => storedCharacters(page, importedProject.id)).toMatchObject([
      { id: "char-legacy-linked" }, { id: "char-unreferenced-temp" },
    ]);
    // Full reload must restore the imported project.
    await page.reload();
    await expect(page.getByTestId("export-view")).toContainText("非默认旧绑定工程");

    // Navigate to S1 Project Assets -> deleting legacy-edge-referenced character must be blocked
    await page.getByTestId("view-tab-library").click();
    await page.getByTestId("l0-tab-PROJECT").click();
    await expect(page.getByTestId("project-char-card-char-legacy-linked")).toBeVisible();
    await expect(page.getByTestId("project-char-inuse-char-legacy-linked")).toBeVisible();

    await page.getByTestId("delete-char-char-legacy-linked").click();
    await expect(page.getByTestId("asset-delete-usage-list")).toContainText("旧绑定镜 1");
    await expect(page.getByTestId("asset-delete-confirm-btn")).toHaveCount(0);
    await page.getByTestId("asset-delete-cancel-btn").click();
    await expect(page.getByTestId("project-char-card-char-legacy-linked")).toBeVisible();

    // Deleting unreferenced character succeeds and persists across reload
    await page.getByTestId("delete-char-char-unreferenced-temp").click();
    await page.getByTestId("asset-delete-confirm-btn").click();
    await expect(page.getByTestId("project-char-card-char-unreferenced-temp")).toHaveCount(0);

    await expect.poll(() => storedCharacters(page, importedProject.id)).toMatchObject([{ id: "char-legacy-linked" }]);
    await page.reload();
    await page.getByTestId("l0-tab-PROJECT").click();
    await expect(page.getByTestId("project-char-card-char-legacy-linked")).toBeVisible();
    await expect(page.getByTestId("project-char-card-char-unreferenced-temp")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test("Stage 1: Always-visible L0 tabs & narrow subcategory strip across 390/900/1100/1440px and cross-search scope restore", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    await expect(page.getByText(/本地全量词库|公开基础词库/)).toBeVisible();

    for (const width of [390, 900, 1100, 1440]) {
      await page.setViewportSize({ width, height: 840 });
      await expect(page.getByTestId("l0-tab-D1")).toBeVisible();
      await expect(page.getByTestId("l0-tab-D2")).toBeVisible();
      await expect(page.getByTestId("l0-tab-RCP")).toBeVisible();
      await expect(page.getByTestId("l0-tab-PROJECT")).toBeVisible();
      await page.getByTestId("l0-tab-D2").click();
      await expect(page.getByTestId("l0-tab-D2")).toHaveAttribute("aria-selected", "true");
      if (width < 1280) {
        await expect(page.getByTestId("narrow-subcategory-strip")).toBeVisible();
      }
    }

    // Search a D3 element while on D2 tab -> hits across dimensions -> clearing restores D2 tab
    const searchInput = page.locator("#zsx-element-search");
    await searchInput.fill("D3.MOVE.DOLLY.push_in");
    await expect(page.getByTestId("cross-search-banner")).toBeVisible();
    await expect(page.locator('[data-element-id="D3.MOVE.DOLLY.push_in"]')).toBeVisible();
    await page.getByTestId("search-restore-scope-btn").click();
    await expect(page.getByTestId("l0-tab-D2")).toHaveAttribute("aria-selected", "true");

    expect(pageErrors).toEqual([]);
  });

  test("Stage 2: Dual same-gender characters (man + barista, man) preserve attribution across S1 -> S2 Studio -> S4 Export and reload", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    await expect(page.getByText(/本地全量词库|公开基础词库/)).toBeVisible();

    const searchInput = page.locator("#zsx-element-search");
    // Subject 1: Man + Barista
    await searchInput.fill("D1.ROLE.HUMAN.GENDER.man");
    const manCard = page.locator('[data-element-id="D1.ROLE.HUMAN.GENDER.man"]');
    await expect(manCard).toBeVisible();
    await manCard.locator("button[aria-pressed]").click();

    await searchInput.fill("D1.ROLE.HUMAN.JOB_FOOD.barista");
    const baristaCard = page.locator('[data-element-id="D1.ROLE.HUMAN.JOB_FOOD.barista"]');
    await expect(baristaCard).toBeVisible();
    await baristaCard.locator("button[aria-pressed]").click();

    // Subject 2: Man (same gender anchor, without barista)
    await page.getByTestId("add-new-subject-btn").click();
    await searchInput.fill("D1.ROLE.HUMAN.GENDER.man");
    await expect(manCard).toBeVisible();
    await manCard.locator("button[aria-pressed]").click();

    const expectedDual = "主体1：一个男人（系着围裙的咖啡师）；主体2：一个男人";
    await expect(page.getByTestId("compiled-prompt")).toContainText(expectedDual);

    // Send to Studio -> Auto-pack & bind both subjects
    await page.getByTestId("send-to-studio-btn").click();
    await expect(page.getByTestId("multi-subject-send-dialog")).toBeVisible();
    await page.getByTestId("multi-subject-auto-bind-btn").click();

    // S2 Studio preview preserves dual attribution
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("compiled-prompt")).toContainText(expectedDual);

    // S4 Export preserves dual attribution and zero D4 leakage across reload
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await expect(page.getByTestId("export-shot-matrix")).toContainText(expectedDual);

    await page.reload();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await expect(page.getByTestId("export-shot-matrix")).toContainText(expectedDual);

    expect(pageErrors).toEqual([]);
  });

  test("Stage 2: Legacy edge.source binding syncs across S2 and S4 after in-place CharacterPack edit & reload while element copy stays unchanged", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/export");
    await expect(page.getByTestId("export-view")).toBeVisible();

    const legacySyncProject = {
      id: "proj-e2e-stage2-legacy-sync",
      name: { zh: "旧绑定联动与副本隔离工程", en: "Legacy Sync vs Copy Isolation" },
      version: "0.1.0",
      characters: [
        {
          id: "char-legacy-sync",
          name: { zh: "旧格式主角卡", en: "Legacy Lead Pack" },
          elements: ["D1.ROLE.HUMAN.GENDER.man"],
          refs: [],
          vrmParams: { ageStage: "adult", heightMeters: 1.72 },
        },
      ],
      scenes: [],
      shots: [
        {
          id: "shot-bound",
          name: { zh: "镜 1：旧格式连线绑定", en: "Shot 1: Legacy Bound" },
          elements: [],
          durationSec: 5,
          targetModel: "kling",
          specs: {
            input_mode: "t2v",
            aspect_ratio: "16:9",
            duration_and_fps: { duration_sec: 5 },
          },
          keyframes: [],
        },
        {
          id: "shot-copy",
          name: { zh: "镜 2：独立词条副本", en: "Shot 2: Element Copy" },
          elements: ["D1.ROLE.HUMAN.GENDER.man"],
          durationSec: 5,
          targetModel: "kling",
          specs: {
            input_mode: "t2v",
            aspect_ratio: "16:9",
            duration_and_fps: { duration_sec: 5 },
          },
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        tracks: [{ index: 0, kind: "video", label: "Video Track" }],
        clips: [
          { shotId: "shot-bound", startSec: 0, durationSec: 5, trackIndex: 0 },
          { shotId: "shot-copy", startSec: 5, durationSec: 5, trackIndex: 0 },
        ],
      },
      canvasBindings: {
        assets: [
          // Legacy format: NO characterPackId
          {
            id: "char-legacy-sync",
            kind: "asset",
            label: "旧格式主角卡",
            elementIds: ["D1.ROLE.HUMAN.GENDER.man"],
          },
        ],
        edges: [
          {
            id: "edge:char-legacy-sync->shot-bound:subject",
            source: "char-legacy-sync",
            target: "shot-bound",
            portType: "subject",
          },
        ],
      },
    };

    await page.getByTestId("export-import-archive-input").setInputFiles({
      name: "legacy-sync.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(legacySyncProject), "utf8"),
    });
    await expect(page.getByTestId("export-shot-row-shot-bound")).toContainText("一个男人");
    await expect(page.getByTestId("export-shot-row-shot-copy")).toContainText("一个男人");

    // Reload first to confirm legacy project persists cleanly
    await expect.poll(() => storedCharacters(page, legacySyncProject.id)).toMatchObject([
      { id: "char-legacy-sync", elements: ["D1.ROLE.HUMAN.GENDER.man"] },
    ]);
    await page.reload();
    await expect(page.getByTestId("export-shot-row-shot-bound")).toContainText("一个男人");

    // Go to S1, select D1.ROLE.HUMAN.GENDER.woman in compiler, then edit char-legacy-sync in-place
    await page.getByTestId("view-tab-library").click();
    await expect(page.getByTestId("l0-tab-D1")).toBeVisible();
    await page.locator("#zsx-element-search").fill("D1.ROLE.HUMAN.GENDER.woman");
    const womanCard = page.locator('[data-element-id="D1.ROLE.HUMAN.GENDER.woman"]');
    await expect(womanCard).toBeVisible();
    await womanCard.locator("button[aria-pressed]").click();

    await page.getByTestId("l0-tab-PROJECT").click();
    await page.getByTestId("edit-char-char-legacy-sync").click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();
    await page.getByTestId("pack-replace-elements-btn").click();
    await page.getByTestId("pack-confirm-btn").click();
    await expect(dialog).toBeHidden();

    // Full reload to verify durable live-sync across S2 Studio and S4 Export
    await expect.poll(() => storedCharacters(page, legacySyncProject.id)).toMatchObject([
      { id: "char-legacy-sync", elements: ["D1.ROLE.HUMAN.GENDER.woman"] },
    ]);
    await page.reload();
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("studio-view")).toBeVisible();

    await page.getByTestId("shot-node-shot-bound").click();
    await expect(page.getByTestId("compiled-prompt")).toContainText("一个女人");
    await expect(page.getByTestId("compiled-prompt")).not.toContainText("一个男人");

    await page.getByTestId("shot-node-shot-copy").click();
    await expect(page.getByTestId("compiled-prompt")).toContainText("一个男人");
    await expect(page.getByTestId("compiled-prompt")).not.toContainText("一个女人");

    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-shot-row-shot-bound")).toContainText("一个女人");
    await expect(page.getByTestId("export-shot-row-shot-bound")).not.toContainText("一个男人");
    await expect(page.getByTestId("export-shot-row-shot-copy")).toContainText("一个男人");
    await expect(page.getByTestId("export-shot-row-shot-copy")).not.toContainText("一个女人");

    expect(pageErrors).toEqual([]);
  });

  test("Phase 1A acceptance (2-scene 20-shot): real frame upload/cancel, canvas character SSOT, 2-scene 4-col grouping, explicit reorder + undo, 3D PiP camera persistence, reload & export parity", async ({
    page,
  }) => {
    test.setTimeout(90000);
    const pageErrors = attachErrorCollector(page);
    const samplePngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const samplePngBuffer = Buffer.from(samplePngBase64, "base64");
    const samplePngDataUrl = `data:image/png;base64,${samplePngBase64}`;

    const shots = Array.from({ length: 20 }, (_, i) => {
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

    const acceptanceProject = {
      id: "proj-e2e-phase1a-20shots",
      name: { zh: "两场二十镜验收工程", en: "2-Scene 20-Shot Acceptance" },
      version: "0.1.0",
      narrativeScenes: [
        { id: "ns-1", name: { zh: "第 1 场 · 客厅清晨", en: "Scene 1 · Morning" }, order: 0 },
        { id: "ns-2", name: { zh: "第 2 场 · 客厅深夜", en: "Scene 2 · Midnight" }, order: 1 },
      ],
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
              uri: samplePngDataUrl,
              role: "front",
              notes: "主角正面定妆",
            },
          ],
          vrmParams: { ageStage: "adult", heightMeters: 1.72 },
        },
      ],
      scenes: [
        {
          id: "scene-living-room",
          name: { zh: "共用客厅场景包", en: "Shared Living Room" },
          elements: ["D2.LOC.INT.apartment_living_room"],
          refs: [],
        },
      ],
      shots,
      timeline: {
        fps: 24,
        aspectRatio: "9:16",
        tracks: [{ index: 0, kind: "video", label: "Video Track" }],
        clips: shots.map((shot, idx) => ({
          shotId: shot.id,
          startSec: idx * 5,
          durationSec: 5,
          trackIndex: 0,
        })),
      },
      canvasBindings: {
        assets: [
          {
            id: "scene:scene-living-room",
            kind: "asset",
            label: "共用客厅场景包",
            sceneSpecId: "scene-living-room",
            elementIds: ["D2.LOC.INT.apartment_living_room"],
          },
        ],
        edges: shots.map((shot) => ({
          id: `edge:scene:scene-living-room->${shot.id}:world`,
          source: "scene:scene-living-room",
          target: shot.id,
          portType: "world",
        })),
      },
    };

    // 1. Import 2-scene 20-shot project in /export
    await page.goto("/export");
    await expect(page.getByTestId("export-view")).toBeVisible();
    await page.getByTestId("export-import-archive-input").setInputFiles({
      name: "phase1a-20shots.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(acceptanceProject), "utf8"),
    });
    await expect(page.getByTestId("export-shot-row-shot-1")).toBeVisible();
    await expect(page.getByTestId("export-shot-row-shot-20")).toBeVisible();

    // 2. Navigate to 2D Studio -> verify 2 independent narrative scene groups despite shared SceneSpec
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("storyboard-canvas")).toBeVisible();
    await expect(page.getByTestId("scene-group-ns-1")).toBeVisible();
    await expect(page.getByTestId("scene-group-ns-2")).toBeVisible();

    // 3. Cancel without file -> zero placeholder; Upload real PNG first frame -> thumbnail visible
    await page.getByTestId("shot-node-shot-1").click();
    await page.getByTestId("studio-bind-first-frame-btn").click();
    await expect(page.getByTestId("shot-thumb-shot-1")).toHaveCount(0);

    const [firstFrameChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByTestId("studio-bind-first-frame-btn").click(),
    ]);
    await firstFrameChooser.setFiles({
      name: "scene1-shot1-first.png",
      mimeType: "image/png",
      buffer: samplePngBuffer,
    });
    await expect(page.getByTestId("shot-thumb-shot-1")).toBeVisible();

    // 4. Create CharacterPack on 2D Canvas -> lands directly in project.characters (visible in S1)
    await page.getByTestId("canvas-add-pack-btn").click();
    await page.getByTestId("view-tab-library").click();
    await page.getByTestId("l0-tab-PROJECT").click();
    await expect(page.getByTestId("project-char-card-char-pack-2")).toBeVisible();

    // 5. Return to Studio & test explicit reorder + diff dialog + 1-step undo
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("storyboard-canvas")).toBeVisible();

    const shot1Box = await page.getByTestId("shot-node-shot-1").boundingBox();
    const shot2Box = await page.getByTestId("shot-node-shot-2").boundingBox();
    expect(shot1Box).not.toBeNull();
    expect(shot2Box).not.toBeNull();
    if (shot1Box && shot2Box) {
      // Drag shot-2 to the left of shot-1: layout changes, timeline order MUST NOT silently change
      await page.mouse.move(shot2Box.x + shot2Box.width / 2, shot2Box.y + shot2Box.height / 2);
      await page.mouse.down();
      await page.mouse.move(shot1Box.x, shot1Box.y + shot1Box.height / 2, { steps: 12 });
      await page.mouse.up();
    }

    // Before clicking Apply, timeline order is still unchanged (shot-1 is still #1)
    await expect(page.getByTestId("shot-node-shot-1")).toContainText("#1");
    const applyOrderBtn = page.getByTestId("canvas-apply-order-btn");
    await expect(applyOrderBtn).toBeEnabled();
    await applyOrderBtn.click();

    await expect(page.getByTestId("reorder-confirm-dialog")).toBeVisible();
    await expect(page.getByTestId("reorder-diff-row-shot-2")).toBeVisible();
    await page.getByTestId("reorder-confirm-btn").click();
    await expect(page.getByTestId("reorder-confirm-dialog")).toBeHidden();
    await expect(page.getByTestId("shot-node-shot-2")).toContainText("#1");
    await expect(page.getByTestId("shot-node-shot-1")).toContainText("#2");

    // Verify undo works and restores original order, then re-apply reorder via drag so reload verifies swapped order
    const undoBtn = page.getByTestId("canvas-undo-reorder-btn");
    await expect(undoBtn).toBeVisible();
    await undoBtn.click();
    await expect(undoBtn).toHaveCount(0);
    await expect(page.getByTestId("shot-node-shot-1")).toContainText("#1");

    // Drag shot-2 left of shot-1 again and apply so reload + export verifies persisted new order
    const shot1BoxAfterUndo = await page.getByTestId("shot-node-shot-1").boundingBox();
    const shot2BoxAfterUndo = await page.getByTestId("shot-node-shot-2").boundingBox();
    if (shot1BoxAfterUndo && shot2BoxAfterUndo) {
      await page.mouse.move(
        shot2BoxAfterUndo.x + shot2BoxAfterUndo.width / 2,
        shot2BoxAfterUndo.y + shot2BoxAfterUndo.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(shot1BoxAfterUndo.x, shot1BoxAfterUndo.y + shot1BoxAfterUndo.height / 2, {
        steps: 12,
      });
      await page.mouse.up();
    }
    await expect(applyOrderBtn).toBeEnabled();
    await applyOrderBtn.click();
    await page.getByTestId("reorder-confirm-btn").click();

    // 6. Enter 3D Director Stage -> verify swappable PiP, 2D schematic label, save custom camera & shot switch persistence
    await page.getByTestId("shot-node-shot-1").click();
    await page.getByTestId("view-tab-stage3d").click();
    await expect(page.getByTestId("stage3d-viewport")).toBeVisible();
    await expect(page.getByTestId("stage3d-pip-monitor")).toBeVisible();
    await expect(page.getByTestId("control-pack-schematic-badge")).toContainText("2D 投影示意图");

    // Swap PiP <-> Main into Director framing mode
    await page.getByTestId("stage3d-pip-swap-btn").click();
    await expect(page.getByTestId("stage3d-pip-monitor")).toHaveAttribute("data-pip-role", "observer");
    await expect(page.getByTestId("stage3d-pip-monitor")).toContainText("观察俯视图");

    // Set exact camera position, target, and FOV, then save to First Keyframe
    await page.getByTestId("director-cam-pos-x").fill("1.8");
    await page.getByTestId("director-cam-pos-y").fill("2.1");
    await page.getByTestId("director-cam-pos-z").fill("4.9");
    await page.getByTestId("director-cam-target-x").fill("0.2");
    await page.getByTestId("director-cam-target-y").fill("1.3");
    await page.getByTestId("director-cam-target-z").fill("-0.4");
    await page.getByTestId("director-cam-fov-slider").fill("38");
    await page.getByTestId("set-first-keyframe-btn").click();
    await expect(page.getByTestId("director-cam-save-notice")).toBeVisible();

    // Switch to another shot and back -> camera position, target & FOV must be preserved
    await page.getByTestId("stage3d-next-shot-btn").click();
    await page.getByTestId("stage3d-prev-shot-btn").click();
    await expect(page.getByTestId("director-cam-pos-x")).toHaveValue("1.8");
    await expect(page.getByTestId("director-cam-pos-z")).toHaveValue("4.9");
    await expect(page.getByTestId("director-cam-fov-readout")).toContainText("38°");

    // 7. Full page reload -> verify 3D camera, uploaded thumbnail, canvas character, and reordered export sequence all persist
    await page.reload();
    await expect(page.getByTestId("stage3d-viewport")).toBeVisible();
    // After reload, select shot-1 via stage3d shot switcher or canvas and verify camera
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("shot-thumb-shot-1")).toBeVisible();
    await page.getByTestId("shot-node-shot-1").click();
    await page.getByTestId("view-tab-stage3d").click();
    await expect(page.getByTestId("director-cam-pos-x")).toHaveValue("1.8");
    await expect(page.getByTestId("director-cam-pos-z")).toHaveValue("4.9");
    await expect(page.getByTestId("director-cam-fov-readout")).toContainText("38°");

    // Verify S1 character persists
    await page.getByTestId("view-tab-library").click();
    await page.getByTestId("l0-tab-PROJECT").click();
    await expect(page.getByTestId("project-char-card-char-pack-2")).toBeVisible();

    // Verify S4 Export matches reordered sequence (shot-2 before shot-1) and keeps character refs
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    const rowIds = await page
      .locator('[data-testid^="export-shot-row-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
    expect(rowIds[0]).toBe("export-shot-row-shot-2");
    expect(rowIds[1]).toBe("export-shot-row-shot-1");
    expect(rowIds).toHaveLength(20);
    await expect(page.getByTestId("export-shot-row-shot-1")).toContainText("橘猫");

    expect(pageErrors).toEqual([]);
  });

  test("Phase 1A F1 & F8 acceptance: default project reload restores bound blue first frame, rejects 8-byte corrupt PNG, and preserves original frame after adding ref image", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    const redPngBuffer = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const bluePngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgcPgPAAGDAUDj26nXAAAAAElFTkSuQmCC";
    const bluePngBuffer = Buffer.from(bluePngBase64, "base64");
    const bluePngDataUrl = `data:image/png;base64,${bluePngBase64}`;
    const corrupt8BytePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    // Open default project (/studio) without importing any other ID
    await page.goto("/studio");
    await expect(page.getByTestId("storyboard-canvas")).toBeVisible();
    await page.getByTestId("shot-node-shot-1").click();

    // Switch shot-1 to I2V so first frame slot is active
    await page.getByTestId("studio-d4-mode").click();
    await page.getByRole("option", { name: /图生视频|I2V/i }).click();

    // Upload red first frame, then replace with blue first frame
    const [redChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByTestId("studio-bind-first-frame-btn").click(),
    ]);
    await redChooser.setFiles({ name: "red-first.png", mimeType: "image/png", buffer: redPngBuffer });
    await expect(page.getByTestId("shot-thumb-shot-1")).toBeVisible();

    const [blueChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByTestId("studio-bind-first-frame-btn").click(),
    ]);
    await blueChooser.setFiles({ name: "blue-first.png", mimeType: "image/png", buffer: bluePngBuffer });
    await expect(page.getByTestId("studio-linked-assets")).toContainText("blue-first");

    // F8: Attempt to replace valid blue PNG with 8-byte corrupt PNG header -> rejected & blue preserved
    const [corruptChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByTestId("studio-bind-first-frame-btn").click(),
    ]);
    await corruptChooser.setFiles({
      name: "corrupt-8bytes.png",
      mimeType: "image/png",
      buffer: corrupt8BytePng,
    });
    await expect(page.getByTestId("studio-drop-guardrail-alert")).toBeVisible();
    await expect(page.getByTestId("studio-linked-assets")).toContainText("blue-first");
    await expect(page.getByTestId("studio-linked-assets")).not.toContainText("corrupt-8bytes");
    const naturalWidthBeforeReload = await page
      .locator('[data-testid="shot-thumb-shot-1"] img')
      .first()
      .evaluate((el: HTMLImageElement) => el.naturalWidth);
    expect(naturalWidthBeforeReload).toBeGreaterThan(0);

    // F1: Reload default project -> blue first frame MUST remain bound and renderable (not "未绑定")
    await page.reload();
    await expect(page.getByTestId("storyboard-canvas")).toBeVisible();
    await expect(page.getByTestId("shot-thumb-shot-1")).toBeVisible();
    await expect(page.getByTestId("studio-linked-assets")).toContainText("blue-first");
    const naturalWidthAfterReload = await page
      .locator('[data-testid="shot-thumb-shot-1"] img')
      .first()
      .evaluate((el: HTMLImageElement) => el.naturalWidth);
    expect(naturalWidthAfterReload).toBeGreaterThan(0);

    // Add a reference image AFTER reload -> original blue first frame MUST survive in UI and Export!
    const [refChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByTestId("studio-quick-link-ref-btn").click(),
    ]);
    await refChooser.setFiles({ name: "extra-ref.png", mimeType: "image/png", buffer: redPngBuffer });
    await expect(page.getByTestId("studio-linked-assets")).toContainText("blue-first");
    await expect(page.getByTestId("studio-linked-assets")).toContainText("extra-ref");

    // Reload a second time and inspect /export to confirm durable persistence of BOTH images
    await page.reload();
    await expect(page.getByTestId("shot-thumb-shot-1")).toBeVisible();
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-shot-row-shot-1")).toBeVisible();
    const imgSrcAfterSecondReload = await page
      .getByTestId("view-tab-studio")
      .click()
      .then(() =>
        page
          .locator('[data-testid="shot-thumb-shot-1"] img')
          .first()
          .getAttribute("src"),
      );
    expect(imgSrcAfterSecondReload).toBe(bluePngDataUrl);

    expect(pageErrors).toEqual([]);
  });

  test("Phase 1A F2, F3, F4 & F7 acceptance: continuity uses latest blue last_frame, project defaultSpecs I2V matches S2/S4, 3D spawns only bound CharacterPack, and legacy placeholder never emits @Image1", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    const redPngDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const bluePngDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgcPgPAAGDAUDj26nXAAAAAElFTkSuQmCC";

    const testProject = {
      id: "proj-e2e-f2-f3-f4-f7",
      name: { zh: "契约一致性验收工程", en: "Contract Parity Acceptance" },
      version: "0.1.0",
      defaultSpecs: {
        input_mode: "i2v",
        aspect_ratio: "9:16",
      },
      characters: [
        {
          id: "aa",
          name: { zh: "角色甲", en: "Role Alpha" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          refs: [],
          vrmParams: { ageStage: "adult", heightMeters: 1.78 },
        },
        {
          id: "bb",
          name: { zh: "角色乙", en: "Role Beta" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          refs: [],
          vrmParams: { ageStage: "teen", heightMeters: 1.56 },
        },
      ],
      scenes: [],
      shots: [
        {
          id: "shot-f3-f4",
          name: { zh: "镜1：继承I2V与单绑乙", en: "Shot 1: Inherit I2V & Role B" },
          elements: ["D3.SHOT.STD.medium"],
          specs: {},
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
        {
          id: "shot-f2-src",
          name: { zh: "镜2：旧红控制包+蓝尾帧", en: "Shot 2: Red ControlPack + Blue Last" },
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
          id: "shot-f2-next",
          name: { zh: "镜3：续镜2尾帧", en: "Shot 3: Continues Shot 2" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: {},
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
        {
          id: "shot-f7-legacy",
          name: { zh: "镜4：旧占位地址", en: "Shot 4: Legacy Placeholder" },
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
          { shotId: "shot-f3-f4", startSec: 0, durationSec: 5, trackIndex: 0 },
          { shotId: "shot-f2-src", startSec: 5, durationSec: 5, trackIndex: 0 },
          { shotId: "shot-f2-next", startSec: 10, durationSec: 5, trackIndex: 0 },
          { shotId: "shot-f7-legacy", startSec: 15, durationSec: 5, trackIndex: 0 },
        ],
      },
      canvasBindings: {
        assets: [
          {
            id: "card-for-b",
            kind: "asset",
            label: "独立卡片-乙",
            characterPackId: "bb",
            elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
          },
          {
            id: "img-blue-first",
            kind: "image",
            label: "蓝首帧",
            imageUri: bluePngDataUrl,
          },
          {
            id: "img-blue-last",
            kind: "image",
            label: "蓝尾帧",
            imageUri: bluePngDataUrl,
          },
          {
            id: "img-old-placeholder",
            kind: "image",
            label: "旧占位卡",
            imageUri: "zsx://canvas-asset/old-img",
          },
        ],
        edges: [
          { id: "e-card-b", source: "card-for-b", target: "shot-f3-f4", portType: "subject" },
          { id: "e-first-1", source: "img-blue-first", target: "shot-f3-f4", portType: "first_frame" },
          { id: "e-last-2", source: "img-blue-last", target: "shot-f2-src", portType: "last_frame" },
          { id: "e-cont-3", source: "shot-f2-src", target: "shot-f2-next", portType: "first_frame" },
          { id: "e-old-4", source: "img-old-placeholder", target: "shot-f7-legacy", portType: "first_frame" },
        ],
      },
    };

    await page.goto("/export");
    await expect(page.getByTestId("export-view")).toBeVisible();
    await page.getByTestId("export-import-archive-input").setInputFiles({
      name: "f2-f3-f4-f7.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(testProject), "utf8"),
    });

    // F3 & F7 on S4 Export
    await expect(page.getByTestId("export-shot-row-shot-f3-f4")).toContainText("@Image1");
    await expect(page.getByTestId("export-shot-row-shot-f7-legacy")).not.toContainText("@Image1");

    // Navigate to S2 Studio
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("storyboard-canvas")).toBeVisible();

    // F3 on S2 Studio: Shot 1 inherits I2V, shows thumbnail and @Image1
    await page.getByTestId("shot-node-shot-f3-f4").click();
    await expect(page.getByTestId("studio-d4-mode")).toHaveAttribute("data-value", "i2v");
    await expect(page.getByTestId("shot-thumb-shot-f3-f4")).toBeVisible();
    await expect(page.getByTestId("compiled-prompt")).toContainText("@Image1");

    // F2 on S2 Studio: Shot 3 inherits Shot 2's latest blue last_frame (not stale red controlPack)
    const shot3ThumbSrc = await page
      .locator('[data-testid="shot-thumb-shot-f2-next"] img')
      .first()
      .getAttribute("src");
    expect(shot3ThumbSrc).toBe(bluePngDataUrl);

    // F7 on S2 Studio: Shot 4 with zsx://canvas-asset/old-img shows rebind badge, no thumbnail, no @Image1
    await page.getByTestId("shot-node-shot-f7-legacy").click();
    await expect(page.getByTestId("shot-thumb-shot-f7-legacy")).toHaveCount(0);
    await expect(page.getByTestId("linked-asset-rebind-img-old-placeholder")).toBeVisible();
    await expect(page.getByTestId("compiled-prompt")).not.toContainText("@Image1");

    // F4 on S3 3D Stage: Shot 1 bound ONLY to card-for-b -> only 角色乙 on stage (NOT 角色甲)
    await page.getByTestId("shot-node-shot-f3-f4").click();
    await page.getByTestId("view-tab-stage3d").click();
    await expect(page.getByTestId("stage3d-viewport")).toBeVisible();
    await expect(page.getByTestId("stage3d-viewport")).toContainText("角色乙");
    await expect(page.getByTestId("stage3d-viewport")).not.toContainText("角色甲");

    expect(pageErrors).toEqual([]);
  });

  test("Phase 1A F5 & F6 acceptance: 1440x900 Director safe frame renders full inscribed 9:16 rect and PiP projects exact 9:16 viewBox", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/stage3d");
    await expect(page.getByTestId("stage3d-viewport")).toBeVisible();

    // F6: In default Observer mode, 9:16 Director PiP SVG has exact 9:16 viewBox & CSS aspect ratio
    const pipSvg = page.getByTestId("stage3d-pip-svg");
    await expect(pipSvg).toBeVisible();
    const viewBox = await pipSvg.getAttribute("viewBox");
    expect(viewBox).toBe("0 0 108 192");
    const pipBox = await pipSvg.boundingBox();
    expect(pipBox).not.toBeNull();
    if (pipBox) {
      expect(pipBox.width).toBeGreaterThan(70);
      expect(pipBox.height).toBeGreaterThan(120);
      expect(Math.abs(pipBox.width / pipBox.height - 9 / 16)).toBeLessThan(0.02);
    }

    // F5: Swap to Director Main mode -> safe frame has substantial non-collapsed 9:16 inscribed dimensions
    await page.getByTestId("stage3d-pip-swap-btn").click();
    const safeFrameBox = page.getByTestId("stage3d-director-safeframe-box");
    await expect(safeFrameBox).toBeVisible();
    const rect = await safeFrameBox.boundingBox();
    expect(rect).not.toBeNull();
    if (rect) {
      expect(rect.width).toBeGreaterThan(200);
      expect(rect.height).toBeGreaterThan(350);
      expect(Math.abs(rect.width / rect.height - 9 / 16)).toBeLessThan(0.02);
    }

    expect(pageErrors).toEqual([]);
  });

  test("Phase 1A P1 Director framing parity: 16:9 and 9:16 edge actors match between Director PiP and Main safe frame without FOV leakage", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    const fixedCam = {
      keyframes: [
        { timeSec: 0, position: [0, 1.2, 4], target: [0, 1.2, 0], fovDeg: 45, rollDeg: 0 },
        { timeSec: 5, position: [0, 1.2, 4], target: [0, 1.2, 0], fovDeg: 45, rollDeg: 0 },
      ],
    };

    const compositionProject = {
      id: "qa-16x9-and-9x16-camera-landmarks",
      name: { zh: "主副取景边界一致回归工程", en: "Director Main vs PiP Framing Parity" },
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "edge-16x9",
          name: { zh: "16:9 边缘入画 (x=2.3m)", en: "16:9 Edge In-Frame" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
          cameraPath: fixedCam,
          stageBlocking: [
            { actorId: "cast-a", position: [0, 0, 0], rotationYDeg: 0, poseId: "idle" },
            { actorId: "cast-b", position: [2.3, 0, 0], rotationYDeg: 0, poseId: "idle" },
          ],
        },
        {
          id: "outside-16x9",
          name: { zh: "16:9 出画对照 (x=10m)", en: "16:9 Outside Control" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
          cameraPath: fixedCam,
          stageBlocking: [
            { actorId: "cast-a", position: [0, 0, 0], rotationYDeg: 0, poseId: "idle" },
            { actorId: "cast-b", position: [10, 0, 0], rotationYDeg: 0, poseId: "idle" },
          ],
        },
        {
          id: "edge-9x16",
          name: { zh: "9:16 边缘入画 (x=0.75m)", en: "9:16 Edge In-Frame" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: { input_mode: "t2v", aspect_ratio: "9:16" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
          cameraPath: fixedCam,
          stageBlocking: [
            { actorId: "cast-a", position: [0, 0, 0], rotationYDeg: 0, poseId: "idle" },
            { actorId: "cast-b", position: [0.75, 0, 0], rotationYDeg: 0, poseId: "idle" },
          ],
        },
        {
          id: "outside-9x16",
          name: { zh: "9:16 出画对照 (x=2.3m)", en: "9:16 Outside Control" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: { input_mode: "t2v", aspect_ratio: "9:16" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
          cameraPath: fixedCam,
          stageBlocking: [
            { actorId: "cast-a", position: [0, 0, 0], rotationYDeg: 0, poseId: "idle" },
            { actorId: "cast-b", position: [2.3, 0, 0], rotationYDeg: 0, poseId: "idle" },
          ],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        tracks: [{ index: 0, kind: "video", label: "Video Track" }],
        clips: [
          { shotId: "edge-16x9", startSec: 0, durationSec: 5, trackIndex: 0 },
          { shotId: "outside-16x9", startSec: 5, durationSec: 5, trackIndex: 0 },
          { shotId: "edge-9x16", startSec: 10, durationSec: 5, trackIndex: 0 },
          { shotId: "outside-9x16", startSec: 15, durationSec: 5, trackIndex: 0 },
        ],
      },
    };

    await page.goto("/export");
    await expect(page.getByTestId("export-view")).toBeVisible();
    await page.getByTestId("export-import-archive-input").setInputFiles({
      name: "composition-parity.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(compositionProject), "utf8"),
    });
    await expect(page.getByTestId("export-shot-row-edge-16x9")).toBeVisible();

    await page.getByTestId("view-tab-stage3d").click();
    await expect(page.getByTestId("stage3d-viewport")).toBeVisible();

    // 1. 16:9 edge-16x9 in Observer mode: verify PiP shows cast-b head near 89% width (inside frame)
    const pipSvg = page.getByTestId("stage3d-pip-svg");
    await expect(pipSvg).toBeVisible();
    expect(await pipSvg.getAttribute("viewBox")).toBe("0 0 240 135");
    const pip16x9HeadXs = await pipSvg
      .locator("circle")
      .evaluateAll((els) => els.map((el) => Number(el.getAttribute("cx") ?? "0") / 240));
    expect(pip16x9HeadXs).toHaveLength(2);
    expect(pip16x9HeadXs[1]!).toBeGreaterThan(0.84);
    expect(pip16x9HeadXs[1]!).toBeLessThan(0.95);

    // 2. Swap to Director Main mode -> capture safe-frame right-edge strip for edge-16x9 vs outside-16x9
    await page.getByTestId("stage3d-pip-swap-btn").click();
    const safeBox = page.getByTestId("stage3d-director-safeframe-box");
    await expect(safeBox).toBeVisible();
    await expect(page.getByTestId("director-cam-fov-readout")).toContainText("45°");

    // Wait a couple of animation frames so WebGL renders with compensated FOV
    await page.waitForTimeout(300);
    const box16x9 = await safeBox.boundingBox();
    expect(box16x9).not.toBeNull();
    expect(Math.abs(box16x9!.width / box16x9!.height - 16 / 9)).toBeLessThan(0.02);

    // Clip to right 30% of safe frame (where cast-b at x=2.3m sits around 89% width, away from PiP overlay)
    const rightStrip16x9 = {
      x: Math.round(box16x9!.x + box16x9!.width * 0.72),
      y: Math.round(box16x9!.y + box16x9!.height * 0.25),
      width: Math.round(box16x9!.width * 0.25),
      height: Math.round(box16x9!.height * 0.65),
    };
    const edge16x9Buf = await page.screenshot({ clip: rightStrip16x9 });

    // Switch to outside-16x9 (cast-b moved to x=10m) while staying in Director Main mode
    await page.getByTestId("stage3d-next-shot-btn").click();
    await page.waitForTimeout(300);
    const outside16x9Buf = await page.screenshot({ clip: rightStrip16x9 });

    // Crucial P1 assertion: cast-b at x=2.3m MUST be visibly inside the 16:9 safe frame, so pixels MUST differ from x=10m
    expect(Buffer.compare(edge16x9Buf, outside16x9Buf)).not.toBe(0);

    // Verify logical FOV did not leak to canvas overscan FOV (~70.5°) on save
    await page.getByTestId("set-first-keyframe-btn").click();
    await expect(page.getByTestId("director-cam-fov-readout")).toContainText("45°");

    // 3. Switch to 9:16 portrait pair: edge-9x16 (x=0.75m) vs outside-9x16 (x=2.3m)
    await page.getByTestId("stage3d-next-shot-btn").click();
    await page.waitForTimeout(300);
    const box9x16 = await safeBox.boundingBox();
    expect(box9x16).not.toBeNull();
    expect(Math.abs(box9x16!.width / box9x16!.height - 9 / 16)).toBeLessThan(0.02);

    const rightStrip9x16 = {
      x: Math.round(box9x16!.x + box9x16!.width * 0.72),
      y: Math.round(box9x16!.y + box9x16!.height * 0.25),
      width: Math.round(box9x16!.width * 0.25),
      height: Math.round(box9x16!.height * 0.65),
    };
    const edge9x16Buf = await page.screenshot({ clip: rightStrip9x16 });

    await page.getByTestId("stage3d-next-shot-btn").click();
    await page.waitForTimeout(300);
    const outside9x16Buf = await page.screenshot({ clip: rightStrip9x16 });
    expect(Buffer.compare(edge9x16Buf, outside9x16Buf)).not.toBe(0);

    expect(pageErrors).toEqual([]);
  });

  test("top-bar project import and real disk blob downloads (.zsx-manifest.json & .zsx.json) complete without interruption", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/");
    await expect(page.getByTestId("topbar-import-project-btn")).toBeVisible();

    // Build a real >350 KB valid PNG data URL (360×240 noisy RGBA) so BOTH
    // .zsx-manifest.json and .zsx.json exceed 350 KB, exercising Chromium's async
    // blob download stream and ensuring deferred URL.revokeObjectURL never aborts it.
    const width = 360;
    const height = 240;
    const rawScanlines = Buffer.alloc(height * (1 + width * 4));
    let seed = 0x12345678;
    for (let y = 0; y < height; y += 1) {
      const rowOffset = y * (1 + width * 4);
      rawScanlines[rowOffset] = 0; // filter None
      for (let x = 0; x < width; x += 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const px = rowOffset + 1 + x * 4;
        rawScanlines[px] = seed & 0xff;
        rawScanlines[px + 1] = (seed >>> 8) & 0xff;
        rawScanlines[px + 2] = (seed >>> 16) & 0xff;
        rawScanlines[px + 3] = 255;
      }
    }
    const crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
    const pngChunk = (type: string, data: Buffer): Buffer => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      const typeBuf = Buffer.from(type, "ascii");
      const body = Buffer.concat([typeBuf, data]);
      let crc = 0xffffffff;
      for (const b of body) {
        crc = crcTable[(crc ^ b) & 0xff]! ^ (crc >>> 8);
      }
      const crcBuf = Buffer.alloc(4);
      crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
      return Buffer.concat([len, body, crcBuf]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    const largePngBuf = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk("IHDR", ihdr),
      pngChunk("IDAT", deflateSync(rawScanlines, { level: 1 })),
      pngChunk("IEND", Buffer.alloc(0)),
    ]);
    const largePngDataUrl = `data:image/png;base64,${largePngBuf.toString("base64")}`;
    expect(largePngDataUrl.length).toBeGreaterThan(350_000);

    const archivePayload = {
      id: "proj-e2e-real-download",
      name: { zh: "真实下载回归工程", en: "Real Download Regression" },
      version: "0.1.0",
      defaultSpecs: {
        input_mode: "i2v",
        aspect_ratio: "16:9",
      },
      characters: [],
      scenes: [],
      shots: [
        {
          id: "shot-dl-1",
          name: { zh: "下载测试镜", en: "Download Test Shot" },
          elements: ["D1.ROLE.ANIMAL.cat_orange", "D3.SHOT.STD.medium", "D3.MOVE.DOLLY.push_in"],
          specs: { input_mode: "i2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        tracks: [{ index: 0, kind: "video", label: "Video Track" }],
        clips: [{ shotId: "shot-dl-1", startSec: 0, durationSec: 5, trackIndex: 0 }],
      },
      canvasBindings: {
        assets: [
          {
            id: "img-dl-first",
            kind: "image",
            label: "下载测试首帧",
            imageUri: largePngDataUrl,
          },
        ],
        edges: [
          {
            id: "edge:img-dl-first->shot-dl-1:first_frame",
            source: "img-dl-first",
            target: "shot-dl-1",
            portType: "first_frame",
          },
        ],
      },
    };

    // 1. Import directly from the top bar while on Library (1 资产)
    await page.getByTestId("topbar-import-project-input").setInputFiles({
      name: "proj-e2e-real-download.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(archivePayload), "utf8"),
    });

    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("studio-project-title")).toContainText("真实下载回归工程");

    // 2. Navigate to /export and verify BOTH real blob downloads finish cleanly on disk
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await expect(page.getByTestId("export-download-manifest")).toBeEnabled();
    await expect(page.getByTestId("export-download-archive")).toBeEnabled();

    const [manifestDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("export-download-manifest").click(),
    ]);
    expect(await manifestDownload.failure()).toBeNull();
    expect(manifestDownload.suggestedFilename()).toBe("proj-e2e-real-download.zsx-manifest.json");
    const manifestPath = await manifestDownload.path();
    expect(manifestPath).not.toBeNull();
    const manifestJson = JSON.parse(readFileSync(manifestPath!, "utf8")) as {
      projectId: string;
      shots: Array<{
        shotId: string;
        references?: Array<{ role: string; uri: string }>;
      }>;
    };
    expect(manifestJson.projectId).toBe("proj-e2e-real-download");
    expect(manifestJson.shots).toHaveLength(1);
    expect(manifestJson.shots[0]!.shotId).toBe("shot-dl-1");
    expect(
      manifestJson.shots[0]!.references?.find((r) => r.role === "first_frame")?.uri,
    ).toBe(largePngDataUrl);

    const [archiveDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("export-download-archive").click(),
    ]);
    expect(await archiveDownload.failure()).toBeNull();
    expect(archiveDownload.suggestedFilename()).toBe("proj-e2e-real-download.zsx.json");
    const archivePath = await archiveDownload.path();
    expect(archivePath).not.toBeNull();
    const archiveText = readFileSync(archivePath!, "utf8");
    expect(archiveText.length).toBeGreaterThan(350_000);
    const downloadedArchive = JSON.parse(archiveText) as {
      id: string;
      canvasBindings?: { assets?: Array<{ id: string; imageUri?: string }> };
    };
    expect(downloadedArchive.id).toBe("proj-e2e-real-download");
    expect(
      downloadedArchive.canvasBindings?.assets?.find((a) => a.id === "img-dl-first")?.imageUri,
    ).toBe(largePngDataUrl);

    expect(pageErrors).toEqual([]);
  });

  test("3D TransformControls stays StrictMode-safe across A -> B -> A actor switches (3 -> 3 -> 3 listeners, zero document leak, mouse drag responsive)", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.addInitScript(() => {
      const map = new Map<EventTarget, Array<{ type: string; fn: EventListenerOrEventListenerObject; name: string }>>();
      (window as unknown as { __zsxGizmoPtrMap: typeof map }).__zsxGizmoPtrMap = map;
      const origAdd = EventTarget.prototype.addEventListener;
      const origRem = EventTarget.prototype.removeEventListener;
      EventTarget.prototype.addEventListener = function (type, fn, opts) {
        if ((type === "pointerdown" || type === "pointermove" || type === "pointerup") && fn) {
          let list = map.get(this);
          if (!list) {
            list = [];
            map.set(this, list);
          }
          const fnName = typeof fn === "function" ? fn.name || "anon" : "obj";
          list.push({ type, fn, name: fnName });
        }
        return origAdd.call(this, type, fn, opts);
      };
      EventTarget.prototype.removeEventListener = function (type, fn, opts) {
        if ((type === "pointerdown" || type === "pointermove" || type === "pointerup") && fn) {
          const list = map.get(this);
          if (list) {
            const idx = list.findIndex((entry) => entry.type === type && entry.fn === fn);
            if (idx >= 0) {
              list.splice(idx, 1);
            }
          }
        }
        return origRem.call(this, type, fn, opts);
      };
    });

    const dualActorProject = {
      id: "proj-e2e-strictmode-gizmo",
      name: { zh: "双演员手柄 StrictMode 回归", en: "Dual Actor Gizmo StrictMode Regression" },
      version: "0.1.0",
      defaultSpecs: { input_mode: "t2v", aspect_ratio: "16:9" },
      characters: [
        {
          id: "actor-a",
          name: { zh: "演员甲", en: "Actor A" },
          elements: ["D1.ROLE.HUMAN.GENDER.woman"],
          refs: [],
          vrmParams: { ageStage: "adult", heightMeters: 1.66 },
        },
        {
          id: "actor-b",
          name: { zh: "演员乙", en: "Actor B" },
          elements: ["D1.ROLE.HUMAN.GENDER.man"],
          refs: [],
          vrmParams: { ageStage: "adult", heightMeters: 1.78 },
        },
      ],
      scenes: [],
      shots: [
        {
          id: "shot-dual-1",
          name: { zh: "双人站位镜", en: "Dual Blocking Shot" },
          characterPackIds: ["actor-a", "actor-b"],
          elements: ["D3.SHOT.STD.medium", "D3.MOVE.STATIC.locked"],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        tracks: [{ index: 0, kind: "video", label: "Video Track" }],
        clips: [{ shotId: "shot-dual-1", startSec: 0, durationSec: 5, trackIndex: 0 }],
      },
    };

    const countTransformListeners = () =>
      page.evaluate(() => {
        const map = (
          window as unknown as {
            __zsxGizmoPtrMap: Map<EventTarget, Array<{ type: string; name: string }>>;
          }
        ).__zsxGizmoPtrMap;
        let boundCount = 0;
        let docCount = 0;
        for (const [target, list] of map.entries()) {
          for (const item of list) {
            if (
              item.name === "bound onPointerDown" ||
              item.name === "bound onPointerHover" ||
              item.name === "bound onPointerUp" ||
              item.name === "bound onPointerMove"
            ) {
              boundCount += 1;
              if (target === document) {
                docCount += 1;
              }
            }
          }
        }
        return { boundCount, docCount };
      });

    await page.goto("/");
    await page.getByTestId("topbar-import-project-input").setInputFiles({
      name: "proj-e2e-strictmode-gizmo.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(dualActorProject), "utf8"),
    });
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await page.getByTestId("view-tab-stage3d").click();

    const stage = page.getByTestId("stage3d-viewport");
    await expect(stage).toBeVisible();
    await expect(stage.locator("canvas")).toBeVisible();

    const btnA = stage.getByRole("button", { name: "演员甲", exact: true });
    const btnB = stage.getByRole("button", { name: "演员乙", exact: true });
    await expect(btnA).toBeVisible();
    await expect(btnB).toBeVisible();

    // Switch A -> B -> A under React 19 StrictMode: active TransformControls listeners must stay 3 -> 3 -> 3 with 0 on document
    for (const actor of [btnA, btnB, btnA]) {
      await actor.click();
      await expect(actor).toHaveAttribute("aria-pressed", "true");
      await expect.poll(countTransformListeners).toEqual({ boundCount: 3, docCount: 0 });
    }

    // Real mouse drag on Actor A's gizmo X-axis must respond after A -> B -> A switch.
    // Project Actor A's +X gizmo arrow midpoint using the default Observer camera
    // (position [3.2, 2.2, 4.4], target [0, 0, 0], fov 45deg) so the very first pointerdown
    // hits the red X-axis handle directly without accidentally orbiting the camera.
    const xInput = stage.getByTestId("actor-pos-x-input");
    const zInput = stage.getByTestId("actor-pos-z-input");
    const xBefore = Number(await xInput.inputValue());
    const zBefore = Number(await zInput.inputValue());
    const canvasBox = await stage.locator("canvas").boundingBox();
    expect(canvasBox).not.toBeNull();

    const projectObserverPoint = (world: [number, number, number]): { x: number; y: number } => {
      const cam: [number, number, number] = [3.2, 2.2, 4.4];
      const fLen = Math.hypot(cam[0], cam[1], cam[2]);
      const fwd: [number, number, number] = [-cam[0] / fLen, -cam[1] / fLen, -cam[2] / fLen];
      // right = normalize(fwd x [0, 1, 0]) = normalize(-fwd.z, 0, fwd.x)
      const rLen = Math.hypot(-fwd[2], fwd[0]);
      const right: [number, number, number] = [-fwd[2] / rLen, 0, fwd[0] / rLen];
      // up = right x fwd
      const up: [number, number, number] = [
        right[1] * fwd[2] - right[2] * fwd[1],
        right[2] * fwd[0] - right[0] * fwd[2],
        right[0] * fwd[1] - right[1] * fwd[0],
      ];
      const v: [number, number, number] = [world[0] - cam[0], world[1] - cam[1], world[2] - cam[2]];
      const cx = v[0] * right[0] + v[1] * right[1] + v[2] * right[2];
      const cy = v[0] * up[0] + v[1] * up[1] + v[2] * up[2];
      const cz = v[0] * fwd[0] + v[1] * fwd[1] + v[2] * fwd[2];
      const tanHalfFov = Math.tan((45 * Math.PI) / 360);
      const aspect = canvasBox!.width / canvasBox!.height;
      const ndcX = cx / (cz * tanHalfFov * aspect);
      const ndcY = cy / (cz * tanHalfFov);
      return {
        x: canvasBox!.x + (ndcX * 0.5 + 0.5) * canvasBox!.width,
        y: canvasBox!.y + (0.5 - ndcY * 0.5) * canvasBox!.height,
      };
    };

    const startPt = projectObserverPoint([xBefore + 0.55, 0, zBefore]);
    const endPt = projectObserverPoint([xBefore + 1.35, 0, zBefore]);
    await page.mouse.move(startPt.x, startPt.y);
    await page.waitForTimeout(80);
    await page.mouse.down();
    await page.mouse.move(endPt.x, endPt.y, { steps: 8 });
    await page.waitForTimeout(80);
    await page.mouse.up();
    await page.waitForTimeout(100);

    const xAfter = Number(await xInput.inputValue());
    expect(Math.abs(xAfter - xBefore)).toBeGreaterThan(0.1);
    expect(pageErrors).toEqual([]);
  });
});
