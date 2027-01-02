# `integrations/python`（`zhongshengxiang` Python SDK）

> **状态：v0.2-alpha（离线官方 JSON Schema 结构校验 + 公开夹具查词 + 可选显式 MCP stdio 编译桥）**
> 目的：面向 Python 开发者、数据脚本与 ComfyUI 节点提供官方 `zsx-spec` JSON Schema 校验、公开词库查询与 `@zsx/mcp` 编译桥接。 ｜ 最后更新日期：2027-01-01

SDK 软件采用 MIT。随包的 `fixtures/sample-lexicon.json` 由[众生相](https://github.com/keerzzz/zhongshengxiang)提供（Data from ZhongShengXiang (zsx-spec / zsx-lexicon)），按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。导入的数据仍适用原许可。

## 能力边界

- **离线结构校验（零 Node 依赖）**：内置构建时从 `@zsx/spec` 同步的 9 份官方 Draft 2020-12 JSON Schema（`validate_asset` / `validate_asset_detailed`）。
  - `kind="spec"` / `"spec_item"` 对应词典规格条（`spec-item.schema.json`，强制 `SPC.*`、`layer="spec"`、`prompt_injection_allowed=false`、`additionalProperties: false`）。
  - `kind="spec_metadata"` 对应嵌入镜头/资产的规格对象（`spec-metadata.schema.json`）。
  - 说明：离线 JSON Schema 仅执行结构与层前缀正则校验；跨字段运行时校验（如 `dialogue[].endSec > startSec`）仍由 `@zsx/spec` Zod 运行时与 `@zsx/compiler` 负责。
- **离线词库查询（零 Node 依赖）**：`LexiconStore` / `search_elements` 默认仅加载内置公开 Golden 夹具（`sample-lexicon.json`，`data_coverage="public_fixture"`）；可通过 `lexicon_path` 显式传入同版本词库文件或目录（路径缺失直接报错，不静默回退）。
- **显式 MCP stdio 编译桥（需外部 Node / `zsx-mcp`）**：`compile_prompt` 仅在显式传入 `provider_command` 或配置环境变量 `ZSX_MCP_COMMAND` 时调用 `@zsx/mcp`；不默认执行 `npx`，不回退到 Python 拼词。

编译桥保留 [MCP 的交付诊断](../mcp/README.md#1-暴露工具清单)。先核对 `model` 和 `modelVersion`。若 `result["blocked"]` 或 `result.get("productionIssues")` 非空，停止交付。即使有正文，缺少首帧等草稿也要补齐后重新编译。

## 开发与校验

```bash
# 校验内置 Schema 与公开夹具相对单仓零漂移
python3 integrations/python/scripts/sync_assets.py --check

# 运行契约测试
pytest integrations/python/tests
```

- 协作协议：[AGENTS.md](./AGENTS.md)
- 标准 JSON Schema 协议：[../../packages/spec/AGENTS.md](../../packages/spec/AGENTS.md)
