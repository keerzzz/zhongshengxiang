import { readFileSync } from "node:fs";
import { ProjectSchema } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { createDefaultStudioProject } from "../store/local-project-store.js";
import * as workflow from "./workflow-import.js";

function original(name = "t2v-precompiled") {
  return readFileSync(
    new URL(`../../../../integrations/comfyui/workflows/${name}-workflow.json`, import.meta.url),
    "utf8",
  );
}

describe("P4-W workflow originals and read-only diagnostics", () => {
  it.each(["t2v-precompiled", "flf2v-control-pack", "missing-node-diagnostics"])(
    "reopens %s diagnostics without importing authority or graph content",
    (name) => {
      const imported = workflow.importWorkflowIntoProject(
        createDefaultStudioProject(),
        original(name),
      );
      const record = {
        ...imported.record,
        executionPolicy: "approved_contract_replay",
        replayApprovedAt: "2027-01-01",
      };
      const raw = JSON.stringify(record);
      expect(workflow.readWorkflowDiagnostics(raw)).toEqual(record);
      expect(() => workflow.importWorkflowIntoProject(imported.project, raw)).toThrow(
        /diagnostics|诊断/i,
      );
      expect(workflow.readWorkflowDiagnostics(original(name))).toBeUndefined();
      expect(JSON.stringify(imported.project)).not.toContain("precompiled_manifest_path");
    },
  );

  it.each(["t2v-precompiled", "flf2v-control-pack"])(
    "checks the complete original, nodes, connections, versions and input mapping for %s",
    (name) => {
      const raw = original(name);
      const first = workflow.importWorkflowIntoProject(createDefaultStudioProject(), raw);
      const reopened = ProjectSchema.parse(JSON.parse(JSON.stringify(first.project)));
      const result = workflow.inspectWorkflowOriginal(reopened, first.record.id, raw);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.rawText).toBe(raw);
      expect(result.nodeCount).toBe(name === "t2v-precompiled" ? 3 : 4);
      expect(result.connectionCount).toBe(2);
      expect(result.inputCount).toBeGreaterThan(7);
      expect(result.diagnostics.formatVersion).toBe("0.2.0-alpha");
      expect(result.diagnostics.compatibility).toBe("compatible");
      expect(workflow.importWorkflowIntoProject(reopened, raw).duplicate).toBe(true);
      for (const [from, to] of [
        ["smile", "frown"],
        ["push_in", "pull_out"],
        ["0.2.0-alpha", "0.3.0"],
        ['["2", 0]', '["1", 0]'],
      ] as const) {
        if (raw.includes(from)) {
          expect(
            workflow.inspectWorkflowOriginal(reopened, first.record.id, raw.replace(from, to)).ok,
          ).toBe(false);
        }
      }
    },
  );

  it("keeps old projects readable and requires a source fingerprint before claiming an exact copy", () => {
    const raw = original();
    const first = workflow.importWorkflowIntoProject(createDefaultStudioProject(), raw);
    const old = ProjectSchema.parse({
      ...first.project,
      workflowImports: [{ ...first.record, rawSha256: undefined }],
    });
    expect(workflow.inspectWorkflowOriginal(old, first.record.id, raw)).toMatchObject({
      ok: false,
      reason: "missing_fingerprint",
    });
    expect(
      workflow.inspectWorkflowOriginal(createDefaultStudioProject(), first.record.id, raw),
    ).toMatchObject({ ok: false, reason: "missing_record" });
    expect(workflow.readWorkflowDiagnostics(JSON.stringify(old.workflowImports![0]))).toEqual(
      old.workflowImports![0],
    );
  });

  it("allows explicit local review of legal private content without changing or persisting it", () => {
    const raw = original().replace(
      "smile",
      "private prompt 240fps /home/artist/draft api_key=fictional-fixture",
    );
    const first = workflow.importWorkflowIntoProject(createDefaultStudioProject(), raw);
    const result = workflow.inspectWorkflowOriginal(first.project, first.record.id, raw);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rawText).toBe(raw);
    expect(JSON.stringify(first.project)).not.toContain("fictional-fixture");
  });

  it("reimports a legacy source without assigning its existing history to the new import", () => {
    const raw = original();
    const first = workflow.importWorkflowIntoProject(createDefaultStudioProject(), raw);
    const legacy = {
      ...first.record,
      rawSha256: undefined,
      artifactKind: undefined,
      candidateId: "old-result",
    };
    const project = ProjectSchema.parse({ ...first.project, workflowImports: [legacy] });
    const reimported = workflow.importWorkflowIntoProject(project, raw);
    expect(reimported.record.id).not.toBe(first.record.id);
    expect(reimported.project.workflowImports).toHaveLength(2);
    expect(reimported.project.workflowImports![0]).toEqual(project.workflowImports![0]);
    expect(reimported.record.executionPolicy).toBe("parse_only");
    expect(reimported.record.candidateId).toBeUndefined();
    expect(workflow.importWorkflowIntoProject(reimported.project, raw).duplicate).toBe(true);
  });

  it("keeps missing node diagnostics and rejects replay while allowing the original to be inspected", () => {
    const raw = original("missing-node-diagnostics");
    const first = workflow.importWorkflowIntoProject(createDefaultStudioProject(), raw);
    const result = workflow.inspectWorkflowOriginal(first.project, first.record.id, raw);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.diagnostics.missingNodeTypes).toEqual(["NotInstalledCustomNode"]);
    expect(workflow.approveWorkflowReplay(first.project, first.record.id).ok).toBe(false);
  });
});
