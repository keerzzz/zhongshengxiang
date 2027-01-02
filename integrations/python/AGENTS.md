# `integrations/python` 智能体协作协议

> **v0.2 Alpha · 源码提供**（`zhongshengxiang` 0.2.0a1，Python ≥ 3.10）
> 本协议定义离线校验、词库查询与可选 MCP 编译桥的接口和边界。 ｜ 更新于 2026-12-26

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
Python 脚本与 ComfyUI 节点可在本地校验资产结构、查询词库，无需 Node.js。编译时由调用方显式配置 [`@zsx/mcp`](../mcp/README.md)，通过 stdio 调用 `@zsx/compiler`。

## 2. Python 公开接口

[`zhongshengxiang`](./src/zhongshengxiang/__init__.py) 导出以下常用接口。

| 入口 | 行为与返回值 |
|---|---|
| [`validate_asset(payload, kind)`](./src/zhongshengxiang/schemas.py) | 用内置的 9 份 Draft 2020-12 JSON Schema 做结构校验，返回 `bool`。`spec` / `spec_item` 指规格词条，`spec_metadata` 指镜头等资产内嵌的规格对象。 |
| `validate_asset_detailed(payload, kind)` | 返回 `ValidationReport`，含 `valid`、`kind`、`schema_file`、`errors` 和 `validation_scope="json_schema_structural"`。对白结束时间须晚于开始时间等跨字段规则由 `@zsx/spec` 的 Zod 运行时检查。 |
| [`search_elements` / `LexiconStore`](./src/zhongshengxiang/lexicon.py) | 按关键词、维度等条件返回元素列表。指定模型时，在截取结果前排除支持度为 `unsupported` 或 `conflict_rules.FORBID_MODELS` 禁止该模型的元素。`LexiconStore` 的 `get_element` 与 `get_recipe` 支持主键和别名。默认只读内置公开样例（`data_coverage="public_fixture"`）。显式 `lexicon_path` 可指向单个词库 JSON 或包含元素、规格、配方、模型四份 JSON 的目录，路径缺失时报错。 |
| [`compile_prompt`](./src/zhongshengxiang/compiler_bridge.py) | `compile_input` 必填 `elementIds`、`specs`、`targetModel`。可选关键字参数为 `provider_command`、`data_dir` 和 `timeout_sec`（默认 15 秒）。返回结果字典，保留 `model`、`prompt`、`params`、`warnings`、`blocked`，以及适用时的 `modelVersion`、`productionIssues`、`routedFromModel` 和 `negative`。 |

编译时的 `specs` 按 [MCP 入参契约](../mcp/src/handlers.ts) 校验，须包含 `SPC.*` 格式的 `id`、`layer="spec"` 和 `prompt_injection_allowed=false`。

`McpStdioCompilerProvider` 优先使用 `provider_command`，未传入时读取 `ZSX_MCP_COMMAND`。`data_dir` 设置子进程的 `ZSX_DATA_DIR`，与查词用的 `lexicon_path` 分开配置。未配置命令或无法启动时抛出 `CompilerProviderUnavailableError`，MCP 工具报错时抛出 `CompilerBridgeError`。不自动运行 `npx`，也不回退到 Python 拼词。

## 3. 依赖白名单
- 允许消费：`packages/spec/schema/*.schema.json`、`packages/lexicon` 导出的标准 JSON 数据、以及轻量 Python 依赖（如 `jsonschema` / `pydantic`）。
- 禁止引入：UI 框架或重型深度学习推理框架（如 PyTorch）。

## 4. 禁止事项
- **严禁**维护一套与 `packages/spec` 脱节的私有 Schema（校验事实来源必须是 `packages/spec/schema/` 导出的 JSON Schema）。
- **严禁**在 Python 侧绕过 D4 规格隔离与防呆拦截。

## 5. 测试要求
- `python3 integrations/python/scripts/sync_assets.py --check` 逐字节核对 9 份 Schema 与公开词库样例。
- [契约测试](./tests/test_contract.py)覆盖结构正反例、别名查询、显式路径错误与缺少编译服务的情形。运行 `pytest integrations/python/tests -rs` 前先构建 MCP 及其上游包，确保 stdio 用例实际运行。该用例检查 D4 隔离、退役模型路由、非法入参与硬拦截（`blocked` 非空时 `prompt` 为空串、`params` 为 `{}`）。

## 6. 交付状态（v0.2 Alpha）
- [x] [`pyproject.toml`](./pyproject.toml) 已声明 `jsonschema` 依赖及随包分发的 Schema 和词库样例，源码与 `pytest` 契约测试已入库。
- [x] 已提供离线查词、校验和可选编译桥。[ComfyUI 节点](../comfyui/nodes.py)复用 `LexiconStore` 和 `validate_asset_detailed`，节点内实时编译仍待接入。
