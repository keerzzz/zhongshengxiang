import { readFileSync } from "node:fs";
import { expect, test as base, type Page } from "@playwright/test";
import { createCompiler } from "@zsx/compiler";
import { createLexiconRegistry, type LexiconBundleInput } from "@zsx/lexicon";
import { mergeLocalWithStarterBundle, STARTER_LEXICON_BUNDLE } from "../src/data/starter-lexicon.js";

const test = base.extend<{ openAtStart: boolean }>({ openAtStart: true });

test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page, baseURL, openAtStart }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.context().route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (
      url.origin !== new URL(baseURL!).origin ||
      request.method() !== "GET" ||
      url.pathname.startsWith("/api/")
    ) {
      await route.abort();
      throw new Error("Unexpected request to " + url.origin);
    }
    await route.continue();
  });
  if (openAtStart) await page.goto("/", { waitUntil: "networkidle" });
});

async function download(page: Page, kind: "manifest" | "archive") {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("export-download-" + kind).click(),
  ]);
  return JSON.parse(readFileSync(await file.path(), "utf8"));
}

for (const model of ["pixverse", "pika"]) {
  test(
    model + " duration presets, studio edit and downloaded manifest agree after reopening",
    async ({ page }) => {
      await page.getByRole("button", { name: /一键试用「古镇雪夜橘猫」/ }).click();
      await page.locator('[data-model-id="' + model + '"]').click();
      await page.getByTestId("d4-collapsible-trigger").click();
      const slider = page.locator("#zsx-d4-duration");
      const min = model === "pixverse" ? 1 : 5;
      await expect(slider).toHaveAttribute("min", String(min));
      await expect(slider).toHaveAttribute("max", "15");
      await expect(page.getByRole("button", { name: "4s", exact: true })).toHaveCount(
        model === "pika" ? 0 : 1,
      );
      await page.getByRole("button", { name: "6s", exact: true }).click();
      await expect(slider).toHaveValue("6");
      const params = page.getByTestId("compiled-params");
      for (const [key, value] of [
        ["End", 15],
        ["Home", min],
      ] as const) {
        await slider.press(key);
        await expect(slider).toHaveValue(String(value));
        expect(JSON.parse(await params.innerText()).duration).toBe(value);
      }
      if (model === "pixverse") {
        await page.locator('[data-model-id="pika"]').click();
        await expect(slider).toHaveValue("5");
        await expect(page.getByTestId("d4-collapsible-trigger")).toContainText("5s");
        await expect(
          page.locator('[data-warning-code="R8_DURATION_CLAMPED"]').first(),
        ).toBeVisible();
        await page.locator('[data-model-id="pixverse"]').click();
        await expect(slider).toHaveValue("1");
      }
      await slider.fill("7");
      await expect(params).toContainText('"duration": 7');
      await page.getByTestId("send-to-studio-btn").click();
      const badge = page.getByTestId("studio-shot-duration-badge");
      await expect(badge).toHaveText("7s");
      await page.getByTestId("timeline-expand-toggle").click();
      await page.locator('[data-testid^="resize-inc-"]').first().click();
      await expect(badge).toHaveText("8s");
      await page.locator('[data-testid^="resize-dec-"]').first().click();
      await expect(badge).toHaveText("7s");
      await expect(page.getByTestId("offline-dispatch")).toHaveCount(0);
      await page.getByTestId("studio-save-project-btn").click();
      await expect(page.getByTestId("studio-save-toast")).toBeVisible();
      const prompt = await page.getByTestId("compiled-prompt").innerText();
      await page.reload();
      await expect(badge).toHaveText("7s");
      await expect(page.getByTestId("compiled-prompt")).toHaveText(prompt);
      expect(prompt.length).toBeGreaterThan(10);
      expect(prompt).not.toMatch(/duration|7\s*(?:s|秒)|9:16|fps/i);
      const compiled = JSON.parse(await params.innerText());
      expect(compiled.duration).toBe(7);
      await page.getByTestId("view-tab-export").click();
      const manifest = await download(page, "manifest");
      expect(manifest.shots).toMatchObject([
        { targetModel: model, durationSec: 7, prompt, params: compiled },
      ]);
      expect(manifest.shots[0].params).toEqual(compiled);
      const archive = await download(page, "archive");
      expect(archive.shots).toMatchObject([
        { durationSec: 7, specs: { duration_and_fps: { duration_sec: 7 } } },
      ]);
      expect(archive.timeline.clips).toMatchObject([{ durationSec: 7 }]);
    },
  );
}

for (const [model, firstVersion, nextVersion, requested, min, max, effective] of [
  ["hailuo", "H3", "2.3", 8, 4, 15, 10],
  ["seedance", "2.5", "2.0", 16, 4, 30, 15],
  ["kling", "4.0", "3.0", 25, 3, 30, 25],
] as const) {
  test(model + " version change preserves duration parity through local download", async ({ page }) => {
    await page.getByRole("button", { name: /一键试用「古镇雪夜橘猫」/ }).click();
    await page.locator('[data-model-id="' + model + '"]').click();
    await expect(page.getByTestId("compiler-version-opt-" + firstVersion)).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("d4-collapsible-trigger").click();
    const slider = page.locator("#zsx-d4-duration");
    await expect(slider).toHaveAttribute("min", String(min));
    await expect(slider).toHaveAttribute("max", String(max));
    await slider.fill(String(requested));
    const params = page.getByTestId("compiled-params");
    const initial = JSON.parse(await params.innerText());
    expect(initial.settings?.duration ?? initial.duration).toBe(requested);
    await page.getByTestId("send-to-studio-btn").click();
    const badge = page.getByTestId("studio-shot-duration-badge");
    await expect(badge).toHaveText(requested + "s");
    await page.getByTestId("compiler-version-opt-" + nextVersion).click();
    await expect(badge).toHaveText(effective + "s");
    if (requested !== effective) {
      await expect(page.locator('[data-warning-code="R8_DURATION_CLAMPED"]').first()).toBeVisible();
    }
    await expect(page.getByTestId("preflight-model")).toHaveText(model + "@" + nextVersion);
    await page.getByTestId("timeline-expand-toggle").click();
    const clip = page.getByTestId("timeline-clip-shot-1");
    await expect(clip.getByText(effective + "s", { exact: true }).first()).toBeVisible();
    await page.getByTestId("resize-dec-shot-1").click();
    await expect(badge).toHaveText((model === "hailuo" ? 6 : effective - 1) + "s");
    await page.getByTestId("resize-inc-shot-1").click();
    await expect(badge).toHaveText(effective + "s");
    await page.getByTestId("studio-save-project-btn").click();
    await expect(page.getByTestId("studio-save-toast")).toBeVisible();
    await page.reload();
    await expect(badge).toHaveText(effective + "s");
    await expect(page.getByTestId("preflight-model")).toHaveText(model + "@" + nextVersion);
    const compiled = JSON.parse(await params.innerText());
    expect(compiled.duration).toBe(effective);
    const prompt = await page.getByTestId("compiled-prompt").innerText();
    expect(prompt).not.toMatch(/duration_sec|24 *fps|1080p|9:16/i);
    await page.getByTestId("view-tab-export").click();
    const manifest = await download(page, "manifest");
    expect(manifest.shots).toMatchObject([{ targetModel: model, durationSec: effective }]);
    expect(manifest.shots[0].params).toEqual(compiled);
    const archive = await download(page, "archive");
    expect(archive.shots).toMatchObject([{ durationSec: effective, specs: { duration_and_fps: { duration_sec: effective } } }]);
    expect(archive.timeline.clips).toMatchObject([{ durationSec: effective }]);
  });
}

test("blocked requests cannot create a shot, then multi-subject binding uses the compiled duration", async ({
  page,
}) => {
  const selectElement = async (id: string) => {
    await page.locator("#zsx-element-search").fill(id);
    await page.locator('[data-element-id="' + id + '"] button[aria-pressed]').click();
  };
  await page.locator('[data-model-id="pixverse"]').click();
  await page.getByTestId("d4-collapsible-trigger").click();
  await page.locator("#zsx-d4-duration").fill("1");
  await selectElement("D3.LIGHT.SUN.noon_hard");
  await selectElement("D3.LIGHT.NIGHT.cool_moonlight");
  const send = page.getByTestId("send-to-studio-btn");
  await expect(send).toBeDisabled();
  for (const model of ["vidu", "runway", "luma", "pika"]) {
    await page.locator('[data-model-id="' + model + '"]').click();
    await expect(send).toBeDisabled();
  }
  await page.getByRole("button", { name: /一键解除冲突/ }).click();
  await selectElement("D1.ROLE.HUMAN.GENDER.man");
  await page.getByTestId("add-new-subject-btn").click();
  await selectElement("D1.ROLE.HUMAN.GENDER.man");
  await send.click();
  await page.getByTestId("multi-subject-auto-bind-btn").click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("5s");
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect(archive.shots).toMatchObject([
    { durationSec: 5, specs: { duration_and_fps: { duration_sec: 5 } } },
  ]);
  expect(archive.shots[0].characterPackIds).toHaveLength(2);
  expect(archive.timeline.clips).toMatchObject([{ durationSec: 5 }]);
});

function shot(id: string, durationSec: number) {
  return {
    id,
    targetModel: "pixverse",
    durationSec,
    elements: [],
    keyframes: [],
    freeText: { zh: "小船驶过浅滩", en: "A boat crosses the shallows" },
    specs: { input_mode: "t2v", duration_and_fps: { duration_sec: durationSec, fps: 24 } },
  };
}

