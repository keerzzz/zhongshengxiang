import { expect, test, type Page } from "@playwright/test";

const preset = (page: Page) =>
  page.getByRole("button", { name: /一键试用「古镇雪夜橘猫」|Apply «Snowy Alley Orange Cat»/ });
const opener = (page: Page, name: string) =>
  page.getByRole("banner").getByRole("button", { name, exact: true });

async function switchToEnglish(page: Page) {
  await page.getByTestId("view-tab-settings").click();
  await page.getByTestId("settings-lang-en").click();
  await page.getByTestId("view-tab-library").click();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
});

test.describe("Library drawers", () => {
  test.use({ viewport: { width: 900, height: 780 } });

  for (const [name, close] of [
    ["目录筛选", "关闭抽屉"],
    ["Compiler", "Close"],
  ] as const) {
    test(
      name + " takes keyboard focus, keeps it inside and returns it on Escape",
      async ({ page }) => {
        if (name === "Compiler") await switchToEnglish(page);
        const trigger = opener(page, name);
        await trigger.press("Enter");
        const drawer = page.getByRole("dialog", { name, exact: true });
        await expect(drawer.getByRole("button", { name: close, exact: true })).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await expect(drawer.locator(":focus")).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(drawer).toBeHidden();
        await expect(trigger).toBeFocused();
      },
    );
  }

  for (const dismiss of ["Escape", "Control+k", "Enter"]) {
    test(dismiss + " dismisses the command palette before the directory", async ({ page }) => {
      const trigger = opener(page, "目录筛选");
      await trigger.click();
      const directory = page.getByRole("dialog", { name: "目录筛选" });
      await expect(directory).toBeVisible();
      await page.keyboard.press("Control+k");
      const palette = page.getByRole("dialog", { name: "快速命令面板" });
      await expect(palette.getByRole("combobox")).toBeFocused();
      await page.keyboard.press(dismiss);
      await expect(palette).toBeHidden();
      await expect(directory).toBeVisible();
      await expect(directory.locator(":focus")).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(directory).toBeHidden();
      await expect(trigger).toBeFocused();
    });
  }

  test("the English workbench title fits beside the project actions at breakpoints", async ({
    page,
  }) => {
    await switchToEnglish(page);
    const banner = page.getByRole("banner");
    const title = banner.getByRole("heading", { name: "Lexicon Workbench" });
    for (const width of [640, 767, 768, 900, 1024]) {
      await page.setViewportSize({ width, height: 780 });
      await expect(title).toBeVisible();
      expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await banner.getByTestId("topbar-import-project-btn").click({ trial: true });
    }
  });

  test("crossing 1280 twice resets the drawer and leaves the other side usable", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1279, height: 800 });
    await opener(page, "编译台").click();
    await expect(page.getByRole("dialog", { name: "编译台" })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole("complementary", { name: "编译台" })).toBeVisible();
    await page.setViewportSize({ width: 1279, height: 800 });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await opener(page, "目录筛选").click();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page.getByRole("dialog", { name: "目录筛选" })).toBeVisible();
  });

  test("clearing the last selection restores focus to the remaining compiler trigger", async ({
    page,
  }) => {
    await preset(page).click();
    await page.getByTestId("dock-open-compiler-btn").press("Enter");
    const compiler = page.getByRole("dialog", { name: "编译台" });
    await compiler.getByRole("button", { name: "清空", exact: true }).press("Enter");
    await expect(compiler.getByRole("button", { name: "关闭抽屉" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(opener(page, "编译台")).toBeFocused();
  });

  test("a nested modal cannot block the page after its panel disappears", async ({ page }) => {
    await preset(page).click();
    await opener(page, "编译台").click();
    await page.getByTestId("compiler-ai-refine-btn").click();
    await expect(page.locator("dialog[open]")).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(
      page.getByRole("complementary", { name: "编译台", includeHidden: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 900, height: 780 });
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await opener(page, "编译台").click();
    await expect(page.getByRole("dialog", { name: "编译台" })).toBeVisible();
  });

  test("history navigation back to the library does not reopen the compiler", async ({ page }) => {
    await page.getByTestId("view-tab-settings").click();
    await page.getByTestId("view-tab-library").click();
    await opener(page, "编译台").click();
    await expect(page.getByRole("dialog", { name: "编译台" })).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("settings-view")).toBeVisible();
    await page.goForward();
    await expect(page.getByTestId("library-filter-header")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("searchbox").click();
  });

  test("project assets cannot queue a directory for the next tab", async ({ page }) => {
    await page.getByTestId("l0-tab-PROJECT").click();
    const directory = opener(page, "目录筛选");
    if ((await directory.isVisible()) && (await directory.isEnabled())) await directory.click();
    await page.getByTestId("l0-tab-D1").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("searchbox").click();
  });
});

for (const [width, height] of [
  [375, 667],
  [390, 844],
] as const) {
  test.describe(`Library preset at ${width}×${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

    test.beforeEach(async ({ page }) => {
      if (width === 390) await switchToEnglish(page);
      await preset(page).tap();
      await expect(page.getByTestId("selection-dock")).toBeVisible();
    });

    test("search and dock actions stay within reach", async ({ page }) => {
      const dock = page.getByTestId("selection-dock");
      await expect(page.getByRole("searchbox")).toBeInViewport({ ratio: 0.99 });
      for (const action of ["copy-prompt", "save-pack", "open-compiler", "clear"]) {
        await expect(dock.getByTestId("dock-" + action + "-btn")).toBeInViewport({ ratio: 0.99 });
      }
      await dock.getByTestId("dock-save-pack-btn").tap();
      await page.getByTestId("pack-cancel-btn").tap();
      await dock.getByTestId("dock-copy-prompt-btn").tap();
      await dock.getByTestId("dock-open-compiler-btn").tap();
      const compiler = page.getByRole("dialog", { name: /编译台|Compiler/ });
      await expect(compiler.getByTestId("copy-prompt-btn")).toBeEnabled();
      const prompt = await compiler.getByTestId("compiled-prompt").innerText();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(prompt);
      await compiler.getByRole("button", { name: /^(关闭抽屉|Close)$/ }).tap();
      await dock.getByTestId("dock-clear-btn").tap();
      await expect(dock).toBeHidden();
    });

    test("the final result can be selected above the dock", async ({ page }) => {
      // Only a window of results is mounted. Reach the real end before choosing the last card.
      const grid = page.getByTestId("element-grid-scroll");
      await expect(grid).toBeVisible();
      await grid.hover({ position: { x: 5, y: 5 } });
      await expect
        .poll(async () => {
          await page.mouse.wheel(0, 1_000_000);
          return grid.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
        })
        .toBeLessThanOrEqual(1);
      const last = grid.getByRole("article").last().locator("button[aria-pressed]");
      await expect(last).toHaveAttribute("aria-pressed", "false");
      await last.tap({ timeout: 5_000 });
      await expect(last).toHaveAttribute("aria-pressed", "true");
    });
  });
}

test("desktop collapse and restore keep the compiled result available", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await preset(page).click();
  const prompt = page.getByTestId("compiled-prompt");
  await expect(prompt).not.toBeEmpty();
  const before = await prompt.innerText();
  await page.getByTestId("toggle-right-inspector-btn").click();
  await expect(prompt).toBeHidden();
  await page.getByTestId("dock-copy-prompt-btn").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(before);
  await page.getByTestId("dock-open-compiler-btn").click();
  await expect(page.getByTestId("selection-dock")).toBeHidden();
  await expect(prompt).toHaveText(before);
});
