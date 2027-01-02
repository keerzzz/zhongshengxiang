import { expect, test, type Locator, type Page } from "@playwright/test";
import { buildT17UmbrellaProject } from "../../../scripts/c-phase-c-fixtures.mjs";

interface CopyOp {
  text: string;
  ok: () => void;
  fail: () => void;
}

declare global {
  interface Window {
    copyOps?: CopyOp[];
  }
}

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

for (const width of [1024, 1440]) {
  test(`clearing the dock at ${width} keeps a visible keyboard focus target`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await preset(page).click();
    const trigger = width < 1280 ? opener(page, "编译台") : page.getByTestId("toggle-right-inspector-btn");
    if (width >= 1280) await trigger.click();
    await page.getByTestId("dock-clear-btn").press("Enter");
    await expect(page.getByTestId("selection-dock")).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveCSS("outline-width", "2px");
    await trigger.press("Enter");
    await expect(page.getByTestId("compiler-model-switcher")).toBeVisible();
  });
}

test("reduced motion retains immediate disclosure state without rotating the chevron over time", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const trigger = page.getByTestId("d4-collapsible-trigger");
  const arrow = trigger.locator("svg.lucide-chevron-down");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(arrow).not.toHaveCSS("transition-duration", "0s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await trigger.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(arrow).toHaveCSS("transition-duration", "0s");
});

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

async function openCopyScenario(
  page: Page,
  options: {
    width: number;
    height: number;
    theme: "dark" | "light";
    locale: "zh-CN" | "en-US";
    clipboard: "controlled" | "missing";
  },
) {
  const { width, height, theme, locale, clipboard } = options;
  await page.setViewportSize({ width, height });
  await page.addInitScript(
    ({ theme, locale, clipboard }) => {
      localStorage.setItem("zsx-color-scheme", theme);
      localStorage.setItem("zsx-locale", locale);
      const ops: CopyOp[] = [];
      window.copyOps = ops;
      if (clipboard === "controlled") {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: (text: string) =>
              new Promise<void>((resolve, reject) => {
                ops.push({
                  text,
                  ok: resolve,
                  fail: () => reject(new DOMException("Fixture", "NotAllowedError")),
                });
              }),
          },
        });
      } else {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
      }
    },
    { theme, locale, clipboard },
  );
  await page.goto("/", { waitUntil: "networkidle" });
  await preset(page).click();
  if (width < 1280) await page.getByTestId("dock-open-compiler-btn").click();
  const button = page.getByTestId("copy-prompt-btn");
  await expect(button).toBeVisible();
  const panel = button.locator("xpath=ancestor::aside");
  await expect(panel).toBeVisible();
  return { button, panel };
}

async function copyOpCount(page: Page) {
  return page.evaluate(() => window.copyOps?.length ?? 0);
}

async function settleCopy(page: Page, index: number, outcome: "ok" | "fail") {
  await page.evaluate(
    ({ index, outcome }) => {
      const op = window.copyOps?.[index];
      if (!op) throw new Error(`copyOps[${index}] is missing`);
      op[outcome]();
    },
    { index, outcome },
  );
}

async function copyOpText(page: Page, index: number) {
  return page.evaluate((index) => {
    const op = window.copyOps?.[index];
    if (!op) throw new Error(`copyOps[${index}] is missing`);
    return op.text;
  }, index);
}

async function panelMetrics(panel: Locator) {
  return panel.evaluate((el) => {
    const button = el.querySelector('[data-testid="copy-prompt-btn"]')!.getBoundingClientRect();
    return {
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      bottomGap: el.getBoundingClientRect().bottom - button.bottom,
    };
  });
}

async function placeCopyButtonAtGap(page: Page, panel: Locator, gap: number) {
  const frame = await panel.boundingBox();
  expect(frame).not.toBeNull();
  await page.mouse.move(frame!.x + 90, frame!.y + frame!.height * 0.6);
  const start = await panelMetrics(panel);
  const dy = Math.round(gap - start.bottomGap);
  await page.mouse.wheel(0, dy);
  await expect
    .poll(async () => Math.abs((await panelMetrics(panel)).bottomGap - gap))
    .toBeLessThan(2);
}

