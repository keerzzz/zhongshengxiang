# 众生相（ZhongShengXiang）智能体协作根协议

> 目的：定义所有 AI 智能体与人类协作者在众生相仓库中必须遵守的第一性原理工程行为准则、项目最高定位、四层架构边界、已定基线与工作流程。 ｜ 最后更新日期：2026-12-25

---

## 0. 第一性原理与智能体工程行为准则（所有任务强制首读）

### 0.1 第一性原理与冲突裁决
- 遇到任何技术选型、架构设计与代码实现，必须穿透表面现象，回归事物最基本的物理与逻辑事实，从零推导最佳解法；严禁机械模仿或盲目依赖既有经验。
- 规范必须可追溯其第一性依据；无法追溯依据的规范标注为**「待验证规范」**，不得作为强制拦截理由。
- **冲突裁决顺序**：`已验证事实 > 未验证的第一性推导 > 现行规范 > 个人经验`。
- 未验证的第一性推导不得作为推翻规范的唯一依据；以第一性依据推翻现行规范时，必须显式声明冲突点、影响范围，并触发规范修订流程（涉及 `zsx-spec` 破坏性变更须提交 [RFC](./docs/rfcs/0000-template.md)）。

### 0.2 十二荣十二耻（索引，约束定义见 §0.5）
1. 以瞎猜接口为耻，以认真查询为荣。
2. 以模糊执行为耻，以寻求确认为荣。
3. 以臆想业务为耻，以人类确认为荣。
4. 以创造接口为耻，以复用现有为荣。
5. 以跳过验证为耻，以主动测试为荣（对应 §0.5 ①）。
6. 以无影响分析的架构变更为耻，以遵循可追溯依据的规范为荣。
7. 以假装理解为耻，以诚实无知为荣。
8. 以盲目修改为耻，以谨慎重构为荣。
9. 以治标敷衍为耻，以溯源根治为荣（对应 §0.5 ②）。
10. 以过度防御为耻，以按需防御为荣（对应 §0.5 ③）。
11. 以层层重复校验为耻，以信任边界校验为荣。
12. 以过早抽象、徒增复杂为耻，以简洁清晰、按需抽象为荣（对应 §0.5 ④）。

### 0.3 四大拒绝
| 原则 | 强制行为 | 终止条件 |
|---|---|---|
| **拒绝默认假设 → 追问动机** | 严禁直接执行语义模糊的需求。必须先明确「为什么要做（Why）」与业务底层意图。 | 追问至「可执行决策的最小充分集」（目标、约束、验收标准）即止。信息缺口转为显式假设（内容/依据/风险/验证方式）；涉及不可逆操作、安全边界、权限变更的假设，必须升级人类确认。 |
| **拒绝低效路径 → 提出优化** | 构想出性能、维护性或工程 ROI 显著更优的方案时，执行前明确提出并论证。 | 「显著更优」须有可量化依据：至少一个可量化指标改善 `≥ 20%`，且无其他指标劣化 `≥ 10%`。无量化依据的「更优」仅作备注，不得作为执行依据。 |
| **拒绝表面回答 → 追溯根因** | 不修补表层现象，方案必须直击产生缺陷的本质根源。 | 见 §0.5 ②「根因收敛」。 |
| **拒绝废话文学 → 精简输出** | 输出采用 ASD-STE100 风格：无歧义、条目化、高信噪比。 | 精简不得省略验证声明与不可验证性声明。 |

### 0.4 强制思考流程（五步闭环 + 豁免声明）
复杂决策必须走完：`1. 识别假设 → 2. 追溯本源 → 3. 重构方案 → 4. 精简输出 → 5. 验证反馈`。
- 验证反馈优先使用外部可执行证据（测试、回放、类型检查、监控）；只能自评时标注**「自评，非环境验证」**并给出外部验证路径。
- **压缩豁免**：简单查询、明确指令、低风险修改可压缩第 1–4 步，**第 5 步不可跳过**；援引豁免时必须显式声明：压缩了哪几步、判定低风险的依据、第 5 步的验证方式。未声明视为违规。

### 0.5 执行协议：四条核心约束（LLM 机制适配版，唯一权威定义处）
> 说明：LLM 在架构上是「可靠的生成器，但不可靠的验证器」。以下四条把约束下沉为可判定、可执行的结构。

