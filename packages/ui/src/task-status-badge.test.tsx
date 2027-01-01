// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TaskStatusBadge } from "./index.js";

afterEach(() => cleanup());

const STATUS_CASES = [
  ["submit_unknown", "提交未知", "Submit unknown", "triangle-alert", "var(--zsx-warning-text)"],
  ["queued", "已排队", "Queued", "clock", "var(--zsx-text-secondary)"],
  ["accepted", "已接单", "Accepted", "play", "var(--zsx-accent-text)"],
  ["running", "运行中", "Running", "loader-circle", "var(--zsx-accent-text)"],
  ["cancel_pending", "取消待确认", "Cancel pending", "hourglass", "var(--zsx-warning-text)"],
  ["canceled", "已取消", "Canceled", "ban", "var(--zsx-text-secondary)"],
  ["result_ready", "结果可取", "Result ready", "circle-check", "var(--zsx-success)"],
  ["download_failed", "下载失败", "Download failed", "download", "var(--zsx-danger)"],
  ["archived", "已归档", "Archived", "archive", "var(--zsx-success)"],
  ["failed", "失败", "Failed", "circle-x", "var(--zsx-danger)"],
  ["expired", "已过期", "Expired", "clock", "var(--zsx-text-secondary)"],
] as const;

const LOCALES = [
  ["zh-CN", "任务状态：", 1],
  ["en-US", "Task status: ", 2],
] as const;

describe("TaskStatusBadge shared component", () => {
  it.each(LOCALES)(
    "renders all 11 lifecycle statuses with semantic icon, label, token and ARIA in %s",
    (locale, ariaPrefix, labelIndex) => {
      for (const statusCase of STATUS_CASES) {
        const [status, labelZh, labelEn, iconName, colorToken] = statusCase;
        const label = labelIndex === 1 ? labelZh : labelEn;
        const { unmount } = render(<TaskStatusBadge status={status} locale={locale} />);
        const badge = screen.getByRole("status", { name: `${ariaPrefix}${label}` });
        expect(badge.getAttribute("data-status")).toBe(status);
        expect(badge.textContent).toBe(label);
        expect(badge.getAttribute("aria-label")).toBe(`${ariaPrefix}${label}`);
        const icon = badge.querySelector("svg");
        expect(icon).toBeTruthy();
        expect(icon?.getAttribute("class")).toContain(`lucide-${iconName}`);
        expect(icon?.getAttribute("aria-hidden")).toBe("true");
        const style = badge.getAttribute("style") ?? "";
        expect(style).toContain(`color: ${colorToken}`);
        expect(style).toContain(`color-mix(in srgb, ${colorToken} 12%, transparent)`);
        expect(style).not.toMatch(/#[0-9a-f]{3,8}/i);
        unmount();
      }
    },
  );

  it("shows English labels and accessible names", () => {
    render(<TaskStatusBadge status="cancel_pending" locale="en-US" />);
    const badge = screen.getByRole("status");
    expect(badge.textContent).toContain("Cancel pending");
    expect(badge.getAttribute("aria-label")).toContain("Task status");
  });

  it.each([["zh-CN", "任务状态：已归档"], ["en-US", "Task status: Archived"]] as const)(
    "distinguishes an archived result from an alert or a ready result in %s",
    (locale, name) => {
      render(<TaskStatusBadge status="archived" locale={locale} />);
      const badge = screen.getByRole("status", { name });
      expect(badge.querySelector("svg.lucide-archive[aria-hidden=true]")).toBeTruthy();
      expect(badge.querySelector("svg.lucide-circle-check")).toBeNull();
      expect(badge.querySelector("svg.lucide-triangle-alert")).toBeNull();
    },
  );
});
