// @vitest-environment jsdom
import { ProjectSchema, type Project } from "@zsx/spec";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { WorkflowImportPanel } from "../components/SemanticWorkflowPanels.js";
import { createDefaultStudioProject } from "../store/local-project-store.js";
import {
  addManualGenerationCandidate,
  computeProjectGenerationMetrics,
  computeRequestFingerprint,
  createOrReuseGenerationRecord,
  revokeManualGenerationCandidate,
} from "./generation-records.js";
import { backfillWorkflowResult, importWorkflowIntoProject } from "./workflow-import.js";

afterEach(cleanup);
const NOW = "2026-12-31T10:00:00Z";
const URI = "https://cdn.example.com/result.mp4";

function fixture(equalLength = true): Project {
  const initial = createDefaultStudioProject();
  const shot = initial.shots[0]!;
  let project: Project = {
    ...initial, id: "workflow-receipts", shots: [shot],
    timeline: { ...initial.timeline, clips: [
      { clipId: "clip-a", shotId: shot.id, startSec: 0, durationSec: 5 },
      { clipId: "clip-b", shotId: shot.id, startSec: equalLength ? 0 : 5, durationSec: equalLength ? 5 : 8 },
    ] },
  };
  for (const suffix of ["a", "b"]) {
    project = createOrReuseGenerationRecord(project, {
      project, shot, id: "request-" + suffix, clipId: "clip-" + suffix,
      prompt: "原始请求 " + suffix, negative: "模糊", params: { frozen: suffix },
      targetModel: "kling", routedModel: "kling", inputMode: "t2v", createdAt: NOW,
    }).project;
  }
  for (const name of ["workflow-a", "workflow-b"]) {
    project = importWorkflowIntoProject(project, JSON.stringify({
      id: name, version: "0.2.0-alpha", nodes: [{ id: 1, type: "ZSXPromptCompiler", inputs: {} }],
    }), { fileName: name, importedAt: NOW }).project;
  }
  return project;
}

function fill(project: Project, changes: Partial<Parameters<typeof backfillWorkflowResult>[1]> = {}) {
  return backfillWorkflowResult(project, {
    workflowImportId: project.workflowImports![0]!.id, shotId: project.shots[0]?.id ?? "",
    recordId: "request-b", clipId: "clip-b", receiptId: "receipt-one", mediaUri: URI, now: NOW,
    ...changes,
  });
}

