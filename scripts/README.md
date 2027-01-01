# 构建与数据校验脚本说明

> 目的：说明 `scripts/` 目录下数据转换、Schema 导出、词库校验、变更门禁与静态护栏脚本的定位与执行方式。 ｜ 最后更新日期：2027-01-01

## 脚本清单

| 脚本 / 目录 | 对应根命令 | 状态 | 说明 |
|---|---|---|---|
| `build-lexicon.mjs` | `pnpm build:lexicon` | 已启用 | 读取 `data/raw/` 与核心调研基线，调用 `@zsx/lexicon` 三层漏斗合并引擎，以临时文件 + `renameSync` 原子写出 `data/generated/{elements.json, specs.json, recipes.json, models.json, merge_report.json, merge_review_queue.csv}`。 |
| `validate-data.mjs` | `pnpm validate:data` | 已启用 | 支持 `--fixtures-only`；默认优先全量校验 `data/generated/`（若目录非空但缺失核心 JSON 则立即报错失败，严禁静默降级），完全不存在时回退公开 Golden Fixture。校验 16 模型覆盖、视频模型 `maxLength.limit >= 100`、层隔离与全局 ID 唯一性。 |
| `classify-change.mjs` | `pnpm check:tier` / `pnpm check:policy` | 已启用 | `check:tier` 仅统计暂存区，`check:policy` 纳入本地变更。分级脚本（Tier 0/1/2）与治理门禁（方案 5A 隔离、根与工作区清单的 MIT 声明、底层 4 包单向依赖与纯净性、子包 `AGENTS.md` 齐全性、公开 Markdown 零断链）。 |
| `lint-changed.mjs` | `pnpm lint:changed` | 已启用 | 增量严格门禁：解析 `git diff -U0` 的新增行号，仅对新增行应用 `typescript/no-unsafe-type-assertion`、`typescript/consistent-return`、`typescript/unbound-method`、`eslint/no-unused-vars` 及生产代码 `as unknown as` 禁令，不阻断历史存量代码。支持 `--base`/`--head`/`--staged`/位置参数/`--files`。 |
| `lint-changed.test.mjs` | `pnpm test:scripts` | 已启用 | 临时 Git 仓库中检查工作区、暂存区和提交快照、UTF-8 字节位置、多行断言、旧行豁免、空树与删除文件。 |
| `ast-grep/`（`sgconfig.yml`、`rules/`、`rule-tests/`） | `pnpm lint:ast` / `pnpm test:lint-rules` | 已启用 | AST 业务红线扫描与规则正反例快照自测；当前含 `no-json-parse-cast`、`no-unawaited-expect-rejects`、`no-direct-spec-prompt-concat`、`no-hardcoded-hex-in-ui` 四条规则。 |
| `guardrails.test.mjs` | `pnpm test:scripts` | 已启用 | 用实际工作区路径和扩展名验证 Oxlint 分层规则与 AST 扫描范围；校验许可分级、清单、独立副本和离线打包声明。 |
| `install-git-hooks.mjs` | `pnpm prepare` | 已启用 | 常规 Git 工作区安装 `.githooks/pre-push`。保留已有 Hooks 路径和自定义脚本，跳过 CI 与关联工作树。 |
| `git-hooks.test.mjs` | `pnpm test:scripts` | 已启用 | 检查既有配置保留、多引用推送和删除分支。 |
| `release-notes.mjs` / `release-notes.test.mjs` | `node scripts/release-notes.mjs [vX.Y.Z]` / `pnpm test:scripts` | 已启用 | 从变更日志提取未发布或指定版本的 Markdown；测试覆盖版本选择与发布表单字段。见[发版流程](../skills/release/SKILL.md)。 |
| `release-apps.sh` / `release-apps.mjs` | `bash scripts/release-apps.sh linux` | 已启用 | 在目标系统构建 `linux`、`windows`、`macos` 或 `android` 安装包。安装包附来源、MIT 正文、数据署名和第三方许可声明，单文件 HTML 内嵌对应声明。签名后用 `release-apps-stage.sh` 筛选四个附件并计算 SHA-256。见[发版流程](../skills/release/SKILL.md)。 |
| `export-schema`（见 `@zsx/spec`） | `pnpm --filter @zsx/spec export:schema` | 已启用 | 从 `packages/spec` 的 Zod 定义导出 JSON Schema 到 `packages/spec/schema/`。 |

## 使用规范

1. 数据脚本禁止修改 `data/raw/` 下的原始只读 CSV。
2. 所有脚本必须保持可重复执行（幂等）、采用原子写入并在失败时返回非零退出码。
3. 执行 `build-lexicon.mjs` 与 `validate-data.mjs` 前须确保 `@zsx/spec` 与 `@zsx/lexicon` 已编译（`pnpm --filter @zsx/spec build && pnpm --filter @zsx/lexicon build`）。
4. 新增静态/AST 规则前先阅读 [add-guardrail SKILL](../skills/add-guardrail/SKILL.md)；增量规则只约束新增行，全仓红线应优先重构存量代码而非添加永久豁免。
5. 跨语言资产校验：`python3 integrations/python/scripts/sync_assets.py --check` 与 `pytest integrations/python/tests integrations/comfyui/tests` 需与 Node 侧门禁保持同步；本地可用 `.venv`（参见 [CONTRIBUTING.md](../CONTRIBUTING.md) §3）。
6. 详细操作流程参见 [data-pipeline SKILL](../skills/data-pipeline/SKILL.md)。
