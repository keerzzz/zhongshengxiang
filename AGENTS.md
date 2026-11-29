# 众生相（ZhongShengXiang）智能体协作根协议

> 目的：定义所有 AI 智能体与人类协作者在众生相仓库中必须遵守的最高定位、原则、分层依赖、编码规范与工作流程。 ｜ 最后更新日期：2026-11-29

## 1. 核心定位与最高原则

> **众生相 = AI 短剧的「人物 + 镜头」编译层**：开放资产标准 `zsx-spec` + 跨模型编译器 + 镜头几何编译器 + 全年龄多体型 3D 替身。
> 它是**可被集成的层**（npm / pip / MCP / ComfyUI / Agent 技能），不是又一个全流程应用。
> **最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文。**

所有代码设计、数据建模、提示词编译、UI 交互与集成封装，必须无条件服从以下四层架构契约：
- **L1 元素层（`element`）**：D1 主体与动作、D2 世界与时空、D3 美学与视听（6 个独立字段）、声音槽位（`SND`）——`prompt_injection_allowed = true`。
- **L2 规格层（`spec` / D4）**：输入方式、模型适配、画幅、时长帧率、分辨率、工程复用、音轨、版权合规——`prompt_injection_allowed = false`，**严禁注入提示词正文**，只映射为结构化 API `params`、检索过滤、路由决策与风控拦截。
- **L3 配方层（`recipe`）**：玩法与专题宏触发器，不直接拼接词条，通过 `FORCE_LOCK` / `FORBID` 锁定规格与约束元素。
- **L4 归一化层（`compiler`）**：`expandRecipes → validate(guardrails) → route → render(model)`。

---

## 2. 文档地图（必读顺序）

开始任何任务前，先按以下顺序查阅对应文档（标有「本地归档」的文件按仓库规范仅保留在本地工作区，不纳入公开远端）：

| 顺序 | 文档 | 管辖范围 |
|---|---|---|
| 1 | `docs/CONTEXT_SUMMARY.md`（本地归档） | 项目上下文、演进脉络、已定决策、路线图与未决清单 |
| 2 | [docs/STANDARD.md](./docs/STANDARD.md) | `zsx-spec` 四层架构、14+ 列数据字典、D4 元数据、编译管线与防呆规则 |
| 3 | `docs/PRD.md`（本地归档） | 产品范围、F1–F15 功能清单、竞品边界与里程碑 |
| 4 | `docs/ARCHITECTURE.md`（本地归档） | monorepo 分层、三端定位、核心数据流与技术选型 |
| 5 | [docs/glossary.md](./docs/glossary.md) | 核心术语统一定义 |
| 6 | `docs/design/`（`DESIGN_SYSTEM.md` 等 4 份，本地归档） | 「墨韵片场」UI 令牌、三端信息架构、交互规范与 ASCII 线框图 |
| 7 | `docs/decisions/`（5 份 ADR，本地归档） | 架构决策记录 |
| 8 | [docs/models/](./docs/models/) | 10 个目标视频模型档案（语法、限制、参数、陷阱） |
| 9 | [skills/](./skills/) | 6 个标准作业技能（加元素、加配方、改适配器、编译、数据管线、发版） |

---

## 3. 分层与依赖规则

```text
底层（无 UI、无浏览器 DOM、无平台依赖，纯 TypeScript + Zod）
  @zsx/spec  ←  @zsx/lexicon  ←  @zsx/compiler  ←  @zsx/camera
                                        ▲
上层共用组件（React + Tailwind + R3F / React Flow / dnd-kit）
  @zsx/ui  ←  @zsx/canvas · @zsx/timeline · @zsx/stage3d
                                        ▲
三端壳应用（仅负责路由、平台能力与打包，不写核心编译逻辑）
  apps/web · apps/desktop · apps/mobile
                                        ▲
外部生态集成（消费底层包或 JSON Schema）
  integrations/python · integrations/comfyui · integrations/mcp · integrations/skills-pack
```

- **严格单向依赖**：`spec ← lexicon ← compiler ← camera`，禁止反向依赖或循环依赖。
- **底层纯净性**：`packages/spec`、`packages/lexicon`、`packages/compiler`、`packages/camera` **严禁依赖** React、DOM、WebGL、Tauri 或任何 UI/平台包。
- **壳应用边界**：`apps/web`、`apps/desktop`、`apps/mobile` 只是薄壳，禁止在 `apps/*` 中重复实现编译器逻辑或私自修改词条语义。

---

## 4. 不可违反的规则（Red Lines）

