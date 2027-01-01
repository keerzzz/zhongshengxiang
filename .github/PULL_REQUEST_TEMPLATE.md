# Pull Request 合并申请（企业级标准模板）

> 目的：确保所有合并入 `main` 分支的变更经过分级评审、架构对冲审查与确定性门禁验证。 ｜ 最后更新日期：2027-01-01

## 1. 变更分级与基本信息
- **自动分级结果**（本地运行 `pnpm check:tier` 查看）：
  - [ ] `Tier 1 · Standard PR`（常规功能/修复：`≤ 15` 文件且 `≤ 500` 行且未命中核心契约路径，1 人 Review）
  - [ ] `Tier 2 · Strict / Architecture PR`（命中 `spec` / `compiler` / `STANDARD.md` / `models` / `workflows` / `LICENSE` 或跨 `≥ 3` 包或大规模变更，强制 `CODEOWNERS` 审阅 + 全量门禁 + Schema 漂移校验）
- **关联 Issue / RFC**：`Closes #` / `RFC: `
- **变更类型**：
  - [ ] `feat` 新功能 · `fix` 缺陷修复 · `docs` 文档 · `refactor` 重构 · `ci` 流程 · `chore` 杂项

---

## 2. 动机（Why）与设计说明（What）
- **为什么要做（Why）**：说明业务需求或已定位的根因（若为 Bug 修复，须按 `fact / hypothesis / inference / recommendation` 说明证据链）。
- **核心改动（What）**：条目化列出改动模块与公开接口变化。
- **方案对冲与技术债声明**（复杂改动必填，参见 `AGENTS.md` §0.6）：
  - 本次是否对比了「简单实现」与「健壮架构」？如选择简单实现，显式声明遗留技术债与后续偿还触发条件：

---

**发布说明**（影响用户时填写）

说明可见变化、兼容性和升级步骤。按主要改动选择 `bug`、`accessibility`、`enhancement` 或 `documentation` 标签。其他 PR 仍会列入「其他变更」。

## 3. 众生相红线与合规核查
- [ ] **规格层不入词**：任何 D4（`layer = "spec"`）字段均未拼接进输出 `prompt` 正文
- [ ] **ID 不可变**：未重命名或硬删除已发布元素/配方 ID（仅变更 `lifecycle`）
- [ ] **模型适配同步**（涉及 `@zsx/compiler` 时必选）：同步更新 `docs/models/<model>.md`、Golden 回归样例与 `CHANGELOG.md`
- [ ] **许可边界**：自有软件采用 MIT，官方词库与结构化映射采用 CC BY 4.0；保留第三方声明，已核实新增素材或数据的再分发权
- [ ] **分层与协议纯净性**：底层 4 包（`spec`/`lexicon`/`compiler`/`camera`）零 UI/DOM/平台依赖；`packages/spec/schema/` 已同步 `export:schema`
- [ ] **方案 5A 隔离与内容合规**：未提交本地归档文档/原始 CSV（`docs/PRD.md`、`docs/design/`、`data/raw/` 等），无 18+ 及未授权肖像

---

## 4. 确定性验证证据（非模型自评）
贴出本地实测结果或勾选已验证工件：
- [ ] `pnpm lint` 通过（0 errors）
- [ ] `pnpm typecheck` 通过
- [ ] `pnpm build` 通过
- [ ] `pnpm test` 通过（无跳过或放宽断言）
- [ ] `pnpm validate:data` 与 `pnpm check:policy` 通过

---

## 5. 回滚与降级策略（Tier 2 必填）
说明合并后若出现回归的回滚步骤或 `LIFECYCLE_FALLBACK` / 特性开关降级路径。
