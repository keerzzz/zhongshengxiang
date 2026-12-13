# `integrations/comfyui`（ComfyUI 自定义节点包）

> **状态：v0.2-alpha（G1 最小路线：离线选词、配方约束、真实 `.comfyui-control-pack.json` 控制包解码与同批预编译产物防呆导入；节点内实时调用 Node.js 编译仍列 Planned）**
> 目的：说明 ComfyUI 自定义节点清单、离线消费边界、防呆阻断规则与示例工作流。 ｜ 最后更新日期：2026-12-12

## 已交付节点（v0.2-alpha）

| 节点类 | 输入 | 输出 | 说明 |
|---|---|---|---|
| `ZSXElementSelector` | `dimension`, `keyword`, `limit?`, `lexicon_path?` | `ZSX_ELEMENT_IDS` | 离线按四维与关键词检索不可变语义 ID（零 Node 依赖） |
| `ZSXRecipeLoader` | `recipe_id`, `element_ids`, `lexicon_path?` | `ZSX_CANONICAL`, `LOCK_RULES` | 读取配方 `FORCE_LOCK` / `FORBID` 并前置阻断 `SPC.*` 混入 |
| `ZSXPromptCompiler` | `canonical`, `target_model`, `specs`, `precompiled_manifest_path?`, `shot_id?` | `prompt`, `negative`, `params_json`, `warnings`, `blocked` | G1 最小路线下消费同批预编译 Manifest / 控制包，校验 D4 隔离、模型一致与非 `blocked` 后放行；缺预编译输入直接报错，绝不静默输出空提示词 |
| `ZSXControlPackLoader` | `pack_path`, `shot_id?`, `require_*?` | `first_frame`, `last_frame`, `openpose`, `depth`, `manifest_json` | 解码 Web 导出的 `.comfyui-control-pack.json` 真实 PNG 控制图，校验像素尺寸/画幅并拦截路径穿越与网络 URI |

## 示例工作流

- 文生视频（不要求控制图）：[workflows/t2v-precompiled-workflow.json](./workflows/t2v-precompiled-workflow.json)
- 首尾帧 + OpenPose / Depth 控制图：[workflows/flf2v-control-pack-workflow.json](./workflows/flf2v-control-pack-workflow.json)

## 无头校验

```bash
python3 -m pytest integrations/comfyui/tests
```

- 协作协议：[AGENTS.md](./AGENTS.md)
- 底层 Python 集成：[../python/README.md](../python/README.md)
