# `integrations/skills-pack`（外部 Agent 技能分发包）

> **状态：Planned Skeleton (v0.2) — v0.1 请优先使用 `@zsx/spec` JSON Schema 或 `@zsx/mcp` 接入**
> 目的：说明面向外部 AI Agent 分发的众生相技能包定位，以及它与仓库内置 `skills/` 的边界区别。 ｜ 最后更新日期：2026-12-04

本目录规划在 v0.2 打包面向第三方 AI Agent 与开源短剧工具使用的独立技能分发包（消费 `@zsx/mcp` 工具集），区别于仓库根目录服务内部研发流程的 [skills/](../../skills/)。在 v0.1 阶段，外部 AI 宿主可直接按 [integrations/mcp/README.md](../mcp/README.md) 挂载 `@zsx/mcp` Server 获得全部 4 个标准工具。

- 协作规范与接口草案：[AGENTS.md](./AGENTS.md)
- MCP 工具协议：[../mcp/AGENTS.md](../mcp/AGENTS.md)
