// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TaskStatusBadge } from "./index.js";

afterEach(() => cleanup());

describe("TaskStatusBadge shared component", () => {
  it("renders all 11 lifecycle statuses with localized label and icon", () => {
    const statuses = ["submit_unknown", "queued", "accepted", "running", "cancel_pending", "canceled", "result_ready", "download_failed", "archived", "failed", "expired"] as const;
    for (const status of statuses) {
      const { unmount } = render(<TaskStatusBadge status={status} locale="zh-CN" />);
      expect(screen.getByRole("status").getAttribute("data-status")).toBe(status);
      expect(screen.getByRole("status").textContent?.length).toBeGreaterThan(0);
      expect(screen.getByRole("status").querySelector("svg")).toBeTruthy();
      unmount();
    }
  });

  it("shows English labels and accessible names", () => {
    render(<TaskStatusBadge status="cancel_pending" locale="en-US" />);
    const badge = screen.getByRole("status");
    expect(badge.textContent).toContain("Cancel pending");
    expect(badge.getAttribute("aria-label")).toContain("Task status");
  });
});
