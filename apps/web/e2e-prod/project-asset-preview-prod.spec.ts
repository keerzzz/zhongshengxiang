import { readFileSync } from "node:fs";
import { parseProjectArchiveText } from "@zsx/spec";
import { expect, test } from "@playwright/test";
import { buildT17UmbrellaProject } from "../../../scripts/c-phase-c-fixtures.mjs";

test("checking media rights shows embedded card images without fetching remote references or changing them", async ({
  page,
  baseURL,
}) => {
  const requests: string[] = [];
  const origin = new URL(baseURL!).origin;
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol.startsWith("http") && url.origin !== origin) {
      requests.push(url.href);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto("/");
  const image = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 4;
    return canvas.toDataURL("image/png");
  });
  const project = buildT17UmbrellaProject();
  const ref = (id: string, uri: string) => [{ id, kind: "image", role: "front", uri }];
  project.characters[0].refs = ref("remote-char", "https://example.invalid/portrait.png");
  project.characters[1].refs = ref("local-char", image);
  project.scenes[0].refs = ref("remote-scene", "https://example.invalid/scene-rain.jpg");
  project.scenes.push(
    { ...project.scenes[0], id: "local", refs: ref("local-scene", image) },
    { ...project.scenes[0], id: "broken", refs: ref("broken", "data:image/png;base64,AAAA") },
  );
  project.canvasBindings = {
    assets: [{ id: "remote", kind: "image", label: "Linked", imageUri: "https://example.invalid/frame.png" }],
    edges: [],
  };
  project.mediaAssets = [
    {
      id: "patch",
      kind: "video",
      uri: "data:video/mp4;base64,MDAwMGZ0eXBpc29t",
      license_status: "unknown",
    },
  ];
  const el = (id: string) => page.getByTestId(id);
  await el("topbar-import-project-input").setInputFiles({
    name: "local.zsx.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(el("studio-view")).toBeVisible();
  await el("view-tab-library").click();
  await el("l0-tab-PROJECT").click();
  await el("project-media-license-patch").click();
  await page.getByRole("option", { name: "restricted", exact: true }).click();
  await expect(el("project-media-license-patch")).toContainText("restricted");
  expect(requests).toEqual([]);
  for (const id of [
    "project-char-img-char-a",
    "project-scene-img-scene-alley",
    "project-scene-img-broken",
  ]) {
    await expect(el(id.replace("-img-", "-card-"))).toBeVisible();
    await expect(el(id)).toHaveCount(0);
  }
  for (const id of ["project-char-img-char-b", "project-scene-img-local"]) {
    await expect(el(id)).toBeVisible();
    await expect(el(id)).toHaveJSProperty("naturalWidth", 8);
  }
  await el("view-tab-export").click();
  const [archive] = await Promise.all([
    page.waitForEvent("download"),
    el("export-download-archive").click(),
  ]);
  const opened = parseProjectArchiveText(readFileSync(await archive.path(), "utf8"));
  if (!opened.ok) throw new Error(opened.error);
  const saved = opened.value.project;
  expect(saved.characters.map((item: { refs: unknown }) => item.refs)).toEqual(
    project.characters.map((item) => item.refs),
  );
  expect(saved.scenes.map((item: { refs: unknown }) => item.refs)).toEqual(
    project.scenes.map((item) => item.refs),
  );
  expect(saved.mediaAssets[0].license_status).toBe("restricted");
  expect(requests).toEqual([]);
});
