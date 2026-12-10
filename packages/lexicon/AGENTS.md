# `@zsx/lexicon` 智能体协作协议

> 目的：定义词库包 `@zsx/lexicon` 的职责、源数据转换与合并规则、API 草案、依赖限制与校验要求。 ｜ 最后更新日期：2026-11-29

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
将 `data/raw/` 源 CSV 与外部 `core` 基线清洗、合并并构建为符合 `@zsx/spec` 的标准化元素词库、配方库与映射索引，提供零 UI 依赖的检索与查询接口。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
import type { Element, Recipe, Spec, ModelProfile } from '@zsx/spec';

export interface LexiconQuery {
  text?: string;
  dimension?: Element['dimension'];
  tier?: 'core' | 'extended';
  model?: string;
  includeDeprecated?: boolean;
}

export interface LexiconRegistry {
  getElement(idOrAlias: string): Element | undefined;
  searchElements(query: LexiconQuery): Element[];
  getRecipe(idOrAlias: string): Recipe | undefined;
  listRecipes(): Recipe[];
  getSpecItem(idOrAlias: string): Spec | undefined;
  listModelProfiles(): ModelProfile[];
}
```

## 3. 核心合并与清洗规则（必须遵守）
- **`core` 与 `extended` 三层漏斗合并与兜底**（参见 [docs/STANDARD.md](../../docs/STANDARD.md) §6）：
  - 外部调研 654 条为 `core` 精选基线，众生相 Phase 2 为 `extended`（3,885 条）。
  - ① `alias_ids` / 精确英文名及去停用词完全命中自动合并：**`conflict_rules` 与 `api_param_bindings` 以 `core` 为准**，中英提示词与 10 模型 `overrides` 以 `extended` 补全。
  - ② 相似度 `0.80–0.95` 候选输出人工复核队列，不自动覆盖。
  - ③ 未命中 `core` 的扩展词条**按 `field / path` 树状规则继承默认冲突组**，同时查表 `camera_mapping` / `style_mapping` / `elem_permodel_long` 补全绑定；潜在冲突降级为 `warnings`。
- **旧前缀映射与 D4 剥离**（参见 [data/README.md](../../data/README.md)）：
  - `PER.*` / `WLD.*` / `AV.*` 映射为 `D1.*` / `D2.*` / `D3.*` / `SND.*`，原 ID 存入 `alias_ids`。
  - `av_camera.csv` 中 18 条 `AV.RATIO.*` 必须剥离至规格层 `SPC.RATIO.*`（`layer: 'spec'`, `prompt_injection_allowed: false`）。

## 4. 依赖白名单
- 允许依赖：`@zsx/spec`。
- 禁止依赖：`@zsx/compiler`、`@zsx/camera`、任何 UI/DOM/React/Tauri 包。

## 5. 禁止事项
- **严禁**修改 `data/raw/` 原始只读 CSV。
- **严禁**删除或重命名已发布 ID；只允许更新 `lifecycle`。
- **严禁**收录 18+、未授权真人肖像或未标注来源的侵权词条。

## 6. 测试要求
- 验证全库 `id` 唯一、所有 `alias_ids` 无冲突、所有配方引用元素 ID 均存在于词库。
- 断言全部条目的 `prompt_injection_allowed` 与 `layer` 严格一致；断言 18 条 `AV.RATIO.*` 均已落入 `spec` 层。

## 7. 完成状态
- [x] 实现 `data/raw/` CSV → JSON 构建管线与 `core`/`extended` 合并脚本（含 10 视频 + 6 图片模型档案）。
- [x] 实现内存索引检索与 `alias_ids` 反查接口（严格隔离元素别名与规格别名）。
- [x] 接入 `scripts/validate-data.mjs` 全量校验。
