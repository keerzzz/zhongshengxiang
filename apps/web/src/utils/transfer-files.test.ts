import { describe, expect, it } from "vitest";
import { createDefaultStudioProject } from "../store/local-project-store.js";
import { approveWorkflowReplay, importWorkflowIntoProject, inspectWorkflowOriginal, transferFileHint } from "./workflow-import.js";

const node = { id: 1, type: "ZSXPromptCompiler", inputs: {} };

describe("workflow structure at the import boundary", () => {
  it.each(["workflow", "prompt_graph"])("diagnoses the same %s graph as the reselected source", key => {
    const original = JSON.stringify({ [key]: { version: "0.2.0", nodes: [node, { id: 2, type: "MissingNode", inputs: {} }] } });
    const { project, record } = importWorkflowIntoProject(createDefaultStudioProject(), original);
    expect(inspectWorkflowOriginal(project, record.id, original)).toMatchObject({ ok: true, nodeCount: 2 });
    expect.soft(record.missingNodeTypes).toEqual(["MissingNode"]);
    expect.soft(record.formatVersion).toBe("0.2.0");
    expect.soft(approveWorkflowReplay(project, record.id).ok).toBe(false);
  });

  it("keeps an empty workflow parse-only, even when called outside the panel", () => {
    const { project, record } = importWorkflowIntoProject(createDefaultStudioProject(), '{"workflow":{"nodes":[]}}');
    expect(approveWorkflowReplay(project, record.id).ok).toBe(false);
  });

  it("keeps approval scoped to a single diagnosis", () => {
    const { project, record } = importWorkflowIntoProject(createDefaultStudioProject(), JSON.stringify({ id: "source", nodes: [node] }));
    expect(approveWorkflowReplay(project, record.id).ok).toBe(true);
    const duplicate = { ...project, workflowImports: [record, { ...record, compatibility: "incompatible" as const }] };
    expect(approveWorkflowReplay(duplicate, record.id)).toMatchObject({ ok: false, project: duplicate });
  });
});

describe("transfer files are identified by content at the receiving UI", () => {
  const source = JSON.stringify({ id: "graph", nodes: [node] });
  const project = createDefaultStudioProject();
  const report = importWorkflowIntoProject(project, source).record;
  const header = { projectId: project.id, schemaVersion: "1.0.0" };
  it.each([
    [JSON.stringify(project), "工程备份", "Project backup", "project"],
    [JSON.stringify({ ...header, kind: "zsx-portable-media-pack", entries: [] }), "便携媒体包", "Portable media", "pack"],
    [JSON.stringify({ ...header, canExport: true, diagnostics: {}, shots: [] }), "生产清单", "Production manifest", ""],
    [JSON.stringify({ ...header, shots: [{ assets: {} }] }), "控制包", "control pack", ""],
    [JSON.stringify({ ...header, items: [], executionPolicy: "manual_only" }), "离线交付", "Offline delivery", ""],
    [JSON.stringify(report), "只读诊断", "Read-only", "workflow"],
    [source, "工作流原件", "Workflow source", "workflow"],
    [JSON.stringify({ receiptId: "external", mediaUri: "https://example.org/video.mp4" }), "外部回执", "External receipt", "receipt"],
  ])("directs %s to the correct consumer", (text, zh, en, intended) => {
    for (const entry of ["project", "workflow", "pack", "receipt"] as const) {
      if (entry === intended) expect(transferFileHint(text, entry, false)).toBeUndefined();
      else {
        expect(transferFileHint(text, entry, false)).toContain(zh);
        expect(transferFileHint(text, entry, true)).toContain(en);
      }
    }
  });
});
