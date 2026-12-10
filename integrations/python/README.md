# `integrations/python`（Python pip 包）

> **状态：Planned Skeleton (v0.2) — v0.1 请优先使用 `@zsx/spec` JSON Schema 或 `@zsx/mcp` 接入**
> 目的：说明 Python 集成包 `zhongshengxiang` 的定位、JSON Schema 校验方式与规划边界。 ｜ 最后更新日期：2026-12-04

本目录为面向 Python 脚本、AI 短剧后端工具与 ComfyUI 节点的标准集成包规划入口（v0.2 交付 Python 源码与 PyPI 包）。在 v0.1 阶段，Python 工作流可直接通过标准库 `json` + `jsonschema` 消费 `packages/spec/schema/*.schema.json` 进行资产与规格校验，或通过 MCP 客户端连接 `@zsx/mcp` 调用四步编译管线。

- 协作规范与契约草案：[AGENTS.md](./AGENTS.md)
- 标准 JSON Schema 目录：[../../packages/spec/AGENTS.md](../../packages/spec/AGENTS.md)