function expectTimelineClips(
  actual: readonly { shotId: string; clipId?: string }[],
  expected: readonly unknown[],
) {
  const repeated = actual.filter((clip) =>
    actual.filter((other) => other.shotId === clip.shotId).length > 1);
  const ids = repeated.map((clip) => clip.clipId);
  expect(ids).toEqual(repeated.map(() => expect.stringMatching(/\S/)));
  expect(new Set(ids).size).toBe(ids.length);
  expect(actual.map((clip) => {
    const fields = { ...clip };
    delete fields.clipId;
    return fields;
  })).toEqual(expected);
}

async function openProject(
  page: Page,
  shots: unknown[],
  clips: unknown[],
  defaultSpecs?: unknown,
  canvasBindings?: unknown,
) {
  const project = {
    id: "duration-test",
    name: { zh: "浅滩", en: "Shallows" },
    version: "0.1.0",
    characters: [],
    scenes: [],
    shots,
    timeline: { fps: 24, clips },
    defaultSpecs,
    canvasBindings,
  };
  await page.getByTestId("view-tab-library").click();
  await page.getByTestId("topbar-import-project-input").setInputFiles({
    name: "duration-test.zsx.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByTestId("studio-view")).toBeVisible();
  const conflict = page.getByTestId("studio-save-conflict-warning");
  if (await conflict.isVisible()) {
    await page.getByTestId("studio-save-conflict-save-copy-btn").click();
    await expect(conflict).toBeHidden();
  }
}

test("Kling keeps the selected machine version after reopening and requires an ambiguous legacy choice", async ({ page }) => {
  const label = "Kling 4.0 / 4.0 Flash (latest, 2026-11)";
  const source = { ...shot("legacy", 27), targetModel: "kling", modelVersion: label };
  await openProject(page, [source], [{ shotId: "legacy", startSec: 0, durationSec: 27 }]);
  const expected = async (model: string, duration: number) => {
    expect(JSON.parse(await page.getByTestId("compiled-params").innerText())).toMatchObject({ model, settings: { duration } });
  };
  await expected("kling-4.0", 27);
  await expect(page.getByTestId("copy-params-btn")).toBeDisabled();
  await expect(page.locator('[data-warning-code="MODEL_VERSION_RESELECT"]').first()).toContainText("4.0-flash");
  await page.getByTestId("view-tab-export").click();
  await expect(page.getByTestId("export-download-manifest")).toBeDisabled();
  expect((await download(page, "archive")).shots[0].modelVersion).toBe(label);
  await page.getByTestId("view-tab-studio").click();
  await page.getByTestId("compiler-version-opt-4.0").click();
  await expect(page.getByTestId("copy-params-btn")).toBeEnabled();
  await page.getByTestId("studio-save-project-btn").click();
  await expect(page.getByTestId("studio-save-toast")).toBeVisible();
  await page.reload();
  await expected("kling-4.0", 27);
  await page.getByTestId("view-tab-export").click();
  expect((await download(page, "manifest")).shots[0]).toMatchObject({
    modelVersion: "4.0", params: { model: "kling-4.0", settings: { duration: 27 } },
  });
  await page.getByTestId("view-tab-studio").click();
  await page.getByTestId("compiler-version-opt-4.0-flash").click();
  await expected("kling-4.0-flash", 20);
  await expect(page.locator('[data-warning-code="R8_DURATION_CLAMPED"]').first()).toBeVisible();
});

test.describe("Hailuo routed profile duration", () => {
  test.use({ openAtStart: false });
  test("a retired target uses the final profile default, including on export", async ({ page }) => {
    const models = STARTER_LEXICON_BUNDLE.models.map((model) => model.id === "hailuo"
      ? { ...model, versions: [{ version: "MiniMax-Hailuo-2_3", lifecycle: "active", isDefault: true }] }
      : model);
    await page.route("/__zsx_local_lexicon.json", (route) => route.fulfill({
      json: { source: "local", bundle: { ...STARTER_LEXICON_BUNDLE, models } },
    }));
    await page.goto("/", { waitUntil: "networkidle" });
    const source = shot("fallback", 8);
    await openProject(page, [{
      ...source,
      targetModel: undefined,
      specs: {
        ...source.specs,
        model_compatibility: {
          primary_routed_model: "sora_2",
          compatible_models: ["hailuo"],
          retired_fallback_map: { sora_2: "hailuo" },
        },
      },
    }], [{ shotId: "fallback", startSec: 0, durationSec: 8 }]);
    await expect(page.getByTestId("preflight-model")).toHaveText("hailuo@MiniMax-Hailuo-2_3");
    await expect(page.getByTestId("compiled-params")).toContainText('"duration": 10');
    // Changing the unrelated library preference must not rewrite a retired shot.
    await expect(page.locator('[data-model-id="hailuo"]')).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("view-tab-library").click();
    await page.locator('[data-model-id="kling"]').click();
    await page.getByTestId("compiler-version-opt-3.0").click();
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("preflight-model")).toHaveText("hailuo@MiniMax-Hailuo-2_3");
    await page.getByTestId("view-tab-export").click();
    const archive = await download(page, "archive");
    expect(archive.shots).toMatchObject([{ durationSec: 8, specs: { duration_and_fps: { duration_sec: 8 } } }]);
    expect(archive.timeline.clips).toMatchObject([{ shotId: "fallback", durationSec: 8 }]);
    await page.getByTestId("view-tab-studio").click();
    await page.getByTestId("timeline-expand-toggle").click();
    await page.getByTestId("resize-dec-fallback").click();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("6s");
    await page.getByTestId("view-tab-export").click();
    expect((await download(page, "manifest")).shots).toMatchObject([{
      targetModel: "hailuo", routedFromModel: "sora_2", durationSec: 6,
      params: { model: "MiniMax-Hailuo-2.3", duration: 6 },
    }]);
  });
});

test("model and version switches only follow an unedited placement", async ({ page }) => {
  const first = { ...shot("automatic", 25), targetModel: "kling", keyframes: [{ timeSec: 20, promptNote: "end" }] };
  const edited = { ...shot("edited", 25), targetModel: "seedance" };
  const finalized = { ...shot("finalized", 25), targetModel: "seedance", finalized: true };
  const clips = [
    { shotId: "finalized", startSec: 60, durationSec: 25 },
    { shotId: "edited", startSec: 40, durationSec: 7, inSec: 2, outSec: 16, speed: 2, audioTrackIndex: 0 },
    { shotId: "automatic", startSec: 3, durationSec: 25 },
    { shotId: "edited", startSec: 33, durationSec: 4 },
  ];
  await openProject(page, [first, edited, finalized], clips);
  await page.locator('[data-model-id="hailuo"]').click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("15s");
  await page.getByTestId("compiler-version-opt-2.3").click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("10s");
  await page.getByTestId("shot-node-edited").click();
  await page.getByTestId("compiler-version-opt-2.0").click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("15s");
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect(archive.shots).toMatchObject([
    { id: "automatic", durationSec: 10, keyframes: [{ timeSec: 10, promptNote: "end" }] },
    { id: "edited", durationSec: 15 },
    finalized,
  ]);
  expectTimelineClips(archive.timeline.clips, clips.map((clip) => clip.shotId === "automatic"
    ? { ...clip, durationSec: 10 }
    : clip));
});

const blue =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgcPgPAAGDAUDj26nXAAAAAElFTkSuQmCC";
async function bindBlueFrame(page: Page) {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByTestId("studio-bind-first-frame-btn").click(),
  ]);
  await chooser.setFiles({
    name: "blue.png",
    mimeType: "image/png",
    buffer: Buffer.from(blue, "base64"),
  });
  await expect(page.getByTestId("studio-linked-assets")).toContainText("blue");
  const license = page.getByTestId("linked-image-license").first();
  await license.selectOption("verified");
  await expect(license).toHaveValue("verified");
}

const sources = ["production", "starter", "combined", "unmarked"] as const;
type Source = (typeof sources)[number];

const defaults = {
  pixverse: "pixverse@v6-max",
  pika: "pika@H3-Flex",
  pixverseModel: "v6-max",
  pikaModel: "pika-h3-flex",
};

async function loadProfileBundle(page: Page, source: Source) {
  const [response] = await Promise.all([
    page.waitForResponse("/__zsx_local_lexicon.json"),
    page.goto("/", { waitUntil: "networkidle" }),
  ]);
  if (source === "starter" || (source === "production" && response.status() === 404)) {
    expect(response.status()).toBe(404);
    await expect(page.getByText("公开基础词库 · 37", { exact: true })).toBeVisible();
    return STARTER_LEXICON_BUNDLE;
  }
  expect(response.status()).toBe(200);
  // The dev server serves the raw bundle. The production static file wraps the merged bundle.
  const payload: { bundle: LexiconBundleInput } | LexiconBundleInput = await response.json();
  const bundle = "bundle" in payload ? payload.bundle : mergeLocalWithStarterBundle(payload);
  await expect(
    page.getByText("本地全量词库 · " + bundle.elements.length, { exact: true }),
  ).toBeVisible();
  return bundle;
}