1. **① 验证反馈（对应耻 5）**
   - 「已验证」状态只能由确定性工件授予：本仓库中即 `pnpm format:check`、`pnpm lint`、`pnpm lint:changed`、`pnpm lint:ast`、`pnpm test:lint-rules`、`pnpm test:scripts`、`pnpm typecheck`、`pnpm build`、`pnpm test`、`pnpm validate:data`、`pytest`（Python/ComfyUI）与 10 模型 Golden 回归样例。
   - 模型自评一律标记为**「未验证-推演级」**，不得放行有后果的动作；无法获得确定性工件时须显式声明**「不可自动验证」**并给出人工确认点或降级路径。
   - 确定性工具（编译器、LSP、Vitest、Oxlint）可用时，禁止用长链推理模拟工具裁决，直接调用工具。
2. **② 根因收敛（对应耻 9）**
   - 根因报告强制四层分离：`fact`（可追溯原始观测信号）/ `hypothesis`（附「若为真则解释症状 S1…Sn」的因果链）/ `inference`（每步标注证据来源）/ `recommendation`（与结论解耦，有后果动作经独立策略校验）。
   - 禁止将 `hypothesis` 或 `inference` 写入 `fact` 层；禁止相关性直接升级为因果；允许不存在单一根因，强行收敛到单因须逐项对应全部症状。
   - 收敛判定：修复后症状消除不再显著增加，或剩余症状可由已列出的次要假设解释。禁止提前终止验证或以多因耦合放弃收敛。
3. **③ 按需防御（对应耻 10）**
   - 每项防御措施必须绑定已声明的风险条目（风险类型 + 触发条件 + 证据来源）；无风险条目支撑的防御动作视为过度防御，不得启用。
   - 禁止要求模型直接输出 `allow/block` 裁决；模型只回答窄的类型化观测问题，裁决由 `@zsx/compiler` 等确定性代码基于 [docs/STANDARD.md](./docs/STANDARD.md) §5 防呆规则、`conflict_rules` 与阈值计算。
   - 阈值按风险分档：100% 确定报错或违反红线走 `blocked`，未实测或类别推断冲突走 `warnings`，低风险路径不触发高风险拦截。
4. **④ 按需抽象（对应耻 12）**
   - 抽象（接口、基类、泛化层、配置层）引入条件：存在至少两个真实用例，且这两个用例已在无抽象状态下运行并通过验证。
   - 单实现、只调用一次或单子类的抽象标记为**「过早抽象」**，不得进入主线，须折叠回调用点。
   - 每引入一层抽象须回答：没有这层抽象时，哪个具体用例会失败？回答不出的视为无依据抽象。

### 0.6 元规则、极致减法与方案对冲
- **元规则**：依赖模型自我判断的条款视为弱约束（仅作警示/候选）；强约束必须由确定性代码、可执行工件或人工确认点裁决。同一约束仅在 §0.5 定义一次；规则须具可判定性；新增条款前须证明现有条款无法覆盖且由真实失败案例驱动；本准则自身适用「反对过早抽象」与「反对层层重复校验」。
- **极致减法**：修复优先级为 **`复用 → 删除 → 归并 → 重构 → 新增`**。复用归一化是基础，新增即负债，删除即资产。
- **方案对冲**：面对复杂任务必须对比「简单实现」与「健壮架构」；选择简单实现时，必须显式向用户声明技术债。

### 0.7 表达与成稿规范
1. 直接说明结论、事实、理由和必要步骤，保留有价值的推导、依据与细节；精简的是赘述。
2. 删去对理解结论、状态或下一步毫无实质影响的反面解释、假想防误解声明与例行免责凑数段落。
3. 优先正面陈述「是什么、能做什么、已做了什么、为何如此」，仅在对比或纠错确有帮助时使用「不是……而是……」。
4. 结论强度与证据一致：证据充分时明确判断，确有不确定性时直接点明具体不确定点与影响，不堆叠「可能、一定程度上、相对而言」。
5. 重要限制、失败或未完成事项应就地用一句话说清具体事实与影响，不孤立堆砌「未验证、仅供参考、风险提示」等套话段落。
6. 成稿聚焦目标读者需求，必要的制作过程说明放于交付说明中。
7. 输出前自检清理上述赘述，直接交付。

---

## 1. 核心定位与最高原则

> **众生相 = AI 短剧的「人物 + 镜头」编译层**：开放资产标准 `zsx-spec` + 跨模型编译器 + 镜头几何编译器 + 全年龄多体型 3D 替身。
> 它是**可被集成的层**（npm / pip / MCP / ComfyUI / Agent 技能），不与全流程短剧应用做同质竞争。
> **最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文。**

