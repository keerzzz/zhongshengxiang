import {
  classifyProjectMediaUri,
  containsPrivateDeliveryData,
  ExternalModificationsSchema,
  ExternalReceiptSchema,
  type ExternalReceipt,
  type GenerationRecord,
  type OfflineDeliveryItem,
  type OfflineDeliveryManifest,
  type Project,
} from "@zsx/spec";
import { canonicalJson, hasDeliveryReceipt, hasGenerationReceipt, requireRecord } from "./generation-records.js";
import { applyExternalBackfill, backfillTarget } from "./task-queue.js";
import { backfillWorkflowResult } from "./workflow-import.js";

// File intake must not strip an execution envelope, a rehearsal voucher or a retake task.
const ReceiptFile = ExternalReceiptSchema.extend({
  externalModifications: ExternalModificationsSchema.strict().optional(),
  cost: ExternalReceiptSchema.shape.cost.unwrap().strict().optional(),
}).strict();

export function parseExternalReceipt(input: unknown): ExternalReceipt | undefined {
  const parsed = ReceiptFile.safeParse(input);
  if (!parsed.success) return undefined;
  const receipt = parsed.data;
  if ((receipt.recordId || receipt.workflowImportId) && (receipt.deliveryId || receipt.itemId || receipt.projectRevision)) return undefined;
  if (classifyProjectMediaUri(receipt.mediaUri).category !== "portable" || containsPrivateDeliveryData(receipt)) return undefined;
  return receipt;
}

export type ReceiptTarget =
  | { kind: "delivery"; manifest: OfflineDeliveryManifest; item: OfflineDeliveryItem }
  | { kind: "workflow"; workflowImportId: string; record: GenerationRecord };

export function receiptIdentity(target: ReceiptTarget) {
  const request = target.kind === "delivery" ? target.item : target.record.request;
  return {
    shotId: request.shotId, shotRevision: request.shotRevision, clipId: request.clipId,
    modelVersion: request.modelVersion, refineAdoptionId: request.refineAdoptionId,
    ...(target.kind === "delivery" ? {
      projectId: target.manifest.projectId, projectRevision: target.manifest.projectRevision,
      deliveryId: target.manifest.deliveryId, itemId: target.item.itemId,
      targetModel: target.item.targetModel, requestFingerprint: target.item.requestFingerprint,
    } : {
      projectId: target.record.projectId, recordId: target.record.id, workflowImportId: target.workflowImportId,
      targetModel: target.record.request.routedModel, requestFingerprint: target.record.fingerprint,
    }),
  };
}

export function receiptTargetKey(target: ReceiptTarget): string {
  return canonicalJson(receiptIdentity(target));
}

function agrees(receipt: ExternalReceipt, target: ReceiptTarget): boolean {
  const fields: Record<string, unknown> = receipt;
  return Object.entries(receiptIdentity(target)).every(([key, value]) => {
    const reported = fields[key];
    return reported === undefined || reported === value;
  });
}

export type ReceiptReview = {
  status: "linked" | "conflict" | "foreign" | "locked" | "missing" | "choose" | "matched";
  pending: boolean;
  choices: ReceiptTarget[];
  target?: ReceiptTarget;
};

