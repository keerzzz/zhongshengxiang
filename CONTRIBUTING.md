# 贡献指南与企业级 Git 提交流程（CONTRIBUTING）

> 目的：定义众生相的社区贡献范围、红线约束以及基于变更风险自动分级的企业级 Git 分支、提交流程与 CI 门禁标准。 ｜ 最后更新日期：2027-01-01

感谢参与 **众生相（ZhongShengXiang）**！提交任何代码或文档前，请先阅读 [AGENTS.md](./AGENTS.md) 与 [docs/STANDARD.md](./docs/STANDARD.md)。

---

## 1. 你可以贡献什么

- **新元素词条**：补充 D1（全年龄多体型人物/服饰/动作）、D2（场景/时代/天气/特效）、D3（风格/光影/色彩/镜头/介质）或 `SND`（声音）。参考 [skills/add-element/SKILL.md](./skills/add-element/SKILL.md) 与 [new-element Issue 模板](./.github/ISSUE_TEMPLATE/new-element.md)。
- **模型适配器更新**：同步更新 `docs/models/<model>.md`、编译器适配器及回归样例。参考 [skills/add-model-adapter/SKILL.md](./skills/add-model-adapter/SKILL.md)。
- **特效配方与防呆规则**：提交配方拆解及 `FORCE_LOCK` / `FORBID` 规则，参考 [skills/add-recipe/SKILL.md](./skills/add-recipe/SKILL.md)。
- **工程护栏与缺陷沉淀**：修复缺陷后把同类问题固化为静态规则、AST 红线、数据校验、属性测试或 E2E，参考 [skills/add-guardrail/SKILL.md](./skills/add-guardrail/SKILL.md)。
- **核心代码与集成**：进入任意 `packages/*`、`apps/*`、`integrations/*` 目录开发前，必须先阅读该目录下的 `AGENTS.md`。

---

## 2. 不可违背的红线

1. **规格层（D4）严禁进入提示词正文**：画幅、时长、帧率、分辨率、种子、版权标签等只能进入结构化 `params`，禁止拼进 `prompt`。
2. **已发布 ID 不可改名或删除**：仅允许修改 `lifecycle` 为 `deprecated` 或 `retired`，历史编码写入 `alias_ids`。
3. **内容与授权合规**：绝不收录 18+（NSFW）内容或未获明确授权的真人肖像、参考图与 VRM 模型。
4. **破坏性标准变更先写 RFC**：修改 `zsx-spec` 核心字段或四层边界，必须先基于 [docs/rfcs/0000-template.md](./docs/rfcs/0000-template.md) 提案。
5. **方案 5A 边界**：`docs/PRD.md`、`docs/CONTEXT_SUMMARY.md`、`docs/ARCHITECTURE.md`、`docs/design/`、`docs/decisions/`、`data/raw/` 仅保留本地，禁止提交进公开仓库，公开文档内禁止出现指向它们的死链。
6. **许可边界**：请确认有权按 [MIT](./LICENSE) 贡献软件、按 [CC BY 4.0](./LICENSE-DATA) 贡献官方词库与结构化映射。第三方依赖、素材和导入数据保留原权属与许可；提交前核实再分发权并保留所需声明。

---

## 3. 企业级 Git 分支与自动分级提交流程

并不是所有修改都需要走同等重量的 PR 审批。仓库通过 `scripts/classify-change.mjs`（`pnpm check:tier` 只统计暂存区，`pnpm check:policy` 合并工作区变更并检查治理规则）根据**变更路径敏感度 + 改动规模 + 跨包数量**自动判定提交级别：

| 级别 | 适用条件（确定性判定） | 分支与 PR 要求 | CI 门禁要求 |
|---|---|---|---|
| **Tier 0 · Direct（免 PR 快速通道）** | 仅涉及轻量公开文档（`README*.md`、`CHANGELOG.md`、`DESIGN.md`、`CONTRIBUTING.md`、`docs/glossary.md` 等）且总增删 **`≤ 50` 行**，不涉及代码/标准/模型/CI | 维护者可直推 `main`（免 PR）；外部贡献者 PR 快速免审合并 | `format:check` + `lint` + `lint:ast` + `test:lint-rules` + `test:scripts` + `lint:changed` + `validate:data -- --fixtures-only` + `check:policy`（零断链与方案 5A 隔离） |
| **Tier 1 · Standard PR（常规 PR）** | 常规代码、单测或文档更新，未命中 Tier 2 高危路径，且变更 `≤ 15` 文件、`≤ 500` 行、跨 `≤ 2` 个包 | 必须建特性分支走 PR，至少 **1 人 Review** 后 Squash Merge | 通用检查 + `typecheck` + `build` + `test` + `validate:data` + Schema 漂移检查；并行执行 `python-integrations`（`sync_assets.py --check` + `pytest`，不得 skip MCP 桥接用例）与 `web-e2e`（`pnpm --filter @zsx/web test:e2e`） |
| **Tier 2 · Strict PR（高危契约 PR）** | 命中任意高危路径（`packages/spec/`、`packages/compiler/`、`docs/STANDARD.md`、`docs/models/`、`docs/rfcs/`、`scripts/`、`.github/`、`.githooks/`、`AGENTS.md`、`LICENSE*`、根工程配置和锁文件），**或**跨 `≥ 3` 包，**或** `> 15` 文件 / `> 500` 行 | 必须走 PR，**强制 `CODEOWNERS` 审批**，须填写技术债对冲声明与回滚方案 | 全部 Tier 1 检查 + `web-e2e` 内生产构建回归 `pnpm --filter @zsx/web test:e2e:prod`（含 `stage3d` 持久化闭环） |

