# 模型档案：Pika（Pika H3 Flex / Pika 2.5）

> 目的：记录 Pika H3 Flex（基于 MiniMax H3 后训练）与 Pika 2.5 / Pikaffects / Pikaframes 的结构模板、音画分离规则与版本差异。 ｜ 最后更新日期：2026-11-29

- **模型键名**：`pika`
- **当前最新版本**：Pika H3 Flex（主推）；另含 Pika 2.5、Pikaffects、Pikaframes、Pikascenes
- **生命周期**：`active`
- **数据来源**：`research/phase2/model_profiles.md` §10、`research/phase2/normalization_rules.md` §4.10

## 1. 官方提示词结构

- **Pika H3 Flex（按时间播放顺序写）**：
  1. 画面质感与场景 → 谁在哪里 → 每个动作及其结束状态
  2. 镜头独立成句（明确距离 + 速度，如 `"slowly follows about one metre behind it"`）
  3. `Sound:` 独立一行
  4. `Music:` 独立一行（无音乐写 `"Music: No music."`）
  5. 末尾约束行：`"No subtitles. No other text."`
- **Pika 2.5**：无图时写完整“编辑式 prose”（主体服饰/环境/情绪/调色/景别构图）；有图（I2V）时只写运动；**每次只写一个运镜 + 速度**。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：**英文**（H3 Flex 指南明确：`"Write the scene in English"`；台词与屏幕文字保持其目标语言原文）。
- **长度上限**：官方未公布具体字符上限。

## 3. 负向处理策略（规则 R5）

- **H3 Flex**：使用句内明确限定 `"No other text / No music / No subtitles"`，其余转为正向描述。
- **Pika 2.2 / Pikaframes API**：支持独立 `negative_prompt` 字段（旧版 Discord 为 `-neg`）。

## 4. 原生参数与钳制范围（规则 R8）

- **H3 Flex**：`duration` `5–15` 秒、`480p–4K`、Draft 模式、Audio stems、`≤ 9` 图 / `≤ 3` 视频 / `≤ 3` 音频参考、Key Frame 首尾帧。
- **Pika 2.5**：`duration` **`5` / `10`** 秒、`480p / 720p / 1080p`、**静音（无音频）**。
- **Pikaframes**：`2–5` 张关键帧 + `transition_duration_s`（同一 prompt 应用于所有过渡）。
- **Pikaffects**：`pikaffect` 特效枚举（如 `90s Me`、`Baby Me`、`Bald Me`、`Cake-ify`、`Crumble`、`Crush` 等），**不接受常规 prompt**（仅 `prompt_override`）。
- **旧版 CLI/参数**：`-camera zoom in/out | pan up/down/left/right | rotate clockwise/counterclockwise`（不可叠加）、`-motion 0–4`、`-gs 8–24`、`-ar`、`-fps 8–24`。

## 5. 运镜、多镜头与音频规则

- **运镜（R1 / R2）**：H3 Flex 与 2.5 均要求明确速度与距离；2.5 限制单个运镜不可叠加。
- **多镜头（R7）**：H3 Flex 支持 `[Shot 2] at 00:04` 语法；Pika 2.5 建议单镜头。
- **音频（R6）**：H3 Flex 支持原生音画；台词放引号内并写清说话人与语气；旁白必须显式声明 `off-screen voiceover` 且角色闭嘴；屏幕文字用引号逐字写出。**Pika 2.5 无音频**，编译时丢弃声音槽位并给 `warnings`。
- **参考素材（R9）**：H3 Flex 使用 `@Image1` / `@Video1` / `@Audio1` 并需说明参考程度。

## 6. 已知陷阱与防呆规则

- Pika 2.5 与 H3 Flex 能力差异大（静音 vs 音画同步），适配器须根据版本严格门控 `sound` 槽位。
- 选中 `Pikaffects` 原生模板时，常规元素提示词将被忽略，应提醒用户处于特效模板覆写模式。