/** Only saved requests can be associated. An explicit choice may fill gaps, never override contradictory evidence. */
export function reviewExternalReceipt(project: Project, receipt: ExternalReceipt, choice = ""): ReceiptReview {
  const { receiptId } = receipt;
  const saved = project.pendingExternalReceipts?.filter(entry => entry.receiptId === receiptId) ?? [];
  const choices: ReceiptTarget[] = [];
  const review = { pending: saved.length > 0, choices };
  if (hasDeliveryReceipt(project.offlineDeliveries, receiptId) || hasGenerationReceipt(project, receiptId)) {
    return { ...review, status: "linked" };
  }
  if (saved.length > 1 || (saved[0] && canonicalJson(saved[0]) !== canonicalJson(receipt))) {
    return { ...review, status: "conflict" };
  }
  if (receipt.projectId && receipt.projectId !== project.id) return { ...review, status: "foreign" };

  let locked = false;
  if (receipt.workflowImportId || receipt.recordId) {
    for (const record of project.generationRecords ?? []) {
      if (receipt.recordId && receipt.recordId !== record.id) continue;
      for (const workflow of project.workflowImports ?? []) {
        const target: ReceiptTarget = { kind: "workflow", workflowImportId: workflow.id, record };
        if (!agrees(receipt, target) || !record.request.prompt.trim() ||
            project.workflowImports?.filter(item => item.id === workflow.id).length !== 1) continue;
        if (record.request.shotSnapshot?.finalized || project.shots.some(shot => shot.id === record.shotId && shot.finalized)) {
          locked = true;
          continue;
        }
        try {
          requireRecord(project, record.id);
          choices.push(target);
        } catch {
          // Inconsistent or missing original clip. This receipt can still be retained for review.
        }
      }
    }
  } else {
    for (const manifest of project.offlineDeliveries ?? []) {
      if (!manifest.deliveryId || (receipt.deliveryId && manifest.deliveryId !== receipt.deliveryId)) continue;
      for (const item of manifest.items) {
        const target: ReceiptTarget = { kind: "delivery", manifest, item };
        if (!item.itemId || !agrees(receipt, target)) continue;
        if (item.finalized || project.shots.some(shot => shot.id === item.shotId && shot.finalized)) {
          locked = true;
          continue;
        }
        if (backfillTarget(manifest, { shotId: item.shotId, itemId: item.itemId }, project)) choices.push(target);
      }
    }
  }
  if (!choices.length) return { ...review, status: locked ? "locked" : "missing" };
  const bound = receipt.requestFingerprint && (receipt.deliveryId || (receipt.workflowImportId && receipt.recordId));
  const target = choice ? choices.find(entry => receiptTargetKey(entry) === choice) :
    bound && choices.length === 1 ? choices[0] : undefined;
  return target ? { ...review, status: "matched", target } : { ...review, status: "choose" };
}

/** A single project replacement covers registration and removal from pending review. */
export function saveExternalReceipt(project: Project, receipt: ExternalReceipt, choice?: string): Project {
  const review = reviewExternalReceipt(project, receipt, choice);
  if (!review.target) {
    if (review.pending || choice || (review.status !== "missing" && review.status !== "choose")) return project;
    return { ...project, pendingExternalReceipts: [...project.pendingExternalReceipts ?? [], receipt] };
  }
  const base = review.pending ? {
    ...project, pendingExternalReceipts: project.pendingExternalReceipts?.filter(entry => entry.receiptId !== receipt.receiptId),
  } : project;
  const { target } = review;
  if (target.kind === "workflow") {
    const { record, workflowImportId } = target;
    const result = backfillWorkflowResult(base, {
      recordId: record.id, workflowImportId, clipId: record.request.clipId, shotId: record.shotId,
      receiptId: receipt.receiptId, mediaUri: receipt.mediaUri, cost: receipt.cost,
      externalModifications: receipt.externalModifications, lossNote: receipt.note, now: receipt.receivedAt,
    });
    return result.ok && result.project !== base ? result.project : project;
  }
  const { manifest, item } = target;
  const updated = applyExternalBackfill(manifest, {
    shotId: item.shotId, itemId: item.itemId!, receiptId: receipt.receiptId, mediaUri: receipt.mediaUri,
    externalModifications: receipt.externalModifications,
    ...(receipt.note !== undefined ? { note: receipt.note } : {}),
    ...(receipt.cost ? { cost: receipt.cost } : {}),
    ...(receipt.receivedAt ? { receivedAt: receipt.receivedAt } : {}),
  }, base);
  if (updated === manifest) return project;
  return { ...base, offlineDeliveries: base.offlineDeliveries?.map(entry => entry === manifest ? updated : entry) };
}
