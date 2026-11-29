# 模型档案：Luma（Ray 3.2 / Ray 2）

> 目的：记录 Luma Ray 3.2（Agents API `ray-3.2`）与 Ray 2 的运镜前置语法、正向改写规则、关键帧机制与无音频特性。 ｜ 最后更新日期：2026-11-29

- **模型键名**：`luma`
- **当前最新版本**：Ray 3.2（`ray-3.2`）、Ray 3 / 3.14；另保留 Ray 2 API（`concepts`）
- **生命周期**：`active`
- **数据来源**：`research/phase2/model_profiles.md` §9、`research/phase2/normalization_rules.md` §4.9

## 1. 官方提示词结构

- **Luma 六段式**：`主体+描述 → 动作 → 场景(时间/天气) → 镜头运动 → 光线 → 风格`
- **重要排序规则（运镜前置）**：官方明确建议将**运镜与视角描述放在句首**（`"AI models prioritize the beginning of prompts"`）。
- **I2V 规则**：只描述画面中发生变化的运动与动态，不重复首帧已固定外观。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：**英文**。
- **长度上限**：`1–6,000` 字符（Agents API）。

## 3. 负向处理策略（规则 R5）

- **无 `negative_prompt` 字段，禁止否定词**。
- 官方 FAQ 明确要求改为正向描述（如用 `"a serene empty beach at dawn"` 替代 `"no people"`）。

## 4. 原生参数与钳制范围（规则 R8）

- **Ray 3.2**：
  - `video.duration`：**`5s` / `10s`**
  - `loop`（仅在非 `10s`、非 HDR 且无 `end_frame` 时可用）
  - `hdr`（`720p` / `1080p`）+ `exr_export`
  - `start_frame` / `end_frame`、多关键帧 `keyframes`（`1–64`）+ `keyframe_indexes`（24fps 网格）
  - 分辨率 `360p–1080p`（+4K 上采样）
- **Ray 2 API**：
  - `aspect_ratio`：`1:1` / `16:9` / `9:16` / `4:3` / `3:4` / `21:9` / `9:21`
  - `resolution`：`540p–4k`
  - **`concepts: [{ key }]`**（可组合原生运镜/机位概念，详见 §5）

## 5. 运镜、多镜头与音频规则

- **运镜与机位（R1 / R3）**：
  - Ray 2 的 `concepts` 原生列表包含：`truck_left`、`pan_right`、`pedestal_down`、`low_angle`、`pedestal_up`、`selfie`、`pan_left`、`roll_right`、`zoom_in`、`over_the_shoulder`、`orbit_right`、`orbit_left`、`static`、`tiny_planet`、`high_angle`、`bolt_cam`、`dolly_zoom`、`overhead`、`handheld` 等（以及发布文档列出的 `Crane up/down`、`Push in`、`Pull out`、`Tilt up/down`、`Truck right`、`Roll left`、`Zoom out`、`Elevator`、`Aerial drone`）。
  - **R3 特殊点**：`low_angle` / `high_angle` / `overhead` / `over_the_shoulder` / `selfie` 在 Luma Ray 2 中属于 `native` 级 concept 参数，同时需在 prose 句首双写备份。
- **多镜头（R7）**：单镜头结构，多段变化通过 `keyframes` 在 24fps 网格上编排。
- **音频（R6）**：**无原生音频**（T2V/I2V 均不支持）→ 编译器丢弃声音槽位并输出 `warnings`。

## 6. 已知陷阱与未验证项

- 部分早期 `concepts` key 列表整理自二手/更新日志（待实测复核）；Ray 3.2 `loop` 与 `10s`/HDR/`end_frame` 的互斥条件须在适配器中做参数拦截。
