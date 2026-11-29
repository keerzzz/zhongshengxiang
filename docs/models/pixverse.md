# 模型档案：PixVerse / 拍我AI

> 目的：记录 PixVerse（V6-max / C1 / V6 及 V5.x / V4.5）的风格与运镜枚举参数、版本差异、负向降级与防呆规则。 ｜ 最后更新日期：2026-11-29

- **模型键名**：`pixverse`
- **当前最新版本**：V6-max / C1 / V6（另含 V5.x / V4.5）
- **生命周期**：`active`
- **数据来源**：`research/phase2/model_profiles.md` §6、`research/phase2/normalization_rules.md` §4.6（部分 V6 代理文档信息待官方复核）

## 1. 官方提示词结构

- 无成文公式，API 示例以自然语言描述**主体 / 运动 / 镜头 / 氛围**。
- `thinking_type`（`enabled` / `disabled` / `auto`）控制平台是否先自动改写优化提示词。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：**英文为主**（*推断*：官方 API 示例全英文；中文站「拍我AI」支持中文输入）。
- **长度上限**：`prompt ≤ 5,000` 字符（官方 OpenAPI；部分第三方代理标注 `2,048` 字符）。

## 3. 负向处理策略（规则 R5）

- **V5 及以前**：支持独立 `negative_prompt` 字段。
- **V6 / C1**：不支持 `negative_prompt` *(Picsart 代理文档，未在官方页复核)* → 编译器针对 V6 需将负向规则转为正文正向描述，并在 `warnings` 中提示。

## 4. 原生参数与钳制范围（规则 R8）

- `duration`：V6 / C1 / V6-max 为 `1–15` 秒；V5.6 为 `5` / `8` / `10` 秒
- `aspect_ratio`：`16:9` / `9:16` / `4:3` / `3:4` / `1:1`（V6 / C1 额外支持 `2:3` / `3:2` / `21:9`）
- `quality`：`360p`–`1080p`
- `seed`
- `motion_mode`：`normal` / `fast`（**V5 起不支持**）
- **风格枚举 `style`（5 项 native）**：`anime` / `3d_animation` / `clay` / `comic` / `cyberpunk`
- **运镜枚举 `camera_movement`（20 项，部分文档标注仅 v4/v4.5，需按版本实测）**：
  - `horizontal_left` / `horizontal_right` / `vertical_up` / `vertical_down`
  - `zoom_in` / `zoom_out` / `crane_up` / `quickly_zoom_in` / `quickly_zoom_out` / `smooth_zoom_in`
  - `camera_rotation` / `robo_arm` / `super_dolly_out` / `whip_pan` / `hitchcock`
  - `left_follow` / `right_follow` / `pan_left` / `pan_right` / `fix_bg`（另含 `auto_camera` / `default`）
- `template_id`：官方特效中心模板（如 `Ghibli Live!`、`Muscle Surge`、`Mint in Box`、`Kungfu Club`），需先激活，且**与 `camera_movement` 互斥**
- 音频参数：`generate_audio_switch`、`sound_effect_switch` / `sound_effect_content`、`lip_sync_tts`、`generate_multi_clip_switch`、`img_ids`

## 5. 运镜、风格与多镜头规则

- **运镜（R1）**：单枚举，遇复合运镜选择主运镜写参数，其余降级写入英文 prose；若枚举无对应运镜（如「身后跟随」不同于 `left_follow`/`right_follow`），必须走 prose。
- **风格（R4）**：命中 5 个枚举时双写（`style` 参数 + prose）。
- **多镜头（R7）**：`generate_multi_clip_switch = true`（V5 为 multi-transition）。
- **音频（R6）**：V5.5 起通过 `generate_audio_switch` 支持音乐/音效/对白。

## 6. 已知陷阱与防呆规则

- **防呆硬规则**（[docs/STANDARD.md](../STANDARD.md) §5）：PixVerse 在 **`1080p` 分辨率或非 `5` 秒时长下，禁用 `fast` 模式**；`template_id` 与 `camera_movement` 互斥不可同时传入。
- 风格/运镜枚举在新版模型上的生效范围需按版本门控实测。