describe("v1.2 workflow receipt boundaries", () => {
  it.each([true, false])("reopens old requests and follows clip IDs after edits and reorder, equal length %s", (equalLength) => {
    const original = fixture(equalLength);
    const requests = original.generationRecords!.map(record => structuredClone(record.request));
    const edited = ProjectSchema.parse(JSON.parse(JSON.stringify({
      ...original, shots: original.shots.map(shot => ({ ...shot, freeText: { zh: "当前改稿，不能重造历史请求" } })),
      timeline: { ...original.timeline, clips: [...original.timeline.clips].reverse() },
    })));
    const result = fill(edited);
    expect(result.ok).toBe(true);
    const reopened = ProjectSchema.parse(JSON.parse(JSON.stringify(result.project)));
    expect(reopened.generationRecords!.map(record => record.request)).toEqual(requests);
    expect(reopened.generationRecords![0]).toEqual(original.generationRecords![0]);
    const candidate = reopened.generationRecords![1]!.batches[0]!.candidates[0]!;
    expect(candidate).toMatchObject({ receiptId: "receipt-one", mediaUri: URI, cost: { known: false } });
    expect(reopened.timeline).toEqual(edited.timeline);
    expect(reopened.shots).toEqual(edited.shots);
    expect(reopened.workflowImports![0]).toMatchObject({ generationRecordId: "request-b", candidateId: candidate.id });
  });

  it("keeps repeated receipts idempotent and independent receipts distinct, including their fees", () => {
    const first = fill(fixture(), { cost: { known: true, amount: 2, currency: "CNY" } });
    expect(first.ok).toBe(true);
    const duplicate = fill(first.project, { cost: { known: true, amount: 2, currency: "CNY" }, now: "2026-12-31T12:00:00Z" });
    expect(duplicate.ok).toBe(true);
    expect(duplicate.project).toBe(first.project);
    const second = fill(duplicate.project, { receiptId: "receipt-two", cost: { known: true, amount: 3, currency: "CNY" } });
    expect(second.ok).toBe(true);
    expect(second.project.generationRecords![1]!.batches).toHaveLength(2);
    expect(computeProjectGenerationMetrics(second.project)).toMatchObject({ totalBillGroupCount: 2, knownCostByCurrency: { CNY: 5 } });
    expect(fill(second.project, { mediaUri: "https://cdn.example.com/different.mp4" }).ok).toBe(false);
    expect(fill(second.project, { recordId: "request-a", clipId: "clip-a" }).ok).toBe(false);
  });

  it("revokes only the selected result and retains its receipt and original request", () => {
    const original = fixture();
    const a = fill(original, { recordId: "request-a", clipId: "clip-a", receiptId: "receipt-a" });
    const b = fill(a.project);
    const candidate = b.project.generationRecords![1]!.batches[0]!.candidates[0]!;
    const revoked = revokeManualGenerationCandidate(b.project, "request-b", candidate.batchId, candidate.id, NOW);
    expect(revoked.generationRecords![0]).toEqual(a.project.generationRecords![0]);
    expect(revoked.generationRecords![1]!.request).toEqual(original.generationRecords![1]!.request);
    expect(revoked.generationRecords![1]!.batches[0]!.candidates[0]).toMatchObject({ receiptId: "receipt-one", status: "abandoned", mediaUri: URI });
    expect(fill(revoked).project).toBe(revoked);
  });

  it("requires an existing frozen request and never reconstructs one from the current draft", () => {
    const project = { ...fixture(), generationRecords: [] };
    expect(fill(project, { recordId: undefined, clipId: undefined })).toMatchObject({ ok: false, project });
    expect(project.generationRecords).toEqual([]);
  });

  it("accepts uniquely located legacy history and refuses ambiguous legacy segments", () => {
    const project = structuredClone(fixture());
    const record = project.generationRecords![1]!;
    delete record.request.clipId;
    delete record.request.placement;
    record.fingerprint = computeRequestFingerprint(record.request);
    expect(fill(project, { clipId: undefined }).ok).toBe(false);
    expect(() => addManualGenerationCandidate(project, record.id, undefined, { status: "generated", mediaUri: URI })).toThrow();
    const unique = { ...project, timeline: { ...project.timeline, clips: [project.timeline.clips[1]!] } };
    expect(fill(unique, { clipId: undefined }).ok).toBe(true);
  });

  it.each([
    ["foreign record", (project: Project) => { project.generationRecords![1]!.projectId = "foreign"; }],
    ["foreign request", (project: Project) => { project.generationRecords![1]!.request.projectId = "foreign"; }],
    ["request shot mismatch", (project: Project) => { project.generationRecords![1]!.request.shotId = "foreign"; }],
    ["fingerprint mismatch", (project: Project) => { project.generationRecords![1]!.request.prompt = "篡改历史"; }],
    ["duplicate record ID", (project: Project) => { project.generationRecords!.push(structuredClone(project.generationRecords![1]!)); }],
    ["finalized shot", (project: Project) => { project.shots[0]!.finalized = true; }],
    ["missing target clip", (project: Project) => { project.timeline.clips = [project.timeline.clips[0]!]; }],
    ["missing shot", (project: Project) => { project.shots = []; }],
  ] as const)("rejects %s through workflow and direct manual APIs", (_name, mutate) => {
    const project = structuredClone(fixture());
    const shotId = project.shots[0]!.id;
    mutate(project);
    const before = JSON.stringify(project);
    expect(fill(project, { shotId }).ok).toBe(false);
    expect(() => addManualGenerationCandidate(project, "request-b", undefined, { status: "generated", mediaUri: URI })).toThrow();
    expect(JSON.stringify(project)).toBe(before);
  });

  it.each([
    ["placement clip mismatch", (project: Project) => { project.generationRecords![1]!.request.placement!.clipId = "clip-a"; }],
    ["placement shot mismatch", (project: Project) => { project.generationRecords![1]!.request.placement!.shotId = "foreign"; }],
    ["snapshot shot mismatch", (project: Project) => { project.generationRecords![1]!.request.shotSnapshot!.id = "foreign"; }],
    ["duplicate clip ID on another shot", (project: Project) => {
      project.shots.push({ ...project.shots[0]!, id: "foreign" });
      project.timeline.clips.push({ clipId: "clip-b", shotId: "foreign", startSec: 9, durationSec: 5 });
    }],
  ] as const)("rejects internally inconsistent %s even with a matching digest", (_name, mutate) => {
    const project = structuredClone(fixture());
    mutate(project);
    const record = project.generationRecords![1]!;
    record.fingerprint = computeRequestFingerprint(record.request);
    expect(fill(project).ok).toBe(false);
    expect(() => addManualGenerationCandidate(project, record.id, undefined, { status: "generated", mediaUri: URI })).toThrow();
  });
});

