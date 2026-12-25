---
name: add-guardrail
description: 当发现缺陷或回归、需要把一条工程红线或不变量固化为确定性的静态护栏、AST 规则、属性测试或 E2E 门禁，或需要按季度评估已有护栏是否仍值得保留时使用。
---

# 缺陷沉淀与工程护栏建设（add-guardrail）

> 目的：规范把真实缺陷固化为「坏代码写不出来」的确定性护栏，覆盖静态写法、数据契约、属性不变量与端到端回归四类沉淀路径，并配套季度减法审视与形式化验证边界决策。 ｜ 最后更新日期：2026-12-25

## 何时使用

- 修复了一个缺陷或回归，需要防止同类问题再次进入主线（避免只修表象、不沉淀门禁）。
- 需要新增或收紧 `.oxlintrc.json`、ast-grep 规则、增量严格门禁 `scripts/lint-changed.mjs`、`scripts/validate-data.mjs`、`fast-check` 属性测试或 Playwright E2E。
- 需要复核某条存量护栏是否仍对应真实风险、是否存在误报成本或重复校验。
- 涉及 L4 形式化验证选型（是否引入 TLA+/Lean）时，按本文末节决策边界执行。

## 第一性依据（对应 [AGENTS.md](../../AGENTS.md) §0.5 与 §0.6）

- **验证反馈（§0.5 ①）**：护栏必须产出可执行、可复现、退出码明确的确定性工件；模型自评不算通过。
- **按需防御（§0.5 ③）**：每条护栏必须绑定已声明风险（风险类型、触发条件、真实失败案例或证据来源）；无风险条目的防御视为过度防御。
- **极致减法（§0.6）**：沉淀优先级 `复用 → 删除 → 归并 → 重构 → 新增`；优先复用已有门禁，不新增与 lint/format/ast-grep 重复的检查。
- **方案对冲（§0.6）**：简单门禁优先；若选择更强架构（如全量属性测试或形式化验证），必须显式说明成本与技术债。

## 四类缺陷的固定沉淀路由

| 缺陷类型 | 首选沉淀位置 | 判定通过标准 |
|---|---|---|
| 静态写法、依赖方向、分层越界、危险类型断言、未处理 Promise | [.oxlintrc.json](../../.oxlintrc.json)（`overrides` + `no-restricted-imports` / `no-restricted-globals` / 类型感知规则）或 [ast-grep 规则目录](../../scripts/ast-grep/rules/) + [规则自测目录](../../scripts/ast-grep/rule-tests/) | `pnpm lint` / `pnpm lint:ast` 全仓零 error；新规则必须带正例与反例快照，且 `pnpm test:lint-rules` 通过 |
| 资产 Schema、词库合并、层隔离、元标注污染、RATIO 剥离 | [scripts/validate-data.mjs](../../scripts/validate-data.mjs)、`packages/spec` Zod 契约（`safeParse`/`superRefine`）或 `packages/lexicon` 完整性校验 | `pnpm validate:data`（含 `--fixtures-only`）、`pnpm test` 对应包用例、`pnpm --filter @zsx/spec export:schema` 零漂移；跨语言需同步 `python3 integrations/python/scripts/sync_assets.py --check` |
| 边界组合、编译不变量、几何数值、状态机、优先级与幂等性 | `fast-check` 属性测试（`packages/*/src/*.property.test.ts`）或 Golden 回归样例 | 固定 `seed` 与 `numRuns: 200–300`、纯内存零 I/O，记录本次实测耗时；必含失败反例复现与生产不变量断言 |
| UI 交互、路由、IndexedDB 持久化、3D 预演与生产构建回归 | `apps/web/e2e/`（开发构建）或 `apps/web/e2e-prod/`（生产构建，Tier 2） | `pnpm --filter @zsx/web exec playwright test` 与 `test:e2e:prod` 通过；`blocked` / D4 泄漏场景必须断言 UI 拦截 |

## 执行步骤

