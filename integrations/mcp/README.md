# `@zsx/mcp`（众生相 MCP Server）

> 目的：说明众生相 MCP Server 暴露的 4 个核心工具、本地运行方式及外部 AI 宿主（Claude Desktop / Antigravity / Cursor）的 stdio 配置示例。 ｜ 最后更新日期：2026-11-30

基于 Model Context Protocol（stdio 传输）向外部 AI Agent 暴露众生相标准词库检索、配方查询、模型能力目录与跨模型提示词编译能力。严格遵守**语义与结构解耦（D4 规格层严禁进入提示词正文）**与**防呆拦截不绕过**红线。

- 协作规范与接口定义：[AGENTS.md](./AGENTS.md)
- 编译规范：[skills/compile-prompt/SKILL.md](../../skills/compile-prompt/SKILL.md)

## 1. 暴露工具清单

| 工具名 | 用途 | 关键入参 | 返回摘要 |
|---|---|---|---|
| `search_elements` | 检索 D1/D2/D3/SND 标准化元素 | `query` / `text`, `dimension?`, `tier?`, `model?`, `field?`, `includeDeprecated?`, `limit?` | `{ total, returned, items }`（精简元信息与 `support`） |
| `compile_prompt` | 执行四步编译与防呆拦截 | `elementIds`, `recipeIds?`, `specs`, `targetModel`, `language?` | 完整透传 `model`, `routedFromModel`, `prompt`, `negative`, `params`, `warnings`, `blocked`, `lockedSlots`, `forbiddenIds`, `supportSummary` |
| `get_recipe` | 获取配方详情与锁/禁规则 | `recipeIdOrAlias` | `{ found, recipe, resolvedElements, conflictRules }` |
| `list_models` | 列出 16 个支持模型及能力摘要 | `includeRetired?` | `{ total, models }`（`includeRetired: true` 时补充 `sora_2` 退役降级提示） |

## 2. 词库数据加载优先级

1. 显式传入 `options.dataDir`（存在 `elements.json` / `specs.json` / `recipes.json` / `models.json` 时读取）
2. 环境变量 `ZSX_DATA_DIR`
3. 自模块目录向上定位仓库 `data/generated/{elements,specs,recipes,models}.json`
4. 无上述完整生成数据时，自动无缝降级读取 `packages/lexicon/fixtures/sample-lexicon.json`

## 3. 构建与本地启动

```bash
pnpm --filter @zsx/mcp build
pnpm --filter @zsx/mcp start
```

## 4. 外部宿主 stdio MCP JSON 配置示例

> 以下示例以仓库相对位置为参考，接入时请将 `<path-to-zhongshengxiang>` 替换为本地克隆目录，或通过 `npx` / 全局安装 `zsx-mcp` 二进制调用。

### Claude Desktop（`claude_desktop_config.json`）

```json
{
  "mcpServers": {
    "zhongshengxiang": {
      "command": "node",
      "args": ["<path-to-zhongshengxiang>/integrations/mcp/dist/cli.js"],
      "env": {
        "ZSX_DATA_DIR": "<path-to-zhongshengxiang>/data/generated"
      }
    }
  }
}
```

### Antigravity / Cursor（`.cursor/mcp.json` 或工作区 MCP 配置）

```json
{
  "mcpServers": {
    "zhongshengxiang": {
      "command": "zsx-mcp",
      "args": []
    }
  }
}
```

若使用工作区内源码直接运行（未全局链接 `zsx-mcp`）：

```json
{
  "mcpServers": {
    "zhongshengxiang": {
      "command": "node",
      "args": ["./integrations/mcp/dist/cli.js"]
    }
  }
}
```