async function openProfile(page: Page, source: Source) {
  const endpoint = "/__zsx_local_lexicon.json";
  if (source === "starter") {
    await page.route(endpoint, (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ status: 404, body: "" })
        : route.fallback(),
    );
  } else if (source !== "production") {
    const models = STARTER_LEXICON_BUNDLE.models.map((model) => {
      if (model.id !== "pixverse" && model.id !== "pika") return model;
      const pix = model.id === "pixverse";
      // The first entry must never win by position, even without a marked default.
      const versions: typeof model.versions = [
        { version: pix ? "V5.6" : "2.5", lifecycle: "active" },
      ];
      if (source === "combined") {
        versions.push({
          version: pix ? "Fixture V6-max / C1 / V6" : "Fixture H3 Flex",
          lifecycle: "active",
          isDefault: true,
        });
      }
      return { ...model, versions };
    });
    const json = { source: "local", bundle: { ...STARTER_LEXICON_BUNDLE, models } };
    await page.route(endpoint, (route) =>
      route.request().method() === "GET" ? route.fulfill({ json }) : route.fallback(),
    );
  }
  const bundle = await loadProfileBundle(page, source);
  if (bundle === STARTER_LEXICON_BUNDLE) return defaults;
  if (source === "unmarked") {
    expect(bundle.models.find((model) => model.id === "pixverse")?.versions).toEqual([
      { version: "V5.6", lifecycle: "active" },
    ]);
    expect(bundle.models.find((model) => model.id === "pika")?.versions).toEqual([
      { version: "2.5", lifecycle: "active" },
    ]);
    return defaults;
  }
  if (source === "combined") {
    return {
      pixverse: "pixverse@v6-max",
      pika: "pika@H3-Flex",
      pixverseModel: "v6-max",
      pikaModel: "pika-h3-flex",
    };
  }

  // Compare the actual static profiles with an explicit, direct compile outside Studio.
  const compiler = createCompiler(createLexiconRegistry(STARTER_LEXICON_BUNDLE));
  function expected(model: "pixverse" | "pika", fallback: string) {
    const profile = bundle.models.find((entry) => entry.id === model);
    expect(profile).toBeDefined();
    const version = profile?.versions.find((entry) => entry.isDefault)?.version ?? fallback;
    const result = compiler.compile({
      targetModel: model,
      modelVersion: version,
      elementIds: [],
      specs: {
        id: "SPC.TEST.duration",
        layer: "spec",
        prompt_injection_allowed: false,
        input_mode: "t2v",
      },
    });
    expect(result.blocked).toEqual([]);
    const id = result.params["model"];
    if (typeof id !== "string" || !id) throw new Error("Missing compiled model for " + model);
    return { label: model + "@" + result.modelVersion, id };
  }
  const pixverse = expected("pixverse", "v6-max");
  const pika = expected("pika", "H3-Flex");
  return {
    pixverse: pixverse.label,
    pika: pika.label,
    pixverseModel: pixverse.id,
    pikaModel: pika.id,
  };
}

for (const source of sources) {
  test.describe(source, () => {
    test.use({ openAtStart: false });
    test("switching to Pika updates the matching duration and keeps a reversed finalized placement intact", async ({
      page,
    }) => {
      await checkSwitch(page, await openProfile(page, source));
    });
    test("a retired primary uses the routed PixVerse version for preflight and timeline edits", async ({
      page,
    }) => {
      await checkFallback(page, await openProfile(page, source));
    });
  });
}

async function checkSwitch(page: Page, profile: typeof defaults) {
  const edit = { ...shot("edit", 1), keyframes: [{ timeSec: 0.125, promptNote: "ripple" }] };
  const old = {
    ...shot("old", 2.5),
    targetModel: "pika",
    finalized: true,
    retakes: [
      {
        id: "take",
        label: "Take",
        createdAt: "2026-12-22",
        elements: [],
        specs: shot("old", 8).specs,
      },
    ],
  };
  const archived = {
    shotId: "old",
    durationSec: 2.5,
    startSec: 12,
    volume: 0.6,
    inSec: 2,
    outSec: 4.5,
  };
  await openProject(page, [edit, old], [archived, { shotId: "edit", durationSec: 1, startSec: 2 }]);
  await page.locator('[data-model-id="pika"]').click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("5s");
  await expect(page.locator('[data-warning-code="R8_DURATION_CLAMPED"]').first()).toBeVisible();
  await page.getByTestId("studio-d4-mode").click();
  await page.getByRole("option", { name: /图生视频|I2V/i }).click();
  await bindBlueFrame(page);
  await page.locator('[data-model-id="pixverse"]').click();
  await expect(page.getByTestId("preflight-model")).toHaveText(profile.pixverse);
  await page.locator('[data-model-id="pika"]').click();
  await expect(page.getByTestId("preflight-model")).toHaveText(profile.pika);
  await page.getByTestId("studio-save-project-btn").click();
  await expect(page.getByTestId("studio-save-toast")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("studio-linked-assets")).toContainText("blue");
  const license = page.getByTestId("linked-image-license").first();
  await license.selectOption("verified");
  await expect(license).toHaveValue("verified");
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect.soft(archive.shots).toMatchObject([
    {
      keyframes: edit.keyframes,
      durationSec: 5,
      specs: { duration_and_fps: { duration_sec: 5 } },
    },
    old,
  ]);
  expectTimelineClips(archive.timeline.clips, [archived, { shotId: "edit", durationSec: 5, startSec: 2 }]);
  for (const kind of ["manifest", "control-pack", "md", "csv", "fcpxml"]) {
    await expect(page.getByTestId("export-download-" + kind)).toBeDisabled();
  }
  await expect(page.getByTestId("export-copy-batch-prompts")).toBeDisabled();
  await page.getByTestId("export-clip-select").selectOption(
    JSON.stringify([archive.id, "edit", archive.timeline.clips[1].clipId]),
  );
  const manifest = await download(page, "manifest");
  expect(manifest.shots).toHaveLength(1);
  expect(manifest.shots).toContainEqual(
    expect.objectContaining({
      shotId: "edit",
      durationSec: 5,
      startSec: 2,
      targetModel: "pika",
      params: expect.objectContaining({ duration: 5, model: profile.pikaModel }),
      references: expect.arrayContaining([expect.objectContaining({ role: "first_frame" })]),
    }),
  );
  await page.getByTestId("view-tab-library").click();
  await page.getByTestId("compiler-freetext-input").fill("小船靠岸");
  await page.locator('[data-model-id="pixverse"]').click();
  await page.getByTestId("send-to-studio-btn").click();
  await expect(page.getByTestId("studio-view")).toBeVisible();
  await page.getByTestId("view-tab-export").click();
  const appended = await download(page, "archive");
  expect(appended.timeline.clips.slice(0, 2)).toEqual(archive.timeline.clips);
  expect(appended.timeline.clips[2].startSec).toBe(14.5);
}

const shortened = { shotId: "edit", durationSec: 2, startSec: 8 };
const trimmed = { ...shortened, speed: 0.5, inSec: 4, outSec: 5 };
for (const { kind, clips } of [
  { kind: "a different clip duration", clips: [shortened] },
  { kind: "an explicit trim", clips: [trimmed] },
  {
    kind: "multiple placements",
    clips: [{ shotId: "edit", durationSec: 1, startSec: 3 }, trimmed],
  },
]) {
  test("model and duration changes preserve " + kind, async ({ page }) => {
    await openProject(page, [shot("edit", 1)], clips);
    await page.locator('[data-model-id="pika"]').click();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("5s");
    await page.getByTestId("timeline-expand-toggle").click();
    await page.getByTestId("resize-inc-edit").first().click();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("6s");
    await page.getByTestId("view-tab-export").click();
    const archive = await download(page, "archive");
    expectTimelineClips(archive.timeline.clips, clips);
    const delivered: unknown[] = [];
    if (clips.length > 1) {
      await expect(page.getByTestId("export-download-manifest")).toBeDisabled();
      await expect(page.getByTestId("export-download-control-pack")).toBeDisabled();
      await expect(page.getByTestId("export-choose-clip")).toBeVisible();
      for (const clip of archive.timeline.clips) {
        await page.getByTestId("export-clip-select").selectOption(
          JSON.stringify([archive.id, clip.shotId, clip.clipId]),
        );
        const manifest = await download(page, "manifest");
        expect(manifest.shots).toHaveLength(1);
        expect(manifest.shots[0]).toMatchObject({ shotId: clip.shotId, clipId: clip.clipId });
        delivered.push(...manifest.shots);
      }
    } else {
      delivered.push(...(await download(page, "manifest")).shots);
    }
    expect(delivered).toMatchObject(
      clips.map(({ startSec, durationSec }) => ({
        startSec,
        durationSec,
        params: { duration: 6 },
      })),
    );
  });
}

for (const keepOriginalClip of [true, false]) {
  const intent = keepOriginalClip ? "keep-original protects" : "motion borrowing alone updates";
  test(intent + " the clip duration and implicit out point", async ({ page }) => {
    const videoIntent = { keepOriginalClip, borrowMotion: !keepOriginalClip };
    const clip = { shotId: "edit", durationSec: 1, startSec: 1, volume: 0.6 };
    await openProject(page, [{ ...shot("edit", 1), videoIntent }], [clip]);
    await page.locator('[data-model-id="pika"]').click();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("5s");
    await page.getByTestId("timeline-expand-toggle").click();
    await page.getByTestId("resize-inc-edit").click();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("6s");
    await page.getByTestId("view-tab-export").click();
    const durationSec = keepOriginalClip ? 1 : 6;
    expect((await download(page, "archive")).timeline.clips).toEqual([{ ...clip, durationSec }]);
    expect((await download(page, "manifest")).shots).toMatchObject([
      {
        durationSec,
        endSec: 1 + durationSec,
        params: {
          duration: 6,
          keep_original_clip: keepOriginalClip,
          borrow_motion: !keepOriginalClip,
          source_out_sec: durationSec,
          source_out_frame: 24 * durationSec,
        },
      },
    ]);
  });
}

