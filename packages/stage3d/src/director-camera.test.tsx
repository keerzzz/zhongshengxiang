// @vitest-environment jsdom
import { createRoot } from "@react-three/fiber";
import { act } from "@testing-library/react";
import {
  NEAR_CLIP_METERS,
  projectPointToScreen,
  type CameraKeyframe,
  type Vec3,
} from "@zsx/camera";
import { PerspectiveCamera, Vector3 } from "three";
import { expect, it, vi } from "vitest";
import { DirectorCameraController } from "./components/Stage3DScene.js";
import { computeInscribedFrameRect, parseAspectRatio } from "./control-pack.js";

it.each(["16:9", "9:16"])(
  "projects rolled director shots into the %s safe frame and restores the observer",
  async (aspectRatio) => {
    const width = 684;
    const height = 656;
    const frame = computeInscribedFrameRect(width, height, parseAspectRatio(aspectRatio));
    const camera = new PerspectiveCamera(45, width / height, 0.2, 100);
    camera.position.set(3.2, 2.2, 4.4);
    const root = createRoot(document.createElement("canvas"));
    // Keep R3F, its camera controller and Three's matrices real. No GPU is needed for projection.
    await root.configure({
      gl: () => ({ render: vi.fn(), setSize: vi.fn(), setPixelRatio: vi.fn() }),
      camera,
      size: { width, height, top: 0, left: 0 },
      dpr: 1,
      frameloop: "never",
    });
    const renderMode = async (
      cameraMode: "director" | "observer",
      directorCamera: CameraKeyframe,
    ) => {
      await act(async () => {
        root.render(
          <DirectorCameraController
            cameraMode={cameraMode}
            directorCamera={directorCamera}
            aspectRatio={aspectRatio}
            directorSyncNonce={0}
            orbitControlsRef={{ current: null }}
          />,
        );
      });
      camera.updateMatrixWorld();
    };
    const shot: CameraKeyframe = {
      timeSec: 0,
      position: [1, 1.5, 4],
      target: [0, 1.15, 0],
      fovDeg: 45,
    };
    try {
      await renderMode("observer", shot);
      for (const rollDeg of [0, 30, -30]) {
        const pose = { ...shot, rollDeg };
        await renderMode("director", pose);
        const point: Vec3 = [0.42, 1.55, 0];
        const expected = projectPointToScreen(point, pose, frame.width, frame.height);
        const ndc = new Vector3(...point).project(camera);
        expect((frame.width + ndc.x * width) / 2).toBeCloseTo(expected.x, 2);
        expect((frame.height - ndc.y * height) / 2).toBeCloseTo(expected.y, 2);
        expect(camera.near).toBe(NEAR_CLIP_METERS);
        const forward = camera.getWorldDirection(new Vector3());
        const depth = (meters: number) =>
          camera.position.clone().addScaledVector(forward, meters).project(camera).z;
        expect(depth(0.075)).toBeGreaterThan(-1);
        expect(depth(0.025)).toBeLessThan(-1);
      }
      await renderMode("observer", shot);
      expect(camera.near).toBe(0.2);
      expect(camera.fov).toBe(45);
      expect(camera.up.toArray()).toEqual([0, 1, 0]);
      expect(camera.position.toArray()).toEqual([3.2, 2.2, 4.4]);
    } finally {
      await act(async () => root.unmount());
    }
  },
);
