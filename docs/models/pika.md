# 模型档案：Pika（Pika H3 Flex / Pika 2.5 / Pikaffects）

> 目的：记录 Pika H3 Flex、Pika 2.5 与 Pikaffects 的分立音画行结构、版本音频门控及配方 `pikaffect` 原生特效绑定规则。 ｜ 最后更新日期：2026-12-24

- **模型键名**：`pika`
- **默认版本代号**：`H3-Flex`（兼容 `Pika-2.5`、`Pikaffects`、`Pikaframes`、`Pikascenes`）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 官方提示词结构

- **Pika H3 Flex 分行模板**：
  1. 画面质感、空间环境、角色锚点与连续动作及结束态
  2. 独立镜头句（明确运动方向、距离与速度）
  3. `Sound: ...` 独立环境音/拟音/对白行
  4. `Music: ...` 独立配乐行（无配乐输出 `Music: No music.`）
  5. 尾部干净画面护栏：`No subtitles. No other text.`
- **Pika 2.5**：无图时输出完整编辑式英文视觉描述；I2V 模式聚焦主体与单轴镜头运动。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`en`（英文场景描述，台词保持目标原语言）。
- **长度上限**：适配器执行 `≤ 4,000` 字符预算控制。

## 3. 负向处理策略（规则 R5）

- **模式**：`inline_selective`（H3 Flex 采用尾部精简 `No subtitles. No other text.` 句内限定，其余负向转为正向视觉描述；旧版 2.2 / Pikaframes 兼容 `negative_prompt`）。

## 4. 原生参数与配方 `pikaffect` 绑定（规则 R8）

- **`duration`**：`H3-Flex` 支持 `5–15` 秒；`Pika-2.5` 为离散 `5` / `10` 秒。
- **`resolution`**：`480p` / `1080p` / `4k`；支持 `seed`、首尾关键帧与多素材参考（`@Image1` / `@Video1` / `@Audio1`）。
- **配方 `pikaffect` 原生绑定**：
  - 当展开的配方（如 `RCP.009` / `RCP.squish_it` 万物捏捏乐、压扁、蛋糕化、充气等）在 `native_templates.pika`（或 `templateId`）中定义了原生特效标识时，适配器将其结构化映射至 `params.pikaffect`（如 `"Squish"` / `"Crush"` / `"Cake-ify"`）。
  - 启用 `pikaffect` 模式时，同步在 `warnings` 提示调用方平台特效模板将主导物理形变表现。

## 5. 运镜、多镜头与版本音频门控

- **运镜（R1 / R2）**：明确距离与速度；`Pika-2.5` 每次仅保留单一主运镜，避免多轴叠加失真。
- **多镜头（R7）**：`H3-Flex` 支持 `[Shot 2] at 00:04` 时间切镜；`Pika-2.5` 保持单镜头。
- **音频版本门控（R6）**：`H3-Flex` 原生输出音画同步（旁白需标注 `off-screen voiceover`）；切至 `Pika-2.5` 静音版本时自动剥离 `SND.*` 槽位并产生 `warnings`。

## 6. 已知陷阱与防呆边界

- 严格遵守 D4 隔离，画幅、帧率与分辨率仅写入 `params`，绝不拼入提示词正文。

## A1–A6 兼容性注记（2026-12-24）

- **主体与表情模式**：`subjectGroups[].expressionMode` 支持 `inherit` / `override` / `clear` / `neutral`；本适配器按最终有效输入渲染，清除/中性主体不输出默认表情词，扁平元素与分组冲突按主体来源解析。
- **非人主体**：不套用成人年龄、人形骨架或人类皮肤纹理；无适用骨架时预演与控制包明确降级，跨物种动作仅输出 `warnings`。
- **D4 与开放参数**：规格层仅进入 `params` / 路由 / 校验，绝不进入 `prompt` 正文；`params` 为开放记录，嵌套键不视为未知字段。
- **时长与版本**：时长钳制、版本回退与生命周期路由按实际路由后的最终模型/版本校验，预检显示最终模型与版本；警告可继续，`blocked` 不产生复制/采纳/导出/派发副作用。
- **实测状态**：未经运营商侧真实调用实测的能力保持 `unverified`，不得声称已通过或已减少抽卡；变更须同步本档案、回归样例与 `CHANGELOG.md`。
