# 模型档案：PixVerse / 拍我AI

> 目的：记录 PixVerse（`V6` / `V6-max` / `C1` 及 `V5.x`）的原生风格与运镜枚举、版本负向差异与互斥防呆规则。 ｜ 最后更新日期：2026-12-04

- **模型键名**：`pixverse`
- **默认版本代号**：`V6`（支持 `V6-max`、`C1`、`V5.6`、`V5`、`V4.5`）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 提示词结构

- 采用紧凑自然语言串联「主体与造型 → 动作与特效 → 空间与光影色调 → 景别机位与运镜补充」。
- 支持 `thinking_type` 控制服务端提示词扩写策略；在众生相确定性编译链路下优先保持忠实表达。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`bilingual`（API 英文表现最稳，中文站「拍我AI」亦原生支持中文）。
- **长度上限**：`prompt ≤ 5,000` 字符。

## 3. 负向处理策略（规则 R5）

- **模式**：`dedicated_field`（按版本自适应）。
- V5.x 原生消费独立 `negative_prompt`；针对不支持独立负向字段的 V6 子端点，适配器同时提供正向约束回退并在 `warnings` 提示。

## 4. 原生参数与钳制范围（规则 R8）

- **`duration`**：`V6` / `C1` / `V6-max` 为 `1–15` 秒；`V5.6` 为离散 `5` / `8` / `10` 秒。
- **`aspect_ratio`**：`16:9` / `9:16` / `4:3` / `3:4` / `1:1` / `2:3` / `3:2` / `21:9`。
- **`quality`**：`360p` / `540p` / `720p` / `1080p`；支持 `seed`。
- **原生风格枚举 `style`（5 项 `native`）**：`anime` / `3d_animation` / `clay` / `comic` / `cyberpunk`（命中时参数与 prose 双写）。
- **原生运镜枚举 `camera_movement`**：`horizontal_left`、`horizontal_right`、`vertical_up`、`vertical_down`、`zoom_in`、`zoom_out`、`crane_up`、`quickly_zoom_in`、`quickly_zoom_out`、`smooth_zoom_in`、`camera_rotation`、`robo_arm`、`super_dolly_out`、`whip_pan`、`hitchcock`、`left_follow`、`right_follow`、`pan_left`、`pan_right`、`fix_bg`。
- **模板与音频参数**：`template_id`、`generate_audio_switch`、`sound_effect_switch`、`generate_multi_clip_switch`。

## 5. 运镜、风格与多镜头规则

- **运镜（R1）**：单枚举槽位；复合运镜取主运镜写入 `params.camera_movement`，其余运镜及速度细节写入 prose。
- **多镜头（R7）**：通过 `generate_multi_clip_switch: true` 开启多片段叙事。
- **音频（R6）**：开启音频开关后消费 `SND.*` 槽位。

## 6. 已知陷阱与防呆硬规则

- **分辨率/时长与 `fast` 互斥（[docs/STANDARD.md](../STANDARD.md) §5）**：在 `1080p` 分辨率或非 `5` 秒时长下禁用 `fast` 模式。
- **模板与运镜枚举互斥**：传入 `template_id` 特效模板时禁止同时设置 `camera_movement`，由防呆引擎拦截或自动剥离告警。