test("keeping an implicit clip also preserves the next shot's start", async ({ page }) => {
  const edit = { ...shot("edit", 1), videoIntent: { keepOriginalClip: true } };
  await openProject(page, [edit, shot("next", 4)], []);
  await page.locator('[data-model-id="pika"]').click();
  await page.getByTestId("view-tab-export").click();
  expect((await download(page, "manifest")).shots).toMatchObject([
    { shotId: "edit", durationSec: 1, params: { duration: 5, source_out_sec: 1 } },
    { shotId: "next", startSec: 1, durationSec: 4 },
  ]);
});

for (const [source, shotSec, clipSec, explicitSec, defaultSec, before, after] of [
  ["project default", 1, 1, undefined, 7, 7, 7],
  ["explicit spec", 1, 3, 9, 7, 9, 9],
  ["longer placement", 1, 7, undefined, undefined, 7, 7],
  ["shorter placement", 7, 1, undefined, undefined, 1, 5],
] as const) {
  test("switching to Pika respects the effective duration from the " + source, async ({ page }) => {
    const clips = [{ shotId: "edit", durationSec: clipSec, startSec: 0 }];
    const specs = explicitSec ? shot("edit", explicitSec).specs : {};
    const defaults = defaultSec ? shot("default", defaultSec).specs : undefined;
    await openProject(page, [{ ...shot("edit", shotSec), specs }], clips, defaults);
    expect(JSON.parse(await page.getByTestId("compiled-params").innerText()).duration).toBe(before);
    if (source === "longer placement") {
      await page.getByTestId("studio-d4-mode").click();
      await page.getByRole("option", { name: /图生视频|I2V/i }).click();
      await bindBlueFrame(page);
      expect(JSON.parse(await page.getByTestId("compiled-params").innerText()).duration).toBe(
        before,
      );
    }
    await page.locator('[data-model-id="pika"]').click();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText(after + "s");
    await page.getByTestId("view-tab-export").click();
    const archive = await download(page, "archive");
    expect(archive.timeline.clips).toEqual(clips);
    expect(archive.shots[0].specs.duration_and_fps.duration_sec).toBe(after);
    expect((await download(page, "manifest")).shots).toMatchObject([
      { durationSec: clipSec, params: { duration: after } },
    ]);
  });
}

test("PixVerse fast keeps its blocked raw duration across mode and model controls", async ({
  page,
}) => {
  const raw = { duration_sec: 5.1, speed_mode: "fast" };
  const keyframes = [{ timeSec: 0.125 }];
  await openProject(
    page,
    [
      {
        ...shot("fast", 5.1),
        keyframes,
        targetModel: "pika",
        specs: {
          input_mode: "t2v",
          duration_and_fps: raw,
          resolution_and_quality: { resolution: "720p" },
        },
      },
    ],
    [{ shotId: "fast", startSec: 0, durationSec: 5.1 }],
  );
  const copy = page.getByTestId("copy-params-btn");
  await expect(copy).toBeEnabled();
  await page.locator('[data-model-id="pixverse"]').click();
  await expect(copy).toBeDisabled();
  for (const model of ["pika", "kling", "wan"]) {
    await page.locator('[data-model-id="' + model + '"]').click();
    await expect(copy).toBeEnabled();
    await page.locator('[data-model-id="pixverse"]').click();
    await expect(copy).toBeDisabled();
    await expect(
      page.locator('[data-blocked-rule="PIXVERSE_FAST_MODE_INVALID"]').first(),
    ).toBeVisible();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("5.1s");
  }
  await page.locator('[data-model-id="pixverse"]').click();
  await page.getByTestId("studio-d4-mode").click();
  await page.getByRole("option", { name: /图生视频|I2V/i }).click();
  await expect(copy).toBeDisabled();
  await expect(page.getByTestId("offline-dispatch")).toHaveCount(0);
  await page.getByTestId("view-tab-export").click();
  await expect(page.getByTestId("export-download-manifest")).toBeDisabled();
  await expect(page.getByTestId("export-copy-batch-prompts")).toBeDisabled();
  const archive = await download(page, "archive");
  expect(archive.shots[0]).toMatchObject({
    durationSec: 5.1,
    keyframes,
    specs: { duration_and_fps: raw },
  });
  expect(archive.timeline.clips[0].durationSec).toBe(5.1);
  expect(archive.generationRecords ?? []).toEqual([]);
  await page.getByTestId("view-tab-studio").click();
  await page.getByTestId("timeline-expand-toggle").click();
  await page.getByTestId("resize-inc-fast").click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("6s");
  await expect(copy).toBeDisabled();
  await page.getByTestId("resize-dec-fast").click();
  await expect(copy).toBeDisabled();
  await bindBlueFrame(page);
  await expect(copy).toBeEnabled();
  expect(JSON.parse(await page.getByTestId("compiled-params").innerText()).duration).toBe(5);
});

test("valid PixVerse fast still aligns the shot to its explicit generation duration", async ({
  page,
}) => {
  const timing = { duration_sec: 5, speed_mode: "fast" };
  const edit = {
    ...shot("edit", 1),
    targetModel: "kling",
    specs: {
      input_mode: "t2v",
      duration_and_fps: timing,
      resolution_and_quality: { resolution: "720p" },
    },
  };
  await openProject(page, [edit], [trimmed]);
  for (const model of ["pika", "pixverse"]) {
    await page.locator('[data-model-id="' + model + '"]').click();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("5s");
    await expect(page.getByTestId("copy-params-btn")).toBeEnabled();
  }
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect(archive.timeline.clips).toEqual([trimmed]);
  expect(archive.shots[0].specs.duration_and_fps).toEqual(timing);
  expect((await download(page, "manifest")).shots[0].params.duration).toBe(5);
});

test("advanced edits preserve inherited fast timing until an explicit speed change", async ({
  page,
}) => {
  const timing = { duration_sec: 5.1, speed_mode: "fast", fps: 25 };
  const edit = {
    ...shot("edit", 5),
    specs: { input_mode: "t2v", resolution_and_quality: { resolution: "720p" } },
  };
  const clips = [{ shotId: "edit", durationSec: 5, startSec: 1 }];
  await openProject(page, [edit], clips, { duration_and_fps: timing });
  await page.locator('[data-model-id="kling"]').click();
  await page.getByTestId("studio-d4-advanced-toggle").click();
  const speed = page.getByTestId("studio-d4-speed");
  const fps = page.getByTestId("studio-d4-fps");
  expect.soft(await speed.innerText()).toBe("fast");
  expect.soft(await fps.innerText()).toBe("25 fps");
  await page.getByTestId("studio-d4-aspect").click();
  await page.getByRole("option", { name: "9:16", exact: true }).click();
  await page.getByTestId("studio-d4-seed").fill("1234");
  await fps.click();
  await page.getByRole("option", { name: "30 fps", exact: true }).click();
  await page.locator('[data-model-id="pixverse"]').click();
  await expect(page.getByTestId("copy-params-btn")).toBeDisabled();
  await speed.click();
  await page.getByRole("option", { name: "std", exact: true }).click();
  await expect(page.getByTestId("copy-params-btn")).toBeEnabled();
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect(archive.defaultSpecs.duration_and_fps).toEqual(timing);
  expect(archive.timeline.clips).toEqual(clips);
  expect(archive.shots[0].specs).toMatchObject({
    seed: 1234,
    aspect_ratio: "9:16",
    duration_and_fps: { duration_sec: 5.1, fps: 30, speed_mode: "std" },
  });
});

for (const inherited of [false, true]) {
  test(
    "PixVerse fast survives multiple hops with " +
      (inherited ? "inherited" : "explicit") +
      " timing",
    async ({ page }) => {
      const timing = { duration_sec: 5.1, speed_mode: "fast", fps: 24 };
      const durationSec = inherited ? 2 : 5.1;
      const keyframes = [{ timeSec: 0.125 }];
      const old = { ...shot("old", 5), finalized: true };
      const clips = [
        { ...trimmed, shotId: "old" },
        { shotId: "edit", startSec: 1, durationSec, volume: 0.6 },
      ];
      await openProject(
        page,
        [
          {
            ...shot("edit", durationSec),
            keyframes,
            specs: {
              input_mode: "t2v",
              resolution_and_quality: { resolution: "720p" },
              ...(!inherited && { duration_and_fps: timing }),
            },
          },
          old,
        ],
        clips,
        inherited ? { duration_and_fps: timing } : undefined,
      );
      const copy = page.getByTestId("copy-params-btn");
      await expect(copy).toBeDisabled();
      await page.locator('[data-model-id="kling"]').click();
      await expect(copy).toBeEnabled();
      await page.getByTestId("studio-save-project-btn").click();
      await expect(page.getByTestId("studio-save-toast")).toBeVisible();
      await page.reload();
      await expect(page.locator('[data-model-id="kling"]')).toHaveAttribute("aria-pressed", "true");
      if (inherited) {
        await page.getByTestId("studio-d4-mode").click();
        await page.getByRole("option", { name: /图生视频|I2V/i }).click();
        await bindBlueFrame(page);
      } else {
        await page.locator('[data-model-id="kling"]').click();
        await page.locator('[data-model-id="wan"]').click();
      }
      await page.locator('[data-model-id="pika"]').click();
      await page.locator('[data-model-id="kling"]').click();
      await page.locator('[data-model-id="pixverse"]').click();
      await expect(copy).toBeDisabled();
      await page.getByTestId("view-tab-export").click();
      const archive = await download(page, "archive");
      expect(archive.shots).toMatchObject([
        { durationSec, keyframes, specs: { input_mode: inherited ? "i2v" : "t2v" } },
        old,
      ]);
      expect(archive.timeline.clips).toEqual(clips);
      expect(archive.shots[0].specs.duration_and_fps).toEqual(inherited ? undefined : timing);
      if (inherited) expect(archive.defaultSpecs.duration_and_fps).toEqual(timing);
      await expect(page.getByTestId("export-download-manifest")).toBeDisabled();
      await page.getByTestId("view-tab-studio").click();
      await page.getByTestId("studio-d4-advanced-toggle").click();
      await page.getByTestId("studio-d4-speed").click();
      await page.getByRole("option", { name: "pro", exact: true }).click();
      await expect(copy).toBeEnabled();
      await page.getByTestId("view-tab-export").click();
      await expect(page.getByTestId("export-download-manifest")).toBeDisabled();
      await expect(page.getByTestId("export-download-control-pack")).toBeDisabled();
      await page.getByTestId("export-clip-select").selectOption(
        JSON.stringify([archive.id, "edit", archive.timeline.clips[1].clipId]),
      );
      const manifest = await download(page, "manifest");
      expect(manifest.shots).toHaveLength(1);
      expect(manifest.shots[0].shotId).toBe("edit");
      expect(manifest.shots[0].params.duration).toBe(5);
    },
  );
}

