# 模型档案：FLUX（Black Forest Labs `flux-1.1-pro`）

> 目的：记录 FLUX（`flux-1.1-pro`）适配器的摄影光学英文描述结构、严格正向重写规则与超宽/超竖画幅参数支持。 ｜ 最后更新日期：2026-12-24

- **模型键名**：`flux`
- **模态**：`image`（高写实电影分镜首帧与概念图生成）
- **默认版本代号**：`pro-1.1`（对应模型标识 `flux-1.1-pro`）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 提示词结构

- **摄影光学叙事公式**：`[Shot Size, Camera Angle & Lens Optics] + [Subject Appearance, Wardrobe & Micro-expression] + [Environment, Era & Weather] + [Lighting Direction, Color Grading & Material Texture] + [Art Style & Film/Digital Medium]`
- FLUX 采用 T5 文本编码器，对自然语言完整英文从句、物理光影层次、镜头景深与皮肤/织物材质肌理响应极佳。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`en`（仅英文输出，中文词条自动取标准英文 `prompt.en` 编译）。
- **长度上限**：`≤ 4,000` 字符。

## 3. 负向处理策略（规则 R5，严格正向重写）

- **模式**：`positive_rewrite`（**不支持 `negative_prompt` 参数**，且在 T5 编码器下直接书写 `no X` 极易反向激活 `X` 概念）。
- 编译器将全部负向约束改写为纯正向摄影与构图表达（例如用 `"uncluttered composition, crisp optical focus, natural hand anatomy"` 替代否定词），并在 `warnings` 返回改写提示。

## 4. 原生参数与钳制范围（规则 R8）

- **`model`**：`flux-1.1-pro`。
- **`aspect_ratio`**：原生支持宽广比例覆盖，含 `1:1` / `16:9` / `9:16` / `4:3` / `3:4` / **`21:9`** / **`9:21`**（超宽银幕与超竖屏分镜均可直接经 `params.aspect_ratio` 原生表达）。
- **`resolution`**（`1080p` / `2k`）与 **`seed`**：全部经结构化 `params` 输出，绝不拼入 `prompt` 正文。

## 5. 已知陷阱与防呆边界

- 严禁在提示词中堆叠旧式 Stable Diffusion 权重括号语法（如 `(masterpiece:1.4)`）或 R11 抽象套话。
- 视频时长与 `SND.*` 音频槽位在静态图片编译时自动剥离并记录 `warnings`。

## A1–A6 兼容性注记（2026-12-24）

- **主体与表情模式**：`subjectGroups[].expressionMode` 支持 `inherit` / `override` / `clear` / `neutral`；本适配器按最终有效输入渲染，清除/中性主体不输出默认表情词，扁平元素与分组冲突按主体来源解析。
- **非人主体**：不套用成人年龄、人形骨架或人类皮肤纹理；无适用骨架时预演与控制包明确降级，跨物种动作仅输出 `warnings`。
- **D4 与开放参数**：规格层仅进入 `params` / 路由 / 校验，绝不进入 `prompt` 正文；`params` 为开放记录，嵌套键不视为未知字段。
- **静态图片边界**：视频专属时长与 `SND.*` 音频槽位自动忽略并记录 `warnings`；推镜/运镜等视频运动指令按静态降级或忽略处理，预检不得将其标为进入正文。
- **实测状态**：未经运营商侧真实调用实测的能力保持 `unverified`，不得声称已通过或已减少抽卡；变更须同步本档案、回归样例与 `CHANGELOG.md`。
