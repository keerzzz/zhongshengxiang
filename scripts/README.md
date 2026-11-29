# 构建与数据校验脚本说明

> 目的：说明 `scripts/` 目录下数据转换、Schema 导出、词库校验与发版辅助脚本的定位与执行方式。 ｜ 最后更新日期：2026-11-30

## 脚本清单

| 脚本 | 对应根命令 | 状态 | 说明 |
|---|---|---|---|
| `build-lexicon.mjs` | `pnpm build:lexicon` | 已启用 | 读取 `data/raw/`（3,903 行元素 + 112 配方 + 10 模型档案与映射表）与 `AI视频提示词中台架构调研.md`，调用 `@zsx/lexicon` 三层漏斗合并引擎生成 `data/generated/{elements.json, specs.json, recipes.json, models.json, merge_report.json, merge_review_queue.csv}`。 |
| `validate-data.mjs` | `pnpm validate:data` | 已启用 | 支持 `--fixtures-only`；默认优先全量校验 `data/generated/`，无本地生成数据时自动回退校验公开 Golden Fixture (`packages/lexicon/fixtures/sample-lexicon.json`)。逐条执行 `@zsx/spec` Schema 校验、层隔离红线校验与 `@zsx/lexicon` 完整性校验（含 0 条 `RATIO` 残留断言）。 |
| `classify-change.mjs` | `pnpm check:tier` / `pnpm check:policy` | 已启用 | 企业级 Git 变更自动分级脚本（Tier 0/1/2）与治理门禁（方案 5A 隔离、三元协议、底层纯净性、公开零断链）。 |
| `export-schema`（见 `@zsx/spec`） | `pnpm --filter @zsx/spec export:schema` | 已启用 | 从 `packages/spec` 的 Zod 定义导出 JSON Schema 到 `packages/spec/schema/`。 |

## 使用规范

1. 数据脚本禁止修改 `data/raw/` 下的原始只读 CSV。
2. 所有脚本必须保持可重复执行（幂等）并在失败时返回非零退出码。
3. 执行 `build-lexicon.mjs` 与 `validate-data.mjs` 前须确保 `@zsx/spec` 与 `@zsx/lexicon` 已编译（`pnpm --filter @zsx/spec build && pnpm --filter @zsx/lexicon build`）。
4. 详细操作流程参见 [data-pipeline SKILL](../skills/data-pipeline/SKILL.md)。
