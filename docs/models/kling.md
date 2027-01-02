# 模型档案：可灵 Kling（快手）

> 目的：记录可灵（`kling-4.0` / `kling-4.0-flash` 及 v2.x/v3 兼容 API）的结构化模板、语言上限、负向处理、版本时长钳制、显式分段空间锚点与防呆规则。 ｜ 最后更新日期：2026-12-28

- **模型键名**：`kling`
- **默认版本代号**：`4.0`（模型标识归一化为 `kling-4.0` / `kling-4.0-flash`；兼容保留 v2.x / v3 旧版参数）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 官方提示词结构

- **基础公式**：`主体（主体外观与角色锚点） + 主体运动 + 场景（时空环境） + （镜头语言 + 光影色彩 + 材质介质）`
- **Kling 4.0 四段式模板**：
  ```text
  [Asset Roles] → [Overall Settings]（场景质感 / 视觉风格 / 光影色彩 / 镜头基调）
  → [Sequence of Events]（动作与运镜演进）→ [Audio]（台词 / 环境声 / 音乐 / 音效）
  ```
- **严格隔离 D4**：时长、画幅、分辨率与 HDR 等级仅写入 `params`，绝不拼入提示词文本。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`bilingual`（中英原生皆可，适配器默认跟随输入主语言；台词按目标语言置于引号内，支持中、英、日、韩、西、葡、德、法、印地语及川粤京东北台湾方言）。
- **长度上限**：
  - **Kling 4.0 / 4.0 Flash**：非英文安全上限 `≤ 11,000` 字符（纯英文最高 `26,000` 字符，适配器按 `11,000` 字符统一做跨语种预算守卫）。
  - **旧版 v2.x/v3 API**：`prompt` 与 `negative_prompt` 各 `≤ 2,500` 字符。

## 3. 负向处理策略（规则 R5）

- **模式**：`inline_selective`。
- **Kling 4.0**：优先使用正向描述；因模型默认倾向自动叠加字幕与背景音乐，未选配乐或字幕时在 `[Audio]` 末尾注入定向排除句（中文「无字幕、无背景音乐」，英文 `"no subtitles, no background music"`），不堆砌长串画质负面词。
- **旧版 API**：兼容独立 `negative_prompt` 参数。

## 4. 原生参数与钳制范围（规则 R8）

- **`model` 归一化**：默认输出 `kling-4.0`；指定 Flash 子版本时归一化为 `kling-4.0-flash`。
- **`duration` 时长钳制**：
  - `kling-4.0`：**`3–30` 秒**
  - `kling-4.0-flash`：**`3–20` 秒**（传入 `> 20s` 时自动钳制至 `20` 秒并输出 `R8_DURATION_CLAMPED` 告警）
  - 编译器和时间轴仅在原始显式版本含 Flash 时使用 20 秒上限。档案默认标签中的 Flash 字样不触发此规则，Web 仍只提供 4.0 与 3.0。4.x 保留 settings.duration，旧版保留顶层 duration。
- **`aspect_ratio`**：`21:9` / `16:9` / `9:16` / `1:1` / `4:3` / `3:4` / `adaptive`
- **`resolution`**：`720p` / `1080p` / `4k`；`dynamic_range`：`sdr` / `hdr`
- **多素材槽约束**：最多 `15` 个参考素材（`≤ 10` 图、`≤ 5` 视频合计 `≤ 30s`、`≤ 3` voice、`≤ 7` element）。
- **旧版 `camera_control`**：`simple` 六轴仅允许单轴非零，遇到多轴复合运镜自动降级为自然语言 prose。

## 5. 运镜、多镜头与音频规则

- **运镜（R1 / R2）**：4.0 采用自然语言具体描述「方向 + 距离 + 速度」（如缓慢推进、低机位跟随），覆盖 `shot`、`angle`、`cameraMove`、`speed`、`edit` 全槽位。
- **多镜头（R7）与显式分段空间锚点**：支持多镜头连续叙事与时间轴切镜描述。未显式传入 `segments` 时，3D 空间站位与朝向指令随各主体子句写入 `[Sequence of Events]`；显式传入 `segments` 且命中 `spatialDirectives` 时，在 `[Overall Settings]` 中注入一次「主体空间站位 / Subject blocking」锚点，`[Sequence of Events]` 原样保留用户手写分段不覆盖。
- **音频（R6）**：4.0 原生立体声音画同步；自定义音色 ID 与系统预设音色不可同时传入（[docs/STANDARD.md](../STANDARD.md) §5 防呆规则）。
- **参考素材（R9）**：4.0 使用 `@Image1` / `@Video1` / `@Element1`；编辑视频须使用显式编辑动词（`Edit @Video1`）并声明保留项与修改项。

## 6. 已知陷阱与防呆边界

- 禁用 R11 空洞抽象词（如“电影感”“高级感”），必须落到具体光影、焦段与介质词汇。
- 参考分镜九宫格图时须声明输出完整单画幅成片，避免网格边框泄漏至生成画面。
- **2026-12-22 编译器兼容性注记**：`@zsx/compiler` 提取共享主体身份绑定函数 `resolveSubjectGroupActorBindings` 供 3D 预演与空间编译复用，原 `resolveSpatialDirectiveBindings` 改为委托实现；Kling 适配器模板、参数、空间锚点及诊断输出保持完全兼容，未变更模型能力假设。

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

缺省机器版本为 `4.0`，适配器默认请求标识为 `kling-4.0`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。普通版的 27 秒请求保留原值。明确选择 `4.0-flash` 生成 `kling-4.0-flash`，同一请求钳制为 20 秒并报告 R8。旧组合名需要重选。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

本地按版本和语言分配长度。忽略独立负向参数时中文上限为 11,000，英文为 26,000，其余版本为 2,500。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
