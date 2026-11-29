---
name: data-pipeline
description: 当需要执行 data/raw CSV 与 zsx-spec JSON 的双向转换、合并 core 与 extended 词库、或运行数据完整性与分层合规校验时使用。
---

# 词库数据管线与校验（data-pipeline）

> 目的：规范 `data/raw/` 只读 CSV 源数据向 `@zsx/lexicon` JSON 资产构建、`core`/`extended` 合并与全量一致性校验的标准作业流程。 ｜ 最后更新日期：2026-11-29

## 何时使用

- 更新或导入源 CSV 数据后需要重新生成构建产物或校验数据完整性。
- 执行外部 `core` 基线（约 654 条）与众生相 `extended` 扩展词库（3,885 条）的对齐与冲突合并。
- 导出 `@zsx/spec` 最新 JSON Schema 供 `integrations/python` 与校验脚本消费。

## 执行步骤

1. **严守只读源边界**：
   - `data/raw/` 下的 Phase 2 CSV 为只读基线，衍生构建文件输出到 `packages/lexicon` 构建产物目录，不可破坏原始表结构。
2. **执行前缀映射与 D4 剥离**：
   - 将旧三类前缀 `PER.*` / `WLD.*` / `AV.*` 映射为四维正式主键 `D1.*` / `D2.*` / `D3.*` / `SND.*`，原 ID 保留在 `alias_ids`。
   - 将 `av_camera.csv` 中的 **18 条 `AV.RATIO.*`** 剥离至规格层 `SPC.RATIO.*`（`layer: "spec"`, `prompt_injection_allowed: false`），使净元素维持为 `3,903 - 18 = 3,885` 条。
3. **执行 `core` 与 `extended` 合并**：
   - 按 `name.en` / `name.zh` 精确与模糊匹配并经人工复核。
   - **冲突裁决规则**：重复词条的 `conflict_rules` 与 `api_param_bindings` 以 `core` 为准；`overrides`（10 模型专属写法）与中英提示词片段以 `extended` 补全；旧编码统一并入 `alias_ids`。
4. **运行强制校验项**：
   - 全库 `id` 唯一性校验、所有配方引用的元素 `id` 可达性校验。
   - 强制断言：`layer === "element"` 则 `prompt_injection_allowed === true`；`layer === "spec" | "recipe"` 则 `prompt_injection_allowed === false`。
   - 校验 R11 抽象禁用词与安全标签（禁止 `nsfw`、未授权肖像）。

## 校验命令

```bash
pnpm validate:data
pnpm --filter @zsx/spec build
pnpm --filter @zsx/lexicon test
```

## 示例

前缀映射与 18 条画幅剥离前后对比：

```text
原始行 (data/raw/av_camera.csv):
  id = AV.RATIO.9_16          -> 迁移至 SPC.RATIO.9_16  (layer="spec", prompt_injection_allowed=false, alias_ids=["AV.RATIO.9_16"])
  id = AV.MOVE.DOLLY.push_in  -> 迁移至 D3.MOVE.DOLLY.push_in (layer="element", prompt_injection_allowed=true, alias_ids=["AV.MOVE.DOLLY.push_in"])
  id = AV.SOUND.AMB.wind      -> 迁移至 SND.AMB.wind (layer="element", prompt_injection_allowed=true, alias_ids=["AV.SOUND.AMB.wind"])
```
