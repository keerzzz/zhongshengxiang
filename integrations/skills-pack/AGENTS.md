# `integrations/skills-pack` 智能体协作协议

> **状态：Planned Skeleton (v0.2) — v0.1 请优先使用 `@zsx/spec` JSON Schema 或 `@zsx/mcp` 接入**
> 目的：定义面向外部 AI Agent 分发的独立技能包 `integrations/skills-pack` 的职责、接口约定与边界要求。 ｜ 最后更新日期：2026-12-04

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
将众生相的「人物/镜头选型 → 配方防呆 → 跨 16 模型编译」能力打包为符合通用 `SKILL.md` 规范的独立技能分发包，供外部 Agent 与开源短剧工作台（如 Jellyfish、DramaClaw、OpenMontage 等）零代码集成调用。

## 2. 公开接口与产物草案（v0.2 契约）

```ts
export interface ExternalSkillManifest {
  skillName: string;
  targetAgents: ("antigravity" | "claude-code" | "codex" | "openclaw")[];
  requiresMcpTools: ("search_elements" | "compile_prompt" | "get_recipe" | "list_models")[];
  specVersion: string;
}
```

## 3. 依赖白名单
- 依赖外部调用入口：`@zsx/mcp`（推荐）或 `integrations/python` CLI。
- 与仓库根目录 `skills/` 区分：根 `skills/` 服务于**维护众生相自身仓库的开发者与 Agent**；`integrations/skills-pack/` 服务于**使用众生相能力的外部创作者与第三方 Agent**。

## 4. 禁止事项
- **严禁**在外部技能文档中教授模型绕过 D4 规格隔离或忽略 `blocked` 告警的做法。
- **严禁**在技能示例中包含 18+ 或未授权真人/IP 提示词示例。

## 5. 测试要求（v0.2 落地时）
- 校验所有导出技能文件均具备合法 YAML front matter（`name`、`description`）且引用工具名与 `@zsx/mcp` 100% 一致。

## 6. 待办（v0.2）
- [ ] 编写面向外部创作者的 `zsx-director`（分镜选词与跨模型编译）对外技能。
- [ ] 同步发布打包与一键安装脚本。
