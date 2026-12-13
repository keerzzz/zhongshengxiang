import { expect, test } from "@playwright/test";

function projectObserverPoint(
  canvasBox: { x: number; y: number; width: number; height: number },
  world: [number, number, number],
): { x: number; y: number } {
  const cam: [number, number, number] = [3.2, 2.2, 4.4];
  const fLen = Math.hypot(cam[0], cam[1], cam[2]);
  const fwd: [number, number, number] = [-cam[0] / fLen, -cam[1] / fLen, -cam[2] / fLen];
  const rLen = Math.hypot(-fwd[2], fwd[0]);
  const right: [number, number, number] = [-fwd[2] / rLen, 0, fwd[0] / rLen];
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
  const aspect = canvasBox.width / canvasBox.height;
  const ndcX = cx / (cz * tanHalfFov * aspect);
  const ndcY = cy / (cz * tanHalfFov);
  return {
    x: canvasBox.x + (ndcX * 0.5 + 0.5) * canvasBox.width,
    y: canvasBox.y + (0.5 - ndcY * 0.5) * canvasBox.height,
  };
}

test.describe("Production vite preview S0 + Branch 1 spatial persistence E2E", () => {
  test("drags Actor B X and Z handles on production build, commits exact (projectId, shotId, actorId) to IndexedDB with effective cameraPath, survives full reload, and compiles consistently in S2 & S4", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const projectId = "proj-prod-s0-spatial-e2e";
    const shotId = "shot-dual-2";
    const actorId = "actor-b";

    const minimalDualProject = {
      id: projectId,
      name: { zh: "生产双人拖拽与空间编译回归", en: "Prod Dual Drag & Spatial Regression" },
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
          name: { zh: "镜 1：前置镜", en: "Shot 1: Lead-in" },
          characterPackIds: ["actor-a"],
          elements: ["D3.SHOT.STD.medium"],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
        {
          id: shotId,
          name: { zh: "镜 2：双人站位镜", en: "Shot 2: Dual Blocking" },
          characterPackIds: ["actor-a", "actor-b"],
          elements: ["D3.SHOT.STD.medium", "D3.MOVE.STATIC.locked"],
          subjectGroups: [
            {
              id: "grp-a",
              actorId: "actor-a",
              characterPackId: "actor-a",
              anchorId: "D1.ROLE.HUMAN.GENDER.woman",
              actionIds: ["D1.ACT.VOICE.SPEAK.talk_camera"],
            },
            {
              id: "grp-b",
              actorId: "actor-b",
              characterPackId: "actor-b",
              anchorId: "D1.ROLE.HUMAN.GENDER.man",
              actionIds: ["D1.ACT.DIALOGUE.lip_sync_off_axis"],
            },
          ],
          freeText: { zh: "窗外细雨微光", en: "soft rain glow outside the window" },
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
          { shotId: "shot-dual-1", startSec: 0, durationSec: 5, trackIndex: 0 },
          { shotId, startSec: 5, durationSec: 5, trackIndex: 0 },
        ],
      },
    };

    await page.goto("/");
    await page.getByTestId("topbar-import-project-input").setInputFiles({
      name: `${projectId}.zsx.json`,
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(minimalDualProject), "utf8"),
    });
    await expect(page.getByTestId("studio-view")).toBeVisible();
    await page.getByTestId("view-tab-stage3d").click();

    const stage = page.getByTestId("stage3d-viewport");
    await expect(stage).toBeVisible();
    await expect(stage.locator("canvas")).toBeVisible();

    // Select Shot 2 and Actor B
    await page.getByTestId("stage3d-next-shot-btn").click();
    await page.waitForTimeout(200);
    await stage.getByRole("button", { name: "演员乙", exact: true }).click();
    await page.waitForTimeout(200);

    const xInput = stage.getByTestId("actor-pos-x-input");
    const zInput = stage.getByTestId("actor-pos-z-input");
    const xBefore = Number(await xInput.inputValue());
    const zBefore = Number(await zInput.inputValue());

    const canvasBox = await stage.locator("canvas").boundingBox();
    expect(canvasBox).not.toBeNull();

    // Real mouse drag on Actor B's +X gizmo arrow
    const startX = projectObserverPoint(canvasBox!, [xBefore + 0.55, 0, zBefore]);
    const endX = projectObserverPoint(canvasBox!, [xBefore + 1.35, 0, zBefore]);
    await page.mouse.move(startX.x, startX.y);
    await page.waitForTimeout(100);
    await page.mouse.down();
    await page.mouse.move(endX.x, endX.y, { steps: 10 });
    await page.waitForTimeout(100);
    await page.mouse.up();
    await page.waitForTimeout(250);

    const xMid = Number(await xInput.inputValue());
    const zMid = Number(await zInput.inputValue());
    expect(Math.abs(xMid - xBefore)).toBeGreaterThan(0.1);

    // Real mouse drag on Actor B's +Z gizmo arrow
    const startZ = projectObserverPoint(canvasBox!, [xMid, 0, zMid + 0.55]);
    const endZ = projectObserverPoint(canvasBox!, [xMid, 0, zMid + 1.35]);
    await page.mouse.move(startZ.x, startZ.y);
    await page.waitForTimeout(100);
    await page.mouse.down();
    await page.mouse.move(endZ.x, endZ.y, { steps: 10 });
    await page.waitForTimeout(100);
    await page.mouse.up();
    await page.waitForTimeout(500);

    const xAfterDrag = Number(await xInput.inputValue());
    const zAfterDrag = Number(await zInput.inputValue());
    expect(Math.abs(zAfterDrag - zMid)).toBeGreaterThan(0.1);

    // Verify committed IndexedDB values for exact (projectId, shotId, actorId)
    const idbData = await page.evaluate(
      async ({ pid, sid, aid }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open("zsx-projects-v1", 1);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const proj = await new Promise<{
          shots?: Array<{
            id: string;
            cameraPath?: { keyframes?: unknown[] };
            stageBlocking?: Array<{
              actorId: string;
              characterPackId?: string;
              position: [number, number, number];
            }>;
          }>;
        }>((resolve, reject) => {
          const tx = db.transaction("projects", "readonly");
          const req = tx.objectStore("projects").get(pid);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        db.close();
        const shot = proj?.shots?.find((s) => s.id === sid);
        const actor = shot?.stageBlocking?.find((a) => a.actorId === aid);
        return {
          actor: actor ?? null,
          cameraKeyframeCount: shot?.cameraPath?.keyframes?.length ?? 0,
        };
      },
      { pid: projectId, sid: shotId, aid: actorId },
    );

    expect(idbData.actor).not.toBeNull();
    expect(idbData.actor?.position[0]).toBeCloseTo(xAfterDrag, 2);
    expect(idbData.actor?.position[2]).toBeCloseTo(zAfterDrag, 2);
    expect(idbData.actor?.characterPackId).toBe("actor-b");
    expect(idbData.cameraKeyframeCount).toBeGreaterThanOrEqual(2);

    // Full page reload -> re-select same shot & Actor B -> assert exact persistence
    await page.reload();
    await page.getByTestId("view-tab-stage3d").click();
    await expect(stage).toBeVisible();
    await expect(stage.locator("canvas")).toBeVisible();
    await page.getByTestId("stage3d-next-shot-btn").click();
    await page.waitForTimeout(200);
    await stage.getByRole("button", { name: "演员乙", exact: true }).click();
    await page.waitForTimeout(200);

    const xAfterReload = Number(await xInput.inputValue());
    const zAfterReload = Number(await zInput.inputValue());
    expect(xAfterReload).toBeCloseTo(xAfterDrag, 2);
    expect(zAfterReload).toBeCloseTo(zAfterDrag, 2);

    // Verify S2 Inspector & S4 ExportView compile with spatial blocking and freeText intact
    await page.getByTestId("view-tab-studio").click();
    await expect(page.getByTestId("compiled-prompt")).toContainText("位于画面右侧");
    await expect(page.getByTestId("compiled-prompt")).toContainText("窗外细雨微光");
    const s2Prompt = (await page.getByTestId("compiled-prompt").textContent())?.trim() ?? "";

    await page.getByTestId("view-tab-export").click();
    const s4ShotRow = page.getByTestId(`export-shot-row-${shotId}`);
    await expect(s4ShotRow).toBeVisible();
    await expect(s4ShotRow).toContainText(s2Prompt);

    expect(pageErrors).toEqual([]);
  });
});
