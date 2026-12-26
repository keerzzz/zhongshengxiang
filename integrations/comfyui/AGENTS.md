# `integrations/comfyui` 智能体协作协议

> **状态：Planned Skeleton (v0.2) — v0.1 请优先使用 `@zsx/spec` JSON Schema 或 `@zsx/mcp` 接入**
> 目的：定义 ComfyUI 自定义节点包的节点清单、接口契约、依赖限制与测试要求。 ｜ 最后更新日期：2026-12-04

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
为 ComfyUI 工作流提供标准化节点集合，使创作者可在节点图中检索 `zsx-lexicon`、展开配方并应用 `FORCE_LOCK`/`FORBID`、跨 16 模型编译提示词与参数，以及导入 3D 预演导出的首尾帧与控制图。

## 2. 节点清单与公开接口草案（v0.2 契约）

| 节点名 | 输入 | 输出 | 说明 |
|---|---|---|---|
| `ZSXElementSelector` | `dimension`, `keyword` | `ZSX_ELEMENT_IDS` | 按四维检索并返回不可变语义 ID |
| `ZSXRecipeLoader` | `recipe_id`, `element_ids` | `ZSX_CANONICAL`, `LOCK_RULES` | 展开配方并输出 `FORCE_LOCK` / `FORBID` 约束 |
| `ZSXPromptCompiler` | `ZSX_CANONICAL`, `target_model`, `specs` | `prompt`, `negative`, `params_json`, `warnings`, `blocked` | 调用编译逻辑并阻断冲突输出 |
| `ZSXControlPackLoader` | `pack_dir` | `first_frame`, `last_frame`, `openpose`, `depth` | 读取 `@zsx/stage3d` 导出的控制包图像 |

```ts
export interface ComfyNodeSpec {
  nodeClass: "ZSXElementSelector" | "ZSXRecipeLoader" | "ZSXPromptCompiler" | "ZSXControlPackLoader";
  category: "ZhongShengXiang";
  requiredInputs: Record<string, string>;
  returnTypes: string[];
}
```

## 3. 依赖白名单
- 允许依赖：`integrations/python`（`zhongshengxiang` pip 包）、ComfyUI 标准 `IMAGE` / `STRING` 张量接口。
- 禁止依赖：Node.js 运行时强绑定（保持纯 Python 消费 JSON Schema 与构建产物）、UI 打包框架。

## 4. 禁止事项
- **严禁**把 `specs`（D4）里的宽高等信息拼进 `ZSXPromptCompiler` 的 `STRING prompt` 输出端口。
- **严禁**在 `blocked` 非空时静默忽略拦截直接往下游采样节点放行。

## 5. 测试要求（v0.2 落地时）
- 无头 Python 单元测试覆盖 4 个核心节点的 `INPUT_TYPES`、`VALIDATE_INPUTS` 与输出类型校验。

## 6. 待办（v0.2）
- [ ] 在 `integrations/python` 就绪后实现上述 4 个 ComfyUI 自定义节点。
- [ ] 提供 2 套示例 ComfyUI Workflow JSON（文生视频 & 首尾帧 + 控制图工作流）。

## 7. Phase B 工作流导入诊断（v0.2-alpha 已交付）
- 新增离线只读 `workflow_diagnostics.py`：`detect_artifact_kind` 区分纯文本、API 请求、原生工程、媒体包、ComfyUI 控制包、画布、可执行请求与 ComfyUI 工作流；`diagnose_workflow_text`/`diagnose_workflow_file` 返回固定工具/节点版本、缺失节点、兼容性、告警与丢失说明，`executionPolicy` 恒为 `parse_only`，不执行任何工作流。
- 固定夹具：`workflows/t2v-precompiled-workflow.json`、`workflows/flf2v-control-pack-workflow.json` 与缺失节点夹具 `workflows/missing-node-diagnostics-workflow.json`；测试位于 `tests/test_nodes.py`。
