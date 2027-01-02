# 模型档案：Pika（Pika H3 Flex / Pika 2.5 / Pikaffects）

> 目的：记录 Pika H3 Flex、Pika 2.5 与 Pikaffects 的分立音画行结构、版本音频门控及配方 `pikaffect` 原生特效绑定规则。 ｜ 最后更新日期：2027-01-01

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

- **模式** `inline_selective`。H3 Flex 模板自带 `No subtitles. No other text.`。显式排除字幕时只保留模板里的这一处。排除配乐或对白时仍保留对应的排除句。2.5 没有这行模板，显式排除字幕时仍写入 `No subtitles`。

## 4. 原生参数与配方 `pikaffect` 绑定（规则 R8）

- **`duration`**：`H3-Flex` 支持 `5–15` 秒；`Pika-2.5` 为离散 `5` / `10` 秒。
- **时间轴与编译一致性**按最终路由版本复用音频门控。`Pika-2.5`、`2.5` 和 `2_5` 取最近的 5 或 10 秒，7.5 秒选 10 秒。默认 `H3-Flex` 与未命中该门控的版本（含 `Pikaframes`、`Pikascenes`）沿用 5–15 秒整数范围。参考素材不改变这条规则。旧版及未知版本的运营商支持情况待验证。
- **`resolution`**：`480p` / `1080p` / `4k`；支持 `seed`、首尾关键帧与多素材参考（`@Image1` / `@Video1` / `@Audio1`）。
- **配方 `pikaffect` 原生绑定**：
  - 当展开的配方（如 `RCP.009` / `RCP.squish_it` 万物捏捏乐、压扁、蛋糕化、充气等）在 `native_templates.pika`（或 `templateId`）中定义了原生特效标识时，适配器将其结构化映射至 `params.pikaffect`（如 `"Squish"` / `"Crush"` / `"Cake-ify"`）。
  - 启用 `pikaffect` 模式时，同步在 `warnings` 提示调用方平台特效模板将主导物理形变表现。

## 5. 运镜、多镜头与版本音频门控

- **运镜（R1 / R2）**：明确距离与速度；`Pika-2.5` 每次仅保留单一主运镜，避免多轴叠加失真。
- **多镜头（R7）**：`H3-Flex` 支持 `[Shot 2] at 00:04` 时间切镜；`Pika-2.5` 保持单镜头。
- **音频版本门控（R6）**：`H3-Flex` 原生输出音画同步（旁白需标注 `off-screen voiceover`）；切至 `Pika-2.5` 静音版本时自动剥离 `SND.*` 槽位并产生 `warnings`。
- **模板环境音** H3 Flex 缺少环境音和拟音时使用 `Sound: subtle natural ambience.`。选中静音会清空声音槽位，模板仍会写入这行文字。正文保留该行时，`TEMPLATE_AMBIENCE_IN_PROMPT` 提醒核对来源。该提示不代表实际音轨状态。

## 6. 已知陷阱与防呆边界

- 严格遵守 D4 隔离，画幅、帧率与分辨率仅写入 `params`，绝不拼入提示词正文。

## A1–A6 兼容性注记（2026-12-24）

- **主体与表情模式**：`subjectGroups[].expressionMode` 支持 `inherit` / `override` / `clear` / `neutral`；本适配器按最终有效输入渲染，清除/中性主体不输出默认表情词，扁平元素与分组冲突按主体来源解析。
- **非人主体**：不套用成人年龄、人形骨架或人类皮肤纹理；无适用骨架时预演与控制包明确降级，跨物种动作仅输出 `warnings`。
- **D4 与开放参数**：规格层仅进入 `params` / 路由 / 校验，绝不进入 `prompt` 正文；`params` 为开放记录，嵌套键不视为未知字段。
- **时长与版本**：时长钳制、版本回退与生命周期路由按实际路由后的最终模型/版本校验，预检显示最终模型与版本；警告可继续，`blocked` 不产生复制/采纳/导出/派发副作用。
- **实测状态**：未经运营商侧真实调用实测的能力保持 `unverified`，不得声称已通过或已减少抽卡；变更须同步本档案、回归样例与 `CHANGELOG.md`。


## Phase C（C2–C3）资产版本与时间基准兼容性注记（2026-12-25）

- **资产版本继承（C2/T17）**：`buildShotCompileInput` 合并镜头显式绑定的 `Shot.assetVersions` 所指向的不可变资产版本元素（仅合并词条 ID，经既有 `expandRecipes → route → validate → render` 管线编译）；`Shot.finalized` 镜头按已绑定的历史版本编译，不受后续共享资产新版本静默覆盖。
- **意图与规格解耦（C3/T18）**：`Shot.videoIntent` 中 `borrowMotion`/`borrowCamera`/`changeStyle` 对应的语义说明（`motionNote`/`cameraNote`/`targetStyleNote`）作为自由文本参与编译；`keepOriginalClip`、源入出点（`inSec`/`outSec`）、时间线位置、速度、插值、音量、转场、调色、帧率、画幅与时间基准（`timeline.timebase`，默认 24 fps，`ticksPerSecond` 缺省取 `fps * 1000`，保留显式正整数，按原始秒数分别换算帧和 tick）仅进入结构化 `params`（`keep_original_clip`/`borrow_motion`/`borrow_camera`/`change_style`/`timeline_*_frame`/`source_*_sec`/`speed`/`interpolation`/`volume`/`transition_*`/`color_grade`/`*_track_index`/`timebase`），**严禁写入 `prompt` 或 `negative` 正文**。当项目未启用 C3 时间基准/多轨道元数据时，保持既有 `params` 形态不变。
- **Golden 回归**：16 个模型适配器模板与既有 Golden 快照未改动；C3 时间基准与 D4 隔离单测见 `packages/compiler/src/c3-media-timing.test.ts` 与 `apps/web/src/c-phase-c-acceptance.test.ts`。

## 生产交付核对

缺省机器版本为 `H3-Flex`，适配器默认请求标识为 `pika-h3-flex`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

本地正文长度上限为 4,000。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
