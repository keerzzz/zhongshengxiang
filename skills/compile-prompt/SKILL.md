---
name: compile-prompt
description: 当需要把用户选定的元素 ID、配方 ID、D4 规格与参考素材编译为指定目标模型的提示词、负向字段、API 参数及防呆告警时使用。
---

# 跨模型编译提示词（compile-prompt）

> 目的：指导开发者与智能体按四步编译管线调用 `@zsx/compiler`（或 MCP 工具 `compile_prompt`）生成合规的目标模型输出报文。 ｜ 最后更新日期：2026-11-29

## 何时使用

- 将一组标准化元素 ID + 可选配方 + D4 规格编译为一个或多个视频模型的可执行提示词与 API 参数。
- 在开发、集成测试或 Agent 自动化流水线中验证多模型输出差异、防呆拦截（`blocked`）与降级告警（`warnings`）。

## 执行步骤

1. **组装合法输入（分离语义与规格）**：
   - 元素列表（`D1.*` / `D2.*` / `D3.*` / `SND.*`）与配方 ID（`RCP.*`）放入语义选择集。
   - 画幅、时长、分辨率、输入模式（T2V/I2V/首尾帧）、音频开关、版权授权放入 `specs`（D4 对象）。
   - **禁止**把 D4 规格值手动写进补充文本字段。
2. **理解四步编译管线**：
   - ① `expandRecipes`：展开配方元素并注入 `FORCE_LOCK` / `FORBID`。
   - ② `validate(guardrails)`：检查参数互斥、语义冲突、I2V 首帧景别边界、口型保护、合规净化与模型生命周期。
   - ③ `route`：根据 `specs` 与 `support` 校验或路由目标模型（退役模型走 `LIFECYCLE_FALLBACK`）。
   - ④ `render(model)`：按目标模型首选语言、槽位顺序、R1–R12 规则与长度预算渲染最终结果。
3. **处理输出结构 `{ prompt, negative, params, warnings, blocked }`**:
   - 若 `blocked.length > 0`：**必须中止直接交付/生成**，先向用户展示拦截原因并修复冲突。
   - 若 `warnings.length > 0`：保留并提示用户被钳制的时长（如 Veo 5s→6s）、被丢弃的声音（如 Runway/Luma）或被正向改写的负向词。

## 校验命令

```bash
pnpm --filter @zsx/compiler test
pnpm typecheck
```

## 示例

一次标准多模型编译调用的输入/输出结构示意：

```ts
// 输入
const input = {
  elements: ['D1.ROLE.ANIMAL.cat_orange', 'D3.MOVE.DOLLY.push_in', 'SND.AMB.wind_chimes'],
  specs: { input_mode: 't2v', aspect_ratio: '9:16', duration_sec: 5, resolution: '1080p' },
  targetModels: ['kling', 'veo', 'runway'],
};

// 预期结果摘要：
// - kling   -> 中文/英文四段式正文；无 subtitles/BGM 句内控制；params.duration=5, params.aspect_ratio="9:16"
// - veo     -> 英文五段式正文；params.durationSeconds=6（触发 warning 钳制）；音频转为 SFX/Ambient
// - runway  -> 英文正文；无任何 no/not 否定词；SND.AMB.wind_chimes 被丢弃并产生 warning
```
