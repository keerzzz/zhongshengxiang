import { z } from "zod";
import { MediaTimebaseSchema } from "./timebase.js";

/** Unified task lifecycle statuses (C1/T16). */
export const TaskStatusSchema = z.enum([
  "submit_unknown",
  "queued",
  "accepted",
  "running",
  "cancel_pending",
  "canceled",
  "result_ready",
  "download_failed",
  "archived",
  "failed",
  "expired",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

/** Hard concurrency ceiling shared by desktop queue, mock service and web panel. */
export const MAX_TASK_CONCURRENCY = 2;

export const TaskBudgetLimitSchema = z.object({
  known: z.boolean().default(true),
  maxAmount: z.number().nonnegative().optional(),
  currency: z.string().trim().min(1).optional(),
  note: z.string().optional(),
});
export type TaskBudgetLimit = z.infer<typeof TaskBudgetLimitSchema>;

/** Authorization scope bound to one immutable dispatch. Paid dispatch stays disabled. */
export const TaskAuthorizationScopeSchema = z.object({
  projectId: z.string().trim().min(1),
  shotId: z.string().trim().min(1).optional(),
  allowPaid: z.boolean().default(false),
  allowNetwork: z.boolean().default(false),
  operator: z.enum(["user", "system", "import"]).default("user"),
  note: z.string().optional(),
});
export type TaskAuthorizationScope = z.infer<typeof TaskAuthorizationScopeSchema>;

/** Immutable request bound to a dispatch; never mutated after creation. */
export const TaskDispatchBindingSchema = z.object({
  idempotencyKey: z.string().trim().min(1),
  projectId: z.string().trim().min(1),
  shotId: z.string().trim().min(1),
  generationRecordId: z.string().trim().min(1).optional(),
  batchId: z.string().trim().min(1).optional(),
  requestFingerprint: z.string().trim().min(1),
  prompt: z.string(),
  negative: z.string().optional(),
  params: z.record(z.string(), z.unknown()).default({}),
  targetModel: z.string().trim().min(1),
  routedModel: z.string().trim().min(1).optional(),
  modelVersion: z.string().trim().min(1).optional(),
  inputMode: z.string().trim().min(1).optional(),
  language: z.enum(["zh", "en", "bilingual"]).optional(),
  durationSec: z.number().positive().optional(),
  budgetLimit: TaskBudgetLimitSchema.default({ known: true }),
  authorizationScope: TaskAuthorizationScopeSchema,
});
export type TaskDispatchBinding = z.infer<typeof TaskDispatchBindingSchema>;

export const TaskAttemptKindSchema = z.enum([
  "submit",
  "query",
  "cancel",
  "download",
  "archive",
  "resume",
]);
export type TaskAttemptKind = z.infer<typeof TaskAttemptKindSchema>;

export const TaskAttemptSchema = z.object({
  at: z.string().trim().min(1),
  kind: TaskAttemptKindSchema,
  outcome: z.enum(["ok", "unknown", "not_found", "timeout", "network_error", "error", "pending"]),
  remoteTaskId: z.string().trim().min(1).optional(),
  note: z.string().optional(),
});
export type TaskAttempt = z.infer<typeof TaskAttemptSchema>;

export const TaskProbeMetadataSchema = z.object({
  available: z.boolean().optional(),
  durationSec: z.number().nonnegative().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  fps: z.number().positive().optional(),
  hasAudio: z.boolean().optional(),
  audioChannels: z.number().int().nonnegative().optional(),
  videoCodec: z.string().trim().min(1).optional(),
  audioCodec: z.string().trim().min(1).optional(),
  container: z.string().trim().min(1).optional(),
  timebase: MediaTimebaseSchema.optional(),
  checkedAt: z.string().trim().min(1).optional(),
  error: z.string().optional(),
});
export type TaskProbeMetadata = z.infer<typeof TaskProbeMetadataSchema>;

export const TaskBillingSchema = z.object({
  /** Number of submissions actually accepted by the remote/mock service. */
  acceptedSubmissions: z.number().int().nonnegative().default(0),
  /** Number of billable charges recorded; restart resume must not increment this. */
  chargedCount: z.number().int().nonnegative().default(0),
  estimatedCost: z
    .object({ known: z.boolean(), amount: z.number().nonnegative().optional(), currency: z.string().trim().min(1).optional() })
    .optional(),
  paidCost: z
    .object({ known: z.boolean(), amount: z.number().nonnegative().optional(), currency: z.string().trim().min(1).optional() })
    .optional(),
});
export type TaskBilling = z.infer<typeof TaskBillingSchema>;

export const TaskResultSchema = z.object({
  mediaUri: z.string().optional(),
  mediaKind: z.enum(["image", "video", "audio", "other"]).optional(),
  outputPath: z.string().optional(),
  sha256: z.string().trim().min(1).optional(),
  durationSec: z.number().nonnegative().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  fps: z.number().positive().optional(),
  hasAudio: z.boolean().optional(),
  source: z.enum(["mock_service", "desktop_ffmpeg", "external_manual", "imported"]).optional(),
  probe: TaskProbeMetadataSchema.optional(),
});
export type TaskResult = z.infer<typeof TaskResultSchema>;

export const TaskRecordSchema = z.object({
  id: z.string().trim().min(1),
  projectId: z.string().trim().min(1),
  shotId: z.string().trim().min(1),
  status: TaskStatusSchema,
  binding: TaskDispatchBindingSchema,
  provider: z.string().trim().min(1).default("mock-local"),
  remoteTaskId: z.string().trim().min(1).optional(),
  remoteProgress: z.number().min(0).max(100).default(0),
  attempts: z.array(TaskAttemptSchema).default([]),
  result: TaskResultSchema.optional(),
  billing: TaskBillingSchema.default({ acceptedSubmissions: 0, chargedCount: 0 }),
  cancelRequestedAt: z.string().trim().min(1).optional(),
  cancelConfirmedAt: z.string().trim().min(1).optional(),
  failureCode: z.string().trim().min(1).optional(),
  failureMessage: z.string().optional(),
  expiresAt: z.string().trim().min(1).optional(),
  createdAt: z.string().trim().min(1),
  updatedAt: z.string().trim().min(1),
});
export type TaskRecord = z.infer<typeof TaskRecordSchema>;

/** Allowed state machine transitions; unknown transitions are rejected by `applyTaskTransition`. */
export const TASK_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  // result_ready: a query resolving submit_unknown may find the remote job already completed.
  submit_unknown: ["queued", "accepted", "running", "result_ready", "cancel_pending", "canceled", "failed", "expired"],
  queued: ["accepted", "running", "result_ready", "cancel_pending", "canceled", "failed", "expired"],
  accepted: ["running", "result_ready", "cancel_pending", "canceled", "failed", "expired"],
  running: ["result_ready", "cancel_pending", "canceled", "failed", "expired"],
  cancel_pending: ["canceled", "result_ready", "failed"],
  canceled: [],
  result_ready: ["archived", "download_failed", "expired"],
  download_failed: ["archived", "failed", "expired"],
  archived: [],
  failed: [],
  expired: [],
};

/** True when the task may still be queried/resumed after restart without re-submitting. */
export function taskCanResumeWithoutResubmit(status: TaskStatus): boolean {
  return (
    status === "submit_unknown" ||
    status === "queued" ||
    status === "accepted" ||
    status === "running" ||
    status === "cancel_pending" ||
    status === "result_ready" ||
    status === "download_failed"
  );
}

/** True when cancel may legally transition this task to cancel_pending. */
export function taskCanRequestCancel(status: TaskStatus): boolean {
  return TASK_TRANSITIONS[status].includes("cancel_pending");
}

export function taskIsTerminal(status: TaskStatus): boolean {
  return status === "canceled" || status === "archived" || status === "failed" || status === "expired";
}

/** Validates and applies one state transition while preserving binding immutability. */
export function applyTaskTransition(
  task: TaskRecord,
  next: TaskStatus,
): { readonly ok: true; readonly task: TaskRecord } | { readonly ok: false; readonly error: string } {
  if (task.status === next) {
    return { ok: true, task };
  }
  if (!TASK_TRANSITIONS[task.status].includes(next)) {
    return {
      ok: false,
      error: `Illegal task transition: ${task.status} -> ${next}`,
    };
  }
  return { ok: true, task: { ...task, status: next } };
}

export interface SubmitDispatchGuardResult {
  readonly allowed: boolean;
  readonly reason?: string | undefined;
}

/** Fail-closed guard for any dispatch: blocked prompts, paid requests and scope mismatch are refused. */
export function validateDispatchBinding(binding: TaskDispatchBinding): SubmitDispatchGuardResult {
  if (binding.prompt.trim().length === 0) {
    return { allowed: false, reason: "Compiled prompt is empty." };
  }
  if (binding.authorizationScope.allowPaid || binding.authorizationScope.allowNetwork) {
    return { allowed: false, reason: "Paid/network dispatch is disabled in this phase." };
  }
  if (binding.authorizationScope.projectId !== binding.projectId) {
    return { allowed: false, reason: "Authorization scope does not match dispatch project." };
  }
  if (binding.authorizationScope.shotId !== undefined && binding.authorizationScope.shotId !== binding.shotId) {
    return { allowed: false, reason: "Authorization scope does not match dispatch shot." };
  }
  if (binding.budgetLimit.known && binding.budgetLimit.maxAmount !== undefined && binding.budgetLimit.maxAmount <= 0) {
    return { allowed: false, reason: "Budget limit must be positive for paid dispatch." };
  }
  if (!binding.idempotencyKey.trim() || !binding.requestFingerprint.trim()) {
    return { allowed: false, reason: "Dispatch requires idempotency key and request fingerprint." };
  }
  return { allowed: true };
}

/** Values reported by the external tool, separate from the frozen request. */
export const ExternalModificationsSchema = z.object({
  prompt: z.string().optional(),
  negative: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  note: z.string().optional(),
});

/** A manual receipt records an external result. Unknown cost never means zero cost. */
export const OfflineBackfillReceiptSchema = z.object({
  receiptId: z.string().trim().min(1).optional(),
  receivedAt: z.string().trim().min(1).optional(),
  deliveryId: z.string().trim().min(1).optional(),
  itemId: z.string().trim().min(1).optional(),
  clipId: z.string().trim().min(1).optional(),
  requestFingerprint: z.string().trim().min(1).optional(),
  recordId: z.string().trim().min(1).optional(),
  batchId: z.string().trim().min(1).optional(),
  mediaUri: z.string().optional(),
  note: z.string().optional(),
  externalModifications: ExternalModificationsSchema.optional(),
  cost: z.object({
    known: z.boolean(),
    amount: z.number().nonnegative().optional(),
    currency: z.string().trim().min(1).optional(),
  }).superRefine((cost, ctx) => {
    if (cost.known && (cost.amount === undefined || !cost.currency)) {
      ctx.addIssue({ code: "custom", message: "Known cost requires amount and currency." });
    }
  }).optional(),
});

/** Receipt files can be retained for review without creating a delivery or a generation batch. */
export const ExternalReceiptSchema = OfflineBackfillReceiptSchema.omit({ batchId: true }).extend({
  receiptId: z.string().trim().min(1),
  mediaUri: z.string().trim().min(1),
  projectId: z.string().trim().min(1).optional(),
  projectRevision: z.string().trim().min(1).optional(),
  shotId: z.string().trim().min(1).optional(),
  shotRevision: z.string().trim().min(1).optional(),
  targetModel: z.string().trim().min(1).optional(),
  modelVersion: z.string().trim().min(1).optional(),
  refineAdoptionId: z.string().trim().min(1).optional(),
  workflowImportId: z.string().trim().min(1).optional(),
});
export type ExternalReceipt = z.infer<typeof ExternalReceiptSchema>;

/** Optional additions preserve legacy single-shot delivery manifests. */
export const OfflineDeliveryItemSchema = z.object({
  itemId: z.string().trim().min(1).optional(),
  clipId: z.string().trim().min(1).optional(),
  shotRevision: z.string().trim().min(1).optional(),
  requestFingerprint: z.string().trim().min(1).optional(),
  refineAdoptionId: z.string().trim().min(1).optional(),
  shotId: z.string().trim().min(1),
  shotName: z.string().optional(),
  prompt: z.string(),
  negative: z.string().optional(),
  params: z.record(z.string(), z.unknown()).default({}),
  targetModel: z.string().trim().min(1),
  modelVersion: z.string().trim().min(1).optional(),
  inputMode: z.string().trim().min(1).optional(),
  language: z.enum(["zh", "en", "bilingual"]).optional(),
  aspectRatio: z.string().optional(),
  durationSec: z.number().positive().optional(),
  generationDurationSec: z.number().positive().optional(),
  startSec: z.number().nonnegative().optional(),
  endSec: z.number().nonnegative().optional(),
  /** Original explicit edit fields and resolved timing, independent of generated duration. */
  timelineClip: z.record(z.string(), z.unknown()).optional(),
  mediaTiming: z.record(z.string(), z.unknown()).optional(),
  lexiconRef: z.record(z.string(), z.unknown()).optional(),
  finalized: z.boolean().optional(),
  references: z.array(z.object({
    id: z.string().optional(),
    role: z.string(),
    uri: z.string(),
    source: z.string().optional(),
    version: z.string().optional(),
    sha256: z.string().optional(),
    licenseStatus: z.enum(["unknown", "verified", "unverified", "restricted"]).optional(),
    purpose: z.string().optional(),
    keep: z.string().optional(),
    drop: z.string().optional(),
    label: z.string().optional(),
  })).optional(),
  referenceUris: z.array(z.string()).default([]),
  requiredMedia: z.array(z.string()).default([]),
  externalBackfillEntry: OfflineBackfillReceiptSchema.optional(),
  externalBackfillEntries: z.array(OfflineBackfillReceiptSchema).optional(),
  activeBackfillReceiptId: z.string().trim().min(1).optional(),
});
export type OfflineDeliveryItem = z.infer<typeof OfflineDeliveryItemSchema>;

export const OfflineDeliveryManifestSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  deliveryId: z.string().trim().min(1).optional(),
  projectRevision: z.string().trim().min(1).optional(),
  executionPolicy: z.literal("manual_only").optional(),
  /** A diagnostic has no production items and cannot be dispatched or downloaded as a request. */
  productionFailure: z.string().optional(),
  projectId: z.string().trim().min(1),
  projectName: z.string().optional(),
  generatedAt: z.string().trim().min(1),
  remoteConfigured: z.boolean().default(false),
  items: z.array(OfflineDeliveryItemSchema).default([]),
  downloadEvents: z.array(z.object({ at: z.string().trim().min(1), kind: z.literal("initiated") })).optional(),
  note: z.string().optional(),
});
export type OfflineDeliveryManifest = z.infer<typeof OfflineDeliveryManifestSchema>;
