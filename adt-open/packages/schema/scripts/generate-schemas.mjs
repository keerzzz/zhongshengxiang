#!/usr/bin/env node
/**
 * Single-Source-of-Truth Code Generator from packages/schema/schemas/*.json.
 * Generates THREE synchronized outputs:
 *   1. src/generated/schemas.ts                  (static browser/Node Draft 2020-12 bundles)
 *   2. src/generated/types.ts                    (TypeScript types & interfaces)
 *   3. python/adt_schema/generated_models.py     (Python Pydantic v2 models)
 *
 * Usage:
 *   node scripts/generate-schemas.mjs            # regenerate all 3 files
 *   node scripts/generate-schemas.mjs --check    # exit 1 if ANY generated file differs
 */
import fs from "node:fs";
import path from "node:path";

const PKG_ROOT = path.resolve(import.meta.dirname, "..");
const SCHEMAS_DIR = path.join(PKG_ROOT, "schemas");
const OUT_SCHEMAS = path.join(PKG_ROOT, "src", "generated", "schemas.ts");
const OUT_TYPES = path.join(PKG_ROOT, "src", "generated", "types.ts");
const OUT_PY = path.join(PKG_ROOT, "python", "adt_schema", "generated_models.py");

function collectJsonFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectJsonFiles(full));
    else if (entry.name.endsWith(".json")) out.push(full);
  }
  return out;
}

const rawDocs = collectJsonFiles(SCHEMAS_DIR).map((file) => {
  const rel = path.relative(SCHEMAS_DIR, file).split(path.sep).join("/");
  const schema = JSON.parse(fs.readFileSync(file, "utf8"));
  return { file: rel, schema };
});

const byUri = new Map(rawDocs.map((d) => [d.schema.$id, d.schema]));
const BASE_URI = "https://adt.zhongshengxiang.cn/schemas/0.2";

