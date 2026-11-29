# RFC-0000：标准破坏性变更提案模板

> 目的：为 `zsx-spec` 资产标准、四层边界、ID 规范或编译防呆契约的破坏性变更提供统一评审模板。 ｜ 最后更新日期：2026-11-29

- **RFC 编号**：`0000`（提交 PR 时替换为顺延编号）
- **标题**：简明描述本次标准变更
- **状态**：`Draft` / `Review` / `Accepted` / `Rejected` / `Superseded`
- **作者**：姓名 / GitHub ID
- **影响范围**：`@zsx/spec` / `@zsx/lexicon` / `@zsx/compiler` / `JSON Schema` / 外部集成

---

## 1. 背景与动机（Motivation）
说明现有 `zsx-spec` 无法满足的新需求、模型演进或数据缺陷，并附上具体案例。

## 2. 提案详情（Proposal）
- 给出修改后的 Zod Schema / JSON Schema 字段定义或四层规则变更。
- 明确说明是否触及以下核心约束：
  - [ ] 是否严格保持「D4 规格层严禁进入提示词正文」？
  - [ ] 是否遵守「已发布元素 ID 不可改名或删除」？

## 3. 破坏性与兼容性分析（Breaking Changes & Migration）
- 受影响的存量数据、词库 CSV/JSON、下游包（Python / ComfyUI / MCP）有哪些？
- 给出平滑迁移路径（例如 `alias_ids` 映射、`deprecated` 过渡周期、自动化迁移脚本设计）。

## 4. 防呆与模型适配影响（Guardrails & Adapters）
- 本次变更是否需要新增或修改 `conflict_rules`、防呆校验 R1–R6 或 10 个模型档案？

## 5. 备选方案（Alternatives Considered）
列出至少 1 个替代方案及其被放弃的原因。

## 6. 未决问题与评审决议（Open Questions & Resolution）
记录评审过程中需要维护者或社区拍板的问题及最终结论。
