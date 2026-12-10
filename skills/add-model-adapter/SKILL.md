---
name: add-model-adapter
description: 当需要为众生相编译器新增目标视频/图片模型适配器，或根据官方新版本更新现有 16 模型适配器的提示词模板、参数钳制与回归样例时使用。
---

# 新增或更新模型适配器（add-model-adapter）

> 目的：规范在 `docs/models/` 与 `@zsx/compiler` 中接入新模型或更新现有 16 模型（10 视频 + 6 图片）适配器的完整流程、红线核查与回归测试要求。 ｜ 最后更新日期：2026-12-04

## 何时使用

- 新增视频或图片模型（如扩展新的开源/商业生成器）的编译器适配器。
- 现有 16 个模型（可灵、即梦 Seedance、海螺、Vidu、万相、PixVerse、Veo、Runway、Luma、Pika、Midjourney、Seedream、Nano Banana、GPT Image、FLUX、千问图像）发布版本升级、参数范围调整或生命周期退役（`LIFECYCLE_FALLBACK`）。

## 执行步骤

1. **核实官方一手文档**：
   - 仅采信官方提示词指南与公开 API 参数定义，严禁瞎猜未验证参数。
2. **创建或同步更新模型档案（红线 3 强制同步）**：
   - 在 `docs/models/<model>.md`（简体中文唯一事实源，零私有归档死链）记录：模型键名、模态、默认版本、生命周期、提示词结构、语言与长度上限、负向处理模式（`dedicated_field` / `inline_selective` / `positive_rewrite` / `cli_flag_no`）、原生参数钳制与防呆边界。
   - 同步在 `README.md` 与 `README.en.md` 支持矩阵中更新模型条目与链接。
3. **在 `@zsx/compiler` 实现或更新适配器**：
   - **D4 规格绝不进入 `prompt` 正文**（全仓仅 `midjourney` 允许在渲染尾部序列化受控 CLI 白名单参数 `--ar / --stylize / --chaos / --weird / --no / --v`，输入侧依旧严格执行 D4 隔离拦截）。
   - 视频模型在 `models.json` 中必须定义 `maxLength.limit >= 100`。
   - 严格实现正向改写（Runway / Luma / Nano Banana / GPT Image / FLUX）、冒号台词（Veo）、静默失效参数转 prose（Vidu Q2/Q3）、`key=` 前缀剥离（Luma `concepts`）与特效绑定（Pika `pikaffect`）等模型特性。
4. **补充 Golden 回归测试与 D4 哨兵泄漏断言**：
   - 断言输出 `{ model, prompt, negative, params, warnings, blocked }` 符合预期，且 D4 哨兵值未泄漏进 `prompt` 或 `negative`。
5. **更新 `CHANGELOG.md` 并运行门禁校验**。

## 校验命令

```bash
pnpm --filter @zsx/compiler test
pnpm --filter @zsx/mcp test
pnpm validate:data
pnpm check:policy
```