1. **记录失败案例并完成根因分层**（[AGENTS.md](../../AGENTS.md) §0.5 ②）：先写明 `fact`（可复现命令、错误输出、涉及文件行号）、`hypothesis`、`inference`、`recommendation`；禁止把推测当事实。
2. **选定最靠左且成本最低的沉淀层级**：能由现有 Oxlint/ast-grep 表达的，不新增自定义脚本；能由单测或 `validate-data` 表达的，不升级 E2E；禁止在多处重复校验同一约束。
3. **落地规则或测试**：
   - 静态规则：在 [scripts/ast-grep/rules/](../../scripts/ast-grep/rules/) 新建规则，并在 [scripts/ast-grep/rule-tests/](../../scripts/ast-grep/rule-tests/) 补齐 `valid` 与 `invalid` 用例；需要全仓清零的红线，优先重构存量代码而不是新增永久豁免。
   - 增量严格规则：仅对新增行生效的规则（如 `no-unsafe-type-assertion`、`consistent-return`、`unbound-method`）由 [scripts/lint-changed.mjs](../../scripts/lint-changed.mjs) 承担，不得阻断历史存量代码。
   - 属性测试：参考 [compiler 属性测试](../../packages/compiler/src/compiler.property.test.ts)、[camera 属性测试](../../packages/camera/src/camera.property.test.ts) 与 [lexicon 属性测试](../../packages/lexicon/src/lexicon.property.test.ts)，使用 Zod Schema 构造合法输入，避免 `as unknown as` 与未校验断言。
4. **反向证伪（强制）**：临时注入一个最小坏样例（越界导入、`window` 使用、生产 `JSON.parse(x) as T`、新增行 `as unknown as`、未 `await` 的 `expect(...).rejects` 等），确认对应门禁以非零退出码精准报出目标文件与规则；随后还原并复跑全量门禁。
5. **补齐必要文档与元数据**：新脚本或规则登记到 [scripts/README.md](../../scripts/README.md)；协作流程变化同步到 [CONTRIBUTING.md](../../CONTRIBUTING.md)；确定性工件清单同步到 [AGENTS.md](../../AGENTS.md) §0.5 ①。
6. **运行全量门禁**：执行文末校验命令，确认退出码均为 `0`，并记录实测耗时与任何遗留豁免。

## 各路由落地细则

### 1. 静态写法与分层越界

- 分层边界统一固化在根 [.oxlintrc.json](../../.oxlintrc.json) 的 `overrides`：用 `no-restricted-imports` 阻止跨层包与 `packages/*/src/**` 越界导入，用 `no-restricted-globals` 约束底层 4 包的真实 `window` / `document` / `localStorage` / `sessionStorage` / `navigator` 标识符；纯文本字符串中的同名文字不应误报。
- 高阶语义红线（例如 `JSON.parse($X) as $T`、提示词模板直接插值 `specs.*`、测试漏 `await expect(...).rejects`、UI 硬编码十六进制颜色）使用 ast-grep 规则，不写正则扫源码。
- 每条 ast-grep 规则必须在 `rule-tests/` 提供正例与反例并提交快照；规则文案需包含风险与修复方式（对应 `AGENTS.md` §0.5 ③）。

### 2. 资产 Schema、词库与元标注

- Schema 事实源在 `packages/spec`；修改 Zod 后必须重新导出 `packages/spec/schema/` 并确认零漂移。
- 词库层隔离（`layer === "spec"` 与 `prompt_injection_allowed === false`）、`RATIO` 零残留、全局 ID/别名唯一性、配方引用可达性由 `scripts/validate-data.mjs` 与 `packages/lexicon` 完整性校验双重覆盖。
- 新增资产校验若涉及跨语言契约，必须同步运行 `python3 integrations/python/scripts/sync_assets.py --check` 与 `pytest integrations/python/tests integrations/comfyui/tests`。

### 3. 边界组合与不变量（属性测试 / Golden）

