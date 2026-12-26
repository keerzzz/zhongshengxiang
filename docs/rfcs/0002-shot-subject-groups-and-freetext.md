# RFC-0002：镜头多主体分组保真与跨语言层前缀 Schema 加固（Shot Subject Groups & Layer-Prefix JSON Schema）

> 目的：在不引入任何破坏性变更的前提下，为 `ShotSchema` 补充可选多主体分组（`subjectGroups`）、剧情补充文本（`freeText`）与场景引用（`sceneSpecId`），并将层前缀校验下沉为原生正则表达式以保证跨语言 JSON Schema 100% 阻断 D4 规格混入。 ｜ 最后更新日期：2026-12-24

- **RFC 编号**：`0002`
- **标题**：镜头多主体分组保真与跨语言层前缀 Schema 加固
- **状态**：`Accepted`
- **作者**：ZhongShengXiang Core Team
- **影响范围**：`@zsx/spec` / `JSON Schema` / `@zsx/lexicon` / `@zsx/compiler` / `apps/web` / `@zsx/mcp`

---

## 1. 背景与动机（Motivation）

在全仓发版准入代码审计中发现两处标准层断层：
1. **S1 → S2 → S4 多主体分组与剧情补充有损退化**：用户在 S1 词库编译台编排多角色独立属性绑定（`Subject #1..#4` 的 `anchorId / traitIds / lookIds / actionIds / voiceIds`）与剧情补充（`freeText`）后，送入 S2 分镜台时因 `ShotSchema` 仅有扁平 `elements: ElementId[]`，导致多角色服饰/动作归属被混拍丢失，`freeText` 彻底蒸发。
2. **跨语言 JSON Schema 丢失层前缀约束 & 规格项携带 `overrides`**：`ElementIdSchema`、`RecipeIdSchema`、`SpecItemSchema` 原先依赖 JS 闭包 `.refine()` 校验前缀，Zod `toJSONSchema()` 无法序列化闭包函数，导致外部 Python / ComfyUI 校验器无法拦截 `Shot.elements = ["SPC.RATIO.16_9"]`；同时 `SpecItemSchema` 误继承了含 `prompt` 字符串的 `overrides` 字段。

---

## 2. 提案详情（Proposal）

1. **原生正则层前缀 Schema（零闭包有损导出）**：
   - `ELEMENT_ID_REGEX = /^(?:D1|D2|D3|SND)(?:\.[A-Za-z0-9_]+)+$/`（应用于 `ElementIdSchema`、`ElementSchema.id`、`RecipeElementBindingsSchema`）
   - `SPEC_ID_REGEX = /^SPC(?:\.[A-Za-z0-9_]+)+$/`（应用于 `SpecIdSchema`、`SpecItemSchema.id`、`SpecSchema.id`）
   - `RECIPE_ID_REGEX = /^RCP(?:\.[A-Za-z0-9_]+)+$/`（应用于 `RecipeIdSchema`、`RecipeSchema.id`）
   - `CONFLICT_RULE_KEY_REGEX` 同步导出至 JSON Schema `propertyNames.pattern`。
2. **清理规格层 `overrides` 字段**：
   - 从 `SpecItemSchema` 与 `SpecSchema` 中移除 `overrides`，开启 `SpecItemSchema` 严格属性校验（`additionalProperties: false`），并在 `validateLayerIsolation` 显式拒绝规格层携带 `prompt` 或 `overrides`。
3. **`ShotSchema` 向后兼容可选扩展**：
   - 新增 `ShotSubjectGroupSchema`：`{ id, anchorId?: ElementId | null, traitIds?: ElementId[], lookIds?: ElementId[], actionIds?: ElementId[], voiceIds?: ElementId[] }`
   - `ShotSchema` 新增可选字段：
     - `sceneSpecId?: string`（与 `characterPackIds` 对称的共享场景资产绑定）
     - `subjectGroups?: ShotSubjectGroup[]`（与 `@zsx/compiler` `SubjectGroupInput` 同构）
     - `freeText?: { zh?: string; en?: string }`（镜头级自然语言补充，受编译器 `D4_SPEC_IN_FREETEXT_FORBIDDEN` 硬拦截保护）
   - `ShotRetakeSnapshotSchema` 同步支持可选 `subjectGroups` 与 `freeText`。

核心约束核查：
- [x] 是否严格保持「D4 规格层严禁进入提示词正文」？— 是。所有主体分组桶均强制 `ElementIdSchema` 正则校验，`freeText` 由编译器防呆层执行 D4 规格词硬拦截，且彻底清除了 `SpecItem.overrides`。
- [x] 是否遵守「已发布元素 ID 不可改名或删除」？— 是。零元素 ID 变更。

---

## 3. 破坏性与兼容性分析（Breaking Changes & Migration）

- 对合法存量工程文件（`Project` / `Shot` / `CharacterPack`）100% 向后兼容（新增字段全部为 `.optional()`）。
- 对历史构建脚本误拷入 `SPC.RATIO.*` 的 18 条冗余 `overrides` 字段，由 `@zsx/lexicon` 构建管线自动剥离重导出。

---

## 4. 防呆与模型适配影响（Guardrails & Adapters）

- `@zsx/compiler` 的 `compileProjectSequence` 自动读取 `shot.subjectGroups`、`shot.freeText` 与 `shot.sceneSpecId`，确保 S1、S2、S4 编译结果完全一致。
- `validateGuardrails` 对 `freeText`、`segments[].prompt` 与 `promptText` 统一执行 `D4_SPEC_IN_FREETEXT_FORBIDDEN` 硬拦截。

---

## 5. 备选方案（Alternatives Considered）

- **仅在 Web 前端 `localStorage` 旁路保存多主体分组**：放弃。会导致 `.zsx.json` 工程归档跨端导入导出及 MCP 序列编译丢失多主体绑定关系。

---

## 6. 未决问题与评审决议（Open Questions & Resolution）

- 已获项目审批通过（`Accepted`），纳入发版准入整改 Batch 1 落地。

## 7. 后续兼容扩展（2026-12-24，A1–A6 闭环升级）

以下均为可选字段，不改变既有字段语义，不构成破坏性变更：

- `ShotSubjectGroup.expressionMode?: "inherit" | "override" | "clear" | "neutral"`：未设置时按 `inherit` 兼容旧工程；扁平 `elements` 中与已归属主体表情重复的词条按主体来源解析，不做全局字符串删除。
- `Project.lexiconRef?`、`Project.mediaManifest?`、`Project.generationRecords?`、`Project.refineAdoptions?`、`Shot.derivedFromGeneration?`：分别记录原始词库来源、媒体清单、不可变生成记录与润色采纳历史；均为可选扩展。
- `params` 为开放记录，其中的嵌套键不属于未知字段；封闭领域对象的未知字段与未来信封字段（`format` / `formatVersion` / `schemaVersion`）原样保留，列表按稳定 ID 回填。
- 旧客户端读取含新增可选字段的工程时应忽略未知字段；本仓库新客户端对旧工程保持只读兼容或无损往返，不静默覆盖原文件。
- 模型档案与回归样例同步更新见 `docs/models/*.md` 与 `CHANGELOG.md`。
