# 模型档案：海螺 Hailuo / MiniMax H3

> 目的：记录 MiniMax H3 与 Hailuo 2.3 / 02 的多模态分段结构、方括号运镜指令、全槽位映射、双版本参数差异与防呆规则。 ｜ 最后更新日期：2027-01-02

- **模型键名**：`hailuo`
- **默认版本代号**：`H3`（MiniMax H3 `-Max` / `-Lite` / `-Highspeed`；兼容保留 `Hailuo-2.3` / `Hailuo-02` / `Director`）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 提示词结构与全槽位映射

- **MiniMax H3 结构化三段式（严守红线 1：D4 规格绝不入词）**：
  1. **视觉与镜头主描述（`integrated_multimodal_description` 语义段）**：按时间轴顺序组织「时代与场景环境（`era` / `location` / `timeWeather`）→ 主体造型与多角色分组（`subjects`）→ 动作表演与物理特效（`actions` / `vfx`）→ 美术风格、题材情绪、光影、色彩、材质肌理与画质介质（`style` / `genre` / `lighting` / `color` / `texture` / `medium`）→ 景别、机位、运镜、变速节奏与转场剪辑（`shot` / `angle` / `cameraMove` / `speed` / `edit`）」。
     - **红线修正说明**：早期外部资料曾出现将时长或画幅文本写入句首的做法，众生相编译器**严禁**将任何 D4 规格值（如时长秒数或画幅比例）拼入输出 `prompt` 正文；所有时长（H3 `4–15s`、Hailuo 2.3 `6s/10s`）与画幅均只通过结构化 API `params` 下发。
     - I2V / 首尾帧模式前置帧对齐过渡句，避免重复描述首帧已固定的静态外貌。
  2. **环境与拟音段（`overall_soundscape`）**：1–4 句环境声（`SND.AMB.*`）、动作物理拟音与 ASMR。
  3. **配乐段（`non_diegetic_music`）**：1–3 句配乐器乐与节拍描述（无配乐时显式声明 `No music` / `N/A`）。
- **Hailuo 2.3 / 02**：自然语言全槽位视觉描述（覆盖 `era`、`texture`、`speed`、`edit` 等完整语义槽）+ **方括号运镜指令**（如 `[Push in]` / `[推进]`）。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：中英双语支持；**H3 推荐英文优先**（台词、歌词与屏幕文字保持目标原语言，支持 11 种台词语言）；**Hailuo 2.3 中英皆可**（原生支持中英文方括号运镜指令）。
- **长度上限**：**H3** `≤ 7,000` 字符；**Hailuo 2.3 / 02** `≤ 2,000` 字符（适配器按目标版本执行 R12 预算裁剪）。

## 3. 负向处理策略（规则 R5）

- **模式**：`inline_selective`（无独立 `negative_prompt` 字段）。
- 采用「正向锚点先行，句内仅保留必要字幕/水印/静音护栏」（如句尾简短 `No subtitles.`），其余画面瑕疵排除项一律改写为正向视觉锚点。

## 4. 原生参数与钳制范围（规则 R8，结构化 `params` 输出）

- **MiniMax H3**：
  - `model`：`MiniMax-H3`。目前 H3-Max、H3-Lite、H3-Highspeed 只走同一个 H3 参数分支，`params.model` 不区分子型号。交付时请核对实际请求标识。
  - 仓库对 H3 分支统一按 4–15 秒整秒处理，未指定时长时取 5 秒，调整时输出 R8_DURATION_CLAMPED。既有档案曾记载 H3-Max 下限为 5 秒，该下限未核验，目前 H3-Max 同样按 4 秒处理。
  - `ratio`：`adaptive` / `21:9` / `16:9` / `4:3` / `1:1` / `3:4` / `9:16`（**纯文生 `t2v` 必须显式指定具体画幅比例，禁止传 `adaptive`**）
  - `resolution`：`768p` / `2k`（兼容 `480p` / `1080p`），帧率通过 `params` 结构化维护
  - 参考素材上限：`≤ 9` 图 / `≤ 3` 视频 / `≤ 3` 音频，合计 `≤ 12`；**首尾帧模式与多图参考模式互斥**
- **Hailuo 2.3、02 与 Director**：
  - `duration`：仅支持 **`6` / `10`** 秒离散档位（经 `params.duration` 下发，输入 `5s` 自动钳制为 `6s` 并附 `warnings`）
  - `resolution`：`512p` / `768p` / `1080p`
  - `prompt_optimizer`：精确控制镜头时建议设为 `false`
  - `first_frame_image` / `last_frame_image` / `subject_reference`

## 5. 方括号运镜、多镜头与音频规则

- **15 条标准方括号运镜指令（Hailuo 2.3 / 02 / Director）**：
  - 英文：`[Truck left]` `[Truck right]` `[Pan left]` `[Pan right]` `[Push in]` `[Pull out]` `[Pedestal up]` `[Pedestal down]` `[Tilt up]` `[Tilt down]` `[Zoom in]` `[Zoom out]` `[Shake]` `[Tracking shot]` `[Static shot]`
  - 中文：`[左移]` `[右移]` `[左摇]` `[右摇]` `[推进]` `[拉远]` `[上升]` `[下降]` `[上摇]` `[下摇]` `[变焦推近]` `[变焦拉远]` `[晃动]` `[跟随]` `[固定]`
  - 同一方括号内逗号组合表示同时执行（`≤ 3` 项），先后书写表示顺序运镜；不在 15 条白名单内的复合运镜统一走自然语言 prose。
- **编译器防呆硬规则（[docs/STANDARD.md](../STANDARD.md) §5）**：
  - **Pan / Truck 互斥拦截**：海螺同一镜头时刻**严禁同时混用 `Pan`（水平摇镜）与 `Truck`（水平横移机位）**，命中时触发防呆拦截/冲突告警。
  - **光学变焦与物理推拉区分**：禁止同一时刻混用 `[Zoom in]` 与 `[Push in]`。
- **H3 运镜策略**：连续多个方括号在 H3 中易被切分为多个硬切镜头，H3 默认优先输出具体距离与速度的自然语言运镜描述。
- **多镜头（R7）**：H3 支持 `[Shot 1] …`、`[Shot 2] At 00:03.500, the camera cuts to …`（配合 `edit` 转场槽位表达切镜）。
- **音频（R6）**：H3 原生支持音画同步输出；**Hailuo 2.3 无原生音频**，编译至 2.3 版本时自动剥离 `SND.*` 槽位并产生 `warnings`。
- **H3 环境音来源** 选中静音会清空本次拟音和环境音。两者为空时，H3 模板仍会补入 `overall_soundscape: Natural subtle ambience.`。这行留在正文时，`TEMPLATE_AMBIENCE_IN_PROMPT` 提醒创作者核对。该提示只说明正文内容，音轨效果未经实测。
- **参考素材（R9）**：`@Image1` 指代绑定。

## 6. 已知陷阱与防呆边界

- **I2V 首帧景别边界**：当 `firstFrameShotHint` 为特写（`close_up`）时，禁止注入大远景/全景等超出首帧视野的景别词。
- **T2V 画幅防呆**：`input_mode === "t2v"` 且 `aspect_ratio === "adaptive"` 时自动修正或告警，确保 API 参数明确。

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

缺省机器版本为 `H3`，适配器默认请求标识为 `MiniMax-H3`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

本地编译与优化预览对 H3 采用英文和 7,000 字符预算，对忽略音频的 2.3 / 02 采用中文和 2,000 字符预算。界面语言独立选择。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
