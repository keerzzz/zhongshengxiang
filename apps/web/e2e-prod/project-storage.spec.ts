import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

for (const locks of [true, false]) {
  test(`localStorage protects the last project with ${locks ? "a competing tab" : "no Web Locks"}`, async ({ context, page }) => {
    await context.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", { value: undefined });
    });
    await page.goto("/studio", { waitUntil: "networkidle" });
    const original = "橘猫跃上石阶";
    const draft = "橘猫回望灯影";
    await page.getByTestId("compiler-freetext-input").fill(original);
    await page.getByTestId("studio-save-project-btn").click();
    await expect(page.getByTestId("studio-save-toast")).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("zsx-projects-v1"))).toContain('"mediaManifest"');
    const saved = await page.evaluate(() => localStorage.getItem("zsx-projects-v1"));
    expect(saved).toContain(original);

    const other = await context.newPage();
    if (!locks) {
      await page.close();
      await other.addInitScript(() => {
        Object.defineProperty(navigator, "locks", { value: undefined });
      });
    }
    await other.goto("/studio", { waitUntil: "networkidle" });
    const text = other.getByTestId("compiler-freetext-input");
    await expect(text).toHaveValue(original);
    await text.fill(draft);
    await other.getByTestId("studio-save-project-btn").click();
    await expect(other.getByTestId("studio-persist-memory-warning")).toBeVisible();
    await expect(other.getByTestId("studio-save-toast")).toHaveCount(0);
    await expect(text).toHaveValue(draft);
    expect(await other.evaluate(() => localStorage.getItem("zsx-projects-v1"))).toBe(saved);

    if (locks) {
      await page.close();
      await other.waitForFunction(async () =>
        !(await navigator.locks.query()).held?.some(lock => lock.name === "zsx-localstorage:zsx-projects-v1"));
      await other.getByTestId("studio-persist-retry-btn").click();
      await expect(other.getByTestId("studio-save-toast")).toBeVisible();
      await expect(other.getByTestId("studio-persist-memory-warning")).toHaveCount(0);
      await other.reload({ waitUntil: "networkidle" });
      await expect(text).toHaveValue(draft);
    } else {
      await other.getByTestId("studio-persist-backup-btn").click();
      const [file] = await Promise.all([
        other.waitForEvent("download"),
        other.getByTestId("export-download-archive").click(),
      ]);
      const archive = JSON.parse(readFileSync(await file.path(), "utf8"));
      expect(archive.shots[0].freeText.zh).toBe(draft);
      expect(await other.evaluate(() => localStorage.getItem("zsx-projects-v1"))).toBe(saved);
    }
  });
}
