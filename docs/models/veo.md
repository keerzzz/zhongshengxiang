# 模型档案：Google Veo（Veo 3.1 GA）

> 目的：记录 Google Veo 3.1 GA 的五段式英文结构、冒号对白防字幕规则、离散时长/画幅钳制与独立负向参数。 ｜ 最后更新日期：2027-01-01

- **模型键名**：`veo`
- **默认版本代号**：`3.1`（`veo-3.1-generate-001` / `fast` / `lite`）
- **生命周期**：`active`（早期预览端点已退役并统一收敛至 3.1 GA）
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 官方提示词结构

- **Veo 3.1 五段式英文公式**：
  `[Cinematography] + [Subject] + [Action] + [Context] + [Style & Ambiance]`
- 镜头位置、焦段景深、运动轨迹置于首段，随后依次衔接角色造型、动作表演、时空环境、光影色调介质与原声描述。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`en`（**仅英文提示词**；人物台词可保留其目标口语原文）。
- **长度上限**：适配器执行 `≤ 2,000` 字符高信噪比预算守卫。

## 3. 负向处理策略（规则 R5）

- **模式**：`dedicated_field`（映射至独立 `negativePrompt` 参数）。
- `negativePrompt` 使用简洁英文名词短语（如 `subtitles, on-screen text, watermark, blurry footage`），正文同步保持正向空间描述。

## 4. 原生参数与钳制范围（规则 R8）

- **`durationSeconds` 离散三档钳制**：仅允许 **`4` / `6` / `8`** 秒（例如输入 `5s` 自动就近钳制为 `6` 秒并输出 `DURATION_CLAMPED` 告警；带资产参考图模式固定为 `8` 秒）。
- **`aspectRatio`**：仅原生支持 **`16:9`** 与 **`9:16`**（传入 `21:9` 等非标画幅时按 R8 钳制至 `16:9` 并输出 `ASPECT_RATIO_CLAMPED` 告警，绝不在正文直接写 `21:9` 数字）。
- **`resolution`**：`720p` / `1080p` / `4k`；支持 `seed`、首尾帧与参考图。

## 5. 对白防字幕、音效与单镜头规则

- **对白冒号规则（R6）**：为避免双引号触发画面底部自动渲染乱码字幕，对白统一采用冒号句式（无引号）：`Character says: Dialogue content.`
- **音效与环境音标签** 本地编译器分别用 `SFX:` 和 `Ambient noise:` 标注拟音与环境音。每组只写一次标签，保留组内各项声音内容。无配乐时追加 `No music.`。字幕排除仍写入 `params.negativePrompt`。
- **单镜头约束（R7）**：`supportsMultiShot = false`，单条提示词专注单一连续镜头；多镜序列应在分镜层拆分为独立 Shot 并共享角色锚点与 `seed`。

## 6. 已知陷阱与退役路由定位

- 同时承担已退役模型（如 `sora_2`）的 `LIFECYCLE_FALLBACK` 候选承接目标（`kling` / `veo`）。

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

缺省机器版本为 `3.1`，适配器默认请求标识为 `veo-3.1-generate-001`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

本地正文长度上限为 2,000。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