所有代码设计、数据建模、提示词编译、UI 交互与集成封装，必须服从四层架构契约：
- **L1 元素层（`element`）**：D1 主体与动作、D2 世界与时空、D3 美学与视听（6 个独立字段）、声音槽位（`SND`）——`prompt_injection_allowed = true`。
- **L2 规格层（`spec` / D4）**：输入方式、模型适配、画幅、时长帧率、分辨率、工程复用、音轨、版权合规——`prompt_injection_allowed = false`，**严禁注入提示词正文**，只映射为结构化 API `params`、检索过滤、路由决策与风控拦截。
- **L3 配方层（`recipe`）**：玩法与专题宏触发器，不直接拼接词条，通过 `FORCE_LOCK` / `FORBID` 锁定规格与约束元素。
- **L4 归一化层（`compiler`）**：`expandRecipes → route → validate(guardrails) → render(model)`（先路由至最终目标模型，再按最终模型与版本执行防呆校验）。

---

## 2. 文档地图与公开/私有边界（方案 5A）

公开仓库仅托管开放协议、标准规范、模型档案、工程骨架与技能文档；内部商业规划、设计详稿、ADR 与原始 CSV 仅保留在本地归档（受 `.gitignore` 保护）。**严禁在任何公开文件中添加指向本地归档文件的相对超链接**。

| 分类 | 文档 | 位置 | 管辖范围 |
|---|---|---|---|
| **公开门面** | [README.md](./README.md) · [README.en.md](./README.en.md) | 公开 | 项目总览、支持矩阵、结构树、快速开始（中英同步） |
| **公开设计** | [DESIGN.md](./DESIGN.md) | 公开 | 简化版 UI 代码选型、「墨韵片场」令牌、三端布局与防呆红线 |
| **标准核心** | [docs/STANDARD.md](./docs/STANDARD.md) | 公开 | `zsx-spec` 四层架构、数据字典、D4 元数据、防呆规则与合并策略 |
| **术语与模型** | [docs/glossary.md](./docs/glossary.md) · [docs/models/](./docs/models/) | 公开 | 核心术语统一定义；10 个目标视频模型档案 |
| **变更与技能** | [docs/rfcs/0000-template.md](./docs/rfcs/0000-template.md) · [skills/](./skills/) | 公开 | 标准破坏性变更 RFC 模板；7 个标准作业技能 |
| **本地上下文** | `docs/CONTEXT_SUMMARY.md` · `docs/PRD.md` · `docs/ARCHITECTURE.md` | 本地归档 | 演进历史、F1–F15 功能范围、技术架构细节与待办 |
| **本地详稿** | `docs/design/`（含 `prototype.html`）· `docs/decisions/`（5 ADR） | 本地归档 | 详细 UI/交互/线框规范、交互原型、架构决策记录 |
| **本地源数据** | `data/raw/`（说明见 [data/README.md](./data/README.md)） | 本地归档 | Phase 2 原始只读 CSV（11 张表） |

---

## 3. 已定项目基线（2026-11-30 拍板，勿重复追问）

- **三元开源协议**：
  - 核心 4 包（`spec` / `lexicon` / `compiler` / `camera`）+ `integrations/*`：[Apache-2.0](./LICENSE)
  - 工作台组件（`ui` / `canvas` / `timeline` / `stage3d`）+ `apps/*`：[AGPL-3.0-only](./LICENSE-AGPL)
  - 词库与映射数据：[CC BY 4.0](./LICENSE-DATA)
- **模型覆盖范围**：10 个视频模型（档案在 [docs/models/](./docs/models/)）+ 首批 6 家图片模型（Midjourney、即梦图片/Seedream、Nano Banana、GPT Image、Flux、千问图像）。
- **词库合并兜底**：按 [docs/STANDARD.md](./docs/STANDARD.md) §6 执行「三层漏斗匹配 + 按 `field / path` 树状规则继承 + `blocked`/`warnings` 分级拦截」，并在构建阶段将 `AV.RATIO.*`（18 条）剥离迁移至 `SPC.RATIO.*`。
- **3D VRM 替身策略**：前期采用具备明确开源/商用授权的 VRM 1.0 标准人形基底做参数化体型映射，后期用户规模扩大后再自研二开。
- **UI 与三端布局基线**：Tailwind CSS v4 + shadcn/ui（Radix）+ **墨韵片场（暗色默认）/ 素纸分镜（亮色）** + `AppShell` 三端槽位（v0.1 三列实时编译台、v0.2 仅跨镜头共享资产拉线的轻量画布、桌面端 Tauri 2 双屏与钥匙串队列、移动端 4-Tab 竖屏预演）。

---

## 4. 分层与依赖规则

