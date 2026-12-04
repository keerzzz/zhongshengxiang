---
name: add-recipe
description: 当需要向众生相新增或更新特效/玩法配方（RCP.*），拆解绑定元素并配置 FORCE_LOCK 与 FORBID 防呆规则时使用。
---

# 新增配方及其防呆规则（add-recipe）

> 目的：规范 L3 配方层（`recipe`）的创建流程，确保配方严格符合 `@zsx/spec` 的 `RecipeSchema`，仅作为宏触发器展开元素与锁定约束。 ｜ 最后更新日期：2026-12-04

## 何时使用

- 新增短剧高频桥段或爆款特效玩法配方（如“万物捏捏乐”“微缩手办”“老照片复活”）。
- 为已有配方补充特定模型的原生模板绑定（`native_templates`，如 PixVerse `template_id`、Vidu `template`、Pika `pikaffect`）或防呆互斥规则。

## 执行步骤

1. **确认配方定位（L3 宏触发器原则）**：
   - `id` 采用正式编码（如 `RCP.009`），语义别名写入 `alias_ids`（如 `["RCP.squish_it"]`）。
   - `layer` 必须为 `"recipe"`，`dimension` 为 `"RCP"`，`prompt_injection_allowed: false`，**严禁将配方标题直接拼入提示词**。
2. **拆解关联元素 ID（`elements`）**：
   - 在 `@zsx/lexicon` 中核对 `elements` 引用的所有 `D1.*`、`D2.*`、`D3.*`、`SND.*` ID 均真实存在且处于 `active` 状态（`validateIntegrity` 会强制检查跨表引用可达性）。
   - 若缺少底层原子元素，先按 [add-element](../add-element/SKILL.md) 补齐。
3. **配置防呆规则（`conflict_rules`）**：
   - **`FORCE_LOCK`**：声明必须锁定的规格或槽位（如 `input_mode: "i2v"`、景别锁特写、固定机位）。
   - **`FORBID`**：声明互斥禁用的元素前缀或规格（如 `D3.MOVE.ORBIT.*`、`D3.MOVE.FPV.*`），编译器命中时直接返回 `blocked`。
   - **`RECOMMEND_LOCK`**：推荐默认值，不触发硬阻断。
4. **补全模型原生模板映射（`native_templates`）**：
   - 针对支持特效模板的平台（如 `pixverse`、`vidu`、`pika`）填写模板参数与无模板纯 prompt 回退文本（回退文本中同样**严禁包含任何 D4 规格词**）。
5. **运行数据完整性与编译器单测校验**。

## 校验命令

```bash
pnpm validate:data
pnpm --filter @zsx/lexicon test
pnpm --filter @zsx/compiler test
```

## 示例

符合 `RecipeSchema` 的《万物捏捏乐》配方结构示例（依据 [docs/STANDARD.md](../../docs/STANDARD.md) §5）：

```json
{
  "id": "RCP.009",
  "alias_ids": ["RCP.squish_it"],
  "layer": "recipe",
  "dimension": "RCP",
  "prompt_injection_allowed": false,
  "name": { "zh": "万物捏捏乐", "en": "Squish It" },
  "elements": [
    "D3.LIGHT.QUALITY.soft",
    "D3.MOVE.STATIC.locked_off"
  ],
  "conflict_rules": {
    "FORCE_LOCK": {
      "input_mode": "i2v",
      "camera_move": "D3.MOVE.STATIC.locked_off"
    },
    "FORBID": [
      "D3.MOVE.ORBIT.*",
      "D3.MOVE.FPV.*",
      "D3.MOVE.WHIP_PAN.*"
    ]
  },
  "native_templates": {
    "pika": {
      "mode": "native_template+prompt",
      "template_id": "Squish",
      "fallback_prompt": {
        "zh": "双手轻轻按压主体使其如软胶玩具般柔软回弹形变，固定机位柔光特写",
        "en": "Hands gently press and squish the subject like soft memory foam before rebounding smoothly, locked-off soft-lit close-up"
      }
    }
  },
  "tier": "core",
  "lifecycle": "active",
  "version": "0.1.0"
}
```
