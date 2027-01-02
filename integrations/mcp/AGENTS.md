# `@zsx/mcp` 智能体协作协议

> 目的：定义众生相 MCP Server（Model Context Protocol）的工具清单、公开契约、依赖白名单、安全脱敏边界与测试要求。 ｜ 最后更新日期：2026-12-04

> **状态：v0.1 Production Ready（公开 npm 包 `@zsx/mcp`，可执行入口 `zsx-mcp` -> `./dist/index.js`）**
> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
通过标准 MCP 协议（stdio 传输层）向外部 AI Agent（如 Claude Desktop、Antigravity、Cursor、Jellyfish、DramaClaw 等）暴露众生相词库检索、配方查询、16 模型能力列表与跨模型提示词编译能力。

## 2. MCP 工具清单与公开 API 契约

必须提供以下 4 个标准工具：

| 工具名 | 用途 | 核心输入 | 核心输出 |
|---|---|---|---|
| `search_elements` | 检索 D1/D2/D3/SND 标准化元素 | `query` / `text`, `dimension?`, `tier?`, `model?`, `field?`, `includeDeprecated?`, `limit?` | `{ total, returned, items }`（已剥离 `sources`/`examples`/`overrides`） |
| `compile_prompt` | 执行四步编译并强制防呆拦截 | `elementIds`, `subjectGroups?`, `recipeIds?`, `specs`, `targetModel`, `modelVersion?`, `canonicalOverrides?`, `language?` | `{ model, modelVersion?, routedFromModel?, prompt, negative?, params, warnings, blocked, productionIssues?, lockedSlots?, forbiddenIds?, supportSummary? }` |
| `get_recipe` | 获取配方详情与锁/禁规则 | `recipeIdOrAlias` | `{ found, recipe, resolvedElements, conflictRules }`（已剥离 `sources` 内部溯源字段） |
| `list_models` | 列出 16 个支持模型及退役降级提示 | `includeRetired?` | `{ total, models }`（10 视频 + 6 图片模型，`includeRetired: true` 时含 `sora_2`） |

```ts
import type { CompileInput, CompileResult } from "@zsx/compiler";
import type { LexiconQuery } from "@zsx/lexicon";

export type McpToolName = "search_elements" | "compile_prompt" | "get_recipe" | "list_models";

export interface McpToolHandlerMap {
  search_elements(args: LexiconQuery & { query?: string; limit?: number }): Promise<SearchElementsResult>;
  compile_prompt(args: CompileInput): Promise<CompileResult>;
  get_recipe(args: { recipeIdOrAlias: string }): Promise<GetRecipeResult>;
  list_models(args?: { includeRetired?: boolean }): Promise<ListModelsResult>;
}
```

## 3. 词库加载与脱离单仓保障
1. 显式传入 `options.dataDir` 或设置 `ZSX_DATA_DIR` 时：校验目录及 4 个必需 JSON 文件（`elements.json` / `specs.json` / `recipes.json` / `models.json`）存在性，缺失时**禁止静默降级**，直接抛出脱敏后的配置错误。
2. 未显式配置时：优先查找单仓 `data/generated/`；脱离单仓（如 `npx @zsx/mcp`）时优先通过 `import.meta.resolve("@zsx/lexicon/fixtures/sample-lexicon.json")` 加载内置 Golden 词库，并执行 `registry.validateIntegrity()` 完整性校验。

## 4. 依赖白名单
- 允许依赖：`@zsx/spec`、`@zsx/lexicon`、`@zsx/compiler`、`@modelcontextprotocol/sdk`、`zod`。
- 禁止依赖：`packages/ui`、`packages/canvas`、`packages/timeline`、`packages/stage3d`、`apps/*`。

## 5. 安全与禁止事项
- **严禁**向 MCP 客户端泄漏宿主机路径（覆盖 `file:///` URI、Windows 正/反斜杠路径、UNC 路径、一级绝对路径、含空格用户目录及运行时 `dataDir`，统一替换为 `<redacted-path>`）或私有源文档名（`sources` 字段必须剥离）。
- **严禁**在 `compile_prompt` 中跳过防呆校验（含 `SPEC_IN_ELEMENTS_FORBIDDEN`、`D4_SPEC_IN_FREETEXT_FORBIDDEN`、`COMPLIANCE_BLOCKED` 等 `blocked` 结果必须完整透传给调用方 Agent）。

## 6. 测试要求
- 使用 Vitest 覆盖：5 类路径脱敏与 HTTPS/比例文本误伤防护、`import.meta.resolve` 脱离单仓加载、显式 `ZSX_DATA_DIR` 缺失报错、`get_recipe` 零 `sources` 泄漏、`subjectGroups` 多角色编译、`freeText` D4 注入拦截及 MCP Client-Server 端到端调用。