async function checkFallback(page: Page, profile: typeof defaults) {
  const source = { ...shot("fallback", 7), keyframes: [{ timeSec: 0.125 }, { timeSec: 6.75 }] };
  await openProject(
    page,
    [
      {
        ...source,
        targetModel: undefined,
        specs: {
          ...source.specs,
          model_compatibility: {
            primary_routed_model: "sora_2",
            compatible_models: ["pixverse"],
            retired_fallback_map: { sora_2: "pixverse" },
          },
        },
      },
    ],
    [{ shotId: "fallback", startSec: 0, durationSec: 7 }],
  );
  await page.getByTestId("timeline-expand-toggle").click();
  await expect(page.getByTestId("timeline-clip-fallback")).toContainText("1-15s");
  await expect(page.getByTestId("preflight-model")).toHaveText(profile.pixverse);
  await page.getByTestId("resize-dec-fallback").click();
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect(archive.shots[0].keyframes).toEqual([{ timeSec: 0.125 }, { timeSec: 6 }]);
  expect(archive.shots[0].durationSec).toBe(6);
  expect(archive.timeline.clips).toEqual([{ shotId: "fallback", startSec: 0, durationSec: 6 }]);
  const manifest = await download(page, "manifest");
  expect(manifest.shots).toMatchObject([
    {
      targetModel: "pixverse",
      routedFromModel: "sora_2",
      durationSec: 6,
      params: { duration: 6, model: profile.pixverseModel },
    },
  ]);
}

const timing = { duration_sec: 5.1, fps: 24, speed_mode: "fast" };
const frame = {
  id: "frame",
  kind: "image",
  label: "previous",
  imageUri: "data:image/png;base64," + blue,
};
function frameEdge(target: string) {
  return { id: "edge-" + target, source: frame.id, target, portType: "first_frame" };
}

for (const [mode, ports] of [
  ["i2v", ["first_frame"]],
  ["flf2v", ["first_frame", "last_frame"]],
  ["r2v", ["ref_image"]],
  ["t2v", []],
] as const) {
  for (const action of ["open", "switch", "resize"]) {
    test(`Veo ${mode} ${action} preserves request, placement and render on reopen`, async ({ page }) => {
      const source = shot("edit", 6);
      const edit = {
        ...source,
        targetModel: action === "switch" ? "kling" : "veo",
        specs: { ...source.specs, input_mode: mode, seed: 93842 },
        keyframes: [{ timeSec: 0.125 }, { timeSec: 5.75 }],
      };
      const clip = { shotId: edit.id, startSec: 1, durationSec: 6, volume: 0.6, audioTrackIndex: 4 };
      await openProject(page, [edit], [clip], undefined, {
        assets: ports.map((id) => ({ ...frame, id })),
        edges: ports.map((portType) => ({ id: "edge-" + portType, source: portType, target: edit.id, portType })),
      });
      if (action === "switch") await page.locator('[data-model-id="veo"]').click();
      await page.getByTestId("timeline-expand-toggle").click();
      if (action === "resize") await page.getByTestId("resize-dec-edit").click();
      const locked = mode === "r2v";
      const rendered = locked ? 8 : action === "resize" ? 4 : 6;
      const requested = action === "open" ? 6 : rendered;
      const badge = page.getByTestId("studio-shot-duration-badge");
      expect(await badge.innerText()).toBe(requested + "s");
      await expect(page.getByTestId("tier-edit-4")).toHaveCount(locked ? 0 : 1);
      await expect(page.getByTitle("参考图锁定 8s")).toHaveCount(locked ? 1 : 0);
      await page.getByTestId("studio-save-project-btn").click();
      await expect(page.getByTestId("studio-save-toast")).toBeVisible();
      await page.reload();
      await expect(badge).toHaveText(requested + "s");
      const params = JSON.parse(await page.getByTestId("compiled-params").innerText());
      expect(params.durationSeconds).toBe(rendered);
      await page.getByTestId("view-tab-export").click();
      const archive = await download(page, "archive");
      expect(archive.shots).toMatchObject([{
        durationSec: requested,
        specs: { duration_and_fps: { duration_sec: requested }, seed: 93842 },
        keyframes: [{ timeSec: 0.125 }, { timeSec: Math.min(5.75, requested) }],
      }]);
      expect(archive.timeline.clips).toEqual([{ ...clip, durationSec: requested }]);
      const manifest = await download(page, "manifest");
      expect(manifest.shots).toMatchObject([{
        durationSec: requested, targetModel: "veo", params,
        references: ports.map((port) => ({ role: port === "ref_image" ? "reference_image" : port })),
      }]);
      expect(manifest.shots[0].prompt).not.toMatch(/durationSeconds|93842|24\s*fps|16:9/i);
    });
  }
}

test("Veo workbench uses the rendered tier for a new shot without a bound image", async ({ page }) => {
  await page.getByRole("button", { name: /一键试用「古镇雪夜橘猫」/ }).click();
  await page.locator('[data-model-id="veo"]').click();
  await page.getByTestId("d4-collapsible-trigger").click();
  await page.locator("#zsx-d4-mode").click();
  await page.getByRole("option", { name: /I2V/ }).click();
  const slider = page.locator("#zsx-d4-duration");
  expect(await slider.getAttribute("step")).toBe("2");
  await expect(slider).toHaveAttribute("min", "4");
  await expect(slider).toHaveAttribute("max", "8");
  await expect(slider).toHaveValue("6");
  await slider.press("ArrowLeft");
  await expect(slider).toHaveValue("4");
  await page.getByTestId("send-to-studio-btn").click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("4s");
  await expect(page.getByTestId("compiled-params")).toContainText('"durationSeconds": 4');
});

async function profileLabel(page: Page, model: string) {
  const bundle = await loadProfileBundle(page, "production");
  const version = bundle.models.find((entry) => entry.id === model)?.versions.find((v) => v.isDefault)?.version;
  if (!version) throw new Error("Missing default profile for " + model);
  const compiled = createCompiler(createLexiconRegistry(bundle)).compile({
    elementIds: [], targetModel: model, specs: { input_mode: "t2v" },
  });
  return model + "@" + compiled.modelVersion;
}

test("Veo fallback uses the routed tiers and preserves an explicit edit on model switches", async ({ page }) => {
  const label = await profileLabel(page, "veo");
  const source = {
    ...shot("edit", 6), targetModel: undefined,
    specs: {
      input_mode: "i2v",
      model_compatibility: { primary_routed_model: "sora_2", compatible_models: ["veo"], retired_fallback_map: { sora_2: "veo" } },
    },
  };
  const clip = { shotId: "edit", startSec: 1, durationSec: 3, inSec: 1, outSec: 4, volume: 0.6 };
  await openProject(page, [source], [clip], { duration_and_fps: { duration_sec: 6 } },
    { assets: [frame], edges: [frameEdge("edit")] });
  await page.getByTestId("timeline-expand-toggle").click();
  expect(await page.getByTestId("tier-edit-4").count()).toBe(1);
  await expect(page.getByTestId("preflight-model")).toHaveText(label);
  await page.getByTestId("resize-dec-edit").click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("4s");
  await page.locator('[data-model-id="seedance"]').click();
  await page.locator('[data-model-id="veo"]').click();
  await page.getByTestId("view-tab-export").click();
  expect((await download(page, "archive")).timeline.clips).toEqual([{ ...clip, durationSec: 4 }]);
  expect((await download(page, "manifest")).shots).toMatchObject([
    { durationSec: 4, params: { durationSeconds: 4 } },
  ]);
});