async function visibleRect(locator: Locator) {
  return locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    let top = Math.max(0, box.top);
    let bottom = Math.min(window.innerHeight, box.bottom);
    let left = Math.max(0, box.left);
    let right = Math.min(window.innerWidth, box.right);
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      const rect = parent.getBoundingClientRect();
      if (style.overflowY !== "visible") {
        top = Math.max(top, rect.top + parent.clientTop);
        bottom = Math.min(bottom, rect.top + parent.clientTop + parent.clientHeight);
      }
      if (style.overflowX !== "visible") {
        left = Math.max(left, rect.left + parent.clientLeft);
        right = Math.min(right, rect.left + parent.clientLeft + parent.clientWidth);
      }
    }
    return {
      w: Math.round(box.width),
      h: Math.round(box.height),
      visibleW: Math.round(Math.max(0, right - left)),
      visibleH: Math.round(Math.max(0, bottom - top)),
    };
  });
}

async function scrollSnapshot(page: Page) {
  return page.evaluate(() => {
    const panel = document
      .querySelector('[data-testid="copy-prompt-btn"]')
      ?.closest("aside");
    const others: Array<{ tag: string; id: string; scrollTop: number }> = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("*"))) {
      if (panel && (el === panel || panel.contains(el))) continue;
      const style = getComputedStyle(el);
      if (style.overflowY === "auto" || style.overflowY === "scroll") {
        others.push({
          tag: el.tagName,
          id: el.getAttribute("data-testid") ?? el.id ?? "",
          scrollTop: el.scrollTop,
        });
      }
    }
    return {
      windowY: window.scrollY,
      docTop: document.scrollingElement?.scrollTop ?? 0,
      bodyTop: document.body.scrollTop,
      others,
    };
  });
}

async function expectFallbackVisible(
  page: Page,
  panel: Locator,
  trigger: Locator,
  options: { expectMinimalScroll?: boolean } = {},
) {
  const alert = page.getByRole("alert").filter({ hasText: /未能复制|Could not copy/ });
  const textarea = page.getByRole("textbox", { name: /未能复制|Could not copy/ });
  await expect(alert).toHaveCount(1);
  await expect(textarea).toHaveCount(1);
  await expect(trigger).toBeFocused();
  await expect(page.getByText(/^(已复制|Copied)( |$)/)).toHaveCount(0);

  const triggerRect = await visibleRect(trigger);
  expect(triggerRect.h).toBeGreaterThan(0);
  expect(triggerRect.visibleH).toBe(triggerRect.h);
  const alertRect = await visibleRect(alert);
  const textRect = await visibleRect(textarea);
  expect(alertRect.h).toBeGreaterThan(0);
  expect(alertRect.visibleH).toBe(alertRect.h);
  expect(textRect.h).toBeGreaterThan(0);
  expect(textRect.visibleH).toBe(textRect.h);

  if (options.expectMinimalScroll) {
    const slack = await panel.evaluate((el) => {
      const wrapper = el.querySelector('[role="alert"]')!.parentElement!;
      const rect = el.getBoundingClientRect();
      return rect.top + el.clientTop + el.clientHeight - wrapper.getBoundingClientRect().bottom;
    });
    expect(slack).toBeGreaterThanOrEqual(-0.5);
    expect(slack).toBeLessThanOrEqual(2.5);
  }
  return { alert, textarea };
}

