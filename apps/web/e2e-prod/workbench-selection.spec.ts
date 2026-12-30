import { expect, test, type Page } from "@playwright/test";

const selected = (page: Page, id: string) => page.locator(`[data-inspect-element-id="${id}"]`);

async function selectElement(page: Page, id: string) {
  await page.getByRole("searchbox").fill(id);
  await page.locator(`[data-element-id="${id}"] button[aria-pressed]`).click();
  await expect(selected(page, id)).toBeVisible();
}

test("undo restores the last shot size until a preset replaces the selection", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  const close = "D3.SHOT.STD.close_up";
  const medium = "D3.SHOT.STD.medium";
  const selectedSection = page.getByTestId("compiler-selected-section");
  const prompt = page.getByTestId("compiled-prompt");
  const undo = page.getByTestId("undo-cardinality-replace-btn");

  await selectElement(page, close);
  const closePrompt = await prompt.innerText();
  await selectElement(page, medium);
  await expect(selected(page, close)).toHaveCount(0);
  await expect(prompt).not.toHaveText(closePrompt);
  await undo.click();
  await expect(selected(page, close)).toBeVisible();
  await expect(selected(page, medium)).toHaveCount(0);
  await expect(prompt).toHaveText(closePrompt);

  await selectElement(page, medium);
  await expect(undo).toBeVisible();
  await page.getByRole("button", { name: "一键试用「古镇雪夜橘猫」" }).click();
  await expect(selectedSection.locator("[data-inspect-element-id]")).toHaveCount(8);
  await expect(selected(page, "D1.ROLE.ANIMAL.cat_orange")).toBeVisible();
  expect(await page.getByTestId("cardinality-notice").count()).toBe(0);
  expect(await undo.count()).toBe(0);
  await expect(selected(page, close)).toHaveCount(0);
  await expect(selected(page, medium)).toHaveCount(0);
  await expect(prompt).toContainText("橘猫");
  await page.getByTestId("copy-prompt-btn").click();
  const presetPrompt = await prompt.innerText();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(presetPrompt);
});

for (const locale of ["zh", "en"] as const) {
  test("dock removes a card from its own subject in " + locale, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });
    if (locale === "en") {
      await page.getByTestId("view-tab-settings").click();
      await page.getByTestId("settings-lang-en").click();
      await page.getByTestId("view-tab-library").click();
    }
    const man = "D1.ROLE.HUMAN.GENDER.man";
    const woman = "D1.ROLE.HUMAN.GENDER.woman";
    const smile = "D1.ACT.EXPR.BASIC.JOY.smile_soft";
    const dock = page.getByTestId("selection-dock");
    const chip = (id: string) => dock.locator('[data-dock-chip-id="' + id + '"]');
    const remove = (id: string) => dock.locator('[data-dock-remove-id="' + id + '"]');
    const find = async (id: string) => {
      await page.getByRole("searchbox").fill(id);
      return page.locator('[data-element-id="' + id + '"] button[aria-pressed]');
    };
    await (await find(man)).click();
    await (await find(woman)).waitFor();
    await page.getByTestId("new-subject-action-" + woman).click();
    await remove(man).click();
    await expect(chip(man)).toHaveCount(0);
    await expect(chip(woman)).toBeVisible();

    await dock.getByTestId("dock-clear-btn").click();
    await (await find(man)).click();
    await (await find(smile)).click();
    await (await find(woman)).waitFor();
    await page.getByTestId("new-subject-action-" + woman).click();
    await (await find(smile)).click();
    await expect(chip(smile)).toHaveCount(2);
    const subject = locale === "en" ? "Subject #" : "主体 #";
    const prefix = locale === "en" ? "Remove " : "移除要素 ";
    const removeSmile = (index: number) =>
      page.getByRole("button", {
        name: prefix + smile + " (" + subject + index + ")",
        exact: true,
      });
    const inspectSmile = (index: number) =>
      chip(smile)
        .filter({ has: removeSmile(index) })
        .locator("[data-dock-inspect-id]");
    await inspectSmile(1).click();
    await expect(page.getByTestId("detail-toggle-select-btn")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByTestId("detail-close-footer-btn").click();
    await inspectSmile(2).click();
    await page.getByTestId("detail-toggle-select-btn").click();
    await expect(chip(smile)).toHaveCount(1);
    await expect(removeSmile(1)).toBeVisible();
    await page.getByTestId("detail-toggle-select-btn").click();
    await page.getByTestId("detail-close-footer-btn").click();
    await expect(chip(smile)).toHaveCount(2);
    await removeSmile(1).click();
    await expect(chip(smile)).toHaveCount(1);
    await dock.getByTestId("dock-copy-prompt-btn").click();
    await dock.getByTestId("dock-open-compiler-btn").click();
    const first = page.getByTestId("subject-group-subject-1");
    const second = page.getByTestId("subject-group-subject-2");
    await expect(first.locator('[data-remove-element-id="' + smile + '"]')).toHaveCount(0);
    await expect(second.locator('[data-remove-element-id="' + smile + '"]')).toHaveCount(1);
    const prompt = await page.getByTestId("compiled-prompt").innerText();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(prompt);
  });
}

test("resolving selected element conflicts invalidates the prior replacement undo", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  const sun = "D3.LIGHT.SUN.noon_hard";
  const moon = "D3.LIGHT.NIGHT.cool_moonlight";
  const undo = page.getByTestId("undo-cardinality-replace-btn");
  const copy = page.getByTestId("copy-prompt-btn");

  await selectElement(page, sun);
  await selectElement(page, moon);
  await selectElement(page, "D3.SHOT.STD.close_up");
  await selectElement(page, "D3.SHOT.STD.medium");
  await expect(undo).toBeVisible();
  await expect(copy).toBeDisabled();
  await page.getByRole("button", { name: /一键解除冲突/ }).click();
  expect(await undo.count()).toBe(0);
  await expect(selected(page, sun)).toHaveCount(0);
  await expect(selected(page, moon)).toHaveCount(0);
  await expect(selected(page, "D3.SHOT.STD.medium")).toBeVisible();
  await expect(copy).toBeEnabled();
});
