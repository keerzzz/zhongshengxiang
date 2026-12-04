---
name: data-pipeline
description: 当需要执行 data/raw CSV 向 data/generated JSON 的三层漏斗合并构建、导出 JSON Schema 或运行词库完整性与层隔离校验时使用。
---

# 词库数据管线与校验（data-pipeline）

> 目的：规范 `data/raw/` 只读源数据向 `data/generated/` 原子构建、`core`/`extended` 合并及 16 模型全量一致性校验的标准流程。 ｜ 最后更新日期：2026-12-04

## 何时使用

- 更新源数据或合并逻辑后重新生成 `data/generated/{elements,specs,recipes,models}.json`。
- 校验全量生成数据或公开 Golden Fixture（`packages/lexicon/fixtures/sample-lexicon.json`）的 Schema 合规性、D4 隔离与跨表引用完整性。
- 导出 `@zsx/spec` 最新 JSON Schema 并验证零漂移。

## 执行步骤

1. **严守只读源与方案 5A 边界**：
   - `data/raw/` 下的原始 CSV 只读不可覆盖；`data/raw/` 与 `data/generated/` 均为本地归档（受 `.gitignore` 保护，严禁加入 Git 或在公开文档添加超链接）。
2. **执行前缀归一化与 `AV.RATIO.*` 剥离（`pnpm build:lexicon`）**：
   - `PER.* -> D1.*`、`WLD.* -> D2.* / D3.*`、`AV.SOUND.* -> SND.*`、其余 `AV.* -> D3.*`，旧编码写入 `alias_ids`。
   - 将 18 条 `AV.RATIO.*` 剥离迁移至 `SPC.RATIO.*`（`layer: "spec"`, `prompt_injection_allowed: false`）。
   - `scripts/build-lexicon.mjs` 采用写临时文件 + `renameSync` 原子替换写出所有产物，杜绝中断导致半截损坏 JSON。
3. **运行强制数据校验（`pnpm validate:data`）**：
   - 若未传 `--fixtures-only` 且 `data/generated/` 目录非空但缺失任一核心 JSON，脚本立即报错退出（严禁半残目录静默回退 `sample-lexicon.json` 假绿灯）。
   - 校验元素零 `RATIO` 残留、零元注释污染、`models.json` 完整包含 **16 个模型**且所有视频模型 `maxLength.limit >= 100`、全局 ID 与 `alias_ids` 零冲突、配方引用 100% 可达。
4. **同步 JSON Schema（涉及 `@zsx/spec` 修改时）**：
   - 运行 `pnpm --filter @zsx/spec export:schema` 并确认 `git diff --exit-code packages/spec/schema/` 零漂移。

## 校验命令

```bash
pnpm --filter @zsx/spec build && pnpm --filter @zsx/lexicon build
pnpm build:lexicon
pnpm validate:data
pnpm validate:data -- --fixtures-only
```
