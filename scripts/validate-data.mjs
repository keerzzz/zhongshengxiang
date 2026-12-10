#!/usr/bin/env node
/**
 * 词库与资产标准全量校验入口：
 * - 默认优先校验 `data/generated/{elements,specs,recipes,models}.json`
 * - 若未传 `--fixtures-only` 且 `data/generated/` 存在部分文件但缺失任一核心 JSON，直接报错退出（禁止静默降级假绿灯）
 * - 当 `--fixtures-only` 或 `data/generated/` 完全不存在/为空目录时，回退校验公开 Golden Fixture
 *   (`packages/lexicon/fixtures/sample-lexicon.json`)
 * - 逐条执行 @zsx/spec Schema 校验、层隔离红线校验、16 模型画像与长度上限校验及 @zsx/lexicon 完整性校验
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const SPEC_DIST_ENTRY = path.join(ROOT_DIR, "packages", "spec", "dist", "index.js");
const LEXICON_DIST_ENTRY = path.join(ROOT_DIR, "packages", "lexicon", "dist", "index.js");

if (!existsSync(SPEC_DIST_ENTRY) || !existsSync(LEXICON_DIST_ENTRY)) {
  console.error(
    "[validate-data] 缺少构建产物。请先运行:\n  pnpm --filter @zsx/spec build && pnpm --filter @zsx/lexicon build",
  );
  process.exit(1);
}

const {
  ElementSchema,
  SpecItemSchema,
  RecipeSchema,
  ModelProfileSchema,
  validateLayerIsolation,
} = await import(pathToFileURL(SPEC_DIST_ENTRY).href);

const { createLexiconRegistry, isMetaAnnotationText, CORE_META_POLLUTION_REGEX } = await import(
  pathToFileURL(LEXICON_DIST_ENTRY).href
);

const args = new Set(process.argv.slice(2));
const fixturesOnly = args.has("--fixtures-only");

const GENERATED_DIR = path.join(ROOT_DIR, "data", "generated");
const GENERATED_FILES = {
  elements: path.join(GENERATED_DIR, "elements.json"),
  specs: path.join(GENERATED_DIR, "specs.json"),
  recipes: path.join(GENERATED_DIR, "recipes.json"),
  models: path.join(GENERATED_DIR, "models.json"),
};

const FIXTURE_PATH = path.join(
  ROOT_DIR,
  "packages",
  "lexicon",
  "fixtures",
  "sample-lexicon.json",
);

const presentCoreFiles = Object.entries(GENERATED_FILES).filter(([, p]) => existsSync(p));
const missingCoreFiles = Object.entries(GENERATED_FILES)
  .filter(([, p]) => !existsSync(p))
  .map(([, p]) => path.basename(p));

const nonHiddenEntriesInGenerated = existsSync(GENERATED_DIR)
  ? readdirSync(GENERATED_DIR).filter((name) => !name.startsWith("."))
  : [];

if (!fixturesOnly && nonHiddenEntriesInGenerated.length > 0 && missingCoreFiles.length > 0) {
  console.error(
    `[validate-data] 检测到不完整的 data/generated/ 目录（禁止半残目录静默回退 sample-lexicon.json），缺失核心文件: ${missingCoreFiles.join(", ")}`,
  );
  process.exit(1);
}

const hasGenerated = presentCoreFiles.length === Object.keys(GENERATED_FILES).length;
const useGenerated = !fixturesOnly && hasGenerated;

let bundle;
let sourceLabel;

if (useGenerated) {
  sourceLabel = "data/generated/";
  bundle = {
    elements: JSON.parse(readFileSync(GENERATED_FILES.elements, "utf8")),
    specs: JSON.parse(readFileSync(GENERATED_FILES.specs, "utf8")),
    recipes: JSON.parse(readFileSync(GENERATED_FILES.recipes, "utf8")),
    models: JSON.parse(readFileSync(GENERATED_FILES.models, "utf8")),
  };
} else {
  if (!existsSync(FIXTURE_PATH)) {
    console.error(`[validate-data] 缺少公开 Golden Fixture: ${path.relative(ROOT_DIR, FIXTURE_PATH)}`);
    process.exit(1);
  }
  sourceLabel = path.relative(ROOT_DIR, FIXTURE_PATH);
  bundle = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
}

const errors = [];

// 1. Validate every Element + assert zero RATIO items remain in elements
for (const item of bundle.elements ?? []) {
  const id = item?.id ?? "<unknown-element>";
  if (typeof id === "string" && (id.includes(".RATIO.") || item?.field === "4.3_aspect_ratio")) {
    errors.push(`[RATIO_LEAKAGE] Element "${id}" must be stripped to SPC.RATIO.*`);
  }
  const iso = validateLayerIsolation(item);
  if (!iso.valid) {
    errors.push(`[LAYER_ISOLATION] Element "${id}": ${iso.errors.join("; ")}`);
  }
  const res = ElementSchema.safeParse(item);
  if (!res.success) {
    const issue = res.error.issues[0];
    errors.push(
      `[SCHEMA_ELEMENT] "${id}" (${issue?.path?.join(".") ?? ""}): ${issue?.message ?? "invalid"}`,
    );
  }
  if (
    item?.lifecycle === "active" &&
    typeof item?.prompt?.zh === "string" &&
    CORE_META_POLLUTION_REGEX.test(item.prompt.zh)
  ) {
    errors.push(
      `[POLLUTED_CORE_PROMPT] Element "${id}" prompt.zh contains meta/promotional note: ${JSON.stringify(item.prompt.zh)}`,
    );
  }
  for (const [model, ov] of Object.entries(item?.overrides ?? {})) {
    if (
      typeof ov?.prompt !== "string" ||
      ov.prompt.trim().length === 0 ||
      isMetaAnnotationText(ov.prompt)
    ) {
      errors.push(
        `[POLLUTED_OVERRIDE] Element "${id}" overrides["${model}"].prompt contains empty or meta-annotation text: ${JSON.stringify(ov?.prompt ?? "")}`,
      );
    }
  }
}

// 2. Validate every SpecItem
for (const item of bundle.specs ?? []) {
  const id = item?.id ?? "<unknown-spec>";
  const iso = validateLayerIsolation(item);
  if (!iso.valid) {
    errors.push(`[LAYER_ISOLATION] Spec "${id}": ${iso.errors.join("; ")}`);
  }
  const res = SpecItemSchema.safeParse(item);
  if (!res.success) {
    const issue = res.error.issues[0];
    errors.push(
      `[SCHEMA_SPEC] "${id}" (${issue?.path?.join(".") ?? ""}): ${issue?.message ?? "invalid"}`,
    );
  }
}

// 3. Validate every Recipe
const RECIPE_META_NOTE_RE = /见声音列|按英文补写/;
const RECIPE_D4_LEAK_RE =
  /9:16竖屏|\b[56]s,\s*9:16|5秒[，,]\s*9:16|\[整体设定\]|\[Overall Settings\]|\[画面\]|\[音频\]|overall_soundscape:|non_diegetic_music:|integrated_multimodal_description:/i;

for (const item of bundle.recipes ?? []) {
  const id = item?.id ?? "<unknown-recipe>";
  const iso = validateLayerIsolation(item);
  if (!iso.valid) {
    errors.push(`[LAYER_ISOLATION] Recipe "${id}": ${iso.errors.join("; ")}`);
  }
  const res = RecipeSchema.safeParse(item);
  if (!res.success) {
    const issue = res.error.issues[0];
    errors.push(
      `[SCHEMA_RECIPE] "${id}" (${issue?.path?.join(".") ?? ""}): ${issue?.message ?? "invalid"}`,
    );
  }
  for (const [model, binding] of Object.entries(item?.native_templates ?? {})) {
    if (!binding || typeof binding !== "object" || !binding.fallback_prompt) {
      continue;
    }
    for (const lang of ["zh", "en"]) {
      const text = binding.fallback_prompt?.[lang];
      if (typeof text !== "string" || text.trim().length === 0) {
        errors.push(
          `[EMPTY_RECIPE_PROMPT] Recipe "${id}" native_templates["${model}"].fallback_prompt.${lang} is empty`,
        );
        continue;
      }
      if (RECIPE_META_NOTE_RE.test(text) || RECIPE_D4_LEAK_RE.test(text)) {
        errors.push(
          `[POLLUTED_RECIPE_PROMPT] Recipe "${id}" native_templates["${model}"].fallback_prompt.${lang} contains D4 spec tokens or meta-notes: ${JSON.stringify(text)}`,
        );
      }
    }
  }
}

// 4. Validate every ModelProfile + 16-model coverage & video maxLength.limit >= 100
const modelsList = bundle.models ?? [];
if (useGenerated && modelsList.length !== 16) {
  errors.push(
    `[MODELS_COUNT] Expected 16 models in data/generated/models.json (10 video + 6 image), got ${modelsList.length}`,
  );
}

for (const item of modelsList) {
  const id = item?.id ?? "<unknown-model>";
  const res = ModelProfileSchema.safeParse(item);
  if (!res.success) {
    const issue = res.error.issues[0];
    errors.push(
      `[SCHEMA_MODEL] "${id}" (${issue?.path?.join(".") ?? ""}): ${issue?.message ?? "invalid"}`,
    );
  }

  if (item?.modality === "video") {
    const limit = item?.maxLength?.limit ?? item?.constraints?.maxLength?.limit;
    if (typeof limit !== "number" || limit < 100) {
      errors.push(
        `[MODEL_MAX_LENGTH] Video model "${id}" must define maxLength.limit >= 100, got ${JSON.stringify(limit)}`,
      );
    }
  }
}

// 5. Lexicon Registry cross-reference & global ID uniqueness integrity check
const registry = createLexiconRegistry(bundle);
const integrity = registry.validateIntegrity();
if (!integrity.valid) {
  for (const err of integrity.errors) {
    errors.push(`[INTEGRITY] ${err}`);
  }
}

if (errors.length > 0) {
  console.error(`[validate-data] 校验失败 (${sourceLabel})，共 ${errors.length} 处错误:`);
  for (const err of errors.slice(0, 50)) {
    console.error(`  - ${err}`);
  }
  if (errors.length > 50) {
    console.error(`  ... 其余 ${errors.length - 50} 条已省略`);
  }
  process.exit(1);
}

console.log(
  `[validate-data] 校验通过 (${sourceLabel}): elements=${integrity.stats.elementsCount}, specs=${integrity.stats.specsCount}, recipes=${integrity.stats.recipesCount}, models=${integrity.stats.modelsCount}, aliases=${integrity.stats.aliasIndexCount}, RATIO残留=0`,
);
