# 模型档案：Vidu（生数科技）

> 目的：记录 Vidu（`viduq3` 各子系列及 Q2/Q1）的五段式中文结构、静默失效参数自动转 prose 机制与音画同步规则。 ｜ 最后更新日期：2026-12-25

- **模型键名**：`vidu`
- **默认版本代号**：`Q3`（API 模型代号归一化为 `viduq3`，涵盖 `pro` / `turbo` / `mix` / `drama` / `ad`；兼容 `Q2`、`Q1`）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 提示词结构

- **Vidu Q3 五段式中文结构**：
  ```text
  场景（时空环境 / 光影色彩 / 材质与美术风格）
  → 人物（角色主体造型 / 多角色分组特征 / 初始姿态）
  → 动作（时序表演动作 + 物理/视觉特效）
  → 镜头（景别 / 机位角度 / 运镜方向与动态幅度 / 光学与转场）
  → 音效（环境音 / 对白 / 背景音乐控制）
  ```

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`bilingual`（中文原生优先，支持中/英提示词及中/英/日三语原声输出）。
- **长度上限**：**`viduq3`** `≤ 20,000` 字符；`Q2` `≤ 5,000` 字符；特效模板接口 `≤ 2,000` 字符。

## 3. 负向处理策略（规则 R5）

- **模式**：`inline_selective`（无独立 `negative_prompt` 参数）。
- 仅在句尾保留精简音频/文字约束（如「无对白、无字幕、无背景音乐」），其余负向约束改写为正向描述。

## 4. 原生参数与静默失效参数降级（规则 R8）

- **`model` 归一化**：默认输出 `viduq3`。
- **`duration`**：`1–16` 秒（`drama` / `ad` 为 `3–15` 秒）。
- **`aspect_ratio`**：`16:9` / `9:16` / `3:4` / `4:3` / `1:1`。
- **`resolution`**：`540p` / `720p` / `1080p`；支持 `seed`、`audio`（默认 `true`）与场景 `template`。
- **Q2 / Q3 静默失效参数自动防坑**：
  - Vidu Q2/Q3 接口虽接受 `bgm`、`style`（`general`/`anime`，仅 Q1 生效）、`movement_amplitude`（`small`/`medium`/`large`）字段，但在服务端**静默不生效**。
  - `@zsx/compiler` 针对 `viduq3` / `Q2` 自动剥离这些无效参数，将其等价语义注入中文 prose（如「小动态 / 中等动态 / 大动态」、具体画风描述与配乐说明），并在 `warnings` 中明确告知调用方。

## 5. 运镜、多镜头与音频规则

- **运镜与动态关键词（R1）**：直接映射中文高频可控词（推镜头、拉镜头、升镜头、固定镜头、环绕、航拍、第一人称视角、延时摄影及景别/视角词）。
- **多镜头（R7）**：支持 `镜头一：… 镜头二：…` 顺序切镜与正反打过肩镜头描述。
- **音频（R6）**：`viduq3` 原生支持对白、旁白、环境音效与音乐四轨直出，台词采用 `对白：「内容」` 格式。

## 6. 已知陷阱与防呆边界

- 切勿依赖 Q1 时期的 `style=anime` 或 `movement_amplitude` 参数控制 Q3 画面，必须依赖编译器自动生成的 prose 描述。
- 严格遵守 D4 隔离，`1080p`、`9:16`、`16s` 等规格参数仅存在于 `params`。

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

缺省机器版本为 `Q3`，适配器默认请求标识为 `viduq3-pro`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

本地正文长度上限为 20,000，Q2 系列为 5,000。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
