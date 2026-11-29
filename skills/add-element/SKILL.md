---
name: add-element
description: 当需要向众生相词库新增或修改 D1/D2/D3/SND 元素词条，并确保通过四层解耦、语义点分 ID 与数据校验时使用。
---

# 新增或修改元素词条（add-element）

> 目的：规范向众生相四维词库新增或修改 L1 元素词条（`element`）的标准步骤、边界核对与校验命令。 ｜ 最后更新日期：2026-11-29

## 何时使用

- 需要补充新的人物/动物/服饰/动作（`D1`）、时空/天气/特效（`D2`）、风格/题材/光影/色彩/镜头/介质（`D3`）或声音（`SND`）词条时。
- 需要修正已有词条的中英文提示词、补充 `alias_ids` 或将过时词条标记为 `deprecated` / `retired` 时。
- **注意**：如果是画幅、时长、分辨率、版权等生产技术参数，属于 D4 规格层（`SPC.*`），**严禁作为元素词条新增**。

## 执行步骤

1. **确认所属维度与字段边界**（参照 [docs/STANDARD.md](../../docs/STANDARD.md) §2）：
   - `D3.1`（画风）不写颗粒词；`D3.6`（介质）不写画风名。
   - `D1`（动作）只描述画内主体动作；`D3.5`（摄影/运镜）只描述机位、景别与运镜。
2. **确定不可变语义点分 ID**：
   - 格式：`<DIMENSION>.<L2_EN>.<L3_EN>.<leaf_snake_case>`（如 `D3.MOVE.DOLLY.push_in`）。
   - 若为修改已有发布词条，**禁止修改 `id`**；如需废弃，仅更改 `lifecycle` 为 `deprecated` 或 `retired`。
3. **填写标准字段**：
   - `layer: "element"`、`prompt_injection_allowed: true`
   - 必填：`id`、`dimension`、`field`、`path`（中文 L1–L4）、`name.{zh,en}`、`prompt.{zh,en}`、`lifecycle`、`version`
   - 合规检查：`prompt` 中不得出现 R11 禁用抽象词（如“高级感”“电影感”），不得包含 18+、未授权真人肖像或受限工作室/IP 商标（规则 R4）。
4. **补充模型支持与专属重写**（可选但推荐）：
   - 依据 [docs/models/](../../docs/models/) 填写 `support`（`native`/`prompt`/`prompt-weak`/`unsupported`）、`api_param_bindings` 与 `overrides`。
5. **运行构建与校验命令**。

## 校验命令

```bash
pnpm validate:data
pnpm --filter @zsx/lexicon test
pnpm lint && pnpm typecheck
```

## 示例

新增一条中景低角度跟随运镜的扩展元素定义（JSON 形态）：

```json
{
  "id": "D3.MOVE.TRACK.low_follow_behind",
  "alias_ids": ["AV.MOVE.TRACK.low_follow_behind"],
  "layer": "element",
  "dimension": "D3",
  "field": "3.5_camera",
  "path": ["美学与视听", "摄影与运镜", "跟随运镜", "低机位身后跟随"],
  "name": { "zh": "低机位身后跟随", "en": "Low-Angle Rear Tracking" },
  "prompt": {
    "zh": "低机位在主体身后缓慢跟随推进",
    "en": "low-angle tracking shot following slowly behind the subject"
  },
  "prompt_injection_allowed": true,
  "support": {
    "kling": "prompt",
    "seedance": "prompt",
    "hailuo": "prompt",
    "pixverse": "prompt",
    "veo": "prompt",
    "runway": "prompt",
    "luma": "prompt"
  },
  "tier": "extended",
  "lifecycle": "active",
  "version": "0.1.0"
}
```
