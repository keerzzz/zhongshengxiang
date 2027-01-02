// @vitest-environment jsdom
import "../test/storage-locks.js";
import type { Element } from "@zsx/spec";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STARTER_LEXICON_BUNDLE, Workbench, createLocalProjectStore } from "./index.js";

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
  delete window.__ZSX_PLATFORM_BRIDGE__;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); delete window.__ZSX_PLATFORM_BRIDGE__; });

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function fileInput() {
  return screen.getByTestId("topbar-import-project-input") as HTMLInputElement;
}
function uploadArchive(raw: unknown) {
  const text = JSON.stringify(raw);
  const file = new File([text], "project.zsx.json", { type: "application/json" });
  Object.defineProperty(file, "text", { value: () => Promise.resolve(text) });
  fireEvent.change(fileInput(), { target: { files: [file] } });
}

describe("R04 compatibility mode survives relink and never overwrites local drafts", () => {
  it("keeps future-version compatibility and unknown fields when relinking media in export view", async () => {
    const store = createLocalProjectStore();
    const base = (await import("./index.js")).createDefaultStudioProject();
    const futureId = "proj-future-relink";
    // Local draft with the same id must never be overwritten by a future archive relink.
    await store.saveProjectWithStatus({ ...base, id: futureId, name: { zh: "本地稿", en: "Local draft" } });
    const future = {
      ...base,
      id: futureId,
      version: "0.2.0",
      name: { zh: "未来稿", en: "Future draft" },
      futureRootData: { keep: true },
      characters: [
        {
          ...base.characters[0],
          refs: [{ id: "ref-future", kind: "image", uri: "file:///missing.png", role: "side" }],
        },
      ],
      shots: [{ ...base.shots[0], futureShotData: { binding: "shot-1" } }, ...base.shots.slice(1)],
    };
    render(<Workbench skipAutoFetch initialView="library" />);
    uploadArchive(future);
    await waitFor(() => expect(screen.getByTestId("studio-project-compatibility")).toBeTruthy(), { timeout: 5000 });
    expect(screen.getByTestId("studio-project-compatibility").textContent).toContain("较新版本");
    fireEvent.click(screen.getByTestId("view-tab-studio"));
    await waitFor(() => expect(screen.getByTestId("studio-view")).toBeTruthy(), { timeout: 5000 });
    // Navigate to export and relink the future ref.
    fireEvent.click(screen.getByTestId("view-tab-export"));
    await waitFor(() => expect(screen.getByTestId("export-media-relink-banner")).toBeTruthy(), { timeout: 5000 });
    fireEvent.click(screen.getAllByTestId("export-relink-image")[0]!);
    const png = Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0));
    fireEvent.change(screen.getByTestId("export-relink-file-input"), {
      target: { files: [new File([png], "new.png", { type: "image/png" })] },
    });
    await screen.findByTestId("export-relink-preview-img");
    fireEvent.click(screen.getByTestId("export-confirm-relink"));
    await waitFor(() => {
      // Compatibility notice must remain after relinking.
      expect(screen.getByTestId("studio-project-compatibility")).toBeTruthy();
    }, { timeout: 5000 });
    // Local draft in storage must remain the original local draft (not silently overwritten).
    const persisted = await createLocalProjectStore().getProject(futureId);
    expect(persisted?.version).toBe("0.1.0");
    expect(persisted?.name).toMatchObject({ en: "Local draft" });
  });
});

const EXTRA_ELEMENTS: Element[] = [
  {
    id: "D1.ROLE.HUMAN.JOB_BIZ.engineer",
    layer: "element",
    dimension: "D1",
    field: "1.1_role",
    path: ["人物", "角色", "人类", "职业"],
    name: { zh: "工程师", en: "Engineer" },
    prompt: { zh: "一位工程师", en: "an engineer" },
    prompt_injection_allowed: true,
    tier: "extended",
    lifecycle: "active",
    version: "0.1.0",
  },
];

describe("R11 missing lexicon references are reported from project dependencies", () => {
  it("reports missing element references instead of claiming complete when the project needs an element absent from the loaded lexicon", async () => {
    const bundle = {
      ...STARTER_LEXICON_BUNDLE,
      elements: [...STARTER_LEXICON_BUNDLE.elements, ...EXTRA_ELEMENTS],
    };
    render(<Workbench skipAutoFetch initialView="library" initialBundle={bundle} />);
    const base = (await import("./index.js")).createDefaultStudioProject();
    const project = {
      ...base,
      id: "proj-missing-lex",
      name: { zh: "缺词工程", en: "Missing lexicon project" },
      shots: [{ ...base.shots[0], elements: [...base.shots[0].elements, "D1.ROLE.HUMAN.JOB_BIZ.engineer"] }, ...base.shots.slice(1)],
    };
    uploadArchive(project);
    await waitFor(() => expect(screen.getByTestId("studio-view")).toBeTruthy(), { timeout: 5000 });
    // Simulate a missing element by removing it from the loaded bundle and opening a fresh workbench.
    cleanup();
    window.localStorage.clear();
    render(<Workbench skipAutoFetch initialView="library" initialBundle={STARTER_LEXICON_BUNDLE} />);
    uploadArchive(project);
    await waitFor(() => expect(screen.getByTestId("studio-view")).toBeTruthy(), { timeout: 5000 });
    fireEvent.click(screen.getByTestId("view-tab-settings"));
    await waitFor(() => expect(screen.getByTestId("settings-view")).toBeTruthy(), { timeout: 5000 });
    const missing = screen.getByTestId("settings-lexicon-missing").textContent ?? "";
    expect(missing).not.toContain("缺失引用：0（完整）");
    expect(missing).toContain("D1.ROLE.HUMAN.JOB_BIZ.engineer");
  });
});
