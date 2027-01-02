// @vitest-environment jsdom
import "../test/storage-locks.js";
import type { Element } from "@zsx/spec";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STARTER_LEXICON_BUNDLE, Workbench, createLocalProjectStore } from "./index.js";

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof MockResizeObserver }).ResizeObserver = MockResizeObserver;

const NONHUMAN_ELEMENTS: Element[] = [
  {
    id: "D1.ROLE.ANIMAL.cat_orange",
    layer: "element",
    dimension: "D1",
    field: "1.1_role",
    path: ["人物", "角色", "动物"],
    name: { zh: "橘猫", en: "Orange cat" },
    prompt: { zh: "一只橘猫", en: "an orange cat" },
    prompt_injection_allowed: true,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  },
  {
    id: "D1.ROLE.ANIMAL.PET_DOG.golden_retriever",
    layer: "element",
    dimension: "D1",
    field: "1.1_role",
    path: ["人物", "角色", "动物"],
    name: { zh: "金毛幼犬", en: "Golden retriever" },
    prompt: { zh: "一只金毛幼犬", en: "a golden retriever puppy" },
    prompt_injection_allowed: true,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  },
];

function makeBundle() {
  const existing = new Set(STARTER_LEXICON_BUNDLE.elements.map((e) => e.id));
  return {
    ...STARTER_LEXICON_BUNDLE,
    elements: [
      ...STARTER_LEXICON_BUNDLE.elements,
      ...NONHUMAN_ELEMENTS.filter((e) => !existing.has(e.id)),
    ],
  };
}

describe("R10 non-human auto-pack defaults", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });
  afterEach(() => {
    cleanup();
  });

  it("does not persist adult human age/height defaults for non-human auto-packed character packs", async () => {
    render(<Workbench skipAutoFetch initialBundle={makeBundle()} initialTargetModel="kling" />);
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "D1.ROLE.ANIMAL.cat_orange" } });
    const catCard = document.querySelector('[data-element-id="D1.ROLE.ANIMAL.cat_orange"]')!;
    fireEvent.click(within(catCard as HTMLElement).getByRole("button", { pressed: false }));
    fireEvent.click(screen.getByTestId("add-new-subject-btn"));
    fireEvent.change(search, { target: { value: "D1.ROLE.ANIMAL.PET_DOG.golden_retriever" } });
    const dogCard = document.querySelector('[data-element-id="D1.ROLE.ANIMAL.PET_DOG.golden_retriever"]')!;
    fireEvent.click(within(dogCard as HTMLElement).getByRole("button", { pressed: false }));
    fireEvent.click(screen.getByTestId("send-to-studio-btn"));
    expect(screen.getByTestId("multi-subject-send-dialog")).toBeTruthy();
    fireEvent.click(screen.getByTestId("multi-subject-auto-bind-btn"));
    await waitFor(() => expect(screen.getByTestId("studio-view")).toBeTruthy(), { timeout: 10000 });
    await waitFor(async () => {
      const store = createLocalProjectStore();
      const saved = (await store.listProjects()).find((p) => p.id === "proj-workbench-studio");
      expect(saved).toBeDefined();
      const packs = saved!.characters;
      expect(packs.length).toBe(2);
      for (const pack of packs) {
        // Non-human packs must not inherit adult human body/age defaults.
        expect(pack.vrmParams?.ageStage).not.toBe("adult");
        expect(pack.vrmParams?.heightMeters).not.toBe(1.72);
      }
    }, { timeout: 10000 });
  });
});