test("Veo reference duration follows only uncut placements when switching from Luma", async ({ page }) => {
  const ids = ["uncut", "trimmed", "final"];
  const shots = ids.map((id) => ({
    ...shot(id, 6), targetModel: "luma", finalized: id === "final", keyframes: [{ timeSec: 0.125 }],
  }));
  const clips = [
    { shotId: "final", startSec: 20, durationSec: 6 },
    { shotId: "trimmed", startSec: 11, durationSec: 3, inSec: 1, outSec: 4, speed: 1 },
    { shotId: "uncut", startSec: 1, durationSec: 6 },
  ];
  await openProject(page, shots, clips, undefined, {
    assets: [frame],
    edges: ids.map((id) => ({ ...frameEdge(id), portType: "ref_image" })),
  });
  for (const id of ids) {
    await page.getByTestId("shot-node-" + id).click();
    await page.locator('[data-model-id="veo"]').click();
    if (id === "final") {
      expect(JSON.parse(await page.getByTestId("compiled-params").innerText())).toMatchObject({
        model: "ray-3.2", video: { duration: "5s" },
      });
      await expect(page.getByTestId("generation-capture-btn")).toBeDisabled();
    } else {
      await expect(page.getByTestId("compiled-params")).toContainText('"durationSeconds": 8');
    }
    if (id === "uncut") {
      await page.locator('[data-model-id="luma"]').click();
      await page.locator('[data-model-id="veo"]').click();
    }
  }
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect(archive.timeline.clips).toEqual([clips[0], clips[1], { ...clips[2], durationSec: 8 }]);
  expect(archive.shots[0].keyframes).toEqual(shots[0]!.keyframes);
  expect(archive.shots[2]).toMatchObject(shots[2]!);
});

for (const action of ["bind", "replace", "unlink"]) {
  test(
    "fast timing survives first frame " + action + " across an intermediate model",
    async ({ page }) => {
      const inherited = action === "replace";
      const durationSec = inherited ? 1 : 5.1;
      const edit = {
        ...shot("edit", durationSec),
        keyframes: [{ timeSec: 0.125 }],
        specs: {
          input_mode: "i2v",
          resolution_and_quality: { resolution: "720p" },
          ...(!inherited && { duration_and_fps: timing }),
        },
      };
      const clips = [{ shotId: "edit", startSec: 1, durationSec, volume: 0.6 }];
      await openProject(
        page,
        [edit],
        clips,
        inherited ? { duration_and_fps: timing } : undefined,
        action === "bind" ? undefined : { assets: [frame], edges: [frameEdge("edit")] },
      );
      const copy = page.getByTestId("copy-params-btn");
      await expect(copy).toBeDisabled();
      await page.locator('[data-model-id="kling"]').click();
      if (action === "unlink") {
        await page.getByTestId("unlink-edge-edge-edit").click();
      } else {
        await bindBlueFrame(page);
      }
      await page.getByTestId("studio-save-project-btn").click();
      await expect(page.getByTestId("studio-save-toast")).toBeVisible();
      await page.reload();
      await expect(page.locator('[data-model-id="kling"]')).toHaveAttribute("aria-pressed", "true");
      await page.locator('[data-model-id="pixverse"]').click();
      await expect(copy).toBeDisabled();
      await page.getByTestId("view-tab-export").click();
      const archive = await download(page, "archive");
      const edges = archive.canvasBindings.edges;
      if (action === "unlink") expect(edges).toEqual([]);
      else {
        expect(edges).toMatchObject([{ target: "edit", portType: "first_frame" }]);
        expect(archive.canvasBindings.assets).toContainEqual(
          expect.objectContaining({ id: edges[0].source, label: "blue" }),
        );
      }
      expect(archive.shots[0]).toMatchObject(edit);
      expect(archive.shots[0].specs.duration_and_fps).toEqual(inherited ? undefined : timing);
      if (inherited) expect(archive.defaultSpecs.duration_and_fps).toEqual(timing);
      expect(archive.timeline.clips).toEqual(clips);
      await expect(page.getByTestId("export-download-manifest")).toBeDisabled();
    },
  );
}

for (const hasFinalized of [true, false]) {
test("removing a shared frame respects each unselected shot's effective timing, finalized " + hasFinalized, async ({
  page,
}) => {
  const fast = {
    ...shot("fast", 1),
    targetModel: "kling",
    specs: { input_mode: "i2v" },
    keyframes: [{ timeSec: 0.125 }],
  };
  const ordinary = {
    ...fast,
    id: "ordinary",
    specs: { input_mode: "i2v", duration_and_fps: { duration_sec: 1, speed_mode: "std" } },
  };
  const old = { ...ordinary, id: "old", finalized: true };
  const shots = hasFinalized ? [ordinary, fast, old] : [ordinary, fast];
  const clips = shots.map(({ id }, index) => ({
    shotId: id,
    startSec: 10 - index * 2,
    durationSec: 1,
  }));
  await openProject(
    page,
    shots,
    clips,
    { duration_and_fps: timing },
    { assets: [frame], edges: shots.map(({ id }) => frameEdge(id)) },
  );
  await page.getByTestId("asset-node-frame").click();
  const remove = page.getByTestId("studio-delete-asset-btn");
  if (hasFinalized) {
    await expect(remove).toContainText(/仅解除可编辑镜头的绑定|Unlink editable shots/);
    await expect(page.getByTestId("studio-image-uri-input")).toBeDisabled();
  }
  await remove.click();
  if (hasFinalized) await expect(remove).toBeDisabled();
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect(archive.canvasBindings.edges).toEqual(hasFinalized ? [frameEdge(old.id)] : []);
  if (hasFinalized) {
    expect(archive.canvasBindings.assets).toMatchObject([frame]);
    expect(archive.shots[2]).toMatchObject(old);
  } else {
    expect(archive.canvasBindings.assets).toEqual([]);
  }
  expect(archive.shots[0].durationSec).toBe(3);
  expect(archive.shots[1]).toMatchObject(fast);
  expect(archive.shots[1].specs.duration_and_fps).toBeUndefined();
  expect(archive.timeline.clips).toEqual(clips);
});
}

const wanSnapshot = "wan2.7-t2v-2026-06-12";

async function toggleRecipe(page: Page, id: string) {
  await page.keyboard.press("Control+k");
  const dialog = page.locator("dialog[open]");
  await dialog.locator("[cmdk-input]").fill(id);
  await expect(dialog.locator('[cmdk-item][data-selected="true"]')).toContainText(id);
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
}

test("Wan shows the active choices before editing and restores the original request", async ({ page }) => {
  await page.getByTestId("compiler-freetext-input").fill("小船驶过浅滩");
  await page.locator('[data-model-id="wan"]').click();
  const hint = page.getByTestId("wan-duration-hint");
  const slider = page.locator("#zsx-d4-duration");
  const params = page.getByTestId("compiled-params");
  const snapshot = page.getByTestId("compiler-version-opt-" + wanSnapshot);
  await expect(hint).toContainText("5 秒或 10 秒");
  await expect(slider).toBeHidden();
  await page.getByTestId("d4-collapsible-trigger").click();
  await expect(slider.locator("..").getByRole("button")).toHaveText(["5s", "10s"]);
  for (const [key, value] of [["End", 10], ["ArrowLeft", 5], ["ArrowRight", 10], ["Home", 5]] as const) {
    await slider.press(key);
    await expect(slider).toHaveValue(String(value));
    expect(JSON.parse(await params.innerText()).duration).toBe(value);
  }
  await snapshot.click();
  await expect(hint).toContainText("2–15 秒");
  await slider.press("Home");
  for (let sec = 2; sec <= 15; sec++) {
    await expect(slider).toHaveValue(String(sec));
    expect(JSON.parse(await params.innerText()).duration).toBe(sec);
    await slider.press("ArrowRight");
  }
  for (const [request, effective] of [[7, 5], [8, 10]] as const) {
    await slider.fill(String(request));
    await page.getByTestId("compiler-version-opt-3.0").click();
    await expect(slider).toHaveValue(String(effective));
    await expect(hint).toContainText("5 秒或 10 秒");
    await expect(page.getByTestId("d4-collapsible-trigger")).toContainText(effective + "s");
    expect(JSON.parse(await params.innerText()).duration).toBe(effective);
    await snapshot.click();
    await expect(slider).toHaveValue(String(request));
  }
  await page.getByTestId("view-tab-settings").click();
  await page.getByTestId("settings-lang-en").click();
  await page.getByTestId("view-tab-library").click();
  await expect(hint).toContainText("2–15");
  await page.getByTestId("compiler-version-opt-3.0").click();
  await expect(hint).toContainText("5 or 10 seconds");
  await page.locator('[data-model-id="kling"]').click();
  await expect(hint).toHaveCount(0);
});

test("Wan uses the recipe-locked mode for both compilation and entry", async ({ page }) => {
  await page.locator('[data-model-id="wan"]').click();
  await page.getByTestId("compiler-version-opt-" + wanSnapshot).click();
  await page.getByTestId("d4-collapsible-trigger").click();
  const slider = page.locator("#zsx-d4-duration");
  await slider.fill("7");
  await toggleRecipe(page, "RCP.009");
  await expect(page.locator("#zsx-d4-mode")).toHaveAttribute("data-value", "i2v");
  await expect(slider).toHaveValue("5");
  await expect(slider).toHaveAttribute("step", "5");
  expect(JSON.parse(await page.getByTestId("compiled-params").innerText()).duration).toBe(5);
  await page.getByTestId("send-to-studio-btn").click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("5s");
  await expect(page.getByTestId("offline-budget")).toHaveCount(0);
  await bindBlueFrame(page);
  await page.getByTestId("view-tab-export").click();
  expect((await download(page, "manifest")).shots).toMatchObject([
    { inputMode: "i2v", durationSec: 5, params: { model: wanSnapshot, duration: 5 } },
  ]);
});

