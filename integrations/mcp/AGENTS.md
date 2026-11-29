# `@zsx/mcp` 智能体协作协议

> 目的：定义众生相 MCP Server（Model Context Protocol）的工具清单、签名草案、依赖白名单与测试要求。 ｜ 最后更新日期：2026-11-29

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
通过标准 MCP 协议向外部 AI Agent（如 Claude、Antigravity、Jellyfish、DramaClaw 等）暴露众生相词库检索、配方查询、模型列表与跨模型提示词编译能力。

## 2. MCP 工具清单与公开 API 草案（TypeScript 签名，仅类型占位）

必须提供以下 4 个标准工具：

| 工具名 | 用途 | 核心输入 | 核心输出 |
|---|---|---|---|
| `search_elements` | 检索 D1/D2/D3/SND 标准化元素 | `query`, `dimension?`, `model?`, `limit?` | 匹配元素列表（含 `id`、`support`） |
| `compile_prompt` | 执行四步编译并防呆拦截 | `elementIds`, `recipeIds?`, `specs`, `targetModel` | `{ prompt, negative, params, warnings, blocked }` |
| `get_recipe` | 获取配方详情与锁/禁规则 | `recipeIdOrAlias` | 配方定义、绑定元素、`FORCE_LOCK` / `FORBID` |
| `list_models` | 列出支持模型及能力摘要 | `includeRetired?` | 10+ 模型版本、语言、时长/画幅范围与状态 |

```ts
import type { CompileInput, CompileResult } from '@zsx/compiler';
import type { LexiconQuery } from '@zsx/lexicon';

export type McpToolName = 'search_elements' | 'compile_prompt' | 'get_recipe' | 'list_models';

export interface McpToolHandlerMap {
  search_elements(args: LexiconQuery & { limit?: number }): Promise<unknown>;
  compile_prompt(args: CompileInput): Promise<CompileResult>;
  get_recipe(args: { recipeIdOrAlias: string }): Promise<unknown>;
  list_models(args: { includeRetired?: boolean }): Promise<unknown>;
}
```

## 3. 依赖白名单
- 允许依赖：`@zsx/spec`、`@zsx/lexicon`、`@zsx/compiler`、`@modelcontextprotocol/sdk`、`zod`。
- 禁止依赖：`packages/ui`、`packages/canvas`、`packages/timeline`、`packages/stage3d`、`apps/*`。

## 4. 禁止事项
- **严禁**向 MCP 客户端返回包含本地路径密钥或未脱敏敏感信息的数据。
- **严禁**在 `compile_prompt` 中跳过防呆校验（`blocked` 必须完整透传给调用方 Agent）。

## 5. 测试要求
- 使用 Vitest 对 4 个工具的输入 Schema 校验、正常响应与 `blocked` 拦截响应做单元测试。

## 6. 待办
- [ ] 接入 `@modelcontextprotocol/sdk` 实现 stdio 与可选 HTTP/SSE 传输层。
- [ ] 完成 `search_elements`、`compile_prompt`、`get_recipe`、`list_models` 四个工具绑定。
- [ ] 补充面向外部宿主的配置示例。