test.describe("Copy rejection feedback visibility", () => {
  for (const theme of ["dark", "light"] as const) {
    for (const locale of ["zh-CN", "en-US"] as const) {
      for (const [width, height] of [
        [1440, 900],
        [1024, 680],
      ] as const) {
        test(`wheel boundary reveals feedback without Tab (${theme}, ${locale}, ${width}x${height})`, async ({
          page,
        }) => {
          const { button, panel } = await openCopyScenario(page, {
            width,
            height,
            theme,
            locale,
            clipboard: "controlled",
          });
          await placeCopyButtonAtGap(page, panel, 40);
          const beforeMetrics = await panelMetrics(panel);
          const beforeScroll = await scrollSnapshot(page);
          const box = await button.boundingBox();
          expect(box).not.toBeNull();
          await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
          await expect.poll(() => copyOpCount(page)).toBe(1);
          await settleCopy(page, 0, "fail");

          const { alert, textarea } = await expectFallbackVisible(page, panel, button, {
            expectMinimalScroll: true,
          });
          await expect(textarea).toHaveValue(await copyOpText(page, 0));
          expect(
            await textarea.evaluate(
              (el) => el instanceof HTMLTextAreaElement && el.readOnly,
            ),
          ).toBe(true);

          const afterMetrics = await panelMetrics(panel);
          expect(afterMetrics.scrollTop).toBeGreaterThan(beforeMetrics.scrollTop);
          expect(afterMetrics.scrollTop - beforeMetrics.scrollTop).toBeLessThanOrEqual(110);
          const afterScroll = await scrollSnapshot(page);
          expect(afterScroll.others).toEqual(beforeScroll.others);
          expect(afterScroll.windowY).toBe(beforeScroll.windowY);
          expect(afterScroll.docTop).toBe(beforeScroll.docTop);
          expect(afterScroll.bodyTop).toBe(beforeScroll.bodyTop);

          // The feedback stays visible and focus stays on the trigger; no Tab recovery is needed.
          await page.waitForTimeout(150);
          const settled = await visibleRect(alert);
          expect(settled.visibleH).toBe(settled.h);
          await expect(button).toBeFocused();
        });
      }
    }
  }

  for (const scenario of [
    { width: 1440, height: 900, theme: "dark" as const, locale: "zh-CN" as const },
    { width: 1024, height: 680, theme: "light" as const, locale: "en-US" as const },
  ]) {
    test(`normal on-screen position reveals feedback with only a minimal local scroll (${scenario.width}x${scenario.height})`, async ({
      page,
    }) => {
      const { button, panel } = await openCopyScenario(page, {
        ...scenario,
        clipboard: "controlled",
      });
      await placeCopyButtonAtGap(page, panel, 100);
      const beforeMetrics = await panelMetrics(panel);
      const beforeScroll = await scrollSnapshot(page);
      await button.click();
      await expect.poll(() => copyOpCount(page)).toBe(1);
      await settleCopy(page, 0, "fail");
      await expectFallbackVisible(page, panel, button, { expectMinimalScroll: true });
      const afterMetrics = await panelMetrics(panel);
      expect(afterMetrics.scrollTop).toBeGreaterThanOrEqual(beforeMetrics.scrollTop);
      expect(afterMetrics.scrollTop - beforeMetrics.scrollTop).toBeLessThanOrEqual(110);
      const afterScroll = await scrollSnapshot(page);
      expect(afterScroll.others).toEqual(beforeScroll.others);
      expect(afterScroll.windowY).toBe(beforeScroll.windowY);
      expect(afterScroll.docTop).toBe(beforeScroll.docTop);
    });
  }

  for (const scenario of [
    { width: 1440, height: 900, theme: "dark" as const, locale: "zh-CN" as const },
    { width: 1024, height: 680, theme: "light" as const, locale: "en-US" as const },
  ]) {
    test(`missing Clipboard API still reveals the fallback without fake success (${scenario.width}x${scenario.height})`, async ({
      page,
    }) => {
      const { button, panel } = await openCopyScenario(page, {
        ...scenario,
        clipboard: "missing",
      });
      await placeCopyButtonAtGap(page, panel, 40);
      const beforeMetrics = await panelMetrics(panel);
      const beforeScroll = await scrollSnapshot(page);
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await expectFallbackVisible(page, panel, button, { expectMinimalScroll: true });
      expect(await copyOpCount(page)).toBe(0);
      const afterMetrics = await panelMetrics(panel);
      expect(afterMetrics.scrollTop).toBeGreaterThan(beforeMetrics.scrollTop);
      const afterScroll = await scrollSnapshot(page);
      expect(afterScroll.others).toEqual(beforeScroll.others);
      expect(afterScroll.windowY).toBe(beforeScroll.windowY);
    });
  }

  test("delayed rejection, rapid retries and stale receipts keep only the latest outcome", async ({
    page,
  }) => {
    const { button, panel } = await openCopyScenario(page, {
      width: 1440,
      height: 900,
      theme: "dark",
      locale: "zh-CN",
      clipboard: "controlled",
    });
    await placeCopyButtonAtGap(page, panel, 40);
    const promptButton = button;
    const paramsButton = page.getByTestId("copy-params-btn");
    const alert = page.getByRole("alert").filter({ hasText: /未能复制|Could not copy/ });
    const fallback = page.getByRole("textbox", { name: /未能复制|Could not copy/ });

    // Pending rejection does not show anything early; a rapid retry supersedes the first attempt.
    await promptButton.click();
    await expect.poll(() => copyOpCount(page)).toBe(1);
    await expect(alert).toHaveCount(0);
    await expect(fallback).toHaveCount(0);
    await paramsButton.click();
    await expect.poll(() => copyOpCount(page)).toBe(2);

    // The newest attempt fails: its fallback becomes visible at the wheel boundary and keeps focus.
    await settleCopy(page, 1, "fail");
    await expectFallbackVisible(page, panel, paramsButton, { expectMinimalScroll: true });
    await expect(fallback).toHaveValue(await copyOpText(page, 1));
    const failedText = await copyOpText(page, 1);

    // A stale success from the superseded attempt must neither report success nor clear the fallback.
    await settleCopy(page, 0, "ok");
    await page.waitForTimeout(100);
    await expect(fallback).toHaveValue(failedText);
    await expect(page.getByText(/^(已复制|Copied)( |$)/)).toHaveCount(0);

    // A fresh confirmed success replaces the fallback exactly once.
    await promptButton.click();
    await expect.poll(() => copyOpCount(page)).toBe(3);
    await expect(fallback).toHaveCount(0);
    await settleCopy(page, 2, "ok");
    await expect(page.getByText(/^(已复制|Copied)( |$)/)).toHaveCount(1);
    await expect(fallback).toHaveCount(0);

    // A stale failure after a newer confirmed success is ignored.
    await promptButton.click();
    await paramsButton.click();
    await expect.poll(() => copyOpCount(page)).toBe(5);
    await settleCopy(page, 4, "ok");
    await expect(page.getByText(/^(已复制|Copied)( |$)/)).toHaveCount(1);
    await settleCopy(page, 3, "fail");
    await page.waitForTimeout(100);
    await expect(alert).toHaveCount(0);
    await expect(fallback).toHaveCount(0);
    await expect(page.getByText(/^(已复制|Copied)( |$)/)).toHaveCount(1);
  });

  test("real shot switching discards stale copy feedback from the previous shot", async ({ page }) => {
    await page.addInitScript(() => {
      const ops: CopyOp[] = [];
      window.copyOps = ops;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: (text: string) =>
            new Promise<void>((resolve, reject) => {
              ops.push({
                text,
                ok: resolve,
                fail: () => reject(new DOMException("Fixture", "NotAllowedError")),
              });
            }),
        },
      });
    });
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByTestId("topbar-import-project-input").setInputFiles({
      name: "t17-umbrella.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(buildT17UmbrellaProject(), null, 2), "utf8"),
    });
    await expect(page.getByTestId("studio-view")).toBeVisible();

    const finalized = page.getByTestId("shot-node-shot-1").first();
    const second = page.getByTestId("shot-node-shot-2").first();
    const third = page.getByTestId("shot-node-shot-3").first();
    const prompt = page.getByTestId("compiled-prompt");
    const copy = page.getByTestId("copy-prompt-btn");
    const success = page.getByText(/^(已复制|Copied)( |$)/);
    const fallback = page.getByRole("textbox", { name: /未能复制|Could not copy/ });
    const alert = page.getByRole("alert").filter({ hasText: /未能复制|Could not copy/ });

    await finalized.click();
    await expect(copy).toBeDisabled();
    expect(await copyOpCount(page)).toBe(0);

    for (const [from, to, outcome, index] of [
      [second, third, "ok", 0],
      [third, second, "fail", 1],
    ] as const) {
      await from.click();
      const previousPrompt = await prompt.innerText();
      await copy.click();
      await expect.poll(() => copyOpCount(page)).toBe(index + 1);
      await to.click();
      await expect(prompt).not.toHaveText(previousPrompt);
      await settleCopy(page, index, outcome);
      await page.waitForTimeout(100);
      await expect(success).toHaveCount(0);
      await expect(alert).toHaveCount(0);
      await expect(fallback).toHaveCount(0);
    }
  });

  test("blocked conflicts still disable copy entries and never request a write or show feedback", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const ops: CopyOp[] = [];
      window.copyOps = ops;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: (text: string) =>
            new Promise<void>((resolve, reject) => {
              ops.push({
                text,
                ok: resolve,
                fail: () => reject(new DOMException("Fixture", "NotAllowedError")),
              });
            }),
        },
      });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    const choose = async (id: string) => {
      await page.getByRole("searchbox").fill(id);
      await page.locator(`[data-element-id="${id}"] button[aria-pressed]`).click();
    };
    await choose("D3.LIGHT.SUN.noon_hard");
    await choose("D3.LIGHT.NIGHT.cool_moonlight");
    await expect(page.locator("[data-compiler-blocked=true]")).toBeVisible();
    for (const id of ["copy-prompt-btn", "copy-params-btn", "copy-full-btn"]) {
      const control = page.getByTestId(id);
      await expect(control).toBeDisabled();
      await control.evaluate((el) => {
        if (!(el instanceof HTMLButtonElement)) throw new Error("Expected a button element");
        el.click();
      });
    }
    await page.waitForTimeout(100);
    expect(await copyOpCount(page)).toBe(0);
    await expect(page.getByRole("textbox", { name: /未能复制|Could not copy/ })).toHaveCount(0);
    await expect(page.getByText(/^(已复制|Copied)( |$)/)).toHaveCount(0);
    await expect(page.getByText(/存在 blocked 冲突|Resolve blocked conflicts/)).toHaveCount(1);
  });
});
