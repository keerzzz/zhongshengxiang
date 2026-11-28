import Ajv2020Module from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import type { ValidateFunction } from "ajv";
import { SCHEMA_DOCUMENTS } from "./generated/schemas.js";
import type { AdtCardEnvelope, AdtRecipe, CardType, StagePayload } from "./types.js";

export * from "./types.js";

export interface ValidationErrorDetail {
  path: string;
  message: string;
  keyword: string;
}

export interface ValidationResult<T> {
  ok: boolean;
  data?: T;
  errors: ValidationErrorDetail[];
}

export type AgentMcpToolName =
  | "searchAssetsInput"
  | "getAssetInput"
  | "preflightCheckInput"
  | "compileStageInput"
  | "exportBundleInput";

const SCHEMA_BASE_URI = "https://adt.zhongshengxiang.cn/schemas/0.2";

const Ajv2020Ctor = (Ajv2020Module as unknown as { default?: typeof Ajv2020Module }).default ?? Ajv2020Module;
const addFormats = (addFormatsModule as unknown as { default?: typeof addFormatsModule }).default ?? addFormatsModule;

const ajv = new (Ajv2020Ctor as unknown as new (opts: Record<string, unknown>) => {
  addSchema: (schema: object) => void;
  getSchema: (id: string) => ValidateFunction | undefined;
})({ allErrors: true, strict: false });

(addFormats as unknown as (instance: unknown) => void)(ajv);

for (const doc of SCHEMA_DOCUMENTS) {
  ajv.addSchema(doc.schema);
}

const CARD_TYPE_TO_FILE: Record<CardType, string> = {
  character: "cards/character.schema.json",
  body: "cards/body.schema.json",
  outfit: "cards/outfit.schema.json",
  pose: "cards/pose.schema.json",
  motion: "cards/motion.schema.json",
  scene: "cards/scene.schema.json",
  prop: "cards/prop.schema.json",
  expression: "cards/expression.schema.json",
  voice: "cards/voice.schema.json",
  style: "cards/style.schema.json",
  shot: "cards/shot.schema.json",
  camera: "cards/camera.schema.json",
  transition: "cards/transition.schema.json",
  stage: "cards/stage-card.schema.json",
};

function runValidator<T>(schemaUri: string, payload: unknown): ValidationResult<T> {
  const validate = ajv.getSchema(schemaUri);
  if (!validate) {
    return {
      ok: false,
      errors: [{ path: "", message: `Schema not found: ${schemaUri}`, keyword: "internal" }],
    };
  }
  const ok = Boolean(validate(payload));
  if (ok) {
    return { ok: true, data: payload as T, errors: [] };
  }
  const rawErrors = validate.errors ?? [];
  const leafErrors = rawErrors.filter((e) => e.keyword !== "if");
  const effectiveErrors = leafErrors.length > 0 ? leafErrors : rawErrors;
  const errors: ValidationErrorDetail[] = effectiveErrors.map((e) => ({
    path: e.instancePath || "/",
    message: e.message ?? "validation failed",
    keyword: e.keyword,
  }));
  return { ok: false, errors };
}

export function validateCard<T extends AdtCardEnvelope = AdtCardEnvelope>(payload: unknown): ValidationResult<T> {
  if (!payload || typeof payload !== "object") {
    return { ok: false, errors: [{ path: "/", message: "Payload must be an object", keyword: "type" }] };
  }
  const typeVal = (payload as Record<string, unknown>).type;
  if (typeof typeVal !== "string" || !(typeVal in CARD_TYPE_TO_FILE)) {
    return {
      ok: false,
      errors: [{ path: "/type", message: `Invalid or unsupported card type: ${String(typeVal)}`, keyword: "enum" }],
    };
  }
  const rel = CARD_TYPE_TO_FILE[typeVal as CardType];
  return runValidator<T>(`${SCHEMA_BASE_URI}/${rel}`, payload);
}

export function validateStage(payload: unknown): ValidationResult<StagePayload> {
  return runValidator<StagePayload>(`${SCHEMA_BASE_URI}/stage.schema.json`, payload);
}

export function validateRecipe(payload: unknown): ValidationResult<AdtRecipe> {
  return runValidator<AdtRecipe>(`${SCHEMA_BASE_URI}/recipe.schema.json`, payload);
}

export function validateManifest(payload: unknown): ValidationResult<Record<string, unknown>> {
  return runValidator<Record<string, unknown>>(`${SCHEMA_BASE_URI}/manifest.schema.json`, payload);
}

export function validatePack(payload: unknown): ValidationResult<Record<string, unknown>> {
  return runValidator<Record<string, unknown>>(`${SCHEMA_BASE_URI}/pack-and-cert.schema.json#/$defs/pack`, payload);
}

export function validateCertificate(payload: unknown): ValidationResult<Record<string, unknown>> {
  return runValidator<Record<string, unknown>>(
    `${SCHEMA_BASE_URI}/pack-and-cert.schema.json#/$defs/certificate`,
    payload,
  );
}

export function validateAgentMcpInput(
  toolName: AgentMcpToolName,
  payload: unknown,
): ValidationResult<Record<string, unknown>> {
  return runValidator<Record<string, unknown>>(
    `${SCHEMA_BASE_URI}/agent-mcp.schema.json#/$defs/${toolName}`,
    payload,
  );
}

export function validateAny(payload: unknown): ValidationResult<unknown> {
  if (!payload || typeof payload !== "object") {
    return { ok: false, errors: [{ path: "/", message: "Payload must be an object", keyword: "type" }] };
  }
  const obj = payload as Record<string, unknown>;
  const has = (k: string) => Object.hasOwn(obj, k);
  if (has("bundle_format") && has("produce_id")) return validateManifest(obj);
  if (obj.type === "recipe") return validateRecipe(obj);
  if (obj.type === "pack") return validatePack(obj);
  if (has("certificate_id") && has("assets_merkle_root")) return validateCertificate(obj);
  if (!has("type") && has("camera") && has("actors")) return validateStage(obj);
  return validateCard(obj);
}
