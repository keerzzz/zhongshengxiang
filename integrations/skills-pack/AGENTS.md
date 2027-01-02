# `integrations/skills-pack` 智能体协作协议

> **v0.2 Alpha · 源码提供**（`zsx-director`，四个目标宿主均为 `experimental`）
> 本协议定义外部 Agent 技能包的产物、MCP 工具契约与验收范围。 ｜ 更新于 2026-12-26

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
[`zsx-director`](./skills/zsx-director/SKILL.md) 指导外部创作者和第三方 Agent 通过 `@zsx/mcp` 选择人物与镜头元素、查看配方约束并调用 16 个模型适配器编译提示词与参数。技能不自动发起付费生成。

## 2. 分发清单与工具契约

- [`manifest.json`](./manifest.json) 声明 `skillName`、`version`、`license`、`specVersion` 和 `entrySkill`。当前技能版本为 `0.2.0-alpha.1`，对应标准版本 `0.1.0`。
- `targetAgents` 列出 `antigravity`、`claude-code`、`codex`、`openclaw`。各自的 `hostVerificationStatus` 均为 `experimental`，仍待逐一安装验收。
- `requiresMcpTools` 对应 [MCP 的四个工具](../mcp/src/handlers.ts)。`list_models` 列出模型能力，`search_elements` 查询元素，`get_recipe` 读取锁禁规则，`compile_prompt` 返回编译结果与诊断。遇到 `blocked` 非空时停止下发，保留空正文、空参数和拦截原因。`productionIssues` 非空时保留草稿并提示补齐，停止交付。

## 3. 依赖白名单
- `@zsx/mcp`（stdio）是当前技能使用的入口。[本地安装](./README.md)需配置 MCP 并将技能目录复制或链接到宿主。原定的备选入口 `integrations/python` CLI 仍为规划项。
- 与仓库根目录 `skills/` 区分：根 `skills/` 服务于**维护众生相自身仓库的开发者与 Agent**；`integrations/skills-pack/` 服务于**使用众生相能力的外部创作者与第三方 Agent**。

## 4. 禁止事项
- **严禁**在外部技能文档中教授模型绕过 D4 规格隔离或忽略 `blocked` 告警的做法。
- **严禁**在技能示例中包含 18+ 或未授权真人/IP 提示词示例。

## 5. 测试要求
- 校验所有导出技能文件均具备合法 YAML front matter（`name`、`description`）且引用工具名与 `@zsx/mcp` 100% 一致。
- 构建 MCP 及其上游包后，从仓库根目录运行 `node integrations/skills-pack/scripts/validate-pack.mjs`。[校验脚本](./scripts/validate-pack.mjs)检查清单、入口和头部字段，核对工具名与 `MCP_TOOL_DEFINITIONS`，再用公开词库样例直接调用本地处理函数，回放成功、缺首帧草稿和 `SPEC_IN_ELEMENTS_FORBIDDEN` 硬阻断。宿主安装和 stdio 传输不在该脚本的验证范围内。

## 6. 交付状态与待办（v0.2 Alpha）
- [x] 已提供 `zsx-director` 技能、分发清单和本地校验脚本。
- [ ] 逐一验证四个目标宿主的安装与 MCP 工具调用。
- [ ] 同步发布打包与一键安装脚本。
