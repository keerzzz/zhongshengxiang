// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MAX_PROJECT_ARCHIVE_BYTES } from "@zsx/spec";
import { afterEach, expect, it, vi } from "vitest";
import { createDefaultStudioProject } from "../store/local-project-store.js";
import { prepareProjectArchive } from "../utils/media-manifest.js";
import { serializeProjectArchive } from "../utils/platform-bridge.js";
import { alignProjectTimeline } from "../utils/project-timeline.js";
import { LocalImageRetakePanel } from "./LocalImageRetakePanel.js";

afterEach(cleanup);

function editableShot() {
  const project = alignProjectTimeline(createDefaultStudioProject());
  const shot = project.shots[0]!;
  const uri =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  project.mediaAssets = [{ id: "base", kind: "image", uri }];
  shot.localImageRetakes = [
    {
      id: "v1",
      createdAt: "2026-12-26T00:00:00.000Z",
      sourceAssetId: "base",
      baseImageAssetId: "base",
      overlayAssetId: "base",
      maskAssetId: "base",
      outputAssetId: "base",
      x: 0,
      y: 0,
      opacity: 1,
      blendMode: "normal",
      maskChannel: "alpha",
      colorSpace: "srgb-encoded-8bit",
      processingAuthorizationConfirmed: true,
    },
  ];
  return { project, shot, onProjectChange: vi.fn(), locale: "zh-CN" as const };
}

it("keeps the previous version when the backup manifest and preserved fields together would exceed 25 MiB", async () => {
  const props = editableShot();
  const backup = await prepareProjectArchive(props.project);
  const preservedUnknown = { __raw: { futureData: "" } };
  const overhead = Buffer.byteLength(serializeProjectArchive(backup.project, preservedUnknown));
  preservedUnknown.__raw.futureData = "x".repeat(MAX_PROJECT_ARCHIVE_BYTES - overhead);
  expect(Buffer.byteLength(serializeProjectArchive(backup.project, preservedUnknown))).toBe(
    MAX_PROJECT_ARCHIVE_BYTES,
  );
  render(<LocalImageRetakePanel {...props} preservedUnknown={preservedUnknown} />);
  fireEvent.click(screen.getByTestId("local-retake-version-v1"));
  expect((await screen.findByTestId("local-retake-notice")).textContent).toContain("25 MiB");
  expect(props.onProjectChange).not.toHaveBeenCalled();
  expect(props.shot.activeLocalImageRetakes).toBeUndefined();
}, 30000);

it("discards a pending version change on same-ID restore and lets the restored project select it", async () => {
  const props = editableShot();
  const restored = editableShot();
  const { rerender } = render(<LocalImageRetakePanel {...props} />);
  await act(async () => {
    fireEvent.click(screen.getByTestId("local-retake-version-v1"));
    rerender(<LocalImageRetakePanel {...restored} />);
  });
  expect(props.onProjectChange).not.toHaveBeenCalled();
  expect(restored.onProjectChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId("local-retake-version-v1"));
  expect((await screen.findByTestId("local-retake-notice")).textContent).toContain("已切换");
  expect(restored.onProjectChange).toHaveBeenCalledOnce();
});
