# `integrations/comfyui`（ComfyUI 自定义节点包）

> **状态：v0.2-alpha（G1 最小路线：离线选词、配方约束、真实 `.comfyui-control-pack.json` 控制包解码与同批预编译产物防呆导入；节点内实时调用 Node.js 编译仍列 Planned）**
> 目的：说明 ComfyUI 自定义节点清单、离线消费边界、防呆阻断规则与示例工作流。 ｜ 最后更新日期：2026-12-31

## 已交付节点（v0.2-alpha）

| 节点类 | 输入 | 输出 | 说明 |
|---|---|---|---|
| `ZSXElementSelector` | `dimension`, `keyword`, `limit?`, `lexicon_path?` | `ZSX_ELEMENT_IDS` | 离线按四维与关键词检索不可变语义 ID（零 Node 依赖） |
| `ZSXRecipeLoader` | `recipe_id`, `element_ids`, `lexicon_path?` | `ZSX_CANONICAL`, `LOCK_RULES` | 读取配方 `FORCE_LOCK` / `FORBID` 并前置阻断 `SPC.*` 混入 |
| `ZSXPromptCompiler` | `canonical`, `target_model`, `specs`, `precompiled_manifest_path?`, `shot_id?` | `prompt`, `negative`, `params_json`, `warnings`, `blocked` | G1 最小路线下消费同批预编译 Manifest / 控制包，校验 D4 隔离、模型一致与非 `blocked` 后放行；缺预编译输入直接报错，绝不静默输出空提示词 |
| `ZSXControlPackLoader` | `pack_path`, `shot_id?`, `require_*?` | `first_frame`, `last_frame`, `openpose`, `depth`, `manifest_json` | 解码 Web 导出的 `.comfyui-control-pack.json` 真实 PNG 控制图，校验像素尺寸/画幅并拦截路径穿越与网络 URI |

## 用示例检查工作流

- [文生视频](./workflows/t2v-precompiled-workflow.json)读取预编译清单。`recipe_id` 留空以保留 `t2v`。选择 `RCP.009` 会让上游编译器将输入模式锁定为 `i2v`。
- [首尾帧和控制图](./workflows/flf2v-control-pack-workflow.json)以同一控制包为两个节点提供首尾帧、OpenPose、Depth 和预编译结果。

这两份 JSON 是 ZSX 的节点连接示例，供工作台导入和 Python 离线诊断。它们使用 `nodes` 数组和内嵌的 `[源节点 ID, 输出序号]`，不能直接作为 ComfyUI 编辑器工程或 API 请求使用。手动调用节点时，请将占位路径替换为本地清单或控制包，并核对 `shot_id`。

工作台和 Python 仅对上述示例 ID 和 `0.2.0-alpha` 版本的图做以下检查。图中须至少有一个对应的内嵌输入，包括配方节点的 `element_ids`、编译节点的 `canonical`、`specs`、`precompiled_manifest_path` 或控制包节点的 `pack_path`。未包含这些输入的精简图和使用 `links`、`edges`、数组式 `inputs` 或 `widgets_values` 的宿主格式沿用原诊断。

引用的源节点 ID 须唯一，可用非空白字符串或 JavaScript 安全整数。非空白字符串按原文匹配，长编号请用字符串保存。

缺少必填输入或连线无法对应到指定输出时，诊断为 `partial`，`lossNotes` 列出节点和输入名。缺少节点类型或发现危险节点时优先报告 `incompatible`。`compatible` 只说明静态检查通过。导入只解析文件，不检查占位路径是否可用，也不执行工作流。已保存的诊断不会自动重算。

## 无头校验

```bash
python3 -m pytest integrations/comfyui/tests
```

- 协作协议：[AGENTS.md](./AGENTS.md)
- 底层 Python 集成：[../python/README.md](../python/README.md)
