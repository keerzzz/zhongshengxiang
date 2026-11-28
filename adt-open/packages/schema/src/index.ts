import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020Module from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import type { ValidateFunction } from "ajv";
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

const SCHEMA_BASE_URI = "https://adt.zhongshengxiang.cn/schemas/0.2";

function resolveSchemasDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../schemas"),
    path.resolve(here, "../../schemas"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  throw new Error("Could not locate @adt/schema schemas directory");
}

function collectJsonFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...collectJsonFiles(full));
    else if (entry.name.endsWith(".json")) files.push(full);
  }
  return files;
}

const Ajv2020Ctor = (Ajv2020Module as unknown as { default?: typeof Ajv2020Module }).default ?? Ajv2020Module;
const addFormats = (addFormatsModule as unknown as { default?: typeof addFormatsModule }).default ?? addFormatsModule;

const ajv = new (Ajv2020Ctor as unknown as new (opts: Record<string, unknown>) => {
  addSchema: (schema: object) => void;
  getSchema: (id: string) => ValidateFunction | undefined;
})({ allErrors: true, strict: false });

(addFormats as unknown as (instance: unknown) => void)(ajv);

const schemasDir = resolveSchemasDir();
for (const file of collectJsonFiles(schemasDir)) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as object;
  ajv.addSchema(raw);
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
  const errors: ValidationErrorDetail[] = (validate.errors ?? []).map((e) => ({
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
  return runValidator<Record<string, unknown>>(`${SCHEMA_BASE_URI}/pack-and-cert.schema.json#/$defs/certificate`, payload);
}
