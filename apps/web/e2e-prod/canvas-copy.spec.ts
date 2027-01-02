import { expect, test } from "@playwright/test";
import { ProjectSchema } from "@zsx/spec";

test.use({ serviceWorkers: "block" });

test("canvas copy uses the clicked shot's adoption and requires a target for repeated clips", async ({
  page, baseURL,
}) => {
  page.on("pageerror", error => { throw error; });
  const origin = new URL(baseURL!).origin;
  await page.context().route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.method() !== "GET" || url.pathname.startsWith("/api/")) {
      await route.abort();
      throw new Error("Unexpected request during offline copy");
    }
    await route.continue();
  });

  const drafts = { A: "白鸽掠过钟楼。", B: "小船停在岸边。", C: "一盏灯挂在窗边。" };
  const boat = "蓝色帆船驶入薄雾，水面漾开一道银光。";
  const first = "红灯笼在风中轻轻摇晃。";
  const second = "窗边的纸灯熄灭，月光落在窗台上。";
  const project = ProjectSchema.parse({
    id: "canvas-copy", name: "画布复制", version: "0.1.0", characters: [], scenes: [],
    shots: Object.entries(drafts).map(([id, zh]) => ({
      id, name: id, targetModel: "kling", durationSec: 5, elements: [], keyframes: [],
      specs: { input_mode: "t2v", aspect_ratio: "9:16" }, freeText: { zh },
    })),
    timeline: {
      fps: 24,
      clips: [["A", "a"], ["B", "b"], ["C", "c-first"], ["C", "c-second"]].map(
        ([shotId, clipId], index) => ({ shotId, clipId, startSec: index * 5, durationSec: 5 }),
      ),
    },
  });
  const el = (id: string) => page.getByTestId(id);
  const node = (id: string) => el("shot-node-" + id);
  const selected = el("storyboard-canvas").locator('[data-shot-id][data-selected="true"]');
  const prompt = el("compiled-prompt");
  const clip = el("studio-clip-select");
  const toast = el("studio-camera-sync-toast");
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const copy = (id: string) => node(id).getByRole("button", { name: "复制提示词", exact: true }).click();

  async function adopt(draft: string, text: string) {
    await expect(prompt).toContainText(draft);
    await el("compiler-ai-refine-btn").click();
    await expect(el("ai-refine-baseline-preview")).toContainText(draft);
    if (await el("ai-refine-editor").isHidden()) await el("ai-refine-edit-toggle").click();
    await el("ai-refine-editor").fill(text);
    await expect(el("ai-refine-stream-output")).toHaveText(text);
    await el("ai-refine-confirm-final").check();
    await el("ai-refine-adopt-btn").click();
    await expect(el("compiler-ai-adopted-badge")).toBeVisible();
    await expect(prompt).toHaveText(text);
  }

  await page.goto("/");
  await el("topbar-import-project-input").setInputFiles({
    name: "canvas-copy.zsx.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(project)),
  });
  await node("B").click();
  await adopt(drafts.B, boat);
  await node("C").click();
  // Adopt in reverse order so the target is neither the first clip nor the latest edit.
  await clip.selectOption("c-second");
  await adopt(drafts.C, second);
  await clip.selectOption("c-first");
  await adopt(drafts.C, first);

  await node("A").click();
  await expect(prompt).toContainText(drafts.A);
  const current = await prompt.innerText();
  await copy("A");
  await expect(toast).toHaveText("已复制镜头「A」提示词");
  expect(await clipboard()).toBe(current);

  await expect(selected).toHaveAttribute("data-shot-id", "A");
  await copy("B");
  await expect(toast).toHaveText("已复制镜头「B」提示词");
  expect(await clipboard()).toBe(boat);
  await expect(selected).toHaveAttribute("data-shot-id", "A");
  await expect(prompt).toHaveText(current);

  await copy("C");
  await expect(toast).toHaveText("请选定要复制的时间线片段。");
  await expect(toast).toBeVisible();
  expect(await clipboard()).toBe(boat);
  await expect(selected).toHaveAttribute("data-shot-id", "A");

  await node("C").click();
  await clip.selectOption("c-first");
  await expect(prompt).toHaveText(first);
  await clip.selectOption("c-second");
  await expect(prompt).toHaveText(second);
  await expect(el("compiler-ai-adopted-badge")).toBeVisible();
  await copy("C");
  await expect(toast).toHaveText("已复制镜头「C」提示词");
  expect(await clipboard()).toBe(second);
  await expect(clip).toHaveValue("c-second");
});
