// @vitest-environment jsdom
import { createOrReuseGenerationRecord as freezeWorkflowRequest } from "./utils/generation-records.js";
import type { Project } from "@zsx/spec";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReverseInferenceDialog } from "./components/ReverseInferenceDialog.js";
import { ProjectMediaAssetsSection } from "./components/ProjectMediaAssetsSection.js";
import { SemanticLayerEditor, WorkflowImportPanel } from "./components/SemanticWorkflowPanels.js";
import { createDefaultStudioProject } from "./store/local-project-store.js";
import { DEFAULT_AI_REFINE_SETTINGS } from "./utils/user-settings.js";

afterEach(() => {
  cleanup();
});

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const TINY_PNG_URI = `data:image/png;base64,${TINY_PNG_BASE64}`;

function MediaHarness() {
  const [project, setProject] = useState<Project>(() => createDefaultStudioProject());
  return (
    <ProjectMediaAssetsSection
      locale="zh-CN"
      project={project}
      onProjectChange={(updater) => setProject(updater)}
    />
  );
}

function SemanticHarness() {
  const [project, setProject] = useState<Project>(() => createDefaultStudioProject());
  const shot = project.shots[0]!;
  return (
    <SemanticLayerEditor
      locale="zh-CN"
      shot={shot}
      project={project}
      onChange={(updater) =>
        setProject((prev) => ({
          ...prev,
          shots: prev.shots.map((s) => (s.id === shot.id ? updater(s) : s)),
        }))
      }
    />
  );
}

function WorkflowHarness() {
  const [project, setProject] = useState<Project>(() => {
    const project = createDefaultStudioProject();
    return freezeWorkflowRequest(project, {
      id: "workflow-request", project, shot: project.shots[0]!, prompt: "红围巾橘猫穿过雪巷",
      inputMode: "t2v", targetModel: "kling", routedModel: "kling", createdAt: "2026-12-24T11:00:00Z",
    }).project;
  });
  return (
    <WorkflowImportPanel
      locale="zh-CN"
      project={project}
      onProjectChange={(updater) => setProject(updater)}
    />
  );
}

describe("B1/T13 ProjectMediaAssetsSection UI", () => {
  it("adds local files with detected metadata, rejects unauthorized links with manual fallback, and lists webpage candidates", async () => {
    render(<MediaHarness />);
    const file = new File([Uint8Array.from(atob(TINY_PNG_BASE64), (c) => c.charCodeAt(0))], "ref.png", {
      type: "image/png",
    });
    fireEvent.change(screen.getByTestId("media-intake-file-input"), { target: { files: [file] } });
    await waitFor(() => {
      expect(screen.getByTestId("media-intake-notice")).toBeTruthy();
    });
    expect(screen.getByTestId("project-media-count").textContent).toBe("1");
    expect(screen.getByTestId("project-media-asset-list").textContent).toContain("png");

    // Unauthorized external URL -> error with manual fallback button
    fireEvent.change(screen.getByTestId("media-intake-url-input"), {
      target: { value: "https://example.com/a.png" },
    });
    fireEvent.click(screen.getByTestId("media-intake-url-apply-btn"));
    expect(screen.getByTestId("media-intake-error").textContent).toContain("授权");
    expect(screen.getByTestId("media-intake-manual-fallback-btn")).toBeTruthy();

    // Authorize and apply
    fireEvent.click(screen.getByTestId("media-intake-url-authorize"));
    fireEvent.click(screen.getByTestId("media-intake-url-apply-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("project-media-count").textContent).toBe("2");
    });

    // Webpage candidate extraction (no fetch)
    fireEvent.change(screen.getByTestId("media-intake-webpage-html"), {
      target: { value: '<meta property="og:image" content="https://cdn.example.com/hero.png">' },
    });
    expect(screen.getByTestId("media-intake-webpage-candidates").textContent).toContain(
      "https://cdn.example.com/hero.png",
    );
    fireEvent.click(screen.getByTestId("media-intake-webpage-pick-og:image"));
    expect((screen.getByTestId("media-intake-url-input") as HTMLInputElement).value).toBe(
      "https://cdn.example.com/hero.png",
    );
  });
});

