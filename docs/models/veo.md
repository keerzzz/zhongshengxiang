# 模型档案：Google Veo（Veo 3.1 GA）

> 目的：记录 Google Veo 3.1 GA 的五段式英文结构、冒号对白防字幕规则、离散时长钳制与独立负向参数。 ｜ 最后更新日期：2026-11-29

- **模型键名**：`veo`
- **当前最新版本**：Veo 3.1 GA（`veo-3.1-generate-001` / `fast` / `lite`）
- **生命周期**：`active`（注：Gemini API 的 Veo 3.1 Preview 已于 **2026-10-22 下线**，迁移至 Gemini Omni Flash 或 Gemini Enterprise Agent Platform / 原 Vertex GA 版）
- **数据来源**：`research/phase2/model_profiles.md` §7、`research/phase2/normalization_rules.md` §4.7

## 1. 官方提示词结构

- **Cloud 3.1 五段式公式**：
  `[Cinematography] + [Subject] + [Action] + [Context] + [Style & Ambiance]`
- 核心组成要素：主体 / 动作 / 风格 / 镜头位置与运动 / 构图 / 焦点与镜头光学 / 氛围 / 音频。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：**仅英文**（Agent Platform 模型页：`Prompt languages: English`）。台词按其目标语言原文保留。
- **长度上限**：官方未公布具体字符上限（按 token 计）。

## 3. 负向处理策略（规则 R5）

- **拥有独立 `negativePrompt` 参数**（Agent Platform / Vertex），建议填入简洁英文名词短语（如 `subtitles, on-screen text, extra cats, blurry footage`）。
- 官方同时建议正文使用正向空间/画面描述（如 `"a desolate landscape with no buildings or roads"`）。

## 4. 原生参数与钳制范围（规则 R8）

- `durationSeconds`：仅允许 **`4` / `6` / `8`** 秒三档离散值（**参考图生视频仅支持 `8` 秒**）
- `aspectRatio`：仅支持 **`16:9`** / **`9:16`**（其他画幅如 21:9 须按 R8 降级到 16:9 并在 prose 补充构图说明）
- `resolution`：`720p` / `1080p` / `4K`（`fast` / `lite` 最高 `1080p`），`24fps`
- `sampleCount`：`≤ 4`
- `seed`、`personGeneration`
- 音频生成：**始终开启**
- 支持首帧、首尾帧、参考图（asset images）与 extend。

## 5. 对白、音效与多镜头规则

- **对白格式（R6，重要防踩坑）**：官方博客与 Agent Platform 最佳实践存在差异（博客曾用双引号，但**Agent Platform 明确推荐用冒号、不用引号**，以防止模型把引号内文本渲染成画面字幕），因此编译器默认采用冒号式：
  - 示例：`A woman says: My name is Clara.`
- **音效与环境声**：
  - 音效：`SFX: thunder cracks in the distance`
  - 环境声：`Ambient noise: distant wind chimes and a gentle wind.`
  - 音乐在 prose 中描述（无音乐写 `No music.`）。
- **多镜头（R7）**：官方建议**一条提示词只写一个场景/单镜头**；多镜头 A→B→C 应由编译器/工作流拆分成多条生成任务，通过复制完整角色外貌描述 + 统一 `seed` 保持一致性。

## 6. 已知陷阱与未验证项

- 仅英文、仅 16:9 / 9:16、最长 8 秒。
- 误用双引号写台词极易在画面底部生成多余字幕文字。
- 作为已退役模型的 `LIFECYCLE_FALLBACK` 承接目标之一（如 Sora 2 退役后可路由至 Veo 3.1 或可灵）。