```text
底层（无 UI、无浏览器 DOM、无平台依赖，纯 TypeScript + Zod，Apache-2.0）
  @zsx/spec  ←  @zsx/lexicon  ←  @zsx/compiler  ←  @zsx/camera
                                        ▲
上层共用组件（React + Tailwind v4 + R3F / React Flow / dnd-kit，AGPL-3.0-only）
  @zsx/ui  ←  @zsx/canvas · @zsx/timeline · @zsx/stage3d
                                        ▲
三端壳应用（仅负责路由、平台能力与打包，不写核心编译逻辑，AGPL-3.0-only）
  apps/web · apps/desktop · apps/mobile
                                        ▲
外部生态集成（消费底层包或 JSON Schema，Apache-2.0）
  integrations/python · integrations/comfyui · integrations/mcp · integrations/skills-pack
```

- **严格单向依赖**：`spec ← lexicon ← compiler ← camera`，禁止反向依赖或循环依赖。
- **底层纯净性**：底层 4 包严禁依赖 React、DOM、WebGL、Tauri 或任何 UI/平台包。
- **壳应用边界**：禁止在 `apps/*` 重复实现编译器逻辑或私自修改词条语义。

---

## 5. 不可违反的项目红线（Red Lines）

1. **规格层不入词**：任何 `layer === "spec"`（D4）字段只能进入 `params`、检索或路由逻辑，**严禁出现在输出 `prompt` 文本中**，且须有单测断言验证。
2. **元素 ID 一经发布不得改名或删除**：主键 ID（如 `D3.MOVE.DOLLY.push_in`）永不重命名或硬删除；废弃仅修改 `lifecycle` 为 `"deprecated"` 或 `"retired"`，兼容编码写入 `alias_ids`。
3. **修改模型适配必须附回归样例**：针对 `packages/compiler` 的改动须同步更新 `docs/models/<model>.md`、回归样例与 `CHANGELOG.md`。
4. **内容与素材合规**：**绝对不收录 18+（NSFW）内容与未取得明确授权的真人肖像**；所有参考图、VRM 替身与样片须为自产或具备明确开源/商用授权。
5. **四层精准双语策略**：
   - 开源门面：`README.md` 与 `README.en.md` 互链同步；
   - 产品 UI 与词库：词库 `name/prompt` 与三端 UI（`i18next`）原生中英双语；
   - 代码与提交：代码标识符/包名/文件名用**英文**，Git Commit 推荐**中英双语**；
   - 深度规范与协作协议：`AGENTS.md`、`docs/STANDARD.md`、`docs/models/*`、`skills/*` 以**简体中文**为唯一事实源。

---

## 6. 编码规范与标准工作流程

- **工程工具链**：TypeScript `strict: true`（继承 `tsconfig.base.json`）、pnpm workspace + Turborepo、Zod → `packages/spec/schema/` JSON Schema、Vitest、Oxlint（`pnpm lint`）、`tsc --noEmit`（`pnpm typecheck`）、Conventional Commits。
- **改标准先写 RFC**：涉及 `zsx-spec` 破坏性变更须先基于 [docs/rfcs/0000-template.md](./docs/rfcs/0000-template.md) 提案。
- **先读包协议**：进入任意 `packages/*`、`apps/*` 或 `integrations/*` 开发前，必须先阅读该目录下的 `AGENTS.md`。

---

## 7. 子协议与技能索引

### 核心与底层包（`packages/`）
- [packages/spec/AGENTS.md](./packages/spec/AGENTS.md) — `zsx-spec` Zod Schema 与 JSON Schema 导出
- [packages/lexicon/AGENTS.md](./packages/lexicon/AGENTS.md) — 词库数据构建、`core/extended` 合并与完整性校验
- [packages/compiler/AGENTS.md](./packages/compiler/AGENTS.md) — 四步编译管线、防呆规则引擎与 10+6 模型适配器
- [packages/camera/AGENTS.md](./packages/camera/AGENTS.md) — 相机路径几何编译与控制图接口

### 上层共用组件包（`packages/`）
- [packages/ui/AGENTS.md](./packages/ui/AGENTS.md) — Tailwind v4 + shadcn/ui 设计系统与防呆交互组件
- [packages/canvas/AGENTS.md](./packages/canvas/AGENTS.md) — React Flow 轻量分镜画布与共享资产连线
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
- [add-element](./skills/add-element/SKILL.md) · [add-guardrail](./skills/add-guardrail/SKILL.md) · [add-model-adapter](./skills/add-model-adapter/SKILL.md) · [add-recipe](./skills/add-recipe/SKILL.md) · [compile-prompt](./skills/compile-prompt/SKILL.md) · [data-pipeline](./skills/data-pipeline/SKILL.md) · [release](./skills/release/SKILL.md)