### 标准操作步骤

1. **创建规范分支**（Tier 1 / Tier 2）：
   - `feat/<scope>-<topic>` · `fix/<scope>-<topic>` · `docs/<topic>` · `refactor/<scope>` · `ci/<topic>` · `chore/<topic>`
2. **原子化提交（Conventional Commits，推荐中英双语）**：
   - 例：`feat(spec): add Zod schemas for Element and SpecMetadata / 新增 Element 与 SpecMetadata 的 Zod 校验`
3. **提交前本地预检**。在仓库根目录执行 `pnpm install --frozen-lockfile`。以下为完整检查，按分级表选择适用项。首次运行浏览器测试前用 `pnpm --filter @zsx/web exec playwright install chromium` 安装 Chromium。
   ```bash
   pnpm check:tier     # 只统计暂存区
   pnpm check:policy   # 校验方案 5A 隔离、根和工作区清单的 MIT 声明、底层纯净性与零断链
   pnpm typecheck      # 构建工作区依赖声明，并检查属性测试
   pnpm format:check   # 统一格式化门禁（受控范围见 §4）
   pnpm lint           # Oxlint 类型感知 + 分层源码硬边界
   pnpm lint:changed   # 仅对新增行执行严格规则（默认对比工作区与 HEAD）
   pnpm lint:ast       # ast-grep 业务红线规则
   pnpm test:lint-rules # ast-grep 规则正反例快照自测
   pnpm test:scripts   # 含脚本、Hook、临时仓库和实际路径测试
   pnpm build
   pnpm test
   pnpm validate:data
   pnpm validate:data -- --fixtures-only
   pnpm --filter @zsx/spec export:schema
   git diff --exit-code -- packages/spec/schema/
   test -z "$(git ls-files --others --exclude-standard -- packages/spec/schema/)"
   python3 integrations/python/scripts/sync_assets.py --check
   pytest integrations/python/tests integrations/comfyui/tests -rs
   pnpm --filter @zsx/web test:e2e       # Tier 1 和 Tier 2
   pnpm --filter @zsx/web test:e2e:prod  # Tier 2
   ```
   - 本地未全局安装 `pytest` 时，可先执行 `uv venv .venv --python 3.12 && VIRTUAL_ENV=.venv uv pip install -e "integrations/python[dev]" pillow numpy`，再用 `.venv/bin/pytest` 或 `PATH="$PWD/.venv/bin:$PATH" pytest ...`（`.venv/` 已被 `.gitignore` 忽略）。
   - 检查整条分支可运行 `node scripts/classify-change.mjs --base main --head HEAD --check-policy`。CI 在 Tier 0 先构建 spec、lexicon，在 Tier 1 / 2 先运行 `typecheck`。Schema 校验同时检查跟踪文件的变化与新增文件。Python 任务构建 MCP 后检查 JUnit 报告，桥接用例缺失或跳过都会失败。
4. **发起 PR 与合并**：
   - 完整填写 [PR 模板](./.github/PULL_REQUEST_TEMPLATE.md)，等待 GitHub Actions `Enterprise Tiered CI` 全绿后采用 **Squash and merge** 合入 `main` 并清理源分支。

---

## 4. 静态护栏、格式化、增量门禁与本地 Hook

### 4.1 源码级分层硬边界（`.oxlintrc.json`）

- 根 [.oxlintrc.json](./.oxlintrc.json) 开启 `options.typeAware: true`，依赖 `oxlint-tsgolint`（精确锁定 `7.0.2008`）提供类型感知规则：`no-floating-promises`、`no-misused-promises`、`no-misused-spread`、`no-base-to-string`、`await-thenable`、`no-for-in-array`、`no-implied-eval`。
- 12 个 Node 工作区通过 `overrides`、`no-restricted-imports` 和 `no-restricted-globals` 检查静态导入与全局对象，覆盖底层 4 包纯净性与严格单向依赖、`@zsx/stage3d/headless` 无头边界、`@zsx/ui`/`canvas`/`timeline`/`stage3d` 组件依赖限制、三端壳与 `@zsx/mcp` 禁止相对越界导入 `packages/*/src/**`。
- 底层运行时代码不得导入 Node 平台模块。底层测试允许使用 Node 读取夹具，仍需遵循分层限制。子包 `lint` 只扫描本包 `src`，根命令还覆盖脚本和浏览器测试。

