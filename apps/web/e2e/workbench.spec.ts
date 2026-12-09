import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

function attachErrorCollector(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  return errors;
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

    // One-click resolve conflict restores copy buttons
    await page.getByRole("button", { name: /一键解除冲突/ }).click();
    await expect(page.locator('[data-compiler-blocked="true"]')).toHaveCount(0);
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

  test("v0.2/v0.3 studio asset bindings: quick-links ref image into Kling/Seedance prompts, locks Veo to 8s, and removes on unlink", async ({
    page,
  }) => {
    const pageErrors = attachErrorCollector(page);
    await page.goto("/studio");

    const linkedPanel = page.getByTestId("studio-linked-assets");
    await expect(linkedPanel).toBeVisible();
    await expect(linkedPanel).toContainText("橘猫");

    // Link a reference image card via Inspector quick button -> Kling renders @Image1
    await page.getByTestId("studio-quick-link-ref-btn").click();
    await expect(linkedPanel).toContainText("参考图 1");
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

    // Wait for full >= 4,337 active elements (4,351 total minus 14 deprecated SND.SYNTAX.*) / >= 114-recipe local lexicon
    await expect(page.getByText(/本地全量词库/)).toBeVisible();
    const rcpTabText = (await page.getByTestId("l0-tab-RCP").textContent()) ?? "";
    const rcpCount = Number(rcpTabText.replace(/\D+/g, ""));
    expect(rcpCount).toBeGreaterThanOrEqual(114);
    const d1TabText = (await page.getByTestId("l0-tab-D1").textContent()) ?? "";
    const d1Count = Number(d1TabText.replace(/\D+/g, ""));
    expect(d1Count).toBeGreaterThan(100);

    // D4 section starts collapsed by default with 1-line summary
    await expect(page.getByTestId("d4-collapsible-trigger")).toContainText("16:9");
    await expect(page.locator("#zsx-d4-mode")).toHaveCount(0);

    // 1. Recipe Browser (all recipes) + theme group filtering
    await page.getByTestId("l0-tab-RCP").click();
    const recipeGrid = page.getByTestId("recipe-browser-grid");
    await expect(recipeGrid).toBeVisible();
    await expect(recipeGrid).toContainText(`共 ${rcpCount} 条配方`);
    await page.getByTestId("taxonomy-rcp-双人互动").click();
    await expect(recipeGrid).toContainText("共 8 条配方");

    // 2. Unified D1 -> Characters -> Humans -> L3 grandchild pills (wrapped + expandable beyond 12)
    await page.getByTestId("l0-tab-D1").click();
    await page.getByTestId("taxonomy-l1-D1.ROLE").click();
    await page.getByTestId("taxonomy-l2-人类").click();
    const l3Bar = page.getByTestId("taxonomy-l3-bar");
    await expect(l3Bar).toBeVisible();
    await expect(l3Bar).toContainText("年龄段");
    await expect(l3Bar).toContainText("职业·公共安全与军警");
    const expandL3Btn = page.getByTestId("taxonomy-l3-expand-btn");
    await expect(expandL3Btn).toBeVisible();
    await expandL3Btn.click();
    await expect(l3Bar).toContainText("收起");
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
    await expect(assetsView).toContainText("青少年");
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

    // Full reload must restore non-default project (NOT fallback to demo project)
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
});
