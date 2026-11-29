---
name: add-model-adapter
description: 当需要为众生相编译器新增目标视频/图片模型适配器，或根据官方新版本更新现有模型的提示词模板、参数钳制与回归样例时使用。
---

# 新增或更新模型适配器（add-model-adapter）

> 目的：规范在 `docs/models/` 与 `@zsx/compiler` 中接入新模型或更新现有模型适配器的完整流程、防呆核查与回归测试要求。 ｜ 最后更新日期：2026-11-29

## 何时使用

- 新增一个视频模型或首批图片模型（如 Seedream / Flux / Midjourney）的编译器适配器。
- 现有模型发布大版本升级（如提示词分段语法改变、参数弃用/新增、字符上限或时长档位调整、模型退役需要配置 `LIFECYCLE_FALLBACK`）。

## 执行步骤

1. **核实官方一手文档**：
   - 仅采信官方 prompt 指南与 API 文档；第三方测试或推断必须显式标注来源与未验证状态。
   - 严禁凭空猜测不支持的参数或未验证的模型 ID。
2. **创建或更新模型档案**：
   - 在 `docs/models/<model>.md` 记录：最新版本、生命周期（`active`/`deprecated`/`retired`）、官方结构公式、首选语言与长度上限（R10/R12）、负向处理派别（R5）、原生参数与时长/画幅钳制范围（R8）、多镜头（R7）与音频语法（R6）、已知陷阱。
3. **在 `@zsx/compiler` 编写或更新适配器与规则**：
   - 按「一模型一适配器文件」原则落盘，严格执行：
     - **D4 规格绝不进入 `prompt` 正文**（除 R8 明确记录的画幅降级构图补充白名单外）。
     - 实现规则 R1–R12（如 Runway/Luma 禁用否定词全转正向、Veo 对白用冒号不用引号、Vidu Q2/Q3 静默失效参数转 prose、Kling 4.0/Seedance 2.x 禁用词剔除等）。
     - 若模型退役，配置 `LIFECYCLE_FALLBACK` 自动路由并输出 `warnings`。
4. **补充 Golden Regression 回归样例**：
   - 使用标准 Canonical Prompt 基准用例（如古镇雪夜橘猫），断言输出 `{ prompt, negative, params, warnings, blocked }` 完全符合档案预期，并包含「D4 规格值未泄漏进 `prompt`」的断言。
5. **更新 `CHANGELOG.md` 并运行全部校验**。

## 校验命令

```bash
pnpm --filter @zsx/compiler test
pnpm typecheck && pnpm lint && pnpm build
```

## 示例

一个模型适配器的标准输出契约与回归断言示意：

```ts
// 目标：将 CanonicalPrompt 编译为 Veo 3.1 报文
// 预期：duration=5s 钳制为 6s 并产生 warning；负向写入 params.negativePrompt；
//      台词采用冒号式；输出 prompt 中绝不出现 "1080p"、"6s"、"9:16" 等 D4 规格词。
```