function resolveRefSchema(ref) {
  const [uri, pointer] = ref.split("#");
  const root = byUri.get(uri);
  if (!root) throw new Error(`Unknown $ref base URI: ${ref}`);
  if (!pointer) return root;
  let cur = root;
  for (const tok of pointer.replace(/^\//, "").split("/")) {
    cur = cur?.[tok];
  }
  if (!cur) throw new Error(`Broken $ref pointer: ${ref}`);
  return cur;
}

const REF_NAME_MAP = new Map([
  [`${BASE_URI}/common/identifier.schema.json#/$defs/cardType`, "CardType"],
  [`${BASE_URI}/common/identifier.schema.json#/$defs/bilingualText`, "BilingualText"],
  [`${BASE_URI}/common/subject.schema.json`, "AdtSubject"],
  [`${BASE_URI}/common/rating.schema.json`, "AdtRating"],
  [`${BASE_URI}/common/license.schema.json`, "AdtLicense"],
  [`${BASE_URI}/common/provenance.schema.json`, "AdtProvenance"],
  [`${BASE_URI}/common/envelope.schema.json`, "AdtCardEnvelope"],
  [`${BASE_URI}/stage.schema.json`, "StagePayload"],
  [`${BASE_URI}/recipe.schema.json`, "AdtRecipe"],
  [`${BASE_URI}/manifest.schema.json`, "AdtManifest"],
  [`${BASE_URI}/pack-and-cert.schema.json#/$defs/pack`, "AdtPack"],
  [`${BASE_URI}/pack-and-cert.schema.json#/$defs/certificate`, "AdtCertificate"],
]);

const SUBMODEL_MAP = new Map([
  [`${BASE_URI}/common/license.schema.json#properties.ai_use`, "AdtAiUse"],
  [`${BASE_URI}/common/provenance.schema.json#properties.generator`, "AdtGeneratorInfo"],
  [`${BASE_URI}/common/provenance.schema.json#properties.gb45438`, "AdtGb45438Label"],
  [`${BASE_URI}/common/envelope.schema.json#properties.files.items`, "AdtFileEntry"],
  [`${BASE_URI}/common/envelope.schema.json#properties.qc`, "AdtQcInfo"],
  [`${BASE_URI}/stage.schema.json#properties.scene`, "StageSceneRef"],
  [`${BASE_URI}/stage.schema.json#properties.actors.items`, "StageActor"],
  [`${BASE_URI}/stage.schema.json#properties.actors.items.properties.transform`, "StageActorTransform"],
  [`${BASE_URI}/stage.schema.json#properties.actors.items.properties.motion.anyOf.0`, "StageActorMotionRef"],
  [`${BASE_URI}/stage.schema.json#properties.props.items`, "StagePropEntry"],
  [`${BASE_URI}/stage.schema.json#properties.camera`, "StageCamera"],
  [`${BASE_URI}/stage.schema.json#properties.camera.properties.gate`, "StageCameraGate"],
  [`${BASE_URI}/stage.schema.json#properties.camera.properties.keyframes.items`, "StageKeyframe"],
  [`${BASE_URI}/stage.schema.json#properties.camera.properties.override`, "StageCameraOverride"],
  [`${BASE_URI}/stage.schema.json#properties.safe_area`, "StageSafeArea"],
  [`${BASE_URI}/recipe.schema.json#properties.slots`, "AdtRecipeSlots"],
  [`${BASE_URI}/recipe.schema.json#properties.slots.properties.pose.anyOf.0`, "AdtRecipePoseRef"],
  [`${BASE_URI}/recipe.schema.json#properties.slots.properties.scene.anyOf.0`, "AdtRecipeSceneRef"],
  [`${BASE_URI}/recipe.schema.json#properties.target`, "AdtRecipeTarget"],
  [`${BASE_URI}/manifest.schema.json#properties.ingredients.items`, "AdtManifestIngredient"],
  [`${BASE_URI}/manifest.schema.json#properties.files.items`, "AdtManifestFile"],
  [`${BASE_URI}/pack-and-cert.schema.json#/$defs/pack#properties.license_tiers_cny`, "AdtPackLicenseTiersCny"],
]);

function cap(s) {
  return s.replace(/(^|[-_])([a-z])/g, (_, __, ch) => ch.toUpperCase());
}

// Register card-specific inner payload models automatically (e.g. CharacterCardDetails)
const CARD_FILES = [
  "character", "body", "outfit", "pose", "motion", "scene", "prop",
  "expression", "voice", "style", "shot", "camera", "transition", "stage",
];

function schemaCardPath(cardType) {
  return cardType === "stage" ? "cards/stage-card.schema.json" : `cards/${cardType}.schema.json`;
}

// Build ordered object definitions to emit in TS + Pydantic
const tsDecls = [];
const pyClasses = [];

function tsLiteral(v) {
  return JSON.stringify(v);
}

function pyLiteral(v) {
  if (v === null) return "None";
  if (typeof v === "boolean") return v ? "True" : "False";
  return JSON.stringify(v);
}

function joinScope(scopeKey, suffix) {
  return scopeKey.endsWith("#") ? `${scopeKey}${suffix}` : `${scopeKey}.${suffix}`;
}

function getInlineModelName(scopeKey) {
  return SUBMODEL_MAP.get(scopeKey);
}

function schemaNodeToTs(node, scopeKey) {
  if (!node || typeof node !== "object") return "unknown";
  if (node.$ref) {
    if (REF_NAME_MAP.has(node.$ref)) return REF_NAME_MAP.get(node.$ref);
    return schemaNodeToTs(resolveRefSchema(node.$ref), node.$ref);
  }
  const namedInline = getInlineModelName(scopeKey);
  if (namedInline) {
    const types = Array.isArray(node.type) ? node.type : null;
    if (types && types.includes("null")) return `${namedInline} | null`;
    return namedInline;
  }
  if (node.const !== undefined) return tsLiteral(node.const);
  if (Array.isArray(node.enum)) {
    return node.enum.map(tsLiteral).join(" | ");
  }
  if (Array.isArray(node.anyOf)) {
    return node.anyOf.map((sub, i) => schemaNodeToTs(sub, `${scopeKey}.anyOf.${i}`)).join(" | ");
  }
  const types = Array.isArray(node.type) ? node.type : node.type ? [node.type] : [];
  if (types.length > 1) {
    return types
      .map((t) => {
        if (t === "null") return "null";
        if (t === "object" && node.properties) return inlineObjectToTs(node, scopeKey);
        return schemaNodeToTs({ ...node, type: t }, scopeKey);
      })
      .join(" | ");
  }
  const t = types[0];
  if (t === "string") return "string";
  if (t === "number" || t === "integer") return "number";
  if (t === "boolean") return "boolean";
  if (t === "null") return "null";
  if (t === "array") {
    const itemType = schemaNodeToTs(node.items ?? {}, `${scopeKey}.items`);
    if (typeof node.minItems === "number" && node.minItems === node.maxItems && node.minItems > 0) {
      return `[${Array(node.minItems).fill(itemType).join(", ")}]`;
    }
    return `Array<${itemType}>`;
  }
  if (t === "object" || node.properties) {
    if (!node.properties) return "Record<string, unknown>";
    return inlineObjectToTs(node, scopeKey);
  }
  return "unknown";
}

function inlineObjectToTs(node, scopeKey) {
  const req = new Set(node.required ?? []);
  const props = Object.entries(node.properties ?? {}).map(([k, v]) => {
    const opt = req.has(k) ? "" : "?";
    return `${k}${opt}: ${schemaNodeToTs(v, joinScope(scopeKey, `properties.${k}`))}`;
  });
  return `{ ${props.join("; ")} }`;
}

function schemaNodeToPy(node, scopeKey, isRequired) {
  if (!node || typeof node !== "object") return "Any";
  if (node.$ref) {
    if (REF_NAME_MAP.has(node.$ref)) return REF_NAME_MAP.get(node.$ref);
    return schemaNodeToPy(resolveRefSchema(node.$ref), node.$ref, isRequired);
  }
  const namedInline = getInlineModelName(scopeKey);
  if (namedInline) {
    const types = Array.isArray(node.type) ? node.type : null;
    if (types && types.includes("null")) return `${namedInline} | None`;
    return namedInline;
  }
  if (node.const !== undefined) {
    return node.const === null ? "None" : `Literal[${pyLiteral(node.const)}]`;
  }
  if (Array.isArray(node.enum)) {
    const nonNull = node.enum.filter((v) => v !== null);
    const hasNull = nonNull.length !== node.enum.length;
    const base = nonNull.length > 0 ? `Literal[${nonNull.map(pyLiteral).join(", ")}]` : "None";
    return hasNull && nonNull.length > 0 ? `${base} | None` : base;
  }
  if (Array.isArray(node.anyOf)) {
    const parts = node.anyOf.map((sub, i) => schemaNodeToPy(sub, `${scopeKey}.anyOf.${i}`, true));
    return parts.join(" | ");
  }
  const types = Array.isArray(node.type) ? node.type : node.type ? [node.type] : [];
  if (types.length > 1) {
    const parts = types.map((t) => {
      if (t === "null") return "None";
      return schemaNodeToPy({ ...node, type: t }, scopeKey, true);
    });
    return [...new Set(parts)].join(" | ");
  }
  const t = types[0];
  if (t === "string") return "str";
  if (t === "integer") return "int";
  if (t === "number") return "float";
  if (t === "boolean") return "bool";
  if (t === "null") return "None";
  if (t === "array") {
    const itemType = schemaNodeToPy(node.items ?? {}, `${scopeKey}.items`, true);
    if (typeof node.minItems === "number" && node.minItems === node.maxItems && node.minItems > 0) {
      return `tuple[${Array(node.minItems).fill(itemType).join(", ")}]`;
    }
    return `list[${itemType}]`;
  }
  if (t === "object" || node.properties) {
    if (!node.properties) return "dict[str, Any]";
    // Inline nested objects with fixed properties emit an auto-named submodel
    const autoName = scopeKey
      .replace(`${BASE_URI}/`, "")
      .replace(".schema.json", "")
      .split(/[^a-zA-Z0-9]+/)
      .filter(Boolean)
      .filter((p) => !["properties", "$defs", "cards", "common"].includes(p))
      .map(cap)
      .join("");
    emitObjectModel(autoName, node, scopeKey, { emitTs: false, emitPy: true });
    return autoName;
  }
  return "Any";
}

function collectObjectFields(schemaObj) {
  let req = new Set(schemaObj.required ?? []);
  const props = new Map();
  let extraForbid = schemaObj.additionalProperties === false;

  if (Array.isArray(schemaObj.allOf)) {
    for (const part of schemaObj.allOf) {
      if (part.$ref) {
        const refObj = resolveRefSchema(part.$ref);
        const sub = collectObjectFields(refObj);
        for (const r of sub.req) req.add(r);
        for (const [k, v] of sub.props) props.set(k, v);
      }
    }
  }
  for (const [k, v] of Object.entries(schemaObj.properties ?? {})) {
    props.set(k, v);
  }
  return { req, props, extraForbid };
}

const emittedPyNames = new Set();

function emitObjectModel(name, schemaObj, scopeKey, { emitTs = true, emitPy = true, indexSig = false, baseTs = null } = {}) {
  const { req, props, extraForbid } = collectObjectFields(schemaObj);

  if (emitTs) {
    const lines = [];
    const extClause = baseTs ? ` extends ${baseTs}` : "";
    lines.push(`export interface ${name}${extClause} {`);
    const baseProps = baseTs ? new Set(collectObjectFields(byUri.get(`${BASE_URI}/common/envelope.schema.json`)).props.keys()) : new Set();
    for (const [k, propNode] of props.entries()) {
      if (baseTs && baseProps.has(k) && k !== "type") continue;
      const opt = req.has(k) ? "" : "?";
      const propScope = k in (schemaObj.properties ?? {}) ? joinScope(scopeKey, `properties.${k}`) : `${BASE_URI}/common/envelope.schema.json#properties.${k}`;
      lines.push(`  ${k}${opt}: ${schemaNodeToTs(propNode, propScope)};`);
    }
    if (indexSig && !baseTs) {
      lines.push(`  [key: string]: unknown;`);
    }
    lines.push(`}`);
    tsDecls.push(lines.join("\n"));
  }

  if (emitPy && !emittedPyNames.has(name)) {
    emittedPyNames.add(name);
    const lines = [`class ${name}(BaseModel):`];
    lines.push(`    model_config = ConfigDict(extra="${extraForbid ? "forbid" : "allow"}")`);
    if (props.size === 0) {
      lines.push("    pass");
    } else {
      for (const [k, propNode] of props.entries()) {
        const propScope = k in (schemaObj.properties ?? {}) ? joinScope(scopeKey, `properties.${k}`) : `${BASE_URI}/common/envelope.schema.json#properties.${k}`;
        const pyType = schemaNodeToPy(propNode, propScope, req.has(k));
        if (req.has(k)) {
          lines.push(`    ${k}: ${pyType}`);
        } else {
          const nullableType = pyType.includes("None") ? pyType : `${pyType} | None`;
          lines.push(`    ${k}: ${nullableType} = None`);
        }
      }
    }
    pyClasses.push(lines.join("\n"));
  }
}

function emitSubmodelsFromObject(schemaObj, scopeKey) {
  for (const [k, v] of Object.entries(schemaObj.properties ?? {})) {
    const subScope = joinScope(scopeKey, `properties.${k}`);
    const target = v.type === "array" ? v.items : v;
    const targetScope = v.type === "array" ? `${subScope}.items` : subScope;
    const inlineName = getInlineModelName(targetScope);
    if (inlineName) {
      emitSubmodelsFromObject(target, targetScope);
      emitObjectModel(inlineName, target, targetScope);
    } else if (target && Array.isArray(target.anyOf)) {
      target.anyOf.forEach((branch, idx) => {
        const bScope = `${targetScope}.anyOf.${idx}`;
        const bName = getInlineModelName(bScope);
        if (bName) {
          emitSubmodelsFromObject(branch, bScope);
          emitObjectModel(bName, branch, bScope);
        }
      });
    } else if (target?.properties) {
      emitSubmodelsFromObject(target, targetScope);
    }
  }
}

// 1. Named scalar enums preserved across TS & @adt/core
const identSchema = byUri.get(`${BASE_URI}/common/identifier.schema.json`);
const subjSchema = byUri.get(`${BASE_URI}/common/subject.schema.json`);
const ratingSchema = byUri.get(`${BASE_URI}/common/rating.schema.json`);
const licenseSchema = byUri.get(`${BASE_URI}/common/license.schema.json`);
const envSchema = byUri.get(`${BASE_URI}/common/envelope.schema.json`);
const stageSchema = byUri.get(`${BASE_URI}/stage.schema.json`);
const recipeSchema = byUri.get(`${BASE_URI}/recipe.schema.json`);
const manifestSchema = byUri.get(`${BASE_URI}/manifest.schema.json`);
const packCertSchema = byUri.get(`${BASE_URI}/pack-and-cert.schema.json`);
const mcpSchema = byUri.get(`${BASE_URI}/agent-mcp.schema.json`);

const enumAliases = [
  ["CardType", identSchema.$defs.cardType],
  ["Species", subjSchema.properties.species],
  ["AgeBand", subjSchema.properties.age_band],
  ["Gender", subjSchema.properties.gender],
  ["BodyType", subjSchema.properties.body_type],
  ["SkeletonFamily", subjSchema.properties.skeleton_family],
  ["Tier", envSchema.properties.tier],
  ["ContentRating", ratingSchema.properties.content_rating],
  ["ViolenceLevel", ratingSchema.properties.violence],
  ["CommercialLevel", licenseSchema.properties.commercial],
];

const pyAliases = [];
for (const [alias, node] of enumAliases) {
  tsDecls.push(`export type ${alias} = ${node.enum.map(tsLiteral).join(" | ")};`);
  pyAliases.push(`${alias} = Literal[${node.enum.map(pyLiteral).join(", ")}]`);
}

// 2. Core common models (strict single source of truth from JSON schemas)
emitObjectModel("BilingualText", identSchema.$defs.bilingualText, `${BASE_URI}/common/identifier.schema.json#/$defs/bilingualText`);
emitObjectModel("AdtSubject", subjSchema, `${BASE_URI}/common/subject.schema.json#`);
emitObjectModel("AdtRating", ratingSchema, `${BASE_URI}/common/rating.schema.json#`);
emitSubmodelsFromObject(licenseSchema, `${BASE_URI}/common/license.schema.json#`);
emitObjectModel("AdtLicense", licenseSchema, `${BASE_URI}/common/license.schema.json#`);
emitSubmodelsFromObject(provenanceSchema(), `${BASE_URI}/common/provenance.schema.json#`);
emitObjectModel("AdtProvenance", provenanceSchema(), `${BASE_URI}/common/provenance.schema.json#`);
emitSubmodelsFromObject(envSchema, `${BASE_URI}/common/envelope.schema.json#`);
emitObjectModel("AdtCardEnvelope", envSchema, `${BASE_URI}/common/envelope.schema.json#`, { indexSig: true });

function provenanceSchema() {
  return byUri.get(`${BASE_URI}/common/provenance.schema.json`);
}

// 3. Root protocol payloads (Stage, Recipe, Manifest, Pack, Certificate)
emitSubmodelsFromObject(stageSchema, `${BASE_URI}/stage.schema.json#`);
emitObjectModel("StagePayload", stageSchema, `${BASE_URI}/stage.schema.json#`);

emitSubmodelsFromObject(recipeSchema, `${BASE_URI}/recipe.schema.json#`);
emitObjectModel("AdtRecipe", recipeSchema, `${BASE_URI}/recipe.schema.json#`);

emitSubmodelsFromObject(manifestSchema, `${BASE_URI}/manifest.schema.json#`);
emitObjectModel("AdtManifest", manifestSchema, `${BASE_URI}/manifest.schema.json#`);

emitSubmodelsFromObject(packCertSchema.$defs.pack, `${BASE_URI}/pack-and-cert.schema.json#/$defs/pack#`);
emitObjectModel("AdtPack", packCertSchema.$defs.pack, `${BASE_URI}/pack-and-cert.schema.json#/$defs/pack#`);
emitObjectModel("AdtCertificate", packCertSchema.$defs.certificate, `${BASE_URI}/pack-and-cert.schema.json#/$defs/certificate#`);

// 4. MCP Tool Input schemas
for (const [defName, defNode] of Object.entries(mcpSchema.$defs)) {
  emitObjectModel(cap(defName), defNode, `${BASE_URI}/agent-mcp.schema.json#/$defs/${defName}#`);
}

// 5. All 14 Card-specific Envelope + Payload models
const cardPyMap = [];
for (const ctype of CARD_FILES) {
  const cSchema = byUri.get(`${BASE_URI}/${schemaCardPath(ctype)}`);
  const cardCls = `${cap(ctype)}Card`;
  const payloadProp = cSchema.properties?.[ctype];
  const cardScope = `${BASE_URI}/${schemaCardPath(ctype)}#`;
  if (payloadProp && !payloadProp.$ref && payloadProp.properties) {
    const payloadCls = `${cap(ctype)}PayloadData`;
    SUBMODEL_MAP.set(`${cardScope}properties.${ctype}`, payloadCls);
    emitObjectModel(payloadCls, payloadProp, `${cardScope}properties.${ctype}`);
  }
  emitObjectModel(cardCls, cSchema, cardScope, { baseTs: "AdtCardEnvelope" });
  cardPyMap.push(`    "${ctype}": ${cardCls},`);
}

// Format outputs cleanly
const schemasContent = [
  "/* AUTO-GENERATED FROM packages/schema/schemas/*.json — DO NOT EDIT MANUALLY */",
  "/* Run `pnpm --filter @adt/schema codegen` to regenerate. */",
  "",
  `export const SCHEMA_DOCUMENTS = ${JSON.stringify(rawDocs, null, 2)} as const;`,
  "",
].join("\n");

const typesContent = [
  "/* AUTO-GENERATED FROM packages/schema/schemas/*.json — DO NOT EDIT MANUALLY */",
  "/* Run `pnpm --filter @adt/schema codegen` to regenerate. */",
  "",
  ...tsDecls,
  "",
].join("\n\n");

const pyContent = [
  '"""AUTO-GENERATED FROM packages/schema/schemas/*.json — DO NOT EDIT MANUALLY."""',
  "from __future__ import annotations",
  "",
  "from typing import Any, Literal",
  "",
  "from pydantic import BaseModel, ConfigDict",
  "",
  ...pyAliases,
  "",
  ...pyClasses,
  "",
  "CARD_MODEL_BY_TYPE: dict[str, type[BaseModel]] = {",
  ...cardPyMap,
  "}",
  "",
  "MCP_MODEL_BY_TOOL: dict[str, type[BaseModel]] = {",
  '    "searchAssetsInput": SearchAssetsInput,',
  '    "getAssetInput": GetAssetInput,',
  '    "preflightCheckInput": PreflightCheckInput,',
  '    "compileStageInput": CompileStageInput,',
  '    "exportBundleInput": ExportBundleInput,',
  "}",
  "",
  "for _obj in list(globals().values()):",
  "    if isinstance(_obj, type) and issubclass(_obj, BaseModel) and _obj is not BaseModel:",
  "        _obj.model_rebuild()",
  "",
].join("\n\n");

const checkOnly = process.argv.includes("--check");
const targets = [
  [OUT_SCHEMAS, schemasContent],
  [OUT_TYPES, typesContent],
  [OUT_PY, pyContent],
];

if (checkOnly) {
  const stale = [];
  for (const [filePath, expected] of targets) {
    const current = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
    if (current !== expected) {
      stale.push(path.relative(PKG_ROOT, filePath));
    }
  }
  if (stale.length > 0) {
    console.error(`[schema:codegen] FAILED: Out-of-sync generated file(s): ${stale.join(", ")}`);
    process.exit(1);
  }
  console.log(`[schema:codegen] PASSED: ${rawDocs.length} schemas + TS types + Pydantic v2 models in sync (0 diff).`);
  process.exit(0);
}

for (const [filePath, expected] of targets) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, expected, "utf8");
}
console.log(
  `[schema:codegen] Generated ${rawDocs.length} schemas, TS types (${tsDecls.length} decls), Pydantic models (${pyClasses.length} classes).`,
);
