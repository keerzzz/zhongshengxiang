# 模型档案：Nano Banana（Google Gemini Image）

> 目的：记录 Nano Banana（`gemini-2.5-flash-image`）适配器的自然语言场景构建、严格正向重写规则与画幅参数约束。 ｜ 最后更新日期：2026-12-24

- **模型键名**：`nano_banana`
- **模态**：`image`（静态图像生成与角色一致性参考编辑）
- **默认版本代号**：`2.0`（对应底层模型 `gemini-2.5-flash-image`）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 提示词结构

- **描述性完整段落公式**：`[Shot & Camera Perspective] + [Subject Identity, Wardrobe & Expression] + [Setting, Era & Atmosphere] + [Lighting, Color & Surface Texture] + [Art Style & Photographic Medium]`
- 基于多模态语言理解架构，完整连贯的英文自然语言句子显著优于碎片化标签堆砌。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`en`（英文首选，兼顾支持中文输入）。
- **长度上限**：`≤ 4,000` 字符。

## 3. 负向处理策略（规则 R5，严格正向重写）

- **模式**：`positive_rewrite`（**无独立 `negative_prompt` 参数**）。
- 编译器将所有负向防呆与排除项自动改写为正向画面约束（如以 `"clean frame free of overlaid text or watermarks, natural anatomical proportions"` 替代否定词枚举），并在 `warnings` 中记录改写说明。

## 4. 原生参数与钳制范围（规则 R8）

- **`model`**：`gemini-2.5-flash-image`。
- **`aspectRatio`**：支持 `1:1` / `16:9` / `9:16` / `4:3` / `3:4` 五档标准比例（传入 `21:9` 等超宽画幅时自动钳制至 `16:9` 并产生 `ASPECT_RATIO_CLAMPED` 告警）。
- **`seed`** 与多参考图输入：经结构化 `params` 传递，严禁将任何 D4 规格字段写入 `prompt` 正文。

## 5. 已知陷阱与防呆边界

- 声音元素（`SND.*`）与视频时长在图片模态下自动剥离并附 `warnings`。
- 角色多角度三视图或换装生成时，应通过正向锚点锁定面部特征与光源方向一致性。

## A1–A6 兼容性注记（2026-12-24）

- **主体与表情模式**：`subjectGroups[].expressionMode` 支持 `inherit` / `override` / `clear` / `neutral`；本适配器按最终有效输入渲染，清除/中性主体不输出默认表情词，扁平元素与分组冲突按主体来源解析。
- **非人主体**：不套用成人年龄、人形骨架或人类皮肤纹理；无适用骨架时预演与控制包明确降级，跨物种动作仅输出 `warnings`。
- **D4 与开放参数**：规格层仅进入 `params` / 路由 / 校验，绝不进入 `prompt` 正文；`params` 为开放记录，嵌套键不视为未知字段。
- **静态图片边界**：视频专属时长与 `SND.*` 音频槽位自动忽略并记录 `warnings`；推镜/运镜等视频运动指令按静态降级或忽略处理，预检不得将其标为进入正文。
- **实测状态**：未经运营商侧真实调用实测的能力保持 `unverified`，不得声称已通过或已减少抽卡；变更须同步本档案、回归样例与 `CHANGELOG.md`。
