# `integrations/comfyui` 智能体协作协议

> **v0.2 Alpha · 源码提供**（4 个离线节点与只读工作流诊断）
> 本协议定义 ComfyUI 节点的输入输出、预编译产物导入边界与测试要求。 ｜ 更新于 2026-12-26

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
节点通过 [Python SDK](../python/README.md) 离线查词、读取配方约束和校验规格。配方展开、锁禁规则执行与跨 16 模型编译由上游 `@zsx/compiler` 完成。节点直接读取预编译结果和控制图，无需启动 Node.js。

## 2. 节点清单与接口

[`nodes.py`](./nodes.py) 在 `NODE_CLASS_MAPPINGS` 中注册以下节点，分类为 `ZhongShengXiang`。输入名后的 `?` 表示 `INPUT_TYPES` 中的可选端口。

| 节点 | 输入 | 输出端口 | 行为 |
|---|---|---|---|
| `ZSXElementSelector` | `dimension`, `keyword`, `limit?`, `lexicon_path?` | `element_ids`（`ZSX_ELEMENT_IDS`） | 按 `ALL`、`D1`、`D2`、`D3` 或 `SND` 检索，返回允许入词的元素 ID 的 JSON 数组。 |
| `ZSXRecipeLoader` | `recipe_id`, `element_ids`, `lexicon_path?` | `canonical`（`ZSX_CANONICAL`）, `lock_rules`（`LOCK_RULES`） | 拒绝混入 `element_ids` 的 `SPC.*` 和 `RCP.*`。按配方 ID 或别名读取 `FORCE_LOCK`、`FORBID` 和 `RECOMMEND_LOCK`。 |
| `ZSXPromptCompiler` | `canonical`, `target_model`, `specs`, `precompiled_manifest_path?`, `shot_id?` | `prompt`, `negative`, `params_json`, `warnings`, `blocked`（均为 `STRING`） | 导入预编译镜头。执行时必须提供 `precompiled_manifest_path`，不根据 `canonical` 重新编译。 |
| `ZSXControlPackLoader` | `pack_path`, `shot_id?`, `require_first_frame?`, `require_last_frame?`, `require_openpose?`, `require_depth?` | `first_frame`, `last_frame`, `openpose`, `depth`（`IMAGE`）, `manifest_json`（`STRING`） | 从控制包文件或目录读取图像。必需通道缺失时报错，缺少的可选通道返回黑色占位图。 |

- `ZSXPromptCompiler` 读取 [Web 导出](../../apps/web/src/components/ExportView.tsx)的生产清单（`.zsx-manifest.json`）或控制包（`.comfyui-control-pack.json`），两者的 `schemaVersion` 均为 `1.0.0`。两个导入节点都按 `shot_id` 选镜，省略时取首镜。
- `ZSXPromptCompiler` 根据官方 Schema 区分两种 `specs`。仅包含内嵌规格字段时按 `spec_metadata` 校验，含词典字段时校验完整的 `spec_item`。两者都允许 `id`、`layer` 和 `prompt_injection_allowed`，内嵌规格的 ID 须以 `SPC.` 开头。清单标记 `canExport=false`、镜头模型不匹配、有阻断项、正文为空，或正负文本含 `specs.id` 或 `specs.metadata.id` 时抛错。成功时 `blocked` 端口返回字符串 `"[]"`。
- `ZSXControlPackLoader` 支持内嵌 PNG 数据和包目录内的相对路径，拒绝网络 URI、绝对路径和目录越界。提供宽高时校验像素尺寸，否则按可解析的画幅校验。图像由 Pillow 解码并转为 NumPy 数组，宿主提供 PyTorch 时输出张量。

## 3. 依赖白名单
- 允许依赖：`integrations/python`（`zhongshengxiang` pip 包）、ComfyUI 标准 `IMAGE` / `STRING` 张量接口。
- 禁止依赖：Node.js 运行时强绑定（保持纯 Python 消费 JSON Schema 与构建产物）、UI 打包框架。

## 4. 禁止事项
- **严禁**把 `specs`（D4）里的宽高等信息拼进 `ZSXPromptCompiler` 的 `STRING prompt` 输出端口。
- **严禁**在 `blocked` 非空时静默忽略拦截直接往下游采样节点放行。

## 5. 测试要求
- [无头测试](./tests/test_nodes.py)覆盖四个节点的注册、`INPUT_TYPES`、`VALIDATE_INPUTS`、输出类型、预编译导入、PNG 解码与错误拦截。`pytest integrations/comfyui/tests` 直接调用 Python 节点方法，不启动 ComfyUI 宿主或执行采样。

## 6. 交付状态与待办（v0.2 Alpha）
- [x] 已提供四个离线节点及两份示例工作流 JSON（[文生视频](./workflows/t2v-precompiled-workflow.json)、[首尾帧与控制图](./workflows/flf2v-control-pack-workflow.json)）。
- [ ] 节点内可选的实时编译仍在规划中，保留无 Node.js 的离线用法。
- [ ] 在真实 ComfyUI 宿主中验证节点加载与示例工作流。

## 7. Phase B 工作流导入诊断（v0.2-alpha 已交付）
- [`workflow_diagnostics.py`](./workflow_diagnostics.py) 的 `detect_artifact_kind` 区分纯文本、API 请求、原生工程、媒体包、控制包、画布、可执行请求与 ComfyUI 工作流，无法识别时返回 `unknown`。
- `diagnose_workflow_text` / `diagnose_workflow_file` 离线报告版本、缺失节点、兼容性、告警与丢失说明。节点版本来自固定表，`executionPolicy` 恒为 `parse_only`，不执行任何工作流。[缺失节点夹具](./workflows/missing-node-diagnostics-workflow.json)用于诊断回归。
- 省略 `available_node_types` 时使用内置表。显式传空列表表示没有可用节点，缺节点返回 `incompatible`。可识别的工作流缺少节点映射或参数信息时至少标为 `partial`。未知 JSON 只报告识别失败。
