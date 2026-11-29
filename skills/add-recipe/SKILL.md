---
name: add-recipe
description: 当需要向众生相新增或更新特效/玩法配方（RCP.*），拆解绑定元素并配置 FORCE_LOCK 与 FORBID 防呆规则时使用。
---

# 新增配方及其防呆规则（add-recipe）

> 目的：规范 L3 配方层（`recipe`）的创建流程，确保配方只作为宏触发器绑定元素与 D4 规格，并正确配置 `FORCE_LOCK` 与 `FORBID`。 ｜ 最后更新日期：2026-11-29

## 何时使用

- 新增爆款特效或短剧常用玩法配方（如“万物捏捏乐”“毛绒化”“老照片复活”“AI 萌娃播客”）。
- 为已有配方补充特定模型的原生模板映射（`native_kling` / `native_pixverse` 等）或防呆互斥规则。

## 执行步骤

1. **确认配方定位（L3 宏触发器原则）**：
   - 配方本身的 `layer` 必须为 `"recipe"`，`prompt_injection_allowed: false`，**不得把配方名直接拼入提示词**，而是展开为对应的 L1 元素组合与 L2 D4 规格约束。
2. **拆解关联元素 ID**：
   - 在 `@zsx/lexicon` 中核对配方引用的所有 `D1.*`、`D2.*`、`D3.*`、`SND.*` ID 均真实存在且处于 `active` 状态。
   - 若缺少所需底层原子元素，先使用 [add-element](../add-element/SKILL.md) 补齐，再建配方。
3. **配置防呆规则（`conflict_rules`）**：
   - **`FORCE_LOCK`**：声明必须强锁定的 D4 规格与槽位（例如：`input_mode: "i2v"`、`motion_amplitude_level: 2`、景别锁特写、固定机位）。UI 将对锁定项显示锁图标。
   - **`FORBID`**：声明互斥的元素/运镜/风格/模型（例如：老照片复活禁用 `拉镜`、`大远景`、`3 级运动`）。UI 将对禁用词置灰并提示原因，编译器内直接拦截。
   - **`RECOMMEND_LOCK`**：建议但不强制拦截的配置。
4. **补全 10 模型适配写法与降级策略**：
   - 若平台存在原生特效模板（如 PixVerse `template_id`、Vidu `template`），标注 `mode: "native_template+prompt"` 并给出无模板时的纯 prompt 回退写法。
5. **编写配方展开与防呆测试并运行校验**。

## 校验命令

```bash
pnpm validate:data
pnpm --filter @zsx/lexicon test
pnpm --filter @zsx/compiler test
```

## 示例

《万物捏捏乐》配方的规则结构示例（依据 [docs/STANDARD.md](../../docs/STANDARD.md) §5）：

```json
{
  "id": "RCP.squish_it",
  "layer": "recipe",
  "dimension": "RCP",
  "prompt_injection_allowed": false,
  "name": { "zh": "万物捏捏乐", "en": "Squish It" },
  "conflict_rules": {
    "FORCE_LOCK": {
      "input_mode": "SPC.INPUT.i2v",
      "motion_amplitude_level": 2,
      "shot": "D3.SHOT.close_up",
      "camera_move": "D3.MOVE.STATIC.static",
      "lighting": "D3.LIGHT.softbox"
    },
    "FORBID": [
      "D3.MOVE.ORBIT.*",
      "D3.MOVE.FPV.*",
      "D3.MOVE.WHIP_PAN.*",
      "D3.MOVE.HANDHELD.intense",
      "SPC.MOTION.level_3",
      "D3.SHOT.extreme_long_shot"
    ]
  }
}
```