for (const [first, second, mode, duration, multi] of [
  ["RCP.009", "RCP.LIPSYNC.CLOSEUP", "t2v", 7, false],
  ["RCP.LIPSYNC.CLOSEUP", "RCP.009", "i2v", 5, true],
] as const) {
  test(`Wan prevents a recipe conflict from changing ${mode} on send until resolved`, async ({ page }) => {
    await page.locator('[data-model-id="wan"]').click();
    await page.getByTestId("compiler-version-opt-" + wanSnapshot).click();
    await page.getByTestId("d4-collapsible-trigger").click();
    await page.locator("#zsx-d4-duration").fill("7");
    if (multi) {
      const id = "D1.ROLE.HUMAN.GENDER.man";
      await page.locator("#zsx-element-search").fill(id);
      const man = page.locator('[data-element-id="' + id + '"] button[aria-pressed]');
      await man.click();
      await page.getByTestId("add-new-subject-btn").click();
      await man.click();
    }
    await toggleRecipe(page, first);
    await toggleRecipe(page, second);
    const send = page.getByTestId("send-to-studio-btn");
    const conflict = page.locator('[data-compiler-blocked="true"]').first();
    await expect(page.locator("#zsx-d4-mode")).toHaveAttribute("data-value", multi ? "t2v" : "i2v");
    await expect(page.locator("#zsx-d4-duration")).toHaveValue(multi ? "7" : "5");
    await expect(send).toBeDisabled();
    await expect(conflict).toContainText(first);
    await expect(conflict).toContainText(second);
    await page.getByTestId("view-tab-settings").click();
    await page.getByTestId("settings-lang-en").click();
    await page.getByTestId("view-tab-library").click();
    await expect(conflict).toContainText("incompatible locks");
    await toggleRecipe(page, first);
    await expect(conflict).toHaveCount(0);
    await expect(page.locator("#zsx-d4-mode")).toHaveAttribute("data-value", mode);
    await expect(page.locator("#zsx-d4-duration")).toHaveValue(String(duration));
    await send.click();
    if (multi) await page.getByTestId("multi-subject-auto-bind-btn").click();
    await expect(page.getByTestId("studio-d4-mode")).toHaveAttribute("data-value", mode);
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText(duration + "s");
    if (mode === "i2v") await bindBlueFrame(page);
    await page.getByTestId("view-tab-export").click();
    const archive = await download(page, "archive");
    expect(archive.shots[0].recipeId).toBe(second);
    if (multi) expect(archive.shots[0].characterPackIds).toHaveLength(2);
    expect((await download(page, "manifest")).shots).toMatchObject([
      { inputMode: mode, durationSec: duration, params: { duration } },
    ]);
  });
}

test("Wan mode, bindings and version switches keep an edited shot and its quote on reopen", async ({ page }) => {
  const edit = { ...shot("edit", 6), targetModel: "wan", keyframes: [{ timeSec: 0.125 }] };
  const clips = [
    { shotId: "other", startSec: 9, durationSec: 5 },
    { shotId: "edit", startSec: 1, durationSec: 6, inSec: 2, outSec: 7, volume: 0.6, audioTrackIndex: 4 },
  ];
  await openProject(page, [edit, { ...shot("other", 5), targetModel: "wan", finalized: true }], clips);
  const snapshot = page.getByTestId("compiler-version-opt-" + wanSnapshot);
  const offline = page.getByTestId("offline-dispatch");
  await snapshot.click();
  await expect(offline).toContainText("¥3.60");
  const recipe = page.getByTestId("studio-recipe-select");
  await recipe.click();
  await page.getByRole("option", { name: /RCP\.009/ }).click();
  await expect(page.getByTestId("wan-duration-hint")).toContainText("5 秒或 10 秒");
  await recipe.click();
  await page.getByRole("option").first().click();
  await expect(offline).toContainText("¥3.60");
  await page.locator('[data-model-id="luma"]').click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("6s");
  await page.locator('[data-model-id="wan"]').click();
  await expect(offline).toContainText("¥3.60");
  await page.getByTestId("compiler-version-opt-3.0").click();
  await page.locator('[data-model-id="wan"]').click();
  await snapshot.click();
  await expect(offline).toContainText("¥3.60");
  for (const mode of ["I2V", "T2V"]) {
    await page.getByTestId("studio-d4-mode").click();
    await page.getByRole("option", { name: new RegExp(mode) }).click();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("6s");
    if (mode === "I2V") await expect(page.getByTestId("offline-budget")).toHaveCount(0);
  }
  await expect(offline).toContainText("¥3.60");
  const [picker] = await Promise.all([
    page.waitForEvent("filechooser"), page.getByTestId("studio-quick-link-ref-btn").click(),
  ]);
  await picker.setFiles({ name: "blue.png", mimeType: "image/png", buffer: Buffer.from(blue, "base64") });
  const unlink = page.getByTestId("studio-linked-assets").locator('[data-testid^="unlink-edge-"]');
  await expect(unlink).toHaveCount(1);
  await expect(page.getByTestId("wan-duration-hint")).toContainText("5 秒或 10 秒");
  await expect(page.getByTestId("offline-budget")).toHaveCount(0);
  await unlink.click();
  await expect(offline).toContainText("¥3.60");
  await page.getByTestId("studio-save-project-btn").click();
  await expect(page.getByTestId("studio-save-toast")).toBeVisible();
  await page.reload();
  await expect(offline).toContainText("¥3.60");
  await expect(page.getByTestId("preflight-model")).toHaveText("wan@" + wanSnapshot);
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect(archive.shots[0]).toMatchObject(edit);
  expect(archive.timeline.clips).toEqual(clips);
  await expect(page.getByTestId("export-download-manifest")).toBeDisabled();
  await page.getByTestId("export-clip-select").selectOption(JSON.stringify([archive.id, "edit", null]));
  const exported = (await download(page, "manifest")).shots.find((s: { shotId: string }) => s.shotId === "edit");
  expect(exported).toMatchObject({
    durationSec: 6, references: [], params: { duration: 6, source_in_sec: 2, source_out_sec: 7, timeline_end_frame: 168 },
  });
  expect(exported.prompt).not.toMatch(/duration|timeline_|source_|24\s*fps|6\s*(?:s|秒)|2026-/i);
});

test("Wan model entry follows only uncut placements using the actual version, mode and references", async ({ page }) => {
  const ids = ["default", "text", "recipe", "ref", "final"];
  const shots = ids.map((id) => ({
    ...shot(id, 20), targetModel: "kling", keyframes: [{ timeSec: 0.125 }],
    ...(id === "recipe" ? { recipeId: "RCP.009" } : {}),
    ...(id === "final" ? { finalized: true } : {}),
  }));
  const clips = ids.map((shotId, i) => ({ shotId, startSec: 27 * i, durationSec: 20 })).reverse();
  await openProject(page, shots, clips, undefined, {
    assets: [frame], edges: [frameEdge("recipe"), { ...frameEdge("ref"), portType: "ref_image" }],
  });
  const durations = [10, 15, 10, 10, 20];
  for (const [i, id] of ids.entries()) {
    await page.getByTestId("shot-node-" + id).click();
    await page.locator('[data-model-id="wan"]').click();
    await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText(durations[i] + "s");
    if (id === "default") {
      await expect(page.getByTestId("compiled-params")).toContainText('"duration": 10');
      await page.getByTestId("compiler-version-opt-" + wanSnapshot).click();
    }
  }
  await expect(page.getByTestId("generation-capture-btn")).toBeDisabled();
  await expect(page.getByTestId("compiled-params")).toContainText("kling-");
  await page.getByTestId("timeline-expand-toggle").click();
  await page.getByTestId("resize-dec-final").click();
  await page.getByTestId("resize-dec-text").click();
  durations[1] = 14;
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect(archive.timeline.clips).toEqual(clips.map((clip) => ({
    ...clip, durationSec: durations[ids.indexOf(clip.shotId)],
  })));
  expect(archive.shots).toMatchObject(shots.map((item, i) => ({
    ...item, targetModel: item.id === "final" ? "kling" : "wan", durationSec: durations[i],
    specs: { duration_and_fps: { duration_sec: durations[i] } },
  })));
  await expect(page.getByTestId("export-download-manifest")).toBeDisabled();
  for (const [i, shotId] of ids.slice(0, 4).entries()) {
    await page.getByTestId("export-clip-select").selectOption(JSON.stringify([archive.id, shotId, null]));
    const manifest = await download(page, "manifest");
    expect(manifest.shots).toHaveLength(1);
    expect(manifest.shots).toContainEqual(expect.objectContaining({
      shotId, durationSec: durations[i], params: expect.objectContaining({ duration: durations[i] }),
    }));
  }
});

test("Wan appends the displayed tier after existing placements without reordering them", async ({ page }) => {
  const clips = [
    { shotId: "other", startSec: 9, durationSec: 5 },
    { shotId: "edit", startSec: 1, durationSec: 6, inSec: 2, outSec: 7, volume: 0.6, audioTrackIndex: 4 },
  ];
  await openProject(page, [shot("edit", 6), shot("other", 5)], clips);
  await page.getByTestId("view-tab-library").click();
  await page.getByTestId("compiler-freetext-input").fill("小船驶过浅滩");
  await page.locator('[data-model-id="wan"]').click();
  await page.getByTestId("d4-collapsible-trigger").click();
  await page.getByTestId("compiler-version-opt-" + wanSnapshot).click();
  await page.locator("#zsx-d4-duration").fill("8");
  await page.getByTestId("compiler-version-opt-3.0").click();
  await page.getByTestId("send-to-studio-btn").click();
  await expect(page.getByTestId("studio-shot-duration-badge")).toHaveText("10s");
  await page.getByTestId("studio-save-project-btn").click();
  await expect(page.getByTestId("studio-save-toast")).toBeVisible();
  await page.reload();
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect(archive.timeline.clips.slice(0, 2)).toEqual(clips);
  expect(archive.shots[2]).toMatchObject({ durationSec: 10, specs: { duration_and_fps: { duration_sec: 10 } } });
  expect(archive.timeline.clips[2]).toMatchObject({ startSec: 14, durationSec: 10 });
  expect((await download(page, "manifest")).shots).toContainEqual(expect.objectContaining({
    targetModel: "wan", startSec: 14, durationSec: 10, params: expect.objectContaining({ duration: 10 }),
  }));
});

