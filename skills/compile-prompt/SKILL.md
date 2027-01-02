---
name: compile-prompt
description: 当需要把用户选定的元素 ID、角色分组、配方 ID 与 D4 规格编译为 16 个目标视频/图片模型的提示词、负向字段、API 参数及防呆告警时使用。
---

# 跨模型编译提示词（compile-prompt）

> 目的：指导开发者与智能体按四步编译管线调用 `@zsx/compiler`（或 MCP 工具 `compile_prompt`）生成合规的目标模型输出报文。 ｜ 最后更新日期：2027-01-02

## 何时使用

- 将一组标准化元素 ID（`elementIds`）、多角色分组（`subjectGroups`）、可选配方（`recipeIds`）与 D4 规格（`specs`）编译为 16 个目标模型（10 视频 + 6 图片）的可执行提示词与结构化 API 参数。
- 在开发、集成测试或 Agent 流水线中验证多模型输出差异、防呆硬拦截（`blocked`）与降级告警（`warnings`）。

## 执行步骤

1. **组装合法 `CompileInput`（严格分离语义与规格）**：
   - 将 `D1.*` / `D2.*` / `D3.*` / `SND.*` 词条放入 `elementIds`（多角色防串色场景通过 `subjectGroups: [{ id, anchorId, traitIds, lookIds, actionIds, voiceIds }]` 绑定；MCP 兼容旧键 `attachmentIds` / `roleTraitIds`），配方放入 `recipeIds`。
   - 将输入模式（`t2v` / `i2v` / `flf2v` / `t2i` 等）、画幅、时长帧率、分辨率、音频与版权合规放入 `specs`（必须满足 `id` 以 `SPC.` 开头、`layer: "spec"`、`dimension: "D4"`、`prompt_injection_allowed: false`）。
   - **严禁**把 `--ar`、`1080p`、`24fps`、`9:16`、`SPC.*` 等 D4 规格词手动写进 `elementIds` 或 `canonicalOverrides.freeText`（编译器将触发 `SPEC_IN_ELEMENTS_FORBIDDEN` 或 `D4_SPEC_IN_FREETEXT_FORBIDDEN` 硬拦截）。
2. **理解四步编译管线**：
   - ① `expandRecipes`：展开配方绑定元素并注入 `FORCE_LOCK` / `FORBID`。
   - ② `routeModel`：校验目标模型生命周期并解析最终路由模型与版本（如已退役 `sora_2` 自动经 `LIFECYCLE_FALLBACK` 路由至 `kling` 并附告警）。
   - ③ `validateGuardrails`：针对**最终路由模型**校验 D4 层隔离、参数互斥、Pan/Truck 冲突、I2V 首帧景别边界与合规红线。
   - ④ `renderModel`：按目标模型首选语言、槽位顺序、负向模式（`dedicated_field` / `inline_selective` / `positive_rewrite` / Midjourney `cli_flag_no`）与长度上限渲染最终结果。
3. **处理输出结构 `CompileResult`**：
   - 若 `blocked.length > 0`：**必须中止交付或下游 API 调用**（此时 `prompt` 为空字符串 `""`），先向用户展示拦截原因并消除冲突。
   - 若 `warnings.length > 0`：保留并提示调用方被钳制的时长（如 Veo `5s -> 6s`）、被剥离的声音槽位（如 Runway / Luma / 图片模型）或正向改写说明。
   - 以最终 `model` 和 `modelVersion` 核对版本。MCP 列表中的 `defaultVersion` 可回传，组合展示名仅供查看。
   - 按[草稿与生产交付](../../docs/STANDARD.md#草稿与生产交付)检查 `productionIssues`。例如图生视频遗漏首帧时，`blocked` 可为空且保留正文。列出缺项，补齐并重编前禁止生产复制、采纳、入队或导出。普通警告本身不阻止交付。`SUPPORT_UNANNOTATED` 提醒核对缺少支持度标注的词条。

## 校验命令

```bash
pnpm --filter @zsx/compiler test
pnpm --filter @zsx/mcp test
```

## 示例

与 `@zsx/compiler` `CompileInput` 100% 一致的调用示例：

```ts
import type { CompileInput } from "@zsx/compiler";

const baseSpecs: CompileInput["specs"] = {
  id: "SPC.DEMO.PORTRAIT",
  layer: "spec",
  dimension: "D4",
  prompt_injection_allowed: false,
  input_mode: "t2v",
  aspect_ratio: "9:16",
  duration_and_fps: { duration_sec: 5, fps: 24 },
  resolution_and_quality: { resolution: "1080p" },
};

const klingInput: CompileInput = {
  elementIds: [
    "D1.ROLE.HUMAN.AGE.young_adult",
    "D3.MOVE.DOLLY.push_in",
    "SND.AMB.wind",
  ],
  specs: baseSpecs,
  targetModel: "kling",
  language: "zh",
};
// 预期结果摘要：
// - targetModel: "kling"  -> model="kling", params.model="kling-4.0", params.settings 中 duration=5, aspect_ratio="9:16"
// - targetModel: "veo"    -> 英文正文, params.durationSeconds=6（触发 R8_DURATION_CLAMPED warning）
// - targetModel: "runway" -> 英文正文, SND 元素自动剥离并输出 warning, params.ratio="720:1280"
```
