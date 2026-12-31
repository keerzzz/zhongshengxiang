import { expect, it } from "vitest";
import { AGE_STAGE_PRESETS, computeActorOpenPoseJoints } from "./headless.js";

// VRM's fixed walk pose steps with the left leg and swings the right arm forward.
it.each([0, 90, -37, 180])("keeps the walk phase in actor space at %i° yaw", (rotationYDeg) => {
  const position: [number, number, number] = [1.25, 0, -2];
  const yaw = (rotationYDeg * Math.PI) / 180;
  for (const bodyParams of Object.values(AGE_STAGE_PRESETS)) {
    const joints = computeActorOpenPoseJoints({
      id: "walker",
      vrmUrl: "",
      poseId: "walk",
      bodyParams,
      position,
      rotationYDeg,
    });
    const expected = [
      [3, "RElbow", 1],
      [4, "RWrist", 1],
      [6, "LElbow", -1],
      [7, "LWrist", -1],
      [9, "RKnee", -1],
      [10, "RAnkle", -1],
      [12, "LKnee", 1],
      [13, "LAnkle", 1],
    ] as const;
    for (const [index, name, forwardSign] of expected) {
      const joint = joints[index]!;
      expect(joint.name).toBe(name);
      const dx = joint.position[0] - position[0];
      const dz = joint.position[2] - position[2];
      const left = dx * Math.cos(yaw) - dz * Math.sin(yaw);
      const forward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
      expect(Math.sign(left), name).toBe(name.startsWith("L") ? 1 : -1);
      expect(Math.sign(forward), name).toBe(forwardSign);
    }
  }
});
