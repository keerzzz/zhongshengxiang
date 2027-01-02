# `integrations/skills-pack`（外部 Agent 技能分发包）

> **状态：v0.2-alpha（面向外部创作者与第三方 Agent 的 `zsx-director` 技能包，绑定 `@zsx/mcp` 4 工具；各宿主本地安装验收前保持 `experimental` 标注）**
> 目的：将众生相的选词、配方防呆与跨 16 模型编译能力封装为通用 `SKILL.md` 分发包，与服务仓内维护的根 `skills/` 严格隔离。 ｜ 最后更新日期：2026-12-12

## 包含内容

- 对外技能入口：[skills/zsx-director/SKILL.md](./skills/zsx-director/SKILL.md)
- 技能包清单：[manifest.json](./manifest.json)（与 `@zsx/mcp` `tools/list` 4 工具 100% 对齐）
- 自动校验脚本：[scripts/validate-pack.mjs](./scripts/validate-pack.mjs)

## 本地安装与校验

1. 在目标 Agent 宿主挂载 `@zsx/mcp`（参见 [../mcp/README.md](../mcp/README.md)）。
2. 将 `integrations/skills-pack/skills/zsx-director/` 拷贝或链接至宿主的 skills 目录。
3. 运行校验脚本核对 YAML front matter、4 工具一致与成功、缺首帧草稿、硬阻断三种结果：

```bash
node integrations/skills-pack/scripts/validate-pack.mjs
```

- 协作协议：[AGENTS.md](./AGENTS.md)
- MCP 工具协议：[../mcp/AGENTS.md](../mcp/AGENTS.md)
