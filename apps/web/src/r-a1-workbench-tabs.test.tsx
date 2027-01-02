// @vitest-environment jsdom
import "../test/storage-locks.js";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Workbench, createDefaultStudioProject, createLocalProjectStore } from "./index.js";

class MockResizeObserver { observe() {} unobserve() {} disconnect() {} }
beforeEach(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  }
  if (typeof Element !== "undefined" && typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
  if (typeof HTMLElement !== "undefined") {
    if (typeof HTMLElement.prototype.hasPointerCapture !== "function") HTMLElement.prototype.hasPointerCapture = () => false;
    if (typeof HTMLElement.prototype.releasePointerCapture !== "function") HTMLElement.prototype.releasePointerCapture = () => {};
  }
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); };
  }
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function seedProject(label: string) {
  const base = createDefaultStudioProject();
  const project = { ...base, id: "proj-tabs-r02", name: { zh: label, en: label } };
  const store = createLocalProjectStore();
  await store.saveProjectWithStatus(project);
  window.localStorage.setItem("zsx-active-project-id-v1", project.id);
  return project;
}

describe("R02 cross-tab stale save guard", () => {
  it("rejects a stale tab save instead of overwriting a newer draft and keeps both versions recoverable", async () => {
    await seedProject("最初的镜头");
    render(<Workbench skipAutoFetch initialView="studio" />);
    await waitFor(() => expect(screen.getByTestId("studio-view")).toBeTruthy(), { timeout: 5000 });
    // Second tab reads the same revision.
    render(<Workbench skipAutoFetch initialView="studio" />);
    await waitFor(() => expect(screen.getAllByTestId("studio-view").length).toBe(2), { timeout: 5000 });
    const inputs = screen.getAllByTestId("compiler-freetext-input") as HTMLInputElement[];
    const saveButtons = screen.getAllByTestId("studio-save-project-btn") as HTMLButtonElement[];
    // Tab 1 saves a newer draft first.
    fireEvent.change(inputs[0]!, { target: { value: "第一标签已经保存的新版" } });
    fireEvent.click(saveButtons[0]!);
    await waitFor(async () => {
      const saved = await createLocalProjectStore().getProject("proj-tabs-r02");
      expect(saved?.shots[0]?.freeText?.zh ?? "").toBe("第一标签已经保存的新版");
    }, { timeout: 5000 });
    // Tab 2 (stale baseline) tries to save its old draft.
    fireEvent.change(inputs[1]!, { target: { value: "第二标签的旧稿" } });
    fireEvent.click(saveButtons[1]!);
    await waitFor(() => {
      // A conflict notice must appear and the newer tab-1 draft must remain durable.
      const conflict = screen.queryByTestId("studio-save-conflict-warning");
      expect(conflict).toBeTruthy();
    }, { timeout: 5000 });
    const persisted = await createLocalProjectStore().getProject("proj-tabs-r02");
    expect(persisted?.shots[0]?.freeText?.zh ?? "").toBe("第一标签已经保存的新版");
    // Both versions stay recoverable: the stale draft remains in memory/backup and can be saved as a copy.
    expect(screen.getAllByTestId("studio-save-conflict-save-copy-btn").length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("studio-save-conflict-reload-btn").length).toBeGreaterThan(0);
  });
});
