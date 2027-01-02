import { createLexiconRegistry } from "@zsx/lexicon";
import { ProjectSchema, type ExternalReceipt, type Project } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import { STARTER_LEXICON_BUNDLE } from "../data/starter-lexicon.js";
import { createDefaultStudioProject } from "../store/local-project-store.js";
import { parseExternalReceipt, receiptTargetKey, reviewExternalReceipt, saveExternalReceipt } from "./external-receipts.js";
import { computeProjectGenerationMetrics, createOrReuseGenerationRecord, revokeManualGenerationCandidate } from "./generation-records.js";
import { applyExternalBackfill, buildOfflineDeliveryManifest, selectExternalBackfillReceipt } from "./task-queue.js";
import { backfillWorkflowResult, importWorkflowIntoProject } from "./workflow-import.js";

const registry = createLexiconRegistry(STARTER_LEXICON_BUNDLE);
const result = {
  receiptId: "take-1", mediaUri: "https://cdn.example.org/take.mp4",
  externalModifications: { prompt: "  实际稿  ", negative: "", params: { seed: 0 } },
  cost: { known: false },
};
function fixture() {
  const draft = createDefaultStudioProject();
  const shot = draft.shots[0]!;
  draft.shots = [shot];
  draft.timeline.clips = [5, 5, 8].map((durationSec, index) => ({
    clipId: "clip-" + index, shotId: shot.id, startSec: index * 5, durationSec,
  }));
  const delivery = buildOfflineDeliveryManifest(draft, registry);
  draft.offlineDeliveries = [delivery];
  const frozen = createOrReuseGenerationRecord(draft, {
    project: draft, shot, createdAt: "2027-01-01T00:00:00Z", id: "original", clipId: "clip-1", prompt: "原始正文", negative: "模糊",
    params: { seed: 5 }, targetModel: "kling", routedModel: "kling", inputMode: "t2v",
  });
  const { project } = importWorkflowIntoProject(frozen.project, JSON.stringify({
    id: "workflow", version: "0.2.0-alpha", nodes: [{ id: 1, type: "ZSXPromptCompiler", inputs: {} }],
  }), { fileName: "workflow.json", importedAt: "2027-01-01T00:00:00Z" });
  const workflow = {
    ...result, workflowImportId: project.workflowImports![0]!.id,
    shotId: shot.id, recordId: "original", clipId: "clip-1", requestFingerprint: frozen.record.fingerprint,
  };
  const item = delivery.items[1]!;
  const receipt: ExternalReceipt = {
    ...result, projectId: draft.id, projectRevision: delivery.projectRevision, deliveryId: delivery.deliveryId,
    itemId: item.itemId, shotId: shot.id, clipId: item.clipId, shotRevision: item.shotRevision,
    targetModel: item.targetModel, modelVersion: item.modelVersion, requestFingerprint: item.requestFingerprint,
  };
  return { project, delivery, receipt, workflow };
}

function reopen(project: Project) {
  return ProjectSchema.parse(JSON.parse(JSON.stringify(project)));
}

describe("external result evidence", () => {
  it("keeps reported values including whitespace and an explicitly cleared negative", () => {
    const { project, delivery, workflow } = fixture();
    const filled = applyExternalBackfill(delivery, { ...result, shotId: workflow.shotId, clipId: workflow.clipId }, project);
    const generated = backfillWorkflowResult(project, workflow);
    expect.soft(filled.items[1]!.externalBackfillEntry).toMatchObject(result);
    expect.soft(generated.project.generationRecords![0]!.batches[0]!.candidates[0]).toMatchObject(result);
  });

  it("does not register one receipt through two paths or bypass pending review", () => {
    const { project, delivery, workflow } = fixture();
    const input = { ...result, shotId: workflow.shotId, clipId: workflow.clipId };
    const filled = applyExternalBackfill(delivery, input, project);
    const generated = backfillWorkflowResult(project, workflow);
    expect.soft(backfillWorkflowResult({ ...project, offlineDeliveries: [filled] }, workflow).ok).toBe(false);
    expect.soft(applyExternalBackfill(delivery, input, generated.project)).toBe(delivery);
    const pending = { ...project, pendingExternalReceipts: [result] };
    expect.soft(backfillWorkflowResult(pending, workflow).ok).toBe(false);
    expect.soft(applyExternalBackfill(delivery, input, pending)).toBe(delivery);
  });
});