describe("B3/T15 semantic layers and workflow import UI", () => {
  it("adds, edits, hides and locks semantic layers", () => {
    render(<SemanticHarness />);
    fireEvent.change(screen.getByTestId("semantic-layer-new-name"), { target: { value: "主体层" } });
    fireEvent.change(screen.getByTestId("semantic-layer-new-group"), { target: { value: "A" } });
    fireEvent.click(screen.getByTestId("semantic-layer-add-btn"));
    expect(screen.getByTestId("semantic-layer-count").textContent).toBe("1");
    expect(screen.getByTestId("semantic-layer-row-layer-1")).toBeTruthy();
    fireEvent.change(screen.getByTestId("semantic-layer-zh-layer-1"), { target: { value: "橘猫回眸" } });
    expect((screen.getByTestId("semantic-layer-zh-layer-1") as HTMLTextAreaElement).value).toBe("橘猫回眸");
    fireEvent.click(screen.getByTestId("semantic-layer-hide-layer-1"));
    expect(screen.getByTestId("semantic-layer-hide-layer-1").textContent).toContain("已隐藏");
    fireEvent.click(screen.getByTestId("semantic-layer-lock-layer-1"));
    expect(screen.getByTestId("semantic-layer-lock-layer-1").textContent).toContain("已锁定");
  });

  it("binds project media assets to a semantic layer and enables cross-group reordering", () => {
    function BindingHarness() {
      const [project, setProject] = useState<Project>(() => ({
        ...createDefaultStudioProject(),
        mediaAssets: [
          {
            id: "media-subject-1",
            kind: "image",
            uri: TINY_PNG_URI,
            role: "other",
            slot: "subject",
            purpose: "subject",
          },
        ],
        shots: [
          {
            ...createDefaultStudioProject().shots[0]!,
            semanticLayers: [
              { id: "layer-a", name: "A", group: "G1", order: 0, layerKind: "subject" },
              { id: "layer-b", name: "B", group: "G2", order: 1, layerKind: "background" },
              { id: "layer-c", name: "C", group: "G1", order: 2, layerKind: "prop" },
            ],
          },
        ],
      }));
      const shot = project.shots[0]!;
      return (
        <>
          <SemanticLayerEditor
            locale="zh-CN"
            shot={shot}
            project={project}
            onChange={(updater) =>
              setProject((prev) => ({
                ...prev,
                shots: prev.shots.map((s) => (s.id === shot.id ? updater(s) : s)),
              }))
            }
          />
          <pre data-testid="binding-shot-json">{JSON.stringify(shot.semanticLayers)}</pre>
        </>
      );
    }
    render(<BindingHarness />);
    // Bind project media asset through the Radix Select.
    fireEvent.click(screen.getByTestId("semantic-layer-refasset-layer-a"));
    fireEvent.click(screen.getByRole("option", { name: /media-subject-1/ }));
    const layersAfterBind = JSON.parse(screen.getByTestId("binding-shot-json").textContent ?? "[]") as Array<{
      id: string;
      referenceAssetId?: string;
      referenceUri?: string;
      referenceSlot?: string;
    }>;
    const bound = layersAfterBind.find((l) => l.id === "layer-a");
    expect(bound?.referenceAssetId).toBe("media-subject-1");
    expect(bound?.referenceUri).toBe(TINY_PNG_URI);
    expect(bound?.referenceSlot).toBe("subject");
    expect(screen.getByTestId("semantic-layer-refsummary-layer-a").textContent).toContain("media-subject-1");

    // Unbind project media asset by selecting "不绑定资产" (__none__).
    fireEvent.click(screen.getByTestId("semantic-layer-refasset-layer-a"));
    fireEvent.click(screen.getByRole("option", { name: "不绑定资产" }));
    const layersAfterUnbind = JSON.parse(screen.getByTestId("binding-shot-json").textContent ?? "[]") as Array<{
      id: string;
      referenceAssetId?: string;
      referenceUri?: string;
    }>;
    const unbound = layersAfterUnbind.find((l) => l.id === "layer-a");
    expect(unbound?.referenceAssetId).toBeUndefined();
    expect(unbound?.referenceUri).toBeUndefined();
    expect(screen.queryByTestId("semantic-layer-refsummary-layer-a")).toBeNull();

    // layer-b is the only layer in G2 and is neither globally first nor globally last,
    // so both move buttons must stay enabled (cross-group boundary).
    expect((screen.getByTestId("semantic-layer-up-layer-b") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId("semantic-layer-down-layer-b") as HTMLButtonElement).disabled).toBe(false);
    // layer-a is globally first -> up disabled; layer-c globally last -> down disabled.
    expect((screen.getByTestId("semantic-layer-up-layer-a") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("semantic-layer-down-layer-c") as HTMLButtonElement).disabled).toBe(true);
    // Move layer-b up crosses into position 0.
    fireEvent.click(screen.getByTestId("semantic-layer-up-layer-b"));
    const reordered = JSON.parse(screen.getByTestId("binding-shot-json").textContent ?? "[]") as Array<{
      id: string;
      order: number;
    }>;
    expect([...reordered].sort((x, y) => x.order - y.order).map((l) => l.id)).toEqual([
      "layer-b",
      "layer-a",
      "layer-c",
    ]);
  });

  it("imports workflow parse-only, shows compatibility and missing nodes, and blocks replay approval when incompatible", async () => {
    render(<WorkflowHarness />);
    const compatible = JSON.stringify({
      id: "zsx-comfyui-t2v",
      version: "0.2.0-alpha",
      description: "fixture",
      nodes: [
        { id: 1, type: "ZSXElementSelector", inputs: {} },
        { id: 2, type: "ZSXPromptCompiler", inputs: {} },
        { id: 3, type: "ZSXControlPackLoader", inputs: {} },
      ],
    });
    fireEvent.change(screen.getByTestId("workflow-import-text"), { target: { value: compatible } });
    fireEvent.click(screen.getByTestId("workflow-import-parse-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("workflow-import-count").textContent).toBe("1");
    });
    expect(screen.getByTestId("workflow-import-list").textContent).toContain("parse_only");
    const recordEl = screen.getByTestId("workflow-import-list").querySelector("[data-testid^='workflow-import-record-']")!;
    const recordId = recordEl.getAttribute("data-testid")!.replace("workflow-import-record-", "");
    expect((screen.getByTestId(`workflow-import-approve-${recordId}`) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId(`workflow-import-approve-${recordId}`));
    await waitFor(() => {
      expect(screen.getByTestId(`workflow-import-policy-${recordId}`).textContent).toBe("approved_contract_replay");
    });
    expect((screen.getByTestId("workflow-backfill-btn-" + recordId) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId("workflow-backfill-record-" + recordId), { target: { value: "workflow-request" } });
    // Backfill result
    fireEvent.change(screen.getByTestId(`workflow-backfill-uri-${recordId}`), { target: { value: TINY_PNG_URI } });
    fireEvent.change(screen.getByTestId(`workflow-backfill-note-${recordId}`), { target: { value: "seed 丢失" } });
    fireEvent.click(screen.getByTestId(`workflow-backfill-btn-${recordId}`));
    await waitFor(() => {
      expect(screen.getByTestId(`workflow-import-backfilled-${recordId}`)).toBeTruthy();
    });
    // Incompatible missing-node workflow
    const missing = JSON.stringify({
      id: "wf-missing",
      version: "0.3.40",
      description: "x",
      nodes: [
        { id: 1, type: "ZSXElementSelector", inputs: {} },
        { id: 2, type: "ZSXPromptCompiler", inputs: {} },
        { id: 3, type: "MissingNodeXYZ", inputs: {} },
      ],
    });
    fireEvent.change(screen.getByTestId("workflow-import-text"), { target: { value: missing } });
    fireEvent.click(screen.getByTestId("workflow-import-parse-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("workflow-import-count").textContent).toBe("2");
    });
    const records = screen.getAllByTestId(/workflow-import-record-/);
    const missingEl = records.find((el) => el.textContent?.includes("MissingNodeXYZ"))!;
    const missingId = missingEl.getAttribute("data-testid")!.replace("workflow-import-record-", "");
    expect(screen.getByTestId(`workflow-import-compat-${missingId}`).textContent).toBe("incompatible");
    expect(screen.getByTestId(`workflow-import-missing-${missingId}`).textContent).toContain("MissingNodeXYZ");
    expect((screen.getByTestId(`workflow-import-approve-${missingId}`) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("B2/T14 ReverseInferenceDialog UI", () => {
  it("runs fixture analysis, separates evidence/inference/goal, applies only accepted changes and adopts", async () => {
    const onAdopt = vi.fn(() => true);
    render(
      <ReverseInferenceDialog
        open
        locale="zh-CN"
        project={createDefaultStudioProject()}
        baselinePrompt="一只橘猫走在雪夜古镇"
        reviewCandidate={(prompt) => ({ prompt, reasons: [], requiresConfirmation: false })}
        localMedia={[{ id: "current", label: "当前镜 png", version: "1" }]}
        targetModel="kling"
        targetModelLabel="可灵"
        aiSettings={{ ...DEFAULT_AI_REFINE_SETTINGS, mode: "proxy" }}
        onClose={() => {}}
        onAdopt={onAdopt}
      />,
    );
    expect(screen.queryByTestId("reverse-inference-metadata")).toBeNull();
    fireEvent.change(screen.getByTestId("reverse-inference-media-select"), { target: { value: "current" } });
    expect(screen.getByTestId("reverse-inference-metadata").textContent).toContain("png");
    fireEvent.change(screen.getByTestId("reverse-inference-goal-input"), { target: { value: "强调暖光" } });
    fireEvent.click(screen.getByTestId("reverse-inference-fixture-btn"));
    const region = screen.getByTestId("reverse-region-region-center");
    expect(region.textContent).toContain("文字观察");
    expect(region.textContent).toContain("推断");
    expect(region.textContent).toContain("用暖光勾勒主体轮廓");
    expect(region.textContent).not.toContain("强调暖光");
    expect(screen.getByTestId("reverse-inference-source").dataset.source).toBe("fixture");
    expect(screen.queryByTestId("reverse-inference-changes")).toBeNull();
    fireEvent.click(screen.getByTestId("reverse-note-check-0"));
    fireEvent.click(screen.getByTestId("reverse-inference-rewrite-btn"));
    fireEvent.click(screen.getByTestId("reverse-change-accept-fixture-change-1"));
    expect((screen.getByTestId("reverse-inference-prompt-preview") as HTMLTextAreaElement).value).toContain("神态自然");
    fireEvent.click(screen.getByTestId("reverse-change-lock-fixture-change-1"));
    expect((screen.getByTestId("reverse-inference-prompt-preview") as HTMLTextAreaElement).value).toBe(
      "一只橘猫走在雪夜古镇",
    );
    fireEvent.click(screen.getByTestId("reverse-change-accept-fixture-change-1"));
    fireEvent.click(screen.getByTestId("reverse-change-reject-fixture-change-2"));
    fireEvent.click(screen.getByTestId("reverse-inference-confirm"));
    fireEvent.click(screen.getByTestId("reverse-inference-adopt-btn"));
    expect(onAdopt).toHaveBeenCalledTimes(1);
    const payload = onAdopt.mock.calls[0]?.[0] as { refinedPrompt: string; structuredChanges: unknown[] };
    expect(payload.refinedPrompt).toContain("神态自然");
    expect(payload.refinedPrompt).not.toContain("柔和侧逆光");
    expect(payload.structuredChanges.length).toBeGreaterThanOrEqual(2);
  });

  it("preserves the original baseline when controlled channel fails and allows manual edit", async () => {
    const onAdopt = vi.fn(() => false);
    const desktopAdapter = {
      isAvailable: async () => true,
      request: async () => {
        throw new Error("stream interrupted");
      },
    };
    render(
      <ReverseInferenceDialog
        open
        locale="zh-CN"
        project={createDefaultStudioProject()}
        baselinePrompt="原始草稿"
        targetModel="kling"
        targetModelLabel="可灵"
        aiSettings={{ ...DEFAULT_AI_REFINE_SETTINGS, mode: "direct", apiKey: "sk-test" }}
        desktopAdapter={desktopAdapter}
        onClose={() => {}}
        onAdopt={onAdopt}
      />,
    );
    fireEvent.change(screen.getByTestId("reverse-inference-observation-input"), { target: { value: "观察到灯笼" } });
    fireEvent.click(screen.getByTestId("reverse-inference-controlled-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("reverse-inference-error").textContent).toContain("请求失败");
      expect(screen.getByTestId("reverse-inference-error").textContent).not.toContain("stream interrupted");
    });
    expect((screen.getByTestId("reverse-inference-prompt-preview") as HTMLTextAreaElement).value).toBe("原始草稿");
    fireEvent.click(screen.getByTestId("reverse-inference-manual-edit-btn"));
    fireEvent.change(screen.getByTestId("reverse-inference-prompt-preview"), { target: { value: "手动改正后的提示词" } });
    expect((screen.getByTestId("reverse-inference-prompt-preview") as HTMLTextAreaElement).value).toBe("手动改正后的提示词");
  });
});