### 4.2 增量严格门禁（`pnpm lint:changed`）

- [scripts/lint-changed.mjs](./scripts/lint-changed.mjs) 解析 `git diff -U0` 的新增行号，仅对新增行应用 `typescript/no-unsafe-type-assertion`、`typescript/consistent-return`、`typescript/unbound-method`、`eslint/no-unused-vars`，并禁止生产代码新增行使用 `as unknown as` 链式断言；历史存量代码不因既有问题被阻断。

| 命令 | 读取的版本 |
|---|---|
| `pnpm lint:changed` | 从 HEAD 到当前工作区，含未忽略的新文件 |
| `pnpm lint:changed -- --staged` | 暂存区快照，排除未暂存修改 |
| `pnpm lint:changed -- --base main` | 从与 main 的共同祖先到当前工作区，含未提交变更 |
| `pnpm lint:changed -- --base main --head HEAD` | 从共同祖先到指定提交，排除工作区修改 |

- 支持位置参数与 `--files` 逗号分隔的路径列表。指定基线缺失时命令报错并提示获取历史。两端提交存在但没有共同祖先时直接比较两端，空树表示首次提交。删除文件和非代码文件自动跳过。
- PR 增量检查以目标分支基线与实际检出的合并提交为准。快照检查复用本地依赖与类型声明，切换依赖版本后应重新安装并执行 `pnpm typecheck`。

### 4.3 AST 业务红线（`pnpm lint:ast` / `pnpm test:lint-rules`）

- 规则位于 [scripts/ast-grep/rules/](./scripts/ast-grep/rules/)，正反例与快照位于 [scripts/ast-grep/rule-tests/](./scripts/ast-grep/rule-tests/)，项目配置见 [scripts/ast-grep/sgconfig.yml](./scripts/ast-grep/sgconfig.yml)。
- 首批 4 条规则：`no-json-parse-cast`（生产代码禁止 `JSON.parse(x) as T`，改用 Zod `.safeParse()` 或类型守卫）、`no-unawaited-expect-rejects`（测试禁止漏 `await`/`return` 的 `expect(...).rejects`/`resolves`）、`no-direct-spec-prompt-concat`（编译器适配器与 `compile.ts` 禁止把 `specs.*` 直接拼入提示词）、`no-hardcoded-hex-in-ui`（`packages/ui/src/**` 禁止硬编码十六进制颜色）。
- 规则变更必须同时更新 `valid`/`invalid` 用例与快照，并验证全仓 `pnpm lint:ast` 零 error。

### 4.4 格式化范围（`pnpm format:check`）

- `oxfmt@0.80.0` 使用 2 空格、LF、文件末尾换行、100 列、双引号和尾随逗号。关闭包字段、导入和 Tailwind 类名自动排序，减少无关改动。
- `format` 与 `format:check` 使用 [package.json](./package.json) 中的同一组路径，覆盖工程脚本、工作流、工作区清单、静态检查配置、属性测试和指定源码。排除项见 [.oxfmtrc.json](./.oxfmtrc.json)，包括 AST 规则和快照、Markdown、CSS、生成的 Schema 与夹具。
- 其余存量源码尚未纳入格式检查。批量重排会让历史代码进入新增行检查，后续扩围应单独提交并复核增量结果。

### 4.5 本地 `pre-push` Hook

- `pnpm install` 的 `prepare` 调用 [安装脚本](./scripts/install-git-hooks.mjs)。仅在常规 Git 工作区且无既有 `core.hooksPath` 或默认目录自定义脚本时设置本仓库的 `.githooks` 路径。CI、关联工作树和非 Git 目录跳过安装。
- [pre-push](./.githooks/pre-push) 对工作区各执行一次 `check:policy` 和 `lint:ast`，再对每条待推送引用的提交运行 `lint:changed`。删除引用跳过。新分支优先使用对应远端的 main、origin/main 或本地 main，均缺失时与空树比较。构建、单测和浏览器测试由 CI 执行。

### 4.6 受限 AI 语义审查（`/review`）

- [审查工作流](./.github/workflows/review.yml) 在默认分支生效。仅响应 PR 下 `OWNER`、`MEMBER` 或 `COLLABORATOR` 的非机器人账号新发的精确命令 `/review`。工作流权限为 `contents: read`、`pull-requests: read`、`issues: write`。
- 未配置 `REVIEW_LLM_API_KEY` 时提示并跳过。配置后会把 PR 标题、版本信息和最多 180 KiB 的差异发送给模型服务。启用前确认服务和数据范围获准。可选配置 `REVIEW_LLM_BASE_URL` 和 `REVIEW_LLM_MODEL`，工作流不检出 PR 代码。
- 只审查 D4 入词、跨层依赖、资产 ID 变更、3D 资源释放与状态竞态、缺失测试。评论标注版本与截断范围，发布前检查 PR 版本。模型建议不参与合并裁决，仍需确定性 CI 与约定审批。

新增护栏、季度复核与形式化验证的适用条件见 [add-guardrail](./skills/add-guardrail/SKILL.md)。