describe("receipt files and pending review", () => {
  it.each([
    { mediaUri: "file:///tmp/result.mp4" }, { receiptId: " " }, { mediaUri: "blob:local" },
    { cost: { known: true, currency: "CNY" } }, { externalModifications: { params: { authorization: "private" } } },
    { externalModifications: { text: "ignored?" } }, { deliveryId: "d", recordId: "r" },
    { executionPolicy: "manual_only" }, { taskFingerprint: "retake" }, { voucher: "rehearsal" },
  ])("rejects unrelated or invalid data %j", (change) => {
    expect(parseExternalReceipt({ ...result, ...change })).toBeUndefined();
  });

  it("retains an unknown result and links an explicitly chosen equal-duration clip in one save", () => {
    const { project, delivery } = fixture();
    const fresh = { ...project, offlineDeliveries: [] };
    expect(reviewExternalReceipt(fresh, result).status).toBe("missing");
    const pending = reopen(saveExternalReceipt(fresh, result));
    expect(pending.pendingExternalReceipts).toEqual([result]);
    expect(saveExternalReceipt(pending, result)).toBe(pending);
    expect(reviewExternalReceipt(pending, { ...result, mediaUri: result.mediaUri + ".other" }).status).toBe("conflict");
    expect(pending.generationRecords).toEqual(project.generationRecords);
    expect(computeProjectGenerationMetrics(pending).totalBillGroupCount).toBe(0);
    const restored = { ...pending, offlineDeliveries: [delivery] };
    const review = reviewExternalReceipt(restored, result);
    expect(review.status).toBe("choose");
    expect(review.choices).toHaveLength(3);
    expect(saveExternalReceipt(restored, result, "stale")).toBe(restored);
    const linked = reopen(saveExternalReceipt(restored, result, receiptTargetKey(review.choices[1]!)));
    expect(linked.pendingExternalReceipts).toEqual([]);
    expect(linked.offlineDeliveries![0]!.items.map(item => item.externalBackfillEntry?.receiptId)).toEqual([undefined, "take-1", undefined]);
    expect(linked.offlineDeliveries![0]!.items[1]!.externalBackfillEntry?.cost).toEqual({ known: false });
    expect(linked.generationRecords).toEqual(project.generationRecords);
  });

  it("follows the original clip after 5/5/8 reorder and edits, including undo and re-import", () => {
    const { project, receipt } = fixture();
    const edited = reopen(project);
    edited.timeline.clips.reverse();
    edited.shots[0]!.freeText = { zh: "当前另一个版本" };
    const original = edited.offlineDeliveries![0]!;
    const parsed = parseExternalReceipt(JSON.parse(JSON.stringify(receipt)))!;
    expect(reviewExternalReceipt(edited, parsed).status).toBe("matched");
    const first = reopen(saveExternalReceipt(edited, parsed));
    expect(saveExternalReceipt(first, parsed)).toBe(first);
    const second = reopen(saveExternalReceipt(first, { ...parsed, receiptId: "take-2", cost: { known: true, amount: 0, currency: "USD" } }));
    const manifest = second.offlineDeliveries![0]!;
    expect(manifest.items[0]).toEqual(original.items[0]);
    expect(manifest.items[2]).toEqual(original.items[2]);
    const item = manifest.items[1]!;
    expect(item.externalBackfillEntries).toHaveLength(2);
    expect(item.externalBackfillEntry?.cost).toEqual({ known: true, amount: 0, currency: "USD" });
    expect(item.prompt).toBe(original.items[1]!.prompt);
    const undone = { ...second, offlineDeliveries: [selectExternalBackfillReceipt(manifest, {
      shotId: item.shotId, itemId: item.itemId!,
    }, second)] };
    expect(undone.offlineDeliveries[0]!.items[1]!.externalBackfillEntry).toBeUndefined();
    expect(saveExternalReceipt(undone, parsed)).toBe(undone);
    expect(undone.shots).toEqual(edited.shots);
    expect(undone.timeline).toEqual(edited.timeline);
  });

  it("checks every reported identity and requires an intact editable target", () => {
    const { project, receipt, workflow } = fixture();
    for (const field of ["projectId", "projectRevision", "shotId", "shotRevision", "itemId", "deliveryId",
      "clipId", "requestFingerprint", "targetModel", "modelVersion", "refineAdoptionId"]) {
      const wrong = { ...receipt, [field]: "another-value" };
      expect(reviewExternalReceipt(project, wrong).choices, field).toHaveLength(0);
      expect(saveExternalReceipt(project, wrong).offlineDeliveries).toEqual(project.offlineDeliveries);
    }
    const altered = reopen(project);
    altered.offlineDeliveries![0]!.items[1]!.prompt = "changed";
    altered.generationRecords![0]!.request.params = { changed: true };
    expect(reviewExternalReceipt(altered, receipt).status).toBe("missing");
    expect(reviewExternalReceipt(altered, workflow).status).toBe("missing");
    const locked = reopen(project);
    locked.shots[0]!.finalized = true;
    expect(saveExternalReceipt(locked, receipt)).toBe(locked);
    expect(saveExternalReceipt(locked, workflow)).toBe(locked);
  });

  it("keeps independent workflow results and reported cost without resurrecting a revoked result", () => {
    const { project, workflow, receipt } = fixture();
    const bound = reopen(saveExternalReceipt(project, workflow));
    expect(saveExternalReceipt(bound, workflow)).toBe(bound);
    expect(saveExternalReceipt(bound, receipt)).toBe(bound);
    const second = reopen(saveExternalReceipt(bound, { ...workflow, receiptId: "take-2", cost: { known: true, amount: 3, currency: "CNY" } }));
    expect(computeProjectGenerationMetrics(second)).toMatchObject({ totalBillGroupCount: 2, knownCostBatchCount: 1, knownCostByCurrency: { CNY: 3 } });
    const record = second.generationRecords![0]!;
    const candidate = record.batches[0]!.candidates[0]!;
    expect(candidate).toMatchObject(result);
    expect(record.request).toEqual(project.generationRecords![0]!.request);
    const undone = reopen(revokeManualGenerationCandidate(second, record.id, candidate.batchId, candidate.id));
    expect(saveExternalReceipt(undone, workflow)).toBe(undone);
    expect(undone.generationRecords![0]!.batches[1]).toEqual(record.batches[1]);
    expect(undone.offlineDeliveries).toEqual(project.offlineDeliveries);
  });
});