describe("v1.2 actual workflow panel backfill", () => {
  it("explicitly chooses the old request for the second equal-length clip after reopen and reorder", async () => {
    const initial = fixture();
    initial.timeline.clips.reverse();
    initial.shots[0]!.freeText = { zh: "当前新版，不得替换原请求" };
    let current = ProjectSchema.parse(JSON.parse(JSON.stringify(initial)));
    function Harness() {
      const [project, setProject] = useState(current);
      return <WorkflowImportPanel locale="zh-CN" project={project} onProjectChange={updater => {
        const next = updater(current);
        current = ProjectSchema.parse(JSON.parse(JSON.stringify(next)));
        setProject(current);
        return { durable: true };
      }} />;
    }
    render(<Harness />);
    const id = initial.workflowImports![0]!.id;
    expect((screen.getByTestId("workflow-backfill-btn-" + id) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId("workflow-backfill-record-" + id), { target: { value: "request-b" } });
    expect(screen.getByTestId("workflow-import-record-" + id).textContent).toContain("原始请求 b");
    fireEvent.change(screen.getByTestId("workflow-backfill-receipt-" + id), { target: { value: "ui-receipt" } });
    fireEvent.change(screen.getByTestId("workflow-backfill-uri-" + id), { target: { value: URI } });
    fireEvent.click(screen.getByTestId("workflow-backfill-btn-" + id));
    await waitFor(() => expect(current.generationRecords![1]!.batches).toHaveLength(1));
    expect(current.generationRecords![0]).toEqual(initial.generationRecords![0]);
    expect(current.generationRecords![1]!.request).toEqual(initial.generationRecords![1]!.request);
    expect(current.generationRecords![1]!.batches[0]!.candidates[0]).toMatchObject({ receiptId: "ui-receipt", cost: { known: false } });
  });

  it("keeps form selections and receipt drafts separate for each workflow", () => {
    const project = fixture();
    render(<WorkflowImportPanel locale="zh-CN" project={project} onProjectChange={() => undefined} />);
    const [a, b] = project.workflowImports!.map(record => record.id);
    fireEvent.change(screen.getByTestId("workflow-backfill-record-" + a), { target: { value: "request-b" } });
    fireEvent.change(screen.getByTestId("workflow-backfill-receipt-" + a), { target: { value: "only-a" } });
    fireEvent.change(screen.getByTestId("workflow-backfill-uri-" + a), { target: { value: URI } });
    expect((screen.getByTestId("workflow-backfill-record-" + b) as HTMLSelectElement).value).toBe("");
    expect((screen.getByTestId("workflow-backfill-receipt-" + b) as HTMLInputElement).value).toBe("");
    expect((screen.getByTestId("workflow-backfill-uri-" + b) as HTMLInputElement).value).toBe("");
    expect((screen.getByTestId("workflow-backfill-btn-" + b) as HTMLButtonElement).disabled).toBe(true);
  });

  it("clears the selected request when switching projects with colliding local IDs", () => {
    const project = fixture();
    const onProjectChange = () => undefined;
    const view = render(<WorkflowImportPanel locale="en-US" project={project} onProjectChange={onProjectChange} />);
    const id = project.workflowImports![0]!.id;
    fireEvent.change(screen.getByTestId("workflow-backfill-record-" + id), { target: { value: "request-b" } });
    const other = structuredClone(project);
    other.id = "another-project";
    for (const record of other.generationRecords!) {
      record.projectId = other.id;
      record.request.projectId = other.id;
      record.fingerprint = computeRequestFingerprint(record.request);
    }
    view.rerender(<WorkflowImportPanel locale="en-US" project={other} onProjectChange={onProjectChange} />);
    expect((screen.getByTestId("workflow-backfill-record-" + id) as HTMLSelectElement).value).toBe("");
  });
});
