// @vitest-environment jsdom
import "../test/storage-locks.js";
import { createCompiler } from "@zsx/compiler";
import { createLexiconRegistry } from "@zsx/lexicon";
import type { CharacterPack, Element, Project, SceneSpec, Shot } from "@zsx/spec";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  STARTER_LEXICON_BUNDLE,
  Workbench,
  resolveShotCompileBindings,
  type LexiconBundleInput,
} from "./index.js";

const STAGE2_EXTRA_ELEMENTS: Element[] = [
  {
    id: "D1.ROLE.HUMAN.GENDER.man",
    layer: "element",
    dimension: "D1",
    field: "1.1_role",
    path: ["人物", "角色", "人类", "性别"],
    name: { zh: "男性", en: "Man" },
    prompt: { zh: "一个男人", en: "a man" },
    prompt_injection_allowed: true,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  },
  {
    id: "D1.ROLE.HUMAN.GENDER.woman",
    layer: "element",
    dimension: "D1",
    field: "1.1_role",
    path: ["人物", "角色", "人类", "性别"],
    name: { zh: "女性", en: "Woman" },
    prompt: { zh: "一个女人", en: "a woman" },
    prompt_injection_allowed: true,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  },
  {
    id: "D1.ROLE.HUMAN.JOB_FOOD.barista",
    layer: "element",
    dimension: "D1",
    field: "1.1_role",
    path: ["人物", "角色", "人类", "职业"],
    name: { zh: "咖啡师", en: "Barista" },
    prompt: { zh: "一位系着围裙的咖啡师", en: "a barista wearing an apron" },
    prompt_injection_allowed: true,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  },
];

function makeStage2Bundle(): LexiconBundleInput {
  const existing = new Set(STARTER_LEXICON_BUNDLE.elements.map((e) => e.id));
  return {
    ...STARTER_LEXICON_BUNDLE,
    elements: [
      ...STARTER_LEXICON_BUNDLE.elements,
      ...STAGE2_EXTRA_ELEMENTS.filter((e) => !existing.has(e.id)),
    ],
  };
}