test("Vidu, Runway and Luma show the rendered choice and restore the original request", async ({ page }) => {
  await page.getByTestId("compiler-freetext-input").fill("小船驶过浅滩");
  const select = (model: string) => page.locator('[data-model-id="' + model + '"]').click();
  const slider = page.locator("#zsx-d4-duration");
  const heading = page.getByTestId("d4-collapsible-trigger");
  const hint = page.getByTestId("model-duration-hint");
  await select("vidu");
  await heading.click();
  for (const [model, min, max, step] of [["vidu", 1, 16, 1], ["runway", 2, 10, 1], ["luma", 5, 10, 5]] as const) {
    await select(model);
    expect(await slider.getAttribute("min")).toBe(String(min));
    expect(await slider.getAttribute("max")).toBe(String(max));
    expect(await slider.getAttribute("step")).toBe(String(step));
    await expect(slider).toHaveAccessibleDescription(new RegExp(min + ".*" + max + " 秒"));
    for (const [key, seconds] of [["Home", min], ["ArrowRight", min + step], ["End", max], ["ArrowLeft", max - step]] as const) {
      await slider.press(key);
      await expect(slider).toHaveValue(String(seconds));
      const params = JSON.parse(await page.getByTestId("compiled-params").innerText());
      expect(params.video?.duration ?? params.duration).toBe(model === "luma" ? seconds + "s" : seconds);
    }
  }
  await expect(slider.locator("..").getByRole("button")).toHaveText(["5s", "10s"]);
  await select("vidu");
  await slider.fill("12");
  for (const model of ["runway", "luma"]) {
    await select(model);
    await expect(slider).toHaveValue("10");
    await expect(heading).toContainText("10s");
    await expect(slider.locator("..").getByRole("button", { pressed: true })).toHaveText("10s");
    await expect(page.locator('[data-warning-code="R8_DURATION_CLAMPED"]')).toHaveCount(1);
    await select("vidu");
    await expect(slider).toHaveValue("12");
  }
  await page.getByTestId("view-tab-settings").click();
  await page.getByTestId("settings-lang-en").click();
  await page.getByTestId("view-tab-library").click();
  await expect(hint).toContainText("1–16 whole seconds");
  await select("luma");
  await expect(hint).toContainText("5 or 10 seconds");
});

for (const [model, initial, keys, expected] of [
  ["vidu", 12, "16", 16], ["runway", 7, "10", 10], ["runway", 7, "4.5", 5],
  ["luma", 7, "ArrowUp", 10], ["luma", 7, "ArrowDown", 5], ["luma", 5, "10", 10],
] as const) {
  test("focus duration commits the complete " + model + " input " + keys, async ({ page }) => {
    const keyframes = [{ timeSec: 0.125 }, { timeSec: initial - 0.625 }];
    const edit = { ...shot("edit", initial), targetModel: model, keyframes, finalized: false };
    const other = { shotId: "other", startSec: 30, durationSec: 5 };
    const clip = { shotId: "edit", startSec: 2, durationSec: initial };
    const locked = { ...edit, id: "other", finalized: true };
    await openProject(page, [edit, locked], [other, clip]);
    await page.getByTestId("shot-node-edit").dblclick();
    const field = page.getByTestId("shot-focus-duration-input");
    if (keys.startsWith("Arrow")) await field.press(keys);
    else {
      await field.press("Control+a");
      await field.pressSequentially(keys);
      expect.soft(await page.getByTestId("studio-shot-duration-badge").innerText()).toBe(initial + "s");
      if (keys === "16") await field.press("Enter");
    }
    await page.getByTestId("shot-focus-done-btn").click();
    if (keys === "4.5") expect.soft(await page.locator('[data-warning-code="R8_DURATION_CLAMPED"]').innerText()).toContain("取整");
    await page.getByTestId("shot-node-other").dblclick();
    await expect(field).toBeDisabled();
    await expect(page.getByTestId("shot-focus-title-input")).toBeDisabled();
    await page.getByTestId("shot-focus-done-btn").click();
    await page.getByTestId("view-tab-export").click();
    const archive = await download(page, "archive");
    expect(archive.shots[0]).toMatchObject({
      durationSec: expected, finalized: false, specs: { duration_and_fps: { duration_sec: expected } },
      keyframes: keyframes.map(({ timeSec }) => ({ timeSec: Math.min(timeSec, expected) })),
    });
    expect(archive.shots[1]).toMatchObject(locked);
    expect(archive.timeline.clips).toEqual([other, { ...clip, durationSec: expected }]);
  });
}

for (const [model, seconds, next] of [["vidu", 1, 2], ["runway", 2, 3], ["luma", 5, 10]] as const) {
  test("retired route keeps its source after reselecting " + model + " and editing the track", async ({ page }) => {
    const label = await profileLabel(page, model);
    const source = shot("edit", seconds);
    const routing = { primary_routed_model: "sora_2", compatible_models: [model], retired_fallback_map: { sora_2: model } };
    await openProject(page, [{ ...source, targetModel: undefined, keyframes: [{ timeSec: 0.125 }],
      specs: { ...source.specs, model_compatibility: routing } }], [{ shotId: "edit", startSec: 2, durationSec: seconds }]);
    const button = page.locator('[data-model-id="' + model + '"]');
    expect(await button.getAttribute("aria-pressed")).toBe("true");
    await page.getByTestId("shot-node-edit").dblclick();
    await expect(page.getByTestId("shot-focus-model-select")).toContainText(new RegExp(model, "i"));
    await page.getByTestId("shot-focus-done-btn").click();
    await button.click();
    await page.getByTestId("timeline-expand-toggle").click();
    await expect(page.getByTestId("timeline-clip-edit")).toContainText(model);
    await page.getByTestId("resize-inc-edit").click();
    await page.getByTestId("generation-capture-btn").click();
    await page.getByTestId("studio-save-project-btn").click();
    await expect(page.getByTestId("studio-save-toast")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("preflight-model")).toHaveText(label);
    await expect(page.getByTestId("preflight-routed-from")).toContainText("sora_2");
    await expect(page.locator('[data-preflight-destination="params"]').filter({ hasText: "duration_and_fps" })).toHaveCount(1);
    await page.getByTestId("view-tab-export").click();
    const archive = await download(page, "archive");
    expect(archive.shots[0].targetModel).toBeUndefined();
    expect(archive.shots[0].specs.model_compatibility).toEqual(routing);
    expect(archive.shots[0].keyframes).toEqual([{ timeSec: 0.125 }]);
    expect(archive.timeline.clips).toEqual([{ shotId: "edit", startSec: 2, durationSec: next }]);
    const request = archive.generationRecords[0].request;
    expect(request).toMatchObject({ targetModel: model, routedModel: model });
    expect(request.modelVersion).toBe(label.split("@")[1]);
    const [item] = (await download(page, "manifest")).shots;
    expect(item).toMatchObject({ targetModel: model, routedFromModel: "sora_2", durationSec: next,
      warnings: [{ code: "MODEL_RETIRED_FALLBACK" }], params: model === "luma" ? { video: { duration: "10s" } } : { duration: next } });
    expect(item.prompt).not.toMatch(/duration_sec|sora_2|24\s*fps/);
  });
}

test("Luma keeps reversed placements when appending content or adding a new shot", async ({ page }) => {
  const clips = [{ shotId: "other", startSec: 22, durationSec: 5 }, { shotId: "edit", startSec: 2, durationSec: 7 }];
  await openProject(page, [{ ...shot("edit", 7), targetModel: "luma" }, shot("other", 5)], clips);
  await page.getByTestId("view-tab-library").click();
  await page.locator('[data-model-id="luma"]').click();
  await page.getByTestId("compiler-freetext-input").fill("一群水鸟飞起");
  const append = page.getByTestId("append-to-studio-btn");
  await expect(append).toBeEnabled();
  for (const id of ["D3.LIGHT.SUN.noon_hard", "D3.LIGHT.NIGHT.cool_moonlight"]) {
    await page.locator("#zsx-element-search").fill(id);
    await page.locator('[data-element-id="' + id + '"] button[aria-pressed]').click();
  }
  expect.soft(await append.isDisabled()).toBe(true);
  await page.getByRole("button", { name: /一键解除冲突/ }).click();
  // Appending content does not switch the existing shot to the library model.
  await page.locator('[data-model-id="kling"]').click();
  await append.click();
  await page.getByTestId("view-tab-export").click();
  const edited = await download(page, "archive");
  expect(edited.shots[0]).toMatchObject({ targetModel: "luma", freeText: { zh: expect.stringContaining("一群水鸟飞起") } });
  expect(edited.timeline.clips).toEqual(clips);
  await page.getByTestId("view-tab-library").click();
  await page.locator('[data-model-id="vidu"]').click();
  await page.getByTestId("d4-collapsible-trigger").click();
  await page.locator("#zsx-d4-duration").fill("8");
  await page.locator('[data-model-id="luma"]').click();
  await page.getByTestId("send-to-studio-btn").click();
  await page.getByTestId("view-tab-export").click();
  const archive = await download(page, "archive");
  expect(archive.timeline.clips.slice(0, 2)).toEqual(clips);
  expect(archive.timeline.clips[2]).toMatchObject({ startSec: 27, durationSec: 10 });
});