describe("result history review", () => {
  it("does not broadcast an edit to duplicated batch or candidate IDs in an imported project", () => {
    const { project, workflow } = fixture();
    const first = saveExternalReceipt(project, { ...workflow, cost: { known: true, amount: 3, currency: "USD" } });
    const normal = reopen(saveExternalReceipt(first, { ...workflow, receiptId: "two", cost: { known: true, amount: 7, currency: "USD" } }));
    const record = normal.generationRecords![0]!;
    const candidate = record.batches[0]!.candidates[0]!;
    const withdraw = (p: Project) => revokeManualGenerationCandidate(p, record.id, candidate.batchId, candidate.id);
    const edited = withdraw(normal);
    expect(edited.generationRecords![0]!.batches[1]).toEqual(record.batches[1]);
    expect(computeProjectGenerationMetrics(edited).knownCostByCurrency).toEqual({ USD: 10 });
    const duplicate = reopen(normal);
    duplicate.generationRecords![0]!.batches[1]!.id = candidate.batchId;
    const before = JSON.stringify(duplicate);
    expect.soft(() => withdraw(duplicate)).toThrow();
    expect(JSON.stringify(duplicate)).toBe(before);
    const ambiguous = reopen(normal);
    const batch = ambiguous.generationRecords![0]!.batches[0]!;
    batch.candidates.push({ ...candidate, index: 1, receiptId: "extra" });
    expect.soft(() => withdraw(ambiguous)).toThrow();
  });

  it("counts an unreported cost once through reopen, withdrawal and repeated import", () => {
    const { project, workflow } = fixture();
    const saved = reopen(saveExternalReceipt(project, workflow));
    const record = saved.generationRecords![0]!;
    const candidate = record.batches[0]!.candidates[0]!;
    const withdrawn = reopen(revokeManualGenerationCandidate(saved, record.id, candidate.batchId, candidate.id));
    for (const step of [saved, withdrawn, saveExternalReceipt(withdrawn, workflow)]) {
      expect.soft(computeProjectGenerationMetrics(step)).toMatchObject({ totalBillGroupCount: 1, unreportedCostCount: 1, knownCostByCurrency: {} });
    }
  });
});
