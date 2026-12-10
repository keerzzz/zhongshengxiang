# `integrations/comfyui`（ComfyUI 自定义节点）

> **状态：Planned Skeleton (v0.2) — v0.1 请优先使用 `@zsx/spec` JSON Schema 或 `@zsx/mcp` 接入**
> 目的：说明 ComfyUI 节点集成包的节点清单、数据来源与使用边界。 ｜ 最后更新日期：2026-12-04

本目录规划在 v0.2 将众生相元素词库、配方防呆、16 模型提示词编译与 3D 预演控制包引入 ComfyUI 节点工作流。v0.1 阶段请使用 `apps/web` 编译台一键复制各模型提示词/参数，或通过 `@zsx/mcp` 在 Agent 侧自动生成工作流参数。

- 协作规范与节点清单：[AGENTS.md](./AGENTS.md)
- 底层 Python 集成规划：[../python/README.md](../python/README.md)
