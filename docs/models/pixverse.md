# 模型档案：PixVerse / 拍我AI

> 目的：记录 PixVerse（`V6` / `V6-max` / `C1` 及 `V5.x`）的原生风格与运镜枚举、版本负向差异与互斥防呆规则。 ｜ 最后更新日期：2027-01-01

- **模型键名**：`pixverse`
- **默认版本代号**为 `v6-max`（支持 `V6`、`C1`、`V5.6`、`V5`、`V4.5`）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 提示词结构

- 采用紧凑自然语言串联「主体与造型 → 动作与特效 → 空间与光影色调 → 景别机位与运镜补充」。
- 支持 `thinking_type` 控制服务端提示词扩写策略；在众生相确定性编译链路下优先保持忠实表达。

## 2. 语言与长度限制（规则 R10 / R12）

- **本地编译语言** 适配器选用英文词条。中英文界面均可在正文中看到英文排除句，提示消息跟随界面语言。
- **长度上限**：`prompt ≤ 5,000` 字符。

## 3. 负向处理策略（规则 R5）

- **模式**：`dedicated_field`（按版本自适应）。
- 本地编译到 V5.x 时，排除项写入独立 `negative_prompt`。编译到 `v6-max`、`V6`、`C1` 时，该字段省略。字幕排除在自动底稿中保留为 `No subtitles`，提示 `PIXVERSE_V6_INLINE_EXCLUSION`。排除模糊时使用 `sharp focus with crisp detail`，提示 `PIXVERSE_V6_NEGATIVE_TO_POSITIVE`。
- 整稿复核沿用正向净化规则。字幕与模糊同选时，复核会去掉字幕排除句及其分隔逗号，保留清晰度描述。对净化或裁剪后未保留的语句，编译器改报 `R5_EXCLUSION_DROPPED`，请核对最终正文。

## 4. 原生参数与钳制范围（规则 R8）

- **`duration`**：`V6` / `C1` / `V6-max` 为 `1–15` 秒；`V5.6` 为离散 `5` / `8` / `10` 秒。
- **时间轴与编译一致性**按最终路由版本复用负向字段门控。`v6-max`、`V6`、`C1` 在 1–15 秒内取整。`V5.6`、`V5`、`V4.5` 及未命中该门控的版本沿用 5、8、10 秒，等距时取较大值（9 秒选 10 秒）。参考素材不改变这条规则。极速模式先检查原始时长，5.1 秒仍阻断。旧版及未知版本的运营商支持情况待验证。
- **`aspect_ratio`**：`16:9` / `9:16` / `4:3` / `3:4` / `1:1` / `2:3` / `3:2` / `21:9`。
- **`quality`**：`360p` / `540p` / `720p` / `1080p`；支持 `seed`。
- **原生风格枚举 `style`（5 项 `native`）**：`anime` / `3d_animation` / `clay` / `comic` / `cyberpunk`（命中时参数与 prose 双写）。
- **原生运镜枚举 `camera_movement`**：`horizontal_left`、`horizontal_right`、`vertical_up`、`vertical_down`、`zoom_in`、`zoom_out`、`crane_up`、`quickly_zoom_in`、`quickly_zoom_out`、`smooth_zoom_in`、`camera_rotation`、`robo_arm`、`super_dolly_out`、`whip_pan`、`hitchcock`、`left_follow`、`right_follow`、`pan_left`、`pan_right`、`fix_bg`。
- **模板与音频参数**：`template_id`、`generate_audio_switch`、`sound_effect_switch`、`generate_multi_clip_switch`。

## 5. 运镜、风格与多镜头规则

- **运镜（R1）** 本地编译器只写一个 `params.camera_movement`。当推镜 `D3.MOVE.DOLLY.push_in` 实际映射为 `smooth_zoom_in` 时，正文描述机位推进，参数使用平滑变焦近似，编译器报告 `PIXVERSE_CAMERA_APPROXIMATION`。
- **多镜头（R7）**：通过 `generate_multi_clip_switch: true` 开启多片段叙事。
- **音频（R6）** 拟音和环境音有内容时，适配器将其写入正文和 `params.sound_effect_content`。核对时还要查看 `generate_audio_switch` 和 `sound_effect_switch`。

## 6. 已知陷阱与防呆硬规则

- **分辨率/时长与 `fast` 互斥（[docs/STANDARD.md](../STANDARD.md) §5）**：在 `1080p` 分辨率或非 `5` 秒时长下禁用 `fast` 模式。
- **模板与运镜枚举互斥**：传入 `template_id` 特效模板时禁止同时设置 `camera_movement`，由防呆引擎拦截或自动剥离告警。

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

缺省机器版本为 `v6-max`，适配器默认请求标识为 `v6-max`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。显式选择 `V6` 仍然发送 `v6`。旧工程的明确选择继续生效。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

本地正文长度上限为 5,000。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
