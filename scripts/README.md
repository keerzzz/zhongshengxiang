# 构建与数据校验脚本说明

> 目的：说明 `scripts/` 目录下数据转换、Schema 导出、词库校验与变更门禁脚本的定位与执行方式。 ｜ 最后更新日期：2026-12-13

## 脚本清单

| 脚本 | 对应根命令 | 状态 | 说明 |
|---|---|---|---|
| `build-lexicon.mjs` | `pnpm build:lexicon` | 已启用 | 读取 `data/raw/` 与核心调研基线，调用 `@zsx/lexicon` 三层漏斗合并引擎，以临时文件 + `renameSync` 原子写出 `data/generated/{elements.json, specs.json, recipes.json, models.json, merge_report.json, merge_review_queue.csv}`。 |
| `validate-data.mjs` | `pnpm validate:data` | 已启用 | 支持 `--fixtures-only`；默认优先全量校验 `data/generated/`（若目录非空但缺失核心 JSON 则立即报错失败，严禁静默降级），完全不存在时回退公开 Golden Fixture。校验 16 模型覆盖、视频模型 `maxLength.limit >= 100`、层隔离与全局 ID 唯一性。 |
| `classify-change.mjs` | `pnpm check:tier` / `pnpm check:policy` | 已启用 | 企业级 Git 变更自动分级脚本（Tier 0/1/2）与治理门禁（方案 5A 隔离、三元协议、底层 4 包单向依赖与纯净性、子包 `AGENTS.md` 齐全性、公开 Markdown 零断链）。 |
| `release-notes.mjs` | `node scripts/release-notes.mjs [vX.Y.Z]` | 已启用 | 从变更日志提取未发布或指定版本的 Markdown。见[发版流程](../skills/release/SKILL.md)。 |
| `release-apps.sh` / `release-apps.mjs` | `bash scripts/release-apps.sh linux` | 已启用 | 在目标系统构建 `linux`、`windows`、`macos` 或 `android` 安装包。签名后用 `release-apps-stage.sh` 筛选四个附件并计算 SHA-256。见[发版流程](../skills/release/SKILL.md)。 |
| `export-schema`（见 `@zsx/spec`） | `pnpm --filter @zsx/spec export:schema` | 已启用 | 从 `packages/spec` 的 Zod 定义导出 JSON Schema 到 `packages/spec/schema/`。 |

## 使用规范

1. 数据脚本禁止修改 `data/raw/` 下的原始只读 CSV。
2. 所有脚本必须保持可重复执行（幂等）、采用原子写入并在失败时返回非零退出码。
3. 执行 `build-lexicon.mjs` 与 `validate-data.mjs` 前须确保 `@zsx/spec` 与 `@zsx/lexicon` 已编译（`pnpm --filter @zsx/spec build && pnpm --filter @zsx/lexicon build`）。
4. 详细操作流程参见 [data-pipeline SKILL](../skills/data-pipeline/SKILL.md)。
