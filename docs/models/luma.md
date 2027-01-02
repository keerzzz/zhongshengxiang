# 模型档案：Luma（Ray 3.2 / Ray 2）

> 目的：记录 Luma Ray 3.2（`ray-3.2`）与 Ray 2 的运镜句首前置、严格正向重写、`concepts` 参数 `key=` 前缀剥离与 `static` 概念映射规则。 ｜ 最后更新日期：2027-01-01

- **模型键名**：`luma`
- **默认版本代号**：`Ray-3.2`（Luma Agents API `ray-3.2`；兼容 `Ray-3` 与 `Ray-2` `concepts` 接口）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 官方提示词结构

- **运镜句首前置公式**：`[Camera & Angle] → [Subject & Appearance] → [Action] → [Environment & Time/Weather] → [Lighting & Color] → [Style & Medium]`
- Luma 模型对句首 token 权重最高，编译器强制将运镜与机位视角置于首句。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`en`（纯英文输出）。
- **长度上限**：`≤ 6,000` 字符。

## 3. 负向处理策略（规则 R5）

- **模式**：`positive_rewrite`（无 `negative_prompt` 参数，正文禁用否定句式）。
- 仅排除字幕时，本地编译器返回 `R5_EXCLUSION_DROPPED`，正文和参数保持不变。与「模糊」同选时，不论顺序，正文只增加 `sharp focus with crisp detail`。只有保留正向描述的项才报告 `R5_NEGATIVE_REWRITTEN_POSITIVE`。

## 4. 原生参数与钳制范围（规则 R8）

- **时长** 未指定时默认 5 秒。编译器按最近档位输出 `params.video.duration`（`5s` 或 `10s`），等距时取较长档。7.49 秒取 5 秒，7.5 秒取 10 秒。渲染时若调整了请求时长，产生一条 `R8_DURATION_CLAMPED` 告警。
- **`aspect_ratio`**：`1:1` / `16:9` / `9:16` / `4:3` / `3:4` / `21:9` / `9:21`。
- **`resolution`**：`360p` / `1080p` / `4k`；支持 `loop`、`hdr`、`start_frame` / `end_frame` 与 `keyframes`。
- **`concepts` 概念数组归一化（`key=` 前缀剥离与 `static` 映射）**：
  - 选择 `D3.MOVE.DOLLY.push_in` 时，句首描述推镜，`params.concepts` 同时包含 `{ key: "push_in" }`。
  - 当词库 `api_param_bindings` 携带形如 `"key=static"`、`"key=push_in"` 或 `"concepts:key=dolly_zoom"` 的键值标记时，适配器自动剥离 `"key="` 前缀，输出纯净结构化 `params.concepts = [{ key: "static" }]`。
  - 静态镜头（`D3.MOVE.STATIC.*`）原生映射至 `{ key: "static" }` 概念并在句首双写稳定机位描述；同时支持 `truck_left`、`pan_right`、`pan_left`、`pedestal_up`、`pedestal_down`、`zoom_in`、`orbit_left`、`orbit_right`、`dolly_zoom`、`handheld`、`low_angle`、`high_angle`、`overhead`、`over_the_shoulder`、`selfie` 等原生概念键。

## 5. 多镜头与无音频降级规则

- **单镜关键帧机制（R7）**：单条提示词聚焦连续镜头，多段过渡通过 `keyframes` 控制。
- **无音频自动降级（R6）**：`supportsAudio = false`，所有 `SND.*` 声音元素在编译时自动剥离并输出 `warnings`。

## 6. 已知陷阱与防呆边界

- **Ray 3.2 循环互斥** 最终路由到 Luma 且 `loop_mode` 为 `seamless` 或 `ping_pong` 时，若有效档位为 10 秒、启用 HDR、输入模式为 `flf2v` 或引用含 `last_frame`，编译器以 `LUMA_LOOP_MUTEX` 拦截，返回空提示词和空参数。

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

缺省机器版本为 `Ray-3.2`，适配器默认请求标识为 `ray-3.2`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

本地正文长度上限为 6,000。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