1. **规格层不入词**：任何 `layer === "spec"`（D4）的字段（画幅、时长、分辨率、fps、循环、绿幕、版权标签等）只能进入 `params` 或过滤/路由逻辑，**严禁出现在输出 `prompt` 文本中**，且必须有单元测试断言验证。
2. **元素 ID 一经发布不得改名或删除**：主键 ID（如 `D3.MOVE.DOLLY.push_in`）一旦进入发布版本，永不重命名或硬删除；废弃时只能修改 `lifecycle` 为 `"deprecated"` 或 `"retired"`，历史兼容编码写入 `alias_ids`。
3. **新增或修改模型写法必须附回归样例**：任何针对模型适配器（`packages/compiler`）的改动，必须同步更新 `docs/models/<model>.md`、回归样例与 `CHANGELOG.md`。
4. **内容安全底线**：**绝对不收录 18+（NSFW）内容与未取得明确授权的真人肖像**。
5. **素材授权底线**：所有参考图、VRM 替身资产与实测样片必须为项目自产或具备可追溯的明确开源/商用授权。
6. **文档语言与代码语言（四层精准双语策略）**：
   - 开源门面：`README.md` 与 `README.en.md` 保持中英双语互链同步；
   - 产品 UI 与词库：词库 `name/prompt` 与三端 UI 文案（`i18next`）原生支持中英双语；
   - 代码与提交：所有代码标识符、包名、文件名、元素代码段使用**英文**，Git Commit 推荐使用**中英双语**；
   - 深度技术规范与协作协议：`AGENTS.md`、`docs/STANDARD.md`、`docs/models/*`、`skills/*` 以**简体中文**为唯一事实源（Single Source of Truth）。
   - 本文件最后更新日期：2026-11-30。

---

## 5. 编码与工程规范

- **语言与构建**：TypeScript `strict: true`（继承 `tsconfig.base.json`），pnpm workspace + Turborepo。
- **Schema 与跨语言契约**：使用 **Zod** 在 `@zsx/spec` 定义核心数据结构，并导出标准 **JSON Schema** 至 `packages/spec/schema/` 供 Python 等非 TS 环境校验。
- **测试框架**：使用 **Vitest**；核心边界（D4 不入词、FORCE_LOCK/FORBID、防呆拦截、`retired` 降级路由）必须覆盖单测。
- **代码检查**：使用 **Oxlint**（`pnpm lint`）与 `tsc --noEmit`（`pnpm typecheck`）。
- **提交规范**：遵循 **Conventional Commits**（如 `feat(compiler): ...`、`docs(spec): ...`、`fix(lexicon): ...`、`chore(repo): ...`）。

---

## 6. 标准工作流程

1. **改标准先写 RFC**：涉及 `zsx-spec` 破坏性变更（字段增删改、四层边界调整、ID 规则变更），必须先基于 [docs/rfcs/0000-template.md](./docs/rfcs/0000-template.md) 提交 RFC。
2. **改模型适配三件套**：修改或新增模型适配规则时，同步更新 `docs/models/<model>.md` + 编译器回归样例 + `CHANGELOG.md`。
3. **不猜测原则**：遇到未决协议、未知模型 API 行为或两份词库冲突无法判定时，**先询问维护者**，并在文档中标注来源或未验证状态。
4. **先读包协议**：进入任意 `packages/*`、`apps/*` 或 `integrations/*` 目录开发前，**必须先阅读该目录下的 `AGENTS.md`**。

---

## 7. 子协议与技能索引

### 核心与底层包（`packages/`）
- [packages/spec/AGENTS.md](./packages/spec/AGENTS.md) — `zsx-spec` Zod Schema 与 JSON Schema 导出
- [packages/lexicon/AGENTS.md](./packages/lexicon/AGENTS.md) — 词库数据构建、`core/extended` 合并与完整性校验
- [packages/compiler/AGENTS.md](./packages/compiler/AGENTS.md) — 四步编译管线、防呆规则引擎与 10+ 模型适配器
- [packages/camera/AGENTS.md](./packages/camera/AGENTS.md) — 相机路径几何编译与控制图接口

### 上层共用组件包（`packages/`）
- [packages/ui/AGENTS.md](./packages/ui/AGENTS.md) — Tailwind + shadcn/ui 设计系统与防呆交互组件
- [packages/canvas/AGENTS.md](./packages/canvas/AGENTS.md) — React Flow 分镜画布与卡片连线
- [packages/timeline/AGENTS.md](./packages/timeline/AGENTS.md) — 自研时间轴与底部播放器
- [packages/stage3d/AGENTS.md](./packages/stage3d/AGENTS.md) — three.js + R3F + VRM 3D 替身预演与控制图通道

### 三端壳应用（`apps/`）
- [apps/web/AGENTS.md](./apps/web/AGENTS.md) — 全功能 Web 应用（React 19 + Vite + IndexedDB）
- [apps/desktop/AGENTS.md](./apps/desktop/AGENTS.md) — 桌面端（Tauri 2 + 系统钥匙串 + 自带 Key 直连生成）
- [apps/mobile/AGENTS.md](./apps/mobile/AGENTS.md) — 移动端轻量壳（Tauri 2 移动端 / Expo）

### 外部集成（`integrations/`）
- [integrations/python/AGENTS.md](./integrations/python/AGENTS.md) — Python pip 包与 JSON Schema 校验
- [integrations/comfyui/AGENTS.md](./integrations/comfyui/AGENTS.md) — ComfyUI 自定义节点包
- [integrations/mcp/AGENTS.md](./integrations/mcp/AGENTS.md) — MCP Server 工具接口
- [integrations/skills-pack/AGENTS.md](./integrations/skills-pack/AGENTS.md) — 面向外部 AI Agent 的技能分发包

### 智能体技能（`skills/`）
- [add-element](./skills/add-element/SKILL.md) · [add-model-adapter](./skills/add-model-adapter/SKILL.md) · [add-recipe](./skills/add-recipe/SKILL.md) · [compile-prompt](./skills/compile-prompt/SKILL.md) · [data-pipeline](./skills/data-pipeline/SKILL.md) · [release](./skills/release/SKILL.md)
