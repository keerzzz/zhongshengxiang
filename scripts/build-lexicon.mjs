#!/usr/bin/env node
/**
 * 构建词库管线：读取本地 `data/raw/` 与 `AI视频提示词中台架构调研.md`，
 * 调用 `@zsx/lexicon` 的三层漏斗合并引擎，原子写入 `data/generated/`（本地归档，受 .gitignore 保护）。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const LEXICON_DIST_ENTRY = path.join(ROOT_DIR, "packages", "lexicon", "dist", "index.js");
const SPEC_DIST_ENTRY = path.join(ROOT_DIR, "packages", "spec", "dist", "index.js");

if (!existsSync(SPEC_DIST_ENTRY) || !existsSync(LEXICON_DIST_ENTRY)) {
  console.error(
    "[build-lexicon] 缺少构建产物。请先运行:\n  pnpm --filter @zsx/spec build && pnpm --filter @zsx/lexicon build",
  );
  process.exit(1);
}

const RAW_DIR = path.join(ROOT_DIR, "data", "raw");
const REQUIRED_FILES = [
  path.join(RAW_DIR, "per_role.csv"),
  path.join(RAW_DIR, "per_act.csv"),
  path.join(RAW_DIR, "world_style.csv"),
  path.join(RAW_DIR, "av_camera.csv"),
  path.join(RAW_DIR, "recipes.csv"),
  path.join(RAW_DIR, "camera_mapping.csv"),
  path.join(RAW_DIR, "style_mapping.csv"),
  path.join(RAW_DIR, "model_profiles.csv"),
  path.join(RAW_DIR, "permodel", "elem_permodel_long.csv"),
  path.join(RAW_DIR, "permodel", "recipes_permodel.csv"),
];

for (const filePath of REQUIRED_FILES) {
  if (!existsSync(filePath)) {
    console.error(`[build-lexicon] 缺少源数据文件: ${path.relative(ROOT_DIR, filePath)}`);
    process.exit(1);
  }
}

const CORE_MD_PATH = path.join(ROOT_DIR, "AI视频提示词中台架构调研.md");
if (!existsSync(CORE_MD_PATH)) {
  console.error("[build-lexicon] 缺少核心基线文档: AI视频提示词中台架构调研.md");
  process.exit(1);
}

function atomicWriteFile(targetPath, content) {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${Date.now()}.tmp`);
  try {
    writeFileSync(tmpPath, content, "utf8");
    renameSync(tmpPath, targetPath);
  } catch (error) {
    if (existsSync(tmpPath)) {
      rmSync(tmpPath, { force: true });
    }
    throw error;
  }
}

const { mergeLexiconSources, serializeCsv } = await import(pathToFileURL(LEXICON_DIST_ENTRY).href);

const startMs = Date.now();

const bundle = mergeLexiconSources({
  perRoleCsv: readFileSync(path.join(RAW_DIR, "per_role.csv"), "utf8"),
  perActCsv: readFileSync(path.join(RAW_DIR, "per_act.csv"), "utf8"),
  worldStyleCsv: readFileSync(path.join(RAW_DIR, "world_style.csv"), "utf8"),
  avCameraCsv: readFileSync(path.join(RAW_DIR, "av_camera.csv"), "utf8"),
  elemPermodelLongCsv: readFileSync(
    path.join(RAW_DIR, "permodel", "elem_permodel_long.csv"),
    "utf8",
  ),
  cameraMappingCsv: readFileSync(path.join(RAW_DIR, "camera_mapping.csv"), "utf8"),
  styleMappingCsv: readFileSync(path.join(RAW_DIR, "style_mapping.csv"), "utf8"),
  recipesCsv: readFileSync(path.join(RAW_DIR, "recipes.csv"), "utf8"),
  recipesPermodelCsv: readFileSync(path.join(RAW_DIR, "permodel", "recipes_permodel.csv"), "utf8"),
  modelProfilesCsv: readFileSync(path.join(RAW_DIR, "model_profiles.csv"), "utf8"),
  coreResearchMd: readFileSync(CORE_MD_PATH, "utf8"),
});

const OUT_DIR = path.join(ROOT_DIR, "data", "generated");
mkdirSync(OUT_DIR, { recursive: true });

atomicWriteFile(
  path.join(OUT_DIR, "elements.json"),
  `${JSON.stringify(bundle.elements, null, 2)}\n`,
);
atomicWriteFile(
  path.join(OUT_DIR, "specs.json"),
  `${JSON.stringify(bundle.specs, null, 2)}\n`,
);
atomicWriteFile(
  path.join(OUT_DIR, "recipes.json"),
  `${JSON.stringify(bundle.recipes, null, 2)}\n`,
);
atomicWriteFile(
  path.join(OUT_DIR, "models.json"),
  `${JSON.stringify(bundle.models, null, 2)}\n`,
);
atomicWriteFile(
  path.join(OUT_DIR, "merge_report.json"),
  `${JSON.stringify(bundle.report, null, 2)}\n`,
);

const reviewHeaders = [
  "extended_id",
  "raw_id",
  "extended_name_zh",
  "extended_name_en",
  "core_id",
  "core_name_zh",
  "core_name_en",
  "dimension",
  "field",
  "similarity",
  "match_basis",
  "status",
];
atomicWriteFile(
  path.join(OUT_DIR, "merge_review_queue.csv"),
  serializeCsv(reviewHeaders, bundle.reviewQueue),
);

const elapsedMs = Date.now() - startMs;
const r = bundle.report;

console.log(`[build-lexicon] 构建完成 (${elapsedMs}ms) -> ${path.relative(ROOT_DIR, OUT_DIR)}/`);
console.log(
  `  输入: raw元素=${r.inputCounts.rawElementCsvRows}, 剥离AV.RATIO=${r.inputCounts.strippedRatioCount}, extended净元素=${r.inputCounts.extendedElementsInput}, core元素=${r.inputCounts.coreElementsInput}, core规格=${r.inputCounts.coreSpecsInput}`,
);
console.log(
  `  三层合并: Tier1精确合并=${r.mergeCounts.tier1ExactMerged}, Tier2模糊复核队列=${r.mergeCounts.tier2FuzzyReviewQueued}, Tier3扩展继承=${r.mergeCounts.tier3ExtendedInherited}, Tier3仅core保留=${r.mergeCounts.tier3CoreOnlyRetained}`,
);
console.log(
  `  输出: elements=${r.outputCounts.elementsTotal} (core=${r.outputCounts.elementsCore}, extended=${r.outputCounts.elementsExtended}), specs=${r.outputCounts.specsTotal} (ratio=${r.outputCounts.specsRatioStripped}), recipes=${r.outputCounts.recipesTotal}, models=${r.outputCounts.modelsTotal}`,
);
console.log(`  ID消歧: ${r.disambiguatedIds.length} 条`);
