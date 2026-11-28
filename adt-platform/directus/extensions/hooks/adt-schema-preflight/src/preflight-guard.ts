import { runPreflight, type PreflightIssue } from "@adt/core";
import { validateCard, validateRecipe, validateStage, type AdtCardEnvelope } from "@adt/schema";

export interface LicenseRegistryRecord {
  id: string;
  source_name: string;
  spdx: string;
  commercial_allowed: boolean;
  verified_by?: string | null;
  verified_at?: string | null;
}

export interface QcTaskRecord {
  id: string;
  asset_id: string;
  status: "pending" | "pass" | "rejected";
  auto_check_json?: {
    aigc_metadata_ok?: boolean;
    [k: string]: unknown;
  };
}

export interface AssetWritePayload {
  id?: string;
  qc_status?: "pending" | "pass" | "rejected";
  license_registry_id?: string | null;
  envelope_json?: unknown;
}

export class PreflightForbiddenError extends Error {
  readonly status = 422;
  readonly code: string;
  readonly issues: PreflightIssue[];

  constructor(code: string, message: string, issues: PreflightIssue[] = []) {
    super(message);
    this.name = "PreflightForbiddenError";
    this.code = code;
    this.issues = issues;
  }
}

const MINOR_AGE_BANDS = new Set(["infant", "child", "teen"]);

/**
 * Validates asset ingestion / update at the Directus persistence boundary (RSK-MIN-01 & RSK-AIGC-01).
 */
export function validateAssetWrite(
  payload: AssetWritePayload,
  deps: {
    licenseRegistry?: LicenseRegistryRecord | null;
    latestQcTask?: QcTaskRecord | null;
  },
): AdtCardEnvelope | undefined {
  let envelope: AdtCardEnvelope | undefined;

  if (payload.envelope_json !== undefined) {
    const schemaCheck = validateCard(payload.envelope_json);
    if (!schemaCheck.ok || !schemaCheck.data) {
      const detail = schemaCheck.errors.map((e) => `${e.path}: ${e.message}`).join("; ");
      throw new PreflightForbiddenError("PF_ERR_SCHEMA_INVALID", `Invalid asset envelope_json: ${detail}`);
    }
    envelope = schemaCheck.data;

    if (MINOR_AGE_BANDS.has(envelope.subject.age_band)) {
      if (
        !envelope.rating.minor_safe ||
        envelope.rating.content_rating !== "general" ||
        envelope.rating.violence !== "none" ||
        (envelope.subject.age_band !== "teen" && envelope.subject.body_type === "strong")
      ) {
        throw new PreflightForbiddenError(
          "PF_ERR_MINOR_UNSAFE",
          `Minor asset ${envelope.id} violates RSK-MIN-01 rating/body invariants`,
        );
      }
    }
  }

  if (payload.license_registry_id !== undefined || envelope !== undefined) {
    const reg = deps.licenseRegistry;
    if (!reg || !reg.verified_by || !reg.verified_at) {
      throw new PreflightForbiddenError(
        "PF_ERR_LICENSE_UNVERIFIED",
        "Referenced license_registry_id must be verified before asset ingestion",
      );
    }
  }

  if (payload.qc_status === "pass") {
    const qc = deps.latestQcTask;
    if (!qc || qc.status !== "pass") {
      throw new PreflightForbiddenError(
        "PF_ERR_QC_TASK_REQUIRED",
        "Cannot promote asset qc_status to pass without an approved adt_qc_tasks record",
      );
    }
    if (qc.auto_check_json?.aigc_metadata_ok !== true) {
      throw new PreflightForbiddenError(
        "PF_ERR_AIGC_LABEL_UNVERIFIED",
        "Cannot promote asset qc_status to pass before auto_check_json.aigc_metadata_ok === true",
      );
    }
  }

  return envelope;
}

/**
 * Validates recipe or stage writes against Schema + core composition preflight rules.
 */
export function validateCompositionWrite(
  kind: "recipe" | "stage",
  payload: unknown,
  assetsById: Record<string, AdtCardEnvelope>,
): void {
  const schemaCheck = kind === "recipe" ? validateRecipe(payload) : validateStage(payload);
  if (!schemaCheck.ok || !schemaCheck.data) {
    const detail = schemaCheck.errors.map((e) => `${e.path}: ${e.message}`).join("; ");
    throw new PreflightForbiddenError("PF_ERR_SCHEMA_INVALID", `Invalid ${kind} payload: ${detail}`);
  }
  const pf = runPreflight(schemaCheck.data, assetsById);
  if (!pf.ok) {
    throw new PreflightForbiddenError(
      pf.errors[0]?.code ?? "PF_ERR_PREFLIGHT_FAILED",
      pf.errors.map((e) => `[${e.code}] ${e.message}`).join("; "),
      pf.errors,
    );
  }
}