- 先列出可判定不变量（零泄漏、Fail-Closed、白名单收敛、确定性、幂等性、乱序等价、数值有限性），再写生成器；不要只断言「不抛异常」。
- 固定可复现参数（`seed` 与 `numRuns` 200–300），测试文件零磁盘 I/O、零网络、零定时器；失败时保留最小反例信息。
- 发现生产代码在极端输入下违反不变量时，先补失败用例，再回归到根源修复（例如数值溢出用安全公式与显式 finite 收敛），不要用放宽断言或跳过极端区间「通过」。
- 行为固定、可读性优先的契约使用 Golden 回归（如 10 模型编译输出、D4 隔离哨兵）；组合爆炸的输入空间使用 `fast-check`。

### 4. UI / 交互 / 3D 预演

- 开发构建回归覆盖在 [apps/web/e2e/workbench.spec.ts](../../apps/web/e2e/workbench.spec.ts)；生产构建与 stage3d 持久化闭环在 [apps/web/e2e-prod/stage3d-prod-persistence.spec.ts](../../apps/web/e2e-prod/stage3d-prod-persistence.spec.ts)。
- 涉及 3D 资源释放或 WebGL 上下文恢复时，必须覆盖 `dispose()` 与 `webglcontextlost` 降级路径；涉及 D4 泄漏或 `blocked` 时必须断言复制、导出与采纳按钮被禁用。

## 季度护栏减法审视机制（对接 [AGENTS.md](../../AGENTS.md) §0.6）

每季度末（与发版节奏对齐）对全部护栏做一次减法审视，输出一张可执行的保留/简化/删除清单：

1. **统计触发与成本**：逐条记录近两个季度内被该护栏真实拦截的缺陷次数、误报次数、维护/豁免成本（自定义脚本、规则快照、overrides、文档同步工作量）。
2. **判定规则**：
   - 连续两个季度（约半年）**零真实触发**，且维护成本高（需要独立脚本、跨包豁免或频繁更新快照）→ 评估**移除或降级**为普通单测/代码评审检查项。
   - 零触发但属于已声明红线且维护成本低（单条静态规则、无豁免）→ 可保留，但需在审视记录中写明保护的风险条目。
   - 连续出现误报或与其它门禁重复 → 按 `复用 → 删除 → 归并 → 重构 → 新增` 优先归并或删除。
   - 任何删除或放宽必须附带：风险条目、替代防线、在 PR 中记录决策，并确认不会重新引入已修复缺陷。
3. **记录留痕**：审视结论写入当季维护记录或 PR 描述，不新增仅靠人工记忆维持的「软约束」。

## L4 形式化验证决策

- **当前阶段明确不引入 TLA+ / Lean**。理由：核心逻辑以纯函数、同步数据契约和确定性编译管线为主，不存在需要模型检验的并发协议或分布式状态机；现有属性测试、Golden 回归与静态护栏已能以更低维护成本覆盖已声明风险。
- **重新评估触发条件**：仅当出现真实并发状态机缺陷（如多端同步队列、跨进程调度协议或不可由属性测试穷举的安全不变量）且已有证据表明确定性测试无法收敛时，再提交 RFC 评估引入轻量模型检验（如 TLA+ 局部规范）。

## 校验命令

```bash
pnpm check:policy
pnpm format:check
pnpm lint
pnpm lint:changed -- --base main
pnpm lint:changed -- --base main --head HEAD
pnpm lint:ast
pnpm test:lint-rules
pnpm test:scripts
pnpm typecheck
pnpm build
pnpm test
pnpm validate:data && pnpm validate:data -- --fixtures-only
pnpm --filter @zsx/spec export:schema && git diff --exit-code -- packages/spec/schema/
test -z "$(git ls-files --others --exclude-standard -- packages/spec/schema/)"
python3 integrations/python/scripts/sync_assets.py --check
pytest integrations/python/tests integrations/comfyui/tests -rs
pnpm --filter @zsx/web test:e2e
pnpm --filter @zsx/web test:e2e:prod
```
