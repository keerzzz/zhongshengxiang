# `@zsx/mcp`（众生相 MCP Server）

> 目的：说明众生相 MCP Server 暴露的 4 个核心工具、词库加载与脱敏机制、独立 `npx` 运行方式及外部 AI 宿主（Claude Desktop / Antigravity / Cursor）的 stdio 配置示例。 ｜ 最后更新日期：2027-01-02

基于 Model Context Protocol（stdio 传输）向外部 AI Agent 暴露众生相标准词库检索、配方查询、16 模型能力目录与跨模型提示词编译能力。严格遵守**语义与结构解耦（D4 规格层严禁进入提示词正文）**、**防呆拦截不绕过**与**宿主机路径/溯源信息零泄漏**红线。

- 协作规范与接口定义：[AGENTS.md](./AGENTS.md)
- 编译规范：[skills/compile-prompt/SKILL.md](../../skills/compile-prompt/SKILL.md)

## 1. 暴露工具清单

| 工具名 | 用途 | 关键入参 | 返回摘要 |
|---|---|---|---|
| `search_elements` | 检索 D1/D2/D3/SND 标准化元素 | `query` / `text`, `dimension?`, `tier?`, `model?`, `field?`, `includeDeprecated?`, `limit?` | `{ total, returned, items }`（精简元信息与 `support`，剥离内部 `sources`） |
| `compile_prompt` | 执行四步编译与防呆拦截 | `elementIds`, `subjectGroups?`, `recipeIds?`, `specs`, `targetModel`, `modelVersion?`, `canonicalOverrides?`, `language?` | 完整透传 `model`, `modelVersion`, `productionIssues`, `routedFromModel`, `prompt`, `negative`, `params`, `warnings`, `blocked`, `lockedSlots`, `forbiddenIds`, `supportSummary` |
| `get_recipe` | 获取配方详情与锁/禁规则 | `recipeIdOrAlias` | `{ found, recipe, resolvedElements, conflictRules }`（剥离内部 `sources`） |
| `list_models` | 列出 16 个支持模型及能力摘要 | `includeRetired?` | `{ total, models }`（10 视频 + 6 图片模型；`includeRetired: true` 时补充 `sora_2` 退役降级提示） |

使用 `list_models` 的 `defaultVersion` 作为缺省版本的机器值，核对编译结果的 `model` 和 `modelVersion`。原始档案展示名可能包含多个版本。

按[交付规则](../../docs/STANDARD.md#草稿与生产交付)检查结果。若 `blocked` 非空，正文和参数为空。若 `productionIssues` 非空，只能预览或修改草稿。例如图生视频缺首帧时仍可能有正文，须补齐首帧并重新编译后再交付。普通 `warnings` 单独出现时只需提示复核。例如 `SUPPORT_UNANNOTATED` 表示有词条未标注对最终模型的支持度，请对照实际输出。此时 `supportSummary` 中的 `prompt` 可能来自默认处理方式。

## 2. 词库数据加载优先级与安全边界

1. 显式传入 `options.dataDir` 或环境变量 `ZSX_DATA_DIR`：必须包含完整的 `elements.json` / `specs.json` / `recipes.json` / `models.json`，缺失或损坏时立即抛出脱敏后的配置错误（不静默降级）。
2. 未显式指定数据目录时：优先向上查找仓库 `data/generated/`。
3. 脱离单仓运行（如 `npx @zsx/mcp`）时：通过 `import.meta.resolve("@zsx/lexicon/fixtures/sample-lexicon.json")` 自动加载内置公开基准词库，并执行完整性校验。
4. 所有错误与诊断文本自动对 `file:///`、Windows 盘符路径、UNC 路径、Unix 系统路径、含空格用户目录及运行时 `dataDir` 做 `<redacted-path>` 脱敏。

## 3. 构建与本地启动

```bash
pnpm --filter @zsx/mcp build
pnpm --filter @zsx/mcp start
```

## 4. 外部宿主 stdio MCP JSON 配置示例

### 通过 `npx` 直接启动（推荐外部项目）

```json
{
  "mcpServers": {
    "zhongshengxiang": {
      "command": "npx",
      "args": ["-y", "@zsx/mcp"]
    }
  }
}
```

### Claude Desktop（`claude_desktop_config.json`，绑定本地全量词库）

```json
{
  "mcpServers": {
    "zhongshengxiang": {
      "command": "node",
      "args": ["<path-to-zhongshengxiang>/integrations/mcp/dist/index.js"],
      "env": {
        "ZSX_DATA_DIR": "<path-to-zhongshengxiang>/data/generated"
      }
    }
  }
}
```

### Antigravity / Cursor（工作区源码启动）

```json
{
  "mcpServers": {
    "zhongshengxiang": {
      "command": "node",
      "args": ["./integrations/mcp/dist/index.js"]
    }
  }
}
```
