import { createOrReuseGenerationRecord as freezeWorkflowRequest } from "./utils/generation-records.js";
import { ProjectSchema } from "@zsx/spec";
import { describe, expect, it, vi } from "vitest";
import { runReverseInference } from "./utils/reverse-inference.js";
import { DEFAULT_AI_REFINE_SETTINGS } from "./utils/user-settings.js";
import {
  backfillWorkflowResult,
  approveWorkflowReplay,
  detectArtifactKind,
  diagnoseWorkflowImport,
  importWorkflowIntoProject,
} from "./utils/workflow-import.js";
import { createDefaultStudioProject } from "./store/local-project-store.js";

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const TINY_PNG_URI = `data:image/png;base64,${TINY_PNG_BASE64}`;

describe("B2/T14 reverse inference response formats", () => {
  it("accepts a wrapped analysis and raw structured changes, preserving the baseline on malformed content", async () => {
    const input = { baselinePrompt: "rain", observation: "drizzle", language: "en" as const, aiSettings: DEFAULT_AI_REFINE_SETTINGS };
    const responses = vi.fn()
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify({ regions: [], evidence: ["drizzle"] }) } }] }))
      .mockResolvedValueOnce(Response.json({ changes: [{ field: "weather", before: "rain", after: "drizzle" }] }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 42 } }] }));
    vi.stubGlobal("fetch", responses);
    try {
      const first = await runReverseInference(input);
      expect(first.ok).toBe(true);
      expect(responses).toHaveBeenCalledOnce();
      const result = await runReverseInference({ ...input, mode: "refine", confirmedAnalysis: first.analysis });
      expect(result.ok, result.error).toBe(true);
      expect(result.changes?.[0]?.after).toBe("drizzle");
      const invalid = await runReverseInference(input);
      expect(invalid.ok).toBe(false);
      expect(invalid.preservedBaseline).toBe(input.baselinePrompt);
      expect(responses).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("B3/T15 workflow fixtures and schema compatibility", () => {
  it("detects and diagnoses fixed-version fixture workflows with missing-node and incompatible cases", () => {
    const t2v = JSON.stringify({
      id: "zsx-comfyui-t2v-precompiled-v0.2-alpha",
      version: "0.2.0-alpha",
      description: "ZhongShengXiang Text-to-Video workflow",
      nodes: [
        { id: 1, type: "ZSXElementSelector", inputs: { dimension: "D1" } },
        { id: 2, type: "ZSXRecipeLoader", inputs: { recipe_id: "RCP.009" } },
        { id: 3, type: "ZSXPromptCompiler", inputs: { target_model: "kling" } },
      ],
    });
    const diag = diagnoseWorkflowImport(t2v, { fileName: "t2v.json" });
    expect(diag.artifactKind).toBe("comfyui_workflow");
    expect(diag.compatibility).toBe("compatible");
    expect(diag.toolVersion).toBe("0.2.0-alpha");
    const missing = diagnoseWorkflowImport(
      JSON.stringify({
        id: "fixture-missing-nodes",
        version: "0.3.40",
        description: "missing nodes",
        nodes: [
          { id: 1, type: "ZSXElementSelector", inputs: {} },
          { id: 2, type: "ZSXPromptCompiler", inputs: {} },
          { id: 3, type: "NotInstalledCustomNode", inputs: {} },
        ],
      }),
    );
    expect(missing.compatibility).toBe("incompatible");
    expect(missing.missingNodeTypes).toEqual(["NotInstalledCustomNode"]);
    const unsafe = diagnoseWorkflowImport(
      JSON.stringify({
        id: "fixture-unsafe",
        version: "0.3.40",
        description: "unsafe nodes",
        nodes: [
          { id: 1, type: "ZSXElementSelector", inputs: {} },
          { id: 2, type: "ZSXPromptCompiler", inputs: {} },
          { id: 3, type: "PythonScript", inputs: {} },
        ],
      }),
    );
    expect(unsafe.compatibility).toBe("incompatible");
    expect(unsafe.warnings.some((w) => w.includes("unsafe"))).toBe(true);
  });

  it("distinguishes artifact purposes: text, request, native project, media, control pack, canvas, executable request", () => {
    const project = createDefaultStudioProject();
    const cases: Array<[string, string]> = [
      ["plain text prompt", "plain_text"],
      [JSON.stringify({ prompt: "p", input_mode: "t2v", params: {} }), "api_request"],
      [JSON.stringify(project), "native_project"],
      [JSON.stringify({ kind: "zsx-portable-media-pack", schemaVersion: "1.0.0", entries: [] }), "media"],
      [JSON.stringify({ schemaVersion: "1.0.0", projectId: "p", shots: [{ assets: {} }] }), "comfyui_control_pack"],
      [JSON.stringify({ nodes: [], edges: [], version: "1.0.0" }), "canvas"],
      [JSON.stringify({ workflow: { nodes: [] } }), "executable_request"],
    ];
    for (const [raw, expected] of cases) {
      expect(detectArtifactKind(raw)).toBe(expected);
    }
  });

  it("keeps import parse-only, links result backfill to candidate/workflow with loss note, and never auto-executes", () => {
    const workflow = JSON.stringify({
      id: "zsx-comfyui-t2v",
      version: "0.2.0-alpha",
      description: "fixture",
      nodes: [
        { id: 1, type: "ZSXElementSelector", inputs: {} },
        { id: 2, type: "ZSXPromptCompiler", inputs: {} },
        { id: 3, type: "ZSXControlPackLoader", inputs: {} },
      ],
    });
    const project = createDefaultStudioProject();
    const imported = importWorkflowIntoProject(project, workflow, { fileName: "t2v.json" });
    expect(imported.record.executionPolicy).toBe("parse_only");
    expect(imported.record.replayApprovedAt).toBeUndefined();
    const approved = approveWorkflowReplay(imported.project, imported.record.id, "2026-12-25T00:00:00.000Z");
    expect(approved.ok).toBe(true);
    const frozen = freezeWorkflowRequest(approved.project, {
      project: approved.project, shot: project.shots[0]!, prompt: "红围巾橘猫穿过雪巷",
      inputMode: "t2v", targetModel: "kling", routedModel: "kling", createdAt: "2026-12-24T11:00:00Z",
    });
    const backfilled = backfillWorkflowResult(frozen.project, {
      recordId: frozen.record.id,
      workflowImportId: imported.record.id,
      shotId: project.shots[0]!.id,
      mediaUri: TINY_PNG_URI,
      lossNote: "seed/params unknown",
      now: "2026-12-25T01:00:00.000Z",
    });
    expect(backfilled.ok).toBe(true);
    const record = backfilled.project.workflowImports?.find((r) => r.id === imported.record.id);
    expect(record?.lossNotes).toContain("seed/params unknown");
    expect(record?.candidateId).toBe(backfilled.candidateId);
  });
});

describe("B1/T13 and B2/T14 persisted shapes and D4 isolation", () => {
  it("parses optional schema extensions for media assets, semantic layers, structured changes and workflow imports", () => {
    const project = createDefaultStudioProject();
    const parsed = ProjectSchema.parse({
      ...project,
      mediaAssets: [
        {
          id: "media-subject-1",
          kind: "image",
          uri: TINY_PNG_URI,
          role: "other",
          slot: "subject",
          origin: "file",
          purpose: "subject",
          license_status: "verified",
          detected_format: "png",
          detected_width: 1,
          detected_height: 1,
          has_metadata: false,
        },
      ],
      shots: [
        {
          ...project.shots[0]!,
          semanticLayers: [
            {
              id: "layer-1",
              name: "Subject",
              group: "A",
              order: 0,
              layerKind: "subject",
              prompt: { zh: "主体", en: "subject" },
              referenceAssetId: "media-subject-1",
              referenceSlot: "subject",
            },
          ],
        },
      ],
      refineAdoptions: [
        {
          id: "refine:shot-1:v1",
          shotId: project.shots[0]!.id,
          createdAt: "2026-12-25T00:00:00.000Z",
          adoptedAt: "2026-12-25T00:00:00.000Z",
          source: "llm",
          baselinePrompt: "base",
          refinedPrompt: "base2",
          diff: "base -> base2",
          recompileResult: { prompt: "base2", valid: true, blocked: [], warnings: [] },
          usedVersion: "refine:shot-1:v1",
          structuredChanges: [
            {
              id: "change-1",
              field: "lighting",
              before: "",
              after: "暖光",
              kind: "add",
              status: "accepted",
            },
          ],
          regionAnalysis: {
            imageKind: "image",
            hasMetadata: false,
            regions: [
              {
                id: "region-center",
                label: "Center",
                box: { x: 0.2, y: 0.1, width: 0.6, height: 0.8 },
                evidence: ["e"],
                inference: ["i"],
                goal: ["g"],
              },
            ],
            evidence: ["e"],
            inference: ["i"],
            goals: ["g"],
            source: "fixture",
          },
        },
      ],
      workflowImports: [
        {
          id: "wf-1",
          name: "t2v.json",
          format: "comfyui",
          formatVersion: "0.2.0-alpha",
          toolName: "ComfyUI",
          toolVersion: "0.2.0-alpha",
          importedAt: "2026-12-25T00:00:00.000Z",
          executionPolicy: "parse_only",
          compatibility: "compatible",
          artifactKind: "comfyui_workflow",
          nodeTypes: ["ZSXElementSelector"],
          nodeVersions: { ZSXElementSelector: "0.2.0-alpha" },
          missingNodeTypes: [],
          warnings: [],
          lossNotes: [],
        },
      ],
    });
    expect(parsed.mediaAssets?.length).toBe(1);
    expect(parsed.shots[0]?.semanticLayers?.length).toBe(1);
    expect(parsed.refineAdoptions?.[0]?.structuredChanges?.[0]?.status).toBe("accepted");
    expect(parsed.refineAdoptions?.[0]?.regionAnalysis?.regions.length).toBe(1);
    expect(parsed.workflowImports?.[0]?.executionPolicy).toBe("parse_only");
    // Optional extension only: a legacy project without them still parses.
    expect(ProjectSchema.parse(project).workflowImports).toBeUndefined();
  });
});
