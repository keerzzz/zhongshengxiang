// @vitest-environment jsdom
import "../test/storage-locks.js";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Workbench, createDefaultStudioProject, createLocalProjectStore } from "./index.js";

class MockResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  }
  if (typeof Element !== "undefined" && typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
  if (typeof HTMLElement !== "undefined") {
    if (typeof HTMLElement.prototype.hasPointerCapture !== "function") {
      HTMLElement.prototype.hasPointerCapture = () => false;
    }
    if (typeof HTMLElement.prototype.releasePointerCapture !== "function") {
      HTMLElement.prototype.releasePointerCapture = () => {};
    }
  }
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    };
  }
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("A1 reliable save feedback in Workbench UI", () => {
  it("keeps a manual save with its media manifest after the edit, and auto-saves the next edit", async () => {
    render(<Workbench skipAutoFetch initialView="studio" />);
    const save = await screen.findByTestId("studio-save-project-btn");
    const input = await screen.findByTestId("compiler-freetext-input", {}, { timeout: 5000 });
    const read = () => createLocalProjectStore().getProjectWithRevision(createDefaultStudioProject().id);
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.change(input, { target: { value: "橘猫走进小巷" } });
    });
    const edit = await read();
    expect(edit?.project.shots[0]?.freeText?.zh).toBe("橘猫走进小巷");
    await act(async () => { fireEvent.click(save); });
    const manual = await read();
    expect(manual?.revision).toBe((edit?.revision ?? 0) + 1);
    expect(manual?.project.mediaManifest).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(await read()).toEqual(manual);
    await act(async () => {
      fireEvent.change(input, { target: { value: "橘猫走出小巷" } });
    });
    const next = await read();
    expect(next?.revision).toBe((manual?.revision ?? 0) + 1);
    expect(next?.project.shots[0]?.freeText?.zh).toBe("橘猫走出小巷");
  });

  it("keeps repeated save feedback visible for 2400 ms after the latest durable save", async () => {
    render(<Workbench skipAutoFetch initialView="studio" />);
    const save = await screen.findByTestId("studio-save-project-btn");
    const id = createDefaultStudioProject().id;
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(save);
    });
    const message = screen.getByTestId("studio-save-toast").textContent;
    const revision = createLocalProjectStore().getProjectRevision(id);
    expect(revision).toBeGreaterThan(0);

    await act(() => vi.advanceTimersByTimeAsync(1550));
    await act(async () => {
      fireEvent.click(save);
    });
    expect(createLocalProjectStore().getProjectRevision(id)).toBeGreaterThan(revision);
    await act(() => vi.advanceTimersByTimeAsync(2399));
    expect(screen.getByTestId("studio-save-toast").textContent).toBe(message);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.queryByTestId("studio-save-toast")).toBeNull();
  });

  it("clears an active success message immediately when the next save fails", async () => {
    render(<Workbench skipAutoFetch initialView="studio" />);
    const save = await screen.findByTestId("studio-save-project-btn");
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(save);
    });
    expect(screen.getByTestId("studio-save-toast")).toBeTruthy();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    await act(async () => {
      fireEvent.click(save);
    });
    expect(screen.getByTestId("studio-persist-memory-warning")).toBeTruthy();
    expect(screen.queryByTestId("studio-save-toast")).toBeNull();
  });

  it("shows memory-only warning instead of reliable-save toast when storage quota fails, with retry and backup actions", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    render(<Workbench skipAutoFetch initialView="studio" />);
    await waitFor(() => expect(screen.getByTestId("studio-view")).toBeTruthy(), { timeout: 5000 });
    fireEvent.click(screen.getByTestId("studio-save-project-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("studio-persist-memory-warning")).toBeTruthy();
    });
    expect(screen.queryByTestId("studio-save-toast")).toBeNull();
    expect(screen.getByTestId("studio-persist-retry-btn")).toBeTruthy();
    expect(screen.getByTestId("studio-persist-backup-btn")).toBeTruthy();
  });

  it("imports a project with unknown fields without auto-overwriting and shows compatibility notice", async () => {
    render(<Workbench skipAutoFetch initialView="library" />);
    const base = createDefaultStudioProject();
    const raw = { ...base, futureProjectData: { nested: true }, shots: [{ ...base.shots[0], futureShotData: 42 }, ...base.shots.slice(1)] };
    const input = screen.getByTestId("topbar-import-project-input") as HTMLInputElement;
    const file = new File([JSON.stringify(raw)], "future-fields.zsx.json", { type: "application/json" });
    Object.defineProperty(file, "text", { value: () => Promise.resolve(JSON.stringify(raw)) });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByTestId("studio-view")).toBeTruthy(), { timeout: 5000 });
    await waitFor(() => expect(screen.getByTestId("studio-project-compatibility")).toBeTruthy());
    expect(screen.getByTestId("studio-project-compatibility").textContent).toContain("未知字段");
  });

  it.each(["library", "studio"] as const)(
    "opens a future-version project read-only from %s without reporting reliable save",
    async (initialView) => {
      render(<Workbench skipAutoFetch initialView={initialView} />);
      if (initialView === "studio") {
        fireEvent.click(await screen.findByTestId("studio-save-project-btn"));
        await screen.findByTestId("studio-save-toast");
      }
      const base = createDefaultStudioProject();
      const raw = { ...base, version: "99.0.0", futureProjectData: { nested: true } };
      const input = screen.getByTestId("topbar-import-project-input") as HTMLInputElement;
      const file = new File([JSON.stringify(raw)], "future-version.zsx.json", { type: "application/json" });
      Object.defineProperty(file, "text", { value: () => Promise.resolve(JSON.stringify(raw)) });
      fireEvent.change(input, { target: { files: [file] } });
      await waitFor(() => expect(screen.getByTestId("studio-project-compatibility")).toBeTruthy(), { timeout: 5000 });
      expect(screen.getByTestId("studio-project-compatibility").textContent).toContain("较新版本");
      expect(screen.queryByTestId("studio-save-toast")).toBeNull();
    },
  );
});
