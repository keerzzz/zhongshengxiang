# 模型档案：Runway（Gen-4.5 / Aleph 2.0）

> 目的：记录 Runway Gen-4.5（T2V / I2V）与 Aleph 2.0 的严格零否定词正向重写规则、1,000 字符裁剪、比例映射（含 `9:21` 超竖屏）、单镜空间约束分工与无音频降级机制。 ｜ 最后更新日期：2027-01-01

- **模型键名**：`runway`
- **默认版本代号**：`Gen-4.5`（含 `Aleph-2.0` 视频编辑、`Gen-4` / `Gen-4-Turbo`）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 官方提示词结构

- **文生视频（T2V）公式**：`[Camera Movement] + [Scene] + [Action] + [Details]`（运镜先行，衔接场景空间、主体连续动作与光影材质细节）；启用 3D 单镜空间指令（`spatialDirectives`）时，各主体的画内方位、景深层次、身体朝向与显式视线意图以正向句式写入对应主体子句。
- **图生视频（I2V）精简原则**：首帧（`first_frame`）承担静态外观、构图与初始空间站位，最终 `params.promptImage` 透传首帧 URI（同时保留清单 `references` 中 `role: "first_frame"`）；提示词正文聚焦各主体动作归属与摄影机运动。若存在 `spatialDirectives` 但未绑定首帧，发出 `RUNWAY_I2V_MISSING_FIRST_FRAME` 告警。
- **首尾帧（FLF2V）边界**：基线 `isI2vMode` 仅匹配 `i2v`，`flf2v` 保持既有非 I2V 基线路由，不在单镜空间编译首期承诺空间适配。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`en`（纯英文输出）。
- **长度上限**：**严格 `≤ 1,000` 字符**（UTF-16 计数；超出预算时由编译器按 R12 优先级自动裁剪次要环境修饰并记录 `PROMPT_TRUNCATED` 告警）。

## 3. 负向处理策略（规则 R5，严格正向重写红线）

- **模式**：`positive_rewrite`（**无 `negative_prompt` 字段，且正文严禁出现 `no` / `not` / `without` / `never` 等否定词**）。
- 本地编译时，字幕排除没有对应的正向写法。仅选 `subtitles` 或「字幕」时，正文和参数与未选时相同，返回 `R5_EXCLUSION_DROPPED`。与 `blurry` 同选时，两种顺序都只写入 `sharp focus with crisp detail`，并仅对这项报告 `R5_NEGATIVE_REWRITTEN_POSITIVE`。

## 4. 原生参数与画幅映射（规则 R8）

- **`ratio` 像素比枚举映射**：
  - 标准横竖屏：`16:9 -> 1280:720`、`9:16 -> 720:1280`
  - 扩展与超宽/超竖画幅（I2V / Gen-4 系列）：`4:3 -> 1104:832`、`1:1 -> 960:960`、`3:4 -> 832:1104`、`21:9 -> 1584:672`、**`9:21 -> 672:1584`**（原生承接 `9:21` 超竖屏比例映射）
- **`duration`**：`2–10` 秒整数（超界自动钳制至 `[2, 10]` 并附 `warnings`）。
- **`seed`** 与 `promptImage`：经结构化 `params` 输出。

## 5. 运镜、单镜头与无音频降级规则

- **静态机位标准句式**：命中 `D3.MOVE.STATIC.*` 时映射为固定正向句式：`"The camera remains completely stationary while the subject moves naturally within the frame."`
- **单镜头连续性（R7）**：避免 `then / next / cut to` 时序切镜词，保持单镜连续空间揭示。
- **无音频自动降级（R6）**：`supportsAudio = false`，传入任何 `SND.*` 元素时编译器自动剥离声音槽位并在 `warnings` 返回 `AUDIO_UNSUPPORTED_DROPPED`。

## 6. 已知陷阱与防呆边界

- **I2V 首帧景别防呆**：首帧为特写时禁止注入大远景/全景词条。
- 严格剔除 R11 抽象废词，防止诱发无规律镜头晃动。
- **2026-12-22 编译器兼容性注记**：`@zsx/compiler` 提取共享主体身份绑定函数 `resolveSubjectGroupActorBindings` 供 3D 预演与空间编译复用，原 `resolveSpatialDirectiveBindings` 改为委托实现；Runway 适配器正向重写、空间指令与诊断输出保持完全兼容，未变更模型能力假设。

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

缺省机器版本为 `Gen-4.5`，适配器默认请求标识为 `gen4.5`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

本地正文长度上限为 1,000。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
