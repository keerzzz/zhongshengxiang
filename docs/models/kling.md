# 模型档案：可灵 Kling（快手）

> 目的：记录可灵（Kling 4.0 / 4.0 Flash 及 v2.x/v3 旧版 API）的官方结构、语言上限、负向处理、原生参数、多镜头/音频语法与已知陷阱。 ｜ 最后更新日期：2026-11-29

- **模型键名**：`kling`
- **当前最新版本**：Kling 4.0 / 4.0 Flash（兼容保留 v2.x / v3 旧版 API 参数）
- **生命周期**：`active`
- **数据来源**：`research/phase2/model_profiles.md` §1、`research/phase2/normalization_rules.md` §4.1（含部分模板 ID 为推断，待实测复核）

## 1. 官方提示词结构

- **入门公式**（Quickstart）：`主体(主体描述) + 主体运动 + 场景(场景描述) + (镜头语言 + 光影 + 氛围)`
- **Kling 4.0 结构化模板**（4.0 manual §8.2）：
  ```text
  [Asset Roles] → [Overall Settings]（场景质感 / 视觉风格 / 镜头基调）
  → [Sequence of Events]（0–X s 时间轴分段）→ [Audio]（台词 / 环境声 / 音乐 / 音效）
  ```
- 官方长示例亦采用 `[Overall Style] / [Characters] / [Shots and Actions]` 或 15 段式 `SCENE CONTEXT / ACTIVE REFERENCES / LOCATION MAP / ... / POSITIVE CONSTRAINTS`。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：中英皆可（`kling` 适配器跟随 Canonical Prompt 主语言）；台词用目标语言写在引号里。
- **台词语言支持**（4.0 manual §6.6）：中、英、日、韩、西、葡、德、法、印地语，以及川话、粤语、北京、东北、台湾腔。
- **长度上限**：
  - **4.0**：`≤ 8,000 tokens`（纯英文 `≤ 26,000` 字符；非英文 `≤ 11,000` 字符；混合按 `E/26000 + N/11000 ≤ 1`）。
  - **旧版 API**：`prompt` / `negative_prompt` 各 `≤ 2,500` 字符。

## 3. 负向处理策略（规则 R5）

- **Kling 4.0**：无独立常用负向，官方要求「优先正向描述」；模型**可能默认自动加字幕与 BGM**，若不需要必须在 `[Audio]` 末尾显式写 `"no subtitles / no background music"`（中文写「无台词、无背景音乐、无字幕」）；风格化任务采用正向风格 + 定向排除，不写长否定清单（§8.7）。
- **旧版 API**：支持独立 `negative_prompt` 字段（`≤ 2,500` 字符）。

## 4. 原生参数与钳制范围（规则 R8）

- **4.0 `settings`**：
  - `duration`：`3–30` 秒（Flash `3–20` 秒，默认 `10` 秒）
  - `resolution`：`720p` / `1080p` / `4k`
  - `dynamic_range`：`sdr` / `hdr`
  - `aspect_ratio`：`21:9` / `16:9` / `9:16` / `1:1` / `4:3` / `3:4` / `adaptive`
  - `options.watermark_info`
- **4.0 `contents` 素材槽**：`prompt` / `refer_image` / `feature_video` / `base_video` / `element` / `voice` / `first_frame` / `last_frame` / `middle_frame`（`≤ 15` 素材、`≤ 10` 图、`≤ 5` 视频合计 `≤ 30s`、`≤ 3` voice、`≤ 7` element）。
- **旧版 API**：`camera_control`（`type: "simple"` + 6 轴 `horizontal / vertical / pan / tilt / roll / zoom ∈ [-10, 10]` 且**仅允许一轴非零**，以及 4 个预设 `down_back` / `forward_up` / `right_turn_forward` / `left_turn_forward`）、`cfg_scale` `[0, 1]`（仅 v1.x）、`mode`（`std` / `pro`）、`sound`（`on` / `off`，v2.6+）、`multi_shot` + `shot_type`（`customize` / `intelligence`）+ `multi_prompt[{index, prompt, duration}]`（`≤ 6` 段，v3）、`image_tail`、`static_mask` / `dynamic_masks`。

## 5. 运镜、风格、多镜头与音频规则

- **运镜（R1 / R2）**：4.0 仅走 prose（要求「距离 + 速度」具体描述，如 `slow 10 cm push`）；旧版 `camera_control` 若遇复合多轴运镜需降级回 prose。
- **风格（R4）**：无原生风格枚举，按描述性自然语言表达。
- **多镜头（R7）**：4.0 默认智能分镜，手写支持 `00:00–00:03 | …`、`Shot 1 (5s): …`、`X–Y s｜Keyframe 1: …`；旧版走 `multi_prompt`。
- **音频（R6）**：4.0 原生双声道立体声且音画同步默认开启不可关闭；音频参考输入仅限 voice profile（不可直接上传 BGM/音效）。
- **参考素材（R9）**：4.0 用 `@Image1` / `@Video1` / `@Element1` / `@image_1`；Omni v3 用 `<<<image_1>>>` / `<<<element_1>>>` / `<<<voice_1>>>`；动词决定路由（`"Edit @Video1…"` 触发编辑，`"Reference…"` 触发参考），需同时写明 keep 与 drop。

## 6. 已知陷阱与未验证项

- **陷阱**：默认容易自动叠加字幕与 BGM；使用抽象词（如“高级感”“电影感”）效果差（规则 R11 禁用替换）；分镜宫格图参考必须显式声明「输出成片画面」，否则模型会把网格线和文字标注直接画进画面；只写 `Reference` 不写 `Edit` 不会被路由到视频编辑。
- **防呆关联**：自定义音色与系统预设音色不可同传（[docs/STANDARD.md](../STANDARD.md) §5）。
- **未验证项**：`recipes.csv` 中部分可灵模板 ID 为推断，待 v0.1 实测核验。
