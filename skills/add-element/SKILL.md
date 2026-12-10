---
name: add-element
description: 当需要向众生相词库新增或修改 D1/D2/D3/SND 元素词条，并确保通过四层解耦、语义点分 ID 与数据校验时使用。
---

# 新增或修改元素词条（add-element）

> 目的：规范向众生相四维词库新增或修改 L1 元素词条（`element`）的标准步骤、字段边界核对与校验命令。 ｜ 最后更新日期：2026-12-04

## 何时使用

- 需要补充新的人物/动物/服饰/动作（`D1`）、时空/时代/天象/特效（`D2`）、美学与视听 6 大独立字段（`D3`）或声音（`SND`）词条时。
- 需要修正已有词条的中英文提示词、补充 `alias_ids`、配置 16 模型支持度（`support`）或将过时词条标记为 `deprecated` / `retired` 时。
- **红线提醒**：画幅、时长、帧率、分辨率、随机种子、版权等参数属于 D4 规格层（`SPC.*`），**严禁作为元素词条新增**。

## 执行步骤

1. **确认所属维度与字段边界**（参照 [docs/STANDARD.md](../../docs/STANDARD.md) §2）：
   - `D3` 保持 6 个独立字段正交：`3.1_style`（美术风格，不混入胶片颗粒）· `3.2_genre_mood`（题材情绪）· `3.3_lighting`（光影）· `3.4_color`（色彩调色）· `3.5_camera`（景别/机位/运镜/光学/构图/变速/转场）· `3.6_medium`（画质介质与肌理，不混入画风名）。
   - `D1` 动作仅描述画内主体表演，不混入摄影机运动。
2. **确定不可变语义点分 ID（`ElementIdSchema`）**：
   - 格式：`<DIMENSION>.<SEGMENT_A>.<SEGMENT_B>.<leaf_snake_case>`（如 `D3.MOVE.DOLLY.push_in`、`D1.ROLE.HUMAN.AGE.young_adult`）。
   - 已发布词条**永不重命名或硬删除**；废弃仅将 `lifecycle` 改为 `"deprecated"` 或 `"retired"`。
3. **填写标准字段**：
   - `layer: "element"`、`prompt_injection_allowed: true`
   - 必填：`id`、`dimension`、`field`、`path`（中文层级数组）、`name.{zh,en}`、`prompt.{zh,en}`、`lifecycle`、`version`
   - 合规检查：`prompt` 中不得出现 R11 空洞套话（如“高级感”“电影感”）或元注释文本，严禁包含 18+（NSFW）及未授权真人肖像。
4. **补充 16 模型支持矩阵与参数绑定**（可选但推荐）：
   - 依据 [docs/models/](../../docs/models/)（10 视频 + 6 图片模型）标注 `support`（`native` / `prompt` / `prompt-weak` / `unsupported`）、`api_param_bindings` 与非空纯净 `overrides`。
5. **运行校验命令**。

## 校验命令

```bash
pnpm validate:data
pnpm --filter @zsx/lexicon test
pnpm check:policy
```

## 示例

符合 `ElementSchema` 的扩展元素定义示例：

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
    "zh": "低机位在主体身后缓慢平稳跟随推进",
    "en": "low-angle tracking shot following steadily behind the subject"
  },
  "prompt_injection_allowed": true,
  "support": {
    "kling": "prompt",
    "seedance": "prompt",
    "hailuo": "prompt",
    "vidu": "prompt",
    "wan": "prompt",
    "pixverse": "prompt",
    "veo": "prompt",
    "runway": "prompt",
    "luma": "prompt",
    "pika": "prompt"
  },
  "tier": "extended",
  "lifecycle": "active",
  "version": "0.1.0"
}
```
