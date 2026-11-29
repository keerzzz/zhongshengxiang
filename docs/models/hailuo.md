# 模型档案：海螺 Hailuo / MiniMax H3

> 目的：记录 MiniMax H3 与 Hailuo 2.3 / 02 的三段式结构、方括号运镜指令、双版本差异与已知坑点。 ｜ 最后更新日期：2026-11-29

- **模型键名**：`hailuo`
- **当前最新版本**：MiniMax H3（`-Max` / `-Lite` / `-Highspeed` 等）；仍可用旧版：Hailuo 2.3 / 02 / Director
- **生命周期**：`active`
- **数据来源**：`research/phase2/model_profiles.md` §3、`research/phase2/normalization_rules.md` §4.3

## 1. 官方提示词结构

- **MiniMax H3（官方 `h3-prompt-writing` skill 规定固定三字段顺序）**：
  1. `integrated_multimodal_description`：开头标注时长画幅（如 `"15s, 16:9."`），随后按时间轴描述镜头、动作、运镜与台词。I2VA / FL2VA / L2VA 需前置一句帧对齐指令；Ref2VA 扩展为六段（`subject_definitions`, `summary`, `retention_analysis`, `detailed_description`, `overall_soundscape`, `non_diegetic_music`）。
  2. `overall_soundscape`：1–4 句环境声与物理音效。
  3. `non_diegetic_music`：1–3 句纯配乐描述（不含情绪词，无配乐写 `N/A`）。
- **Hailuo 2.3 / 02**：自由自然语言 + **方括号运镜指令**（如 `...[推进]`）。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：**H3 英文优先**（官方 skill 要求 rewrite 用英文；台词/歌词/屏幕文字保持原语言，支持 11 种台词语言）；**Hailuo 2.3 中英皆可**（官方提供中文方括号指令集）。
- **长度上限**：**H3**（v2 create）`≤ 7,000` 字符；**Hailuo 2.3 / 02** `≤ 2,000` 字符。

## 3. 负向处理策略（规则 R5）

- **无独立负向字段**。
- H3 官方 skill 与第三方实测建议「正向锚点先行，排除项仅作护栏」（句内简短 `No subtitles / N/A`）。

## 4. 原生参数与钳制范围（规则 R8）

- **MiniMax H3**：
  - `duration`：`4–15` 秒（`-Max` 为 `5–15` 秒）
  - `ratio`：`adaptive` / `21:9` / `16:9` / `4:3` / `1:1` / `3:4` / `9:16`（**纯文生 T2V 必须显式指定具体 ratio，禁止传 `adaptive`**）
  - 分辨率：`768P` / `2K`（`480P` 经第三方），`24fps`，`32kHz` 立体声
  - 参考上限：`≤ 9` 图 / `≤ 3` 视频 / `≤ 3` 音频，合计 `≤ 12`；**首尾帧模式与参考模式不可混用**
- **Hailuo 2.3**：
  - `duration`：仅 **`6` / `10`** 秒
  - `resolution`：`512` / `768` / `1080P`
  - `prompt_optimizer`（默认 `true`；严格精确控制时建议设为 `false`）
  - `first_frame_image` / `last_frame_image` / `subject_reference`（S2V）

## 5. 方括号运镜、多镜头与音频规则

- **15 条方括号运镜指令（Hailuo 2.3 / 02 / Director）**：
  - 英文：`[Truck left]` `[Truck right]` `[Pan left]` `[Pan right]` `[Push in]` `[Pull out]` `[Pedestal up]` `[Pedestal down]` `[Tilt up]` `[Tilt down]` `[Zoom in]` `[Zoom out]` `[Shake]` `[Tracking shot]` `[Static shot]`
  - 中文：`[左移]` `[右移]` `[左摇]` `[右摇]` `[推进]` `[拉远]` `[上升]` `[下降]` `[上摇]` `[下摇]` `[变焦推近]` `[变焦拉远]` `[晃动]` `[跟随]` `[固定]`
  - 同一方括号内逗号组合表示**同时**（建议 `≤ 3`），先后出现表示**依次**。
  - **编译器防呆**：海螺内**不可在同一时刻混用 Pan（摇）与 Truck（移）**（[docs/STANDARD.md](../STANDARD.md) §5）；`[Zoom in]`（光学变焦）不可与 `[Push in]`（机位前推）混用。
- **H3 运镜注意**：H3 虽可识别 `[pan] [zoom] [static]`，但第三方测试显示连续 3 个方括号指令会被 H3 扩写成 3 个硬切镜 *(fuser 3rd-party)*，故 H3 默认优先走 prose。
- **多镜头（R7）**：H3 使用 `[Shot 1] …`（第一镜不写时间），`[Shot 2] At 00:03.500, the camera cuts to …`；只在出现新地点/主体/视角时切镜。
- **音频（R6）**：H3 原生输出音画；台词使用 `<d>…</d>` 标签 *(据 ComfyUI 文档转述官方 guide)*，屏幕文字用英文双引号逐字书写；Hailuo 2.3 **无原生音频**，编译时需丢弃声音槽位并给 `warnings`。
- **参考素材（R9）**：`@Image1`。

## 6. 已知陷阱与未验证项

- 首帧为特写时禁止注入大远景/全景等超出首帧视野的景别（防呆规则 3）。
- 官方顺序示例曾写出不在 15 条标准表内的 `[Push out]`，适配器需严格限定白名单指令，其余走 prose。
- `<d>…</d>` 与部分 H3 方括号切镜现象来自第三方/转述资料，待官方 API 实测验证。