describe("Stage 2 closed loop: multi-subject attribution & explicit live-binding sync", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
    if (typeof globalThis.ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
  });

  afterEach(() => {
    cleanup();
  });

  it("resolveShotCompileBindings preserves dual same-gender subjectGroups and ignores stale snapshot on legacy bindings", () => {
    const bundle = makeStage2Bundle();
    const registry = createLexiconRegistry(bundle);
    const compiler = createCompiler(registry);

    const charBarista: CharacterPack = {
      id: "char-barista",
      name: { zh: "男性·咖啡师", en: "Man · Barista" },
      elements: ["D1.ROLE.HUMAN.GENDER.man", "D1.ROLE.HUMAN.JOB_FOOD.barista"],
      refs: [],
    };
    const charGuest: CharacterPack = {
      id: "char-guest",
      name: { zh: "男性 #2", en: "Man #2" },
      elements: ["D1.ROLE.HUMAN.GENDER.man"],
      refs: [],
    };
    const shotDual: Shot = {
      id: "shot-dual",
      name: { zh: "双男性镜头", en: "Dual Man Shot" },
      elements: [],
      characterPackIds: [charBarista.id, charGuest.id],
      specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
      durationSec: 5,
      targetModel: "kling",
      keyframes: [],
    };

    const dualBindings = resolveShotCompileBindings(shotDual, [], [], {
      characters: [charBarista, charGuest],
      locale: "zh-CN",
    });
    expect(dualBindings.subjectGroups).toHaveLength(2);

    const compiledDual = compiler.compile({
      elementIds: dualBindings.mergedElementIds,
      subjectGroups: dualBindings.subjectGroups,
      specs: {
        id: "SPC.STAGE2.TEST",
        layer: "spec",
        dimension: "D4",
        prompt_injection_allowed: false,
        input_mode: "t2v",
        aspect_ratio: "16:9",
        duration_and_fps: { duration_sec: 5 },
      },
      targetModel: "kling",
      language: "zh",
    });
    expect(compiledDual.prompt).toContain("主体1：一个男人（系着围裙的咖啡师）；主体2：一个男人");

    // Legacy canvas binding: asset.id === char.id, NO characterPackId, STALE asset.elementIds
    const editedChar: CharacterPack = {
      id: "char-legacy",
      name: { zh: "已改主角", en: "Edited Lead" },
      elements: ["D1.ROLE.HUMAN.GENDER.woman"],
      refs: [],
    };
    const editedScene: SceneSpec = {
      id: "scene-legacy",
      name: { zh: "已改场景", en: "Edited Scene" },
      elements: ["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"],
    };
    const legacyShot: Shot = {
      id: "shot-legacy",
      name: { zh: "旧连线镜", en: "Legacy Shot" },
      elements: [],
      specs: { input_mode: "t2v" },
      durationSec: 5,
      targetModel: "kling",
      keyframes: [],
    };
    const legacyBindings = resolveShotCompileBindings(
      legacyShot,
      [
        {
          id: "char-legacy",
          kind: "asset",
          label: "旧名称",
          // Stale snapshot from before edit
          elementIds: ["D1.ROLE.HUMAN.GENDER.man"],
          position: { x: 0, y: 0 },
        },
        {
          id: "scene-legacy",
          kind: "asset",
          label: "旧场景",
          elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
          position: { x: 0, y: 120 },
        },
      ],
      [
        {
          id: "edge:char-legacy->shot-legacy:subject",
          source: "char-legacy",
          target: "shot-legacy",
          portType: "subject",
        },
        {
          id: "edge:scene-legacy->shot-legacy:world",
          source: "scene-legacy",
          target: "shot-legacy",
          portType: "world",
        },
      ],
      {
        characters: [editedChar],
        scenes: [editedScene],
        locale: "zh-CN",
      },
    );

    expect(legacyBindings.mergedElementIds).toContain("D1.ROLE.HUMAN.GENDER.woman");
    expect(legacyBindings.mergedElementIds).not.toContain("D1.ROLE.HUMAN.GENDER.man");
    expect(legacyBindings.mergedElementIds).toContain("D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns");
    expect(legacyBindings.mergedElementIds).not.toContain("D1.ROLE.ANIMAL.cat_orange");
    expect(legacyBindings.linkedAssets[0]?.label).toBe("已改主角");
    expect(legacyBindings.subjectGroups).toHaveLength(1);
    expect(legacyBindings.subjectGroups[0]?.anchorId).toBe("D1.ROLE.HUMAN.GENDER.woman");

    // Bare legacy edge without sharedAssets entry
    const bareBindings = resolveShotCompileBindings(
      legacyShot,
      [],
      [
        {
          id: "edge:char-legacy->shot-legacy:subject",
          source: "char-legacy",
          target: "shot-legacy",
          portType: "subject",
        },
      ],
      {
        characters: [editedChar],
        locale: "zh-CN",
      },
    );
    expect(bareBindings.mergedElementIds).toContain("D1.ROLE.HUMAN.GENDER.woman");
    expect(bareBindings.subjectGroups).toHaveLength(1);
  });

  it("auto-packs dual same-gender subjects from S1 into CharacterPacks and preserves attribution across S2 Studio and S4 Export", async () => {
    const bundle = makeStage2Bundle();
    render(<Workbench skipAutoFetch initialBundle={bundle} initialTargetModel="kling" />);

    const search = screen.getByRole("searchbox");
    // Subject 1: Man + Barista
    fireEvent.change(search, { target: { value: "D1.ROLE.HUMAN.GENDER.man" } });
    const manCard1 = document.querySelector('[data-element-id="D1.ROLE.HUMAN.GENDER.man"]')!;
    fireEvent.click(within(manCard1 as HTMLElement).getByRole("button", { pressed: false }));

    fireEvent.change(search, { target: { value: "D1.ROLE.HUMAN.JOB_FOOD.barista" } });
    const baristaCard = document.querySelector('[data-element-id="D1.ROLE.HUMAN.JOB_FOOD.barista"]')!;
    fireEvent.click(within(baristaCard as HTMLElement).getByRole("button", { pressed: false }));

    // Add Subject 2: Man
    fireEvent.click(screen.getByTestId("add-new-subject-btn"));
    fireEvent.change(search, { target: { value: "D1.ROLE.HUMAN.GENDER.man" } });
    const manCard2 = document.querySelector('[data-element-id="D1.ROLE.HUMAN.GENDER.man"]')!;
    fireEvent.click(within(manCard2 as HTMLElement).getByRole("button", { pressed: false }));

    // Verify S1 prompt preview distinguishes Subject 1 and Subject 2
    expect(screen.getByTestId("compiled-prompt").textContent).toContain(
      "主体1：一个男人（系着围裙的咖啡师）；主体2：一个男人",
    );

    // Send to Studio -> opens multi-subject confirmation modal -> Auto-pack & bind
    fireEvent.click(screen.getByTestId("send-to-studio-btn"));
    expect(screen.getByTestId("multi-subject-send-dialog")).toBeTruthy();
    fireEvent.click(screen.getByTestId("multi-subject-auto-bind-btn"));

    // Verify S2 Studio preview preserves dual attribution
    await waitFor(
      () => {
        expect(screen.getByTestId("studio-view")).toBeTruthy();
        expect(screen.getByTestId("compiled-prompt").textContent).toContain(
          "主体1：一个男人（系着围裙的咖啡师）；主体2：一个男人",
        );
      },
      { timeout: 10000 },
    );

    // Navigate to S4 Export -> verify Export matrix preserves dual attribution
    fireEvent.click(screen.getByTestId("view-tab-export"));
    await waitFor(
      () => {
        expect(screen.getByTestId("export-shot-matrix").textContent).toContain(
          "主体1：一个男人（系着围裙的咖啡师）；主体2：一个男人",
        );
      },
      { timeout: 10000 },
    );
  });

  it("explicitly binds a CharacterPack to a shot and syncs in-place edits ONLY to bound shots while leaving element copies unchanged", async () => {
    const bundle = makeStage2Bundle();
    const initialProject: Project = {
      id: "proj-stage2-bind-vs-copy",
      name: { zh: "绑定与副本分离测试", en: "Bind vs Copy Isolation" },
      version: "0.1.0",
      characters: [
        {
          id: "char-source",
          name: { zh: "源角色卡", en: "Source Char" },
          elements: ["D1.ROLE.HUMAN.GENDER.man"],
          refs: [],
          vrmParams: { ageStage: "adult", heightMeters: 1.72 },
        },
      ],
      scenes: [],
      shots: [
        {
          id: "shot-bound",
          name: { zh: "镜 1：将绑定原卡", en: "Shot 1: Bound" },
          elements: [],
          specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
        {
          id: "shot-copy",
          name: { zh: "镜 2：独立词条副本", en: "Shot 2: Copy" },
          elements: ["D1.ROLE.HUMAN.GENDER.man"],
          specs: { input_mode: "t2v", aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        clips: [
          { shotId: "shot-bound", startSec: 0, durationSec: 5 },
          { shotId: "shot-copy", startSec: 5, durationSec: 5 },
        ],
      },
    };

    render(
      <Workbench
        skipAutoFetch
        initialBundle={bundle}
        initialView="export"
        initialTargetModel="kling"
      />,
    );

    // Import the 2-shot project via ExportView archive input
    const importInput = await screen.findByTestId(
      "export-import-archive-input",
      {},
      { timeout: 10000 },
    );
    const archiveFile = new File([JSON.stringify(initialProject)], "stage2.zsx.json", {
      type: "application/json",
    });
    Object.defineProperty(archiveFile, "text", {
      value: () => Promise.resolve(JSON.stringify(initialProject)),
    });
    fireEvent.change(importInput, { target: { files: [archiveFile] } });

    await waitFor(() => {
      expect(screen.getByTestId("export-shot-row-shot-bound")).toBeTruthy();
      expect(screen.getByTestId("export-shot-row-shot-copy")).toBeTruthy();
    });

    // Go to S1 -> Project Assets -> click explicit "绑定到镜头" (binds char-source to shot-bound)
    fireEvent.click(screen.getByTestId("view-tab-library"));
    fireEvent.click(screen.getByTestId("l0-tab-PROJECT"));
    fireEvent.click(screen.getByTestId("bind-char-shot-char-source"));

    await waitFor(() => {
      expect(screen.getByTestId("project-char-inuse-char-source")).toBeTruthy();
    });

    // Select D1.ROLE.HUMAN.GENDER.woman in compiler so we can replace char-source's elements in-place
    fireEvent.click(screen.getByTestId("l0-tab-D1"));
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "D1.ROLE.HUMAN.GENDER.woman" } });
    const womanCard = document.querySelector('[data-element-id="D1.ROLE.HUMAN.GENDER.woman"]')!;
    fireEvent.click(within(womanCard as HTMLElement).getByRole("button", { pressed: false }));

    // Edit char-source in-place: replace elements with compiler's D1.ROLE.HUMAN.GENDER.woman
    fireEvent.click(screen.getByTestId("l0-tab-PROJECT"));
    fireEvent.click(screen.getByTestId("edit-char-char-source"));
    fireEvent.click(screen.getByTestId("pack-replace-elements-btn"));
    fireEvent.click(screen.getByTestId("pack-confirm-btn"));

    // Navigate to S4 Export: shot-bound must now have "一个女人" (not "一个男人"),
    // while shot-copy must STILL have "一个男人" (not "一个女人")!
    await waitFor(() => {
      expect(screen.queryByTestId("pack-name-input")).toBeNull();
    });
    fireEvent.click(screen.getByTestId("view-tab-export"));

    await waitFor(() => {
      const boundRowText = screen.getByTestId("export-shot-row-shot-bound").textContent ?? "";
      const copyRowText = screen.getByTestId("export-shot-row-shot-copy").textContent ?? "";
      expect(boundRowText).toContain("一个女人");
      expect(boundRowText).not.toContain("一个男人");
      expect(copyRowText).toContain("一个男人");
      expect(copyRowText).not.toContain("一个女人");
    });
  });
});
