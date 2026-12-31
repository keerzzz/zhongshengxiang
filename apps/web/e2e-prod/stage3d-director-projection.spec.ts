import { expect, test } from "@playwright/test";
import { projectPointToScreen, type CameraKeyframe, type Vec3 } from "@zsx/camera";
import { clampVrmBodyParams, computeActorOpenPoseJoints } from "@zsx/stage3d/headless";

test("observer pan stays isolated and a rolled director orbit survives save, PiP and reload", async ({
  page,
}) => {
  const camera: CameraKeyframe = {
    timeSec: 0,
    position: [1, 1.8, 4],
    target: [0, 1.15, 0],
    fovDeg: 48,
    rollDeg: 30,
  };
  const name = { zh: "导演构图", en: "Director framing" };
  const bodyParams = clampVrmBodyParams({ ageStage: "adult", heightMeters: 1.7 });
  const actor = {
    id: "actor",
    position: [0.42, 0, 0] satisfies Vec3,
    rotationYDeg: 0,
    bodyParams,
    vrmUrl: "",
    poseId: "idle" as const,
  };
  const project = {
    id: "director-orbit",
    name,
    version: "0.1.0",
    scenes: [],
    characters: [
      {
        id: actor.id,
        name,
        elements: ["D1.ROLE.HUMAN.GENDER.woman"],
        refs: [],
        vrmParams: bodyParams,
      },
    ],
    shots: [
      {
        id: "shot",
        name,
        characterPackIds: [actor.id],
        elements: ["D3.SHOT.STD.medium"],
        specs: { input_mode: "t2v", aspect_ratio: "16:9" },
        durationSec: 5,
        targetModel: "kling",
        keyframes: [],
        cameraPath: { keyframes: [camera, { ...camera, timeSec: 3 }] },
        stageBlocking: [
          {
            actorId: actor.id,
            characterPackId: actor.id,
            position: actor.position,
            rotationYDeg: 0,
            poseId: actor.poseId,
            bodyParams,
          },
        ],
      },
    ],
    timeline: {
      fps: 24,
      aspectRatio: "16:9",
      tracks: [{ index: 0, kind: "video", label: "Video" }],
      clips: [{ shotId: "shot", startSec: 0, durationSec: 5, trackIndex: 0 }],
    },
  };
  await page.goto("/");
  await page.getByTestId("topbar-import-project-input").setInputFiles({
    name: "orbit.zsx.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByTestId("studio-view")).toBeVisible();
  await page.getByTestId("view-tab-stage3d").click();
  const swap = page.getByTestId("stage3d-pip-swap-btn");
  const canvas = page.getByTestId("stage3d-viewport").locator("canvas");
  await expect(canvas).toBeVisible();
  const drag = async (button: "left" | "right") => {
    const view = await canvas.boundingBox();
    if (!view) throw new Error("No WebGL viewport");
    await page.mouse.move(view.x + view.width * 0.24, view.y + view.height * 0.43);
    await page.mouse.down({ button });
    await page.mouse.move(view.x + view.width * 0.37, view.y + view.height * 0.54, { steps: 8 });
    await page.mouse.up({ button });
  };
  const vector = async (field: "pos" | "target"): Promise<Vec3> => {
    const axis = async (key: string) =>
      Number(await page.getByTestId(`director-cam-${field}-${key}`).inputValue());
    return [await axis("x"), await axis("y"), await axis("z")];
  };
  const position = () => vector("pos");
  const save = async () => {
    await page.getByTestId("set-first-keyframe-btn").click();
    await expect(page.getByTestId("director-cam-save-notice")).toBeVisible();
  };
  // Swap before observer damping settles. Saving samples the live camera, not the input values.
  await drag("right");
  await swap.click();
  await expect(page.getByTestId("stage3d-director-safeframe-box")).toBeVisible();
  await save();
  expect(await vector("target")).toEqual(camera.target);
  await expect.poll(position).toEqual(camera.position);
  await drag("left");
  await expect.poll(position).not.toEqual(camera.position);
  const released = await position();
  await save();
  await expect.poll(position).toEqual(released);
  await swap.click();
  const nose = computeActorOpenPoseJoints(actor)[0]!.position;
  const expected = projectPointToScreen(nose, { ...camera, position: released }, 240, 135);
  const pip = page.getByTestId("stage3d-pip-svg");
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(pip).toHaveAttribute("viewBox", "0 0 240 135");
    await expect.poll(position).toEqual(released);
    expect(await vector("target")).toEqual(camera.target);
    await expect(pip.locator("g > circle")).toHaveAttribute("cx", String(expected.x));
    await expect(pip.locator("g > circle")).toHaveAttribute("cy", String(expected.y));
  }
});
