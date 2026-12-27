// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { buildUmbrellaHandoverProject } from "../utils/episodic-assets.js";
import { parseProjectArchiveDetailed } from "../utils/platform-bridge.js";
import { LocalVideoRetakePanel } from "./LocalVideoRetakePanel.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(["zh-CN", "en-US"] as const)(
  "directs desktop users to the browser before editing (%s)",
  (locale) => {
    vi.stubGlobal("__ZSX_PLATFORM_BRIDGE__", { isDesktopNative: true });
    render(
      <LocalVideoRetakePanel
        locale={locale}
        project={buildUmbrellaHandoverProject()}
        shotId="shot-2"
        onProjectChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("video-retake-desktop").textContent).toContain(
      locale === "zh-CN" ? "导回桌面端" : "import the revised backup",
    );
    expect(screen.queryByTestId("video-retake-panel")).toBeNull();
  },
);

it("explains ambiguous future fields in English before any files are requested", () => {
  const original = buildUmbrellaHandoverProject();
  const clip = original.timeline.clips[1]!;
  original.timeline.clips.push({ ...clip, startSec: 12 });
  const { project, preservedUnknown } = parseProjectArchiveDetailed(
    JSON.stringify(original, (_key, value: unknown) =>
      value === clip ? { ...clip, futureField: 1 } : value,
    ),
  );
  render(
    <LocalVideoRetakePanel
      locale="en-US"
      project={project}
      preservedUnknown={preservedUnknown}
      shotId="shot-2"
      onProjectChange={vi.fn()}
    />,
  );
  expect(screen.getByTestId("video-retake-write-error").textContent).toContain("unknown fields");
  expect(screen.queryByTestId("video-retake-source")).toBeNull();
  expect(screen.queryByTestId("video-retake-export")).toBeNull();
});
