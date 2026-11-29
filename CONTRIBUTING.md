# 贡献指南与企业级 Git 提交流程（CONTRIBUTING）

> 目的：定义众生相的社区贡献范围、红线约束以及基于变更风险自动分级的企业级 Git 分支、提交流程与 CI 门禁标准。 ｜ 最后更新日期：2026-11-30

感谢参与 **众生相（ZhongShengXiang）**！提交任何代码或文档前，请先阅读 [AGENTS.md](./AGENTS.md) 与 [docs/STANDARD.md](./docs/STANDARD.md)。

---

## 1. 你可以贡献什么

- **新元素词条**：补充 D1（全年龄多体型人物/服饰/动作）、D2（场景/时代/天气/特效）、D3（风格/光影/色彩/镜头/介质）或 `SND`（声音）。参考 [skills/add-element/SKILL.md](./skills/add-element/SKILL.md) 与 [new-element Issue 模板](./.github/ISSUE_TEMPLATE/new-element.md)。
- **模型适配器更新**：同步更新 `docs/models/<model>.md`、编译器适配器及回归样例。参考 [skills/add-model-adapter/SKILL.md](./skills/add-model-adapter/SKILL.md)。
- **特效配方与防呆规则**：提交配方拆解及 `FORCE_LOCK` / `FORBID` 规则，参考 [skills/add-recipe/SKILL.md](./skills/add-recipe/SKILL.md)。
- **核心代码与集成**：进入任意 `packages/*`、`apps/*`、`integrations/*` 目录开发前，必须先阅读该目录下的 `AGENTS.md`。

---

## 2. 不可违背的红线

1. **规格层（D4）严禁进入提示词正文**：画幅、时长、帧率、分辨率、种子、版权标签等只能进入结构化 `params`，禁止拼进 `prompt`。
2. **已发布 ID 不可改名或删除**：仅允许修改 `lifecycle` 为 `deprecated` 或 `retired`，历史编码写入 `alias_ids`。
3. **内容与授权合规**：绝不收录 18+（NSFW）内容或未获明确授权的真人肖像、参考图与 VRM 模型。
4. **破坏性标准变更先写 RFC**：修改 `zsx-spec` 核心字段或四层边界，必须先基于 [docs/rfcs/0000-template.md](./docs/rfcs/0000-template.md) 提案。
5. **方案 5A 边界**：`docs/PRD.md`、`docs/CONTEXT_SUMMARY.md`、`docs/ARCHITECTURE.md`、`docs/design/`、`docs/decisions/`、`data/raw/` 仅保留本地，禁止提交进公开仓库，公开文档内禁止出现指向它们的死链。

---

## 3. 企业级 Git 分支与自动分级提交流程

并不是所有修改都需要走同等重量的 PR 审批。仓库通过 `scripts/classify-change.mjs`（本地命令 `pnpm check:tier`）根据**变更路径敏感度 + 改动规模 + 跨包数量**自动判定提交级别：

| 级别 | 适用条件（确定性判定） | 分支与 PR 要求 | CI 门禁要求 |
|---|---|---|---|
| **Tier 0 · Direct（免 PR 快速通道）** | 仅涉及轻量公开文档（`README*.md`、`CHANGELOG.md`、`DESIGN.md`、`CONTRIBUTING.md`、`docs/glossary.md` 等）且总增删 **`≤ 50` 行**，不涉及代码/标准/模型/CI | 维护者可直推 `main`（免 PR）；外部贡献者 PR 快速免审合并 | `lint` + `validate:data` + `check:policy`（零断链与方案 5A 隔离） |
| **Tier 1 · Standard PR（常规 PR）** | 常规代码、单测或文档更新，未命中 Tier 2 高危路径，且变更 `≤ 15` 文件、`≤ 500` 行、跨 `≤ 2` 个包 | 必须建特性分支走 PR，至少 **1 人 Review** 后 Squash Merge | 全部 Tier 0 检查 + `typecheck` + `build` + `test` |
| **Tier 2 · Strict PR（高危契约 PR）** | 命中任意高危路径（`packages/spec/`、`packages/compiler/`、`docs/STANDARD.md`、`docs/models/`、`docs/rfcs/`、`.github/workflows/`、`LICENSE*`、根工程配置），**或**跨 `≥ 3` 包，**或** `> 15` 文件 / `> 500` 行 | 必须走 PR，**强制 `CODEOWNERS` 审批**，须填写技术债对冲声明与回滚方案 | 全部 Tier 1 检查 + `@zsx/spec` JSON Schema 漂移校验（`export:schema` 零未提交差异） |

### 标准操作步骤

1. **创建规范分支**（Tier 1 / Tier 2）：
   - `feat/<scope>-<topic>` · `fix/<scope>-<topic>` · `docs/<topic>` · `refactor/<scope>` · `ci/<topic>` · `chore/<topic>`
2. **原子化提交（Conventional Commits，推荐中英双语）**：
   - 例：`feat(spec): add Zod schemas for Element and SpecMetadata / 新增 Element 与 SpecMetadata 的 Zod 校验`
3. **提交前本地预检（必须全部通过）**：
   ```bash
   pnpm check:tier     # 查看自动分级结果（Tier 0 / 1 / 2）
   pnpm check:policy   # 校验方案 5A 隔离、三元协议、底层纯净性与零断链
   pnpm lint
   pnpm typecheck
   pnpm build
   pnpm test
   pnpm validate:data
   ```
4. **发起 PR 与合并**：
   - 完整填写 [PR 模板](./.github/PULL_REQUEST_TEMPLATE.md)，等待 GitHub Actions `Enterprise Tiered CI` 全绿后采用 **Squash and merge** 合入 `main` 并清理源分支。
