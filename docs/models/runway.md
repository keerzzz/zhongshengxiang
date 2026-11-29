# 模型档案：Runway（Gen-4.5 / Aleph 2.0）

> 目的：记录 Runway Gen-4.5（T2V / I2V）与 Aleph 2.0 的严格正向改写规则、静态镜头固定句式、无音频降级与 I2V 边界。 ｜ 最后更新日期：2026-11-29

- **模型键名**：`runway`
- **当前最新版本**：Gen-4.5（T2V / I2V）、Aleph 2.0（视频编辑）；另含 Gen-4 / Gen-4 Turbo
- **生命周期**：`active`
- **数据来源**：`research/phase2/model_profiles.md` §8、`research/phase2/normalization_rules.md` §4.8

## 1. 官方提示词结构

- **T2V 公式**：`[Camera Movement] + [Scene] + [Action] + [Details]`，涵盖视觉描述（主体外观/环境/光线/构图/风格）+ 运动描述（主体/环境/镜头运动与节奏速度）。
- **I2V 规则**：**只写运动与变化**（输入首帧已经决定了主体外观、构图、色彩、光影与画风），主体统一用 `"the subject"` 泛指，避免与首帧图冲突。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：**英文**。
- **长度上限**：`promptText ≤ 1,000` 字符（UTF-16 严格限制，适配器必须执行 R12 长度预算裁剪）。

## 3. 负向处理策略（规则 R5，红线规则）

- **严禁使用任何负向/否定词**（无 `negative_prompt` 字段，正文亦禁止 `no` / `not` / `without`）：
  - 官方文档明确指出：`"Negative phrasing is not supported and may produce unpredictable or opposite results"`（否定词可能触发相反画面）。
  - 编译器必须将全部 `negative` 槽改写为正向描述（例如 `"no camera shake"` → `"smooth, stable camera movement"`；`"no extra cats"` → `"a single orange tabby cat"`）。

## 4. 原生参数与钳制范围（规则 R8）

- **Gen-4.5 T2V `ratio`**：仅 `1280:720` / `720:1280` 两档
- **Gen-4.5 I2V `ratio`**：额外支持 `1104:832` / `960:960` / `832:1104` / `1584:672` / `672:1584`
- **`duration`**：`2–10` 秒（**整数，必填**）
- **`seed`**、输出支持 ProRes / HDR 等
- **Aleph 2.0**：保持输入视频分辨率，输入时长 `2–30` 秒
- **参考素材**：`promptImage`

## 5. 运镜、多镜头与音频规则

- **静态镜头固定句式**：`"The camera is entirely motionless for the duration of the scene, with movement only occurring from the subject."`
- **多镜头（R7）**：不建议写时序跳转（官方：`"Avoid temporal references (then/next)"`），一条 prompt 只描述一个连续动作；Gen-4.5 在大运动场景下应按画面逐步揭示的内容进行空间描述。
- **音频（R6）**：Gen-4.5 **无音频参数**（schema 未见音频字段）→ 编译器必须丢弃所有 `SND` 槽位并在 `warnings` 中提示；若有节奏卡点需求，可转为视觉节奏描述。

## 6. 已知陷阱与防呆规则

- **防呆规则 3（I2V 首帧景别边界）**：首帧是特写时，禁止向 Runway 注入大远景、全景等超出首帧视野的景别。
- 在大远景下强行要求完全固定机位较困难；正文使用抽象概念词（规则 R11）极易引发随机镜头晃动。
