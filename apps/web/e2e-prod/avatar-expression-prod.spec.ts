import { expect, test } from "@playwright/test";

test.describe("Production vite preview offline expression & actor identity E2E", () => {
  test("selects smile_soft in offline 37-element starter lexicon, auto-binds dual subjects, shows per-actor status in Stage3D, removes & restores via retake, and persists across reload", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    await page.goto("/");
    // Production builds bundle the full local lexicon when data/generated is present;
    // clean clones without data/generated fall back to the 37-element starter lexicon.
    await expect(page.getByText(/本地全量词库|公开基础词库/)).toBeVisible();

    const searchInput = page.locator("#zsx-element-search");

    // Subject 1: Woman + smile_soft
    await searchInput.fill("D1.ROLE.HUMAN.GENDER.woman");
    const womanCard = page.locator('[data-element-id="D1.ROLE.HUMAN.GENDER.woman"]');
    await expect(womanCard).toBeVisible();
    await womanCard.locator("button[aria-pressed]").click();

    await searchInput.fill("D1.ACT.EXPR.BASIC.JOY.smile_soft");
    const smileCard = page.locator('[data-element-id="D1.ACT.EXPR.BASIC.JOY.smile_soft"]');
    await expect(smileCard).toBeVisible();
    await smileCard.locator("button[aria-pressed]").click();

    // Subject 2: Man (neutral)
    await page.getByTestId("add-new-subject-btn").click();
    await searchInput.fill("D1.ROLE.HUMAN.GENDER.man");
    const manCard = page.locator('[data-element-id="D1.ROLE.HUMAN.GENDER.man"]');
    await expect(manCard).toBeVisible();
    await manCard.locator("button[aria-pressed]").click();

    const wbPrompt = (await page.getByTestId("compiled-prompt").textContent())?.trim() ?? "";
    expect(wbPrompt).toContain("嘴角轻轻上扬，眼神温柔地微笑");

    // Auto-pack & bind both subjects to a new shot in StudioView
    await page.getByTestId("send-to-studio-btn").click();
    await expect(page.getByTestId("multi-subject-send-dialog")).toBeVisible();
    await page.getByTestId("multi-subject-auto-bind-btn").click();

    await expect(page.getByTestId("studio-view")).toBeVisible();
    const s2PromptBeforeStage =
      (await page.getByTestId("compiled-prompt").textContent())?.trim() ?? "";
    expect(s2PromptBeforeStage).toContain("嘴角轻轻上扬，眼神温柔地微笑");

    // Inspector expression provenance section shows both groups and smile_soft on group 0 only
    const exprPanel = page.getByTestId("studio-expression-bindings");
    await expect(exprPanel).toBeVisible();
    await expect(
      exprPanel.getByTestId("remove-group-expr-0-D1.ACT.EXPR.BASIC.JOY.smile_soft"),
    ).toBeVisible();

    // Save a retake snapshot before editing
    await page.getByTestId("studio-save-retake-btn").click();
    await expect(page.getByTestId("studio-retake-item-0")).toBeVisible();

    // Switch to 3D Stage and verify per-actor expression status badge
    await page.getByTestId("view-tab-stage3d").click();
    const stage = page.getByTestId("stage3d-viewport");
    await expect(stage).toBeVisible();
    await expect(stage.locator("canvas")).toBeVisible();

    const statusBadge = stage.getByTestId("actor-expression-status");
    await expect(statusBadge).toBeVisible();
    await expect(statusBadge).toContainText("happy");

    // Return to S2: verify opening 3D Stage did not alter compiled prompt
    await page.getByTestId("view-tab-studio").click();
    const s2PromptAfterStage =
      (await page.getByTestId("compiled-prompt").textContent())?.trim() ?? "";
    expect(s2PromptAfterStage).toBe(s2PromptBeforeStage);

    // Remove smile_soft from group 0 (explicit shot override, never mutates shared CharacterPack)
    await page
      .getByTestId("remove-group-expr-0-D1.ACT.EXPR.BASIC.JOY.smile_soft")
      .click();
    await expect(
      page.getByTestId("remove-group-expr-0-D1.ACT.EXPR.BASIC.JOY.smile_soft"),
    ).toHaveCount(0);

    // Restore retake snapshot -> smile_soft returns on group 0
    await page.getByTestId("studio-restore-retake-btn-0").click();
    await expect(
      page.getByTestId("remove-group-expr-0-D1.ACT.EXPR.BASIC.JOY.smile_soft"),
    ).toBeVisible();

    // Verify S2 & S4 consistency and persistence across full reload
    const s2FinalPrompt =
      (await page.getByTestId("compiled-prompt").textContent())?.trim() ?? "";
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await expect(page.getByTestId("export-shot-matrix")).toContainText(s2FinalPrompt);

    await page.reload();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await expect(page.getByTestId("export-shot-matrix")).toContainText(s2FinalPrompt);

    expect(pageErrors).toEqual([]);
  });

  test("keeps independent expressions for two instances sharing the same CharacterPack across swapped positions and avoids actorId reuse after deletion", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const sharedPackProject = {
      id: "proj-prod-shared-pack-expr-e2e",
      name: { zh: "共享角色包双实例表情回归", en: "Shared Pack Dual Instance Expression E2E" },
      version: "0.1.0",
      defaultSpecs: { input_mode: "t2v", aspect_ratio: "16:9" },
      characters: [
        {
          id: "pack-twin",
          name: { zh: "共享双胞胎", en: "Shared Twin" },
          elements: ["D1.ROLE.HUMAN.GENDER.woman"],
          refs: [],
          vrmParams: { ageStage: "adult", heightMeters: 1.68 },
        },
      ],
      scenes: [],
      shots: [
        {
          id: "shot-shared-1",
          name: { zh: "镜 1：共享角色包互换左右", en: "Shot 1: Swapped Twins" },
          characterPackIds: ["pack-twin"],
          elements: ["D3.SHOT.STD.medium"],
          subjectGroups: [
            {
              id: "grp-twin-a",
              actorId: "actor-1",
              characterPackId: "pack-twin",
              anchorId: "D1.ROLE.HUMAN.GENDER.woman",
              actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
            },
            {
              id: "grp-twin-b",
              actorId: "actor-2",
              characterPackId: "pack-twin",
              anchorId: "D1.ROLE.HUMAN.GENDER.woman",
              actionIds: [],
            },
          ],
          stageBlocking: [
            {
              actorId: "actor-1",
              characterPackId: "pack-twin",
              position: [1.2, 0, 0],
              rotationYDeg: 0,
            },
            {
              actorId: "actor-2",
              characterPackId: "pack-twin",
              position: [-1.2, 0, 0],
              rotationYDeg: 0,
            },
          ],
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
        clips: [{ shotId: "shot-shared-1", startSec: 0, durationSec: 5, trackIndex: 0 }],
      },
    };

    await page.goto("/");
    await page.getByTestId("topbar-import-project-input").setInputFiles({
      name: "shared-pack.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(sharedPackProject), "utf8"),
    });
    await expect(page.getByTestId("studio-view")).toBeVisible();

    const exprPanel = page.getByTestId("studio-expression-bindings");
    await expect(exprPanel).toBeVisible();
    await expect(exprPanel.getByTestId("expr-group-row-grp-twin-a")).toContainText("微笑");
    await expect(exprPanel.getByTestId("expr-group-row-grp-twin-b")).not.toContainText("微笑");

    // Stage3D: actor-1 (on the right at x=1.2) has happy, actor-2 (on the left at x=-1.2) is neutral
    await page.getByTestId("view-tab-stage3d").click();
    const stage = page.getByTestId("stage3d-viewport");
    await expect(stage).toBeVisible();
    await expect(stage.getByTestId("actor-expression-status")).toContainText("happy");

    // Select second actor button (actor-2) -> neutral
    const actorButtons = stage.locator("button").filter({ hasText: "共享双胞胎" });
    await expect(actorButtons).toHaveCount(2);
    await actorButtons.nth(1).click();
    await expect(stage.getByTestId("actor-expression-status")).not.toContainText("happy");

    // Delete actor-1 (which had smile_soft) and add a new actor -> must not reuse actor-1 ID or inherit smile_soft
    await stage.getByRole("button", { name: "移除 actor-1" }).click();
    await stage.getByRole("button", { name: "添加替身" }).click();
    await expect(stage.getByRole("button", { name: "actor-3", exact: true })).toBeVisible();
    await expect(stage.getByTestId("actor-expression-status")).not.toContainText("happy");

    // Return to S2 -> grp-twin-a reports actor_not_found rather than misbinding to actor-3
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("expr-group-row-grp-twin-a")).toContainText(
      "原演员「actor-1」已移除或不存在",
    );
    const rebindSelect = page.getByTestId("bind-group-actor-grp-twin-a");
    await expect(rebindSelect).toBeVisible();

    // Explicitly re-bind grp-twin-a to actor-3 -> actor-3 now receives happy in Stage3D
    await rebindSelect.selectOption("actor-3");
    await expect(page.getByTestId("expr-group-row-grp-twin-a")).toContainText("已绑定演员：actor-3");
    await page.getByTestId("view-tab-stage3d").click();
    await stage.getByRole("button", { name: "actor-3", exact: true }).click();
    await expect(stage.getByTestId("actor-expression-status")).toContainText("happy");

    expect(pageErrors).toEqual([]);
  });

  test("preserves canvas-edge-bound character expressions on S1 append and handles prototype-key actorIds cleanly across reload (A3 & A5)", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const canvasEdgeProject = {
      id: "proj-prod-canvas-append-proto-e2e",
      name: { zh: "画布连线追加与特殊ID回归", en: "Canvas Edge Append & Proto ID E2E" },
      version: "0.1.0",
      defaultSpecs: { input_mode: "t2v", aspect_ratio: "16:9" },
      characters: [
        {
          id: "pack-canvas-a",
          name: { zh: "画布主角甲", en: "Canvas Hero A" },
          elements: ["D1.ROLE.HUMAN.GENDER.woman", "D1.ACT.EXPR.BASIC.JOY.smile_soft"],
          refs: [],
          vrmParams: { ageStage: "adult", heightMeters: 1.68 },
        },
      ],
      scenes: [],
      canvasBindings: {
        assets: [
          {
            id: "asset-canvas-a",
            kind: "asset",
            label: "画布主角甲",
            characterPackId: "pack-canvas-a",
          },
        ],
        edges: [
          {
            id: "edge-canvas-a-s1",
            source: "asset-canvas-a",
            target: "shot-canvas-1",
            portType: "subject",
          },
        ],
      },
      shots: [
        {
          id: "shot-canvas-1",
          name: { zh: "镜 1：仅画布连线", en: "Shot 1: Canvas Edge Only" },
          elements: ["D3.SHOT.STD.medium"],
          stageBlocking: [
            {
              actorId: "actor-canvas-a",
              characterPackId: "pack-canvas-a",
              position: [-0.6, 0, 0],
              rotationYDeg: 0,
            },
          ],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
        {
          id: "shot-proto-2",
          name: { zh: "镜 2：原型键演员", en: "Shot 2: Proto Key Actor" },
          elements: ["D3.SHOT.STD.medium"],
          subjectGroups: [
            {
              id: "grp-proto-main",
              actorId: "__proto__",
              anchorId: "D1.ROLE.HUMAN.GENDER.woman",
              actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
            },
            {
              id: "grp-proto-ctor",
              actorId: "constructor",
              anchorId: "D1.ROLE.HUMAN.GENDER.man",
              actionIds: [],
            },
          ],
          stageBlocking: [
            {
              actorId: "__proto__",
              position: [-0.6, 0, 0],
              rotationYDeg: 0,
            },
            {
              actorId: "constructor",
              position: [0.6, 0, 0],
              rotationYDeg: 0,
            },
          ],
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
        clips: [
          { shotId: "shot-canvas-1", startSec: 0, durationSec: 5, trackIndex: 0 },
          { shotId: "shot-proto-2", startSec: 5, durationSec: 5, trackIndex: 0 },
        ],
      },
    };

    await page.goto("/");
    await page.getByTestId("topbar-import-project-input").setInputFiles({
      name: "canvas-edge-append.zsx.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(canvasEdgeProject), "utf8"),
    });
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("expr-group-row-pack-canvas-a")).toContainText("微笑");

    // Go to S1, select a second subject (man), and append to current shot (shot-canvas-1)
    await page.getByTestId("view-tab-library").click();
    const searchInput = page.locator("#zsx-element-search");
    await searchInput.fill("D1.ROLE.HUMAN.GENDER.man");
    const manCard = page.locator('[data-element-id="D1.ROLE.HUMAN.GENDER.man"]');
    await expect(manCard).toBeVisible();
    await manCard.locator("button[aria-pressed]").click();
    await page.getByTestId("append-to-studio-btn").click();

    // Back in S2: original canvas-bound pack-canvas-a smile attribution MUST survive append
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await expect(page.getByTestId("expr-group-row-pack-canvas-a")).toContainText("微笑");
    const s2PromptAfterAppend =
      (await page.getByTestId("compiled-prompt").textContent())?.trim() ?? "";
    expect(s2PromptAfterAppend).toContain("嘴角轻轻上扬，眼神温柔地微笑");

    // Stage3D: actor-canvas-a still derives happy
    await page.getByTestId("view-tab-stage3d").click();
    const stage = page.getByTestId("stage3d-viewport");
    await expect(stage).toBeVisible();
    await expect(stage.getByTestId("actor-expression-status")).toContainText("happy");

    // Switch to Shot 2 (default-selected __proto__ + neutral constructor) -> zero pageerror, zero false VRM error
    await page.getByTestId("view-tab-studio").click();
    await page.getByText("镜 2：原型键演员").first().click();
    await expect(page.getByTestId("expr-group-row-grp-proto-main")).toContainText("已绑定演员：__proto__");
    await expect(page.getByTestId("expr-group-row-grp-proto-ctor")).toContainText("已绑定演员：constructor");

    await page.getByTestId("view-tab-stage3d").click();
    await expect(stage.getByTestId("actor-expression-status")).toContainText("happy");
    await expect(stage.getByTestId("vrm-load-error")).toHaveCount(0);

    // Switch to constructor (neutral) -> neutral status, zero false VRM error alert
    await stage.getByRole("button", { name: "constructor", exact: true }).click();
    await expect(stage.getByTestId("actor-expression-status")).not.toContainText("happy");
    await expect(stage.getByTestId("vrm-load-error")).toHaveCount(0);

    // Switch back from constructor to __proto__ -> happy status restored, zero false VRM error
    await stage.getByRole("button", { name: "__proto__", exact: true }).click();
    await expect(stage.getByTestId("actor-expression-status")).toContainText("happy");
    await expect(stage.getByTestId("vrm-load-error")).toHaveCount(0);

    // Real VRM load error set & clear on __proto__ in production WebGL runtime
    const vrmUrlInput = stage.getByTestId("actor-vrm-url-input");
    await vrmUrlInput.fill("file:///invalid-proto.vrm");
    await expect(stage.getByTestId("vrm-load-error")).toBeVisible();
    await vrmUrlInput.fill("");
    await expect(stage.getByTestId("vrm-load-error")).toHaveCount(0);

    // Verify S2/S4 parity for shot-canvas-1 and IndexedDB persistence across reload
    await page.getByTestId("view-tab-export").click();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await expect(page.getByTestId("export-shot-matrix")).toContainText(s2PromptAfterAppend);

    await page.reload();
    await expect(page.getByTestId("export-view")).toBeVisible();
    await expect(page.getByTestId("export-shot-matrix")).toContainText(s2PromptAfterAppend);

    expect(pageErrors).toEqual([]);
  });
});
