# 构建与数据校验脚本说明

> 目的：说明 `scripts/` 目录下数据转换、Schema 导出、词库校验与发版辅助脚本的定位与执行方式。 ｜ 最后更新日期：2026-11-29

## 脚本清单

| 脚本 | 对应根命令 | 状态 | 说明 |
|---|---|---|---|
| `validate-data.mjs` | `pnpm validate:data` | 占位（TODO） | 校验 `data/raw/` CSV 格式、ID 唯一性、`layer` 与 `prompt_injection_allowed` 一致性，后续接入 `@zsx/spec` JSON Schema。 |
| `classify-change.mjs` | `pnpm check:tier` / `pnpm check:policy` | 已启用 | 企业级 Git 变更自动分级脚本（Tier 0/1/2）与治理门禁（方案 5A 隔离、三元协议、底层纯净性、公开零断链）。 |
| `build-lexicon`（待建） | `—` | 规划中 | 将 `data/raw/` 转换为 `packages/lexicon` 使用的 JSON，合并 `core`（约 654 条）与 `extended`（3,885 条）。 |
| `export-schema`（待建） | `—` | 规划中 | 从 `packages/spec` 的 Zod 定义导出 JSON Schema 到 `packages/spec/schema/`。 |

## 使用规范

1. 数据脚本禁止修改 `data/raw/` 下的原始只读 CSV。
2. 所有脚本必须保持可重复执行（幂等）并在失败时返回非零退出码。
3. 详细操作流程参见 [data-pipeline SKILL](../skills/data-pipeline/SKILL.md)。
