# 模型档案：即梦 / Seedance（字节跳动 · 火山方舟）

> 目的：记录即梦 / Seedance（`seedance-2.5` / `seedance-2.5-flash` 及 2.0 / 1.5 pro）的版本代号归一化、中文多角色指代、时间戳多镜头与音频防字幕规则。 ｜ 最后更新日期：2027-01-02

- **模型键名**：`seedance`
- **默认版本代号**：`2.5`（API 参数归一化为 `seedance-2.5` / `seedance-2.5-flash`；兼容 `seedance-2.0`、`seedance-1.5-pro`）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 官方提示词结构与角色引用

- **Seedance 2.5 导演四步结构**：
  1. **素材与角色锚点指代**：使用 `@图片1` / `图1` / `[视频1]` 及中文角色锚点名（如多主体 `subjectGroups` 按「角色A（…）」「角色B（…）」分组绑定服饰、道具与动作，防止多人物特征串色）。
  2. **一句话总览**：主体 + 时代/空间场景 + 核心事件 + 美术风格/题材氛围 + 核心运镜。
  3. **分时段情节演进**：按连续秒级时间段或 `镜头 N` 描述动作、神态、运镜变速与音效对白。
  4. **结尾全局约束**：贯穿机位/光影材质基调 + 字幕/BGM 句内控制句。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`bilingual`（中文原生表达最佳，同时支持英文及 10+ 语种台词）。
- **长度上限**：适配器执行 `≤ 3,500` 字符安全上限守卫（超长按 R12 优先级裁剪次要修饰词）。

## 3. 负向处理策略（规则 R5）

- **模式**：`inline_selective`（无独立 `negative_prompt` 字段）。
- **2.5 句内负向白名单**：仅保留针对「字幕与背景音乐」的明确句内排除（如「不要字幕，无背景音乐，仅保留环境音与动作音效」）；画面人数、构图与瑕疵类负向一律改写为正向唯一性描述。

## 4. 原生参数与钳制范围（规则 R8）

- **`model` 版本归一化**：默认归一化为 `seedance-2.5`（传入 `2.5`、`2.5-flash`、`2.0` 等简写时统一映射为规范 `seedance-*` 标识）。`1.5-pro` 和 `Seedance 1.5 Pro` 与完整标识 `seedance-1.5-pro` 一致，保留 Pro 后缀。
- **时长**。仓库按版本字符串限制整秒范围。2.5 和未知版本为 4–30 秒，2.0 为 4–15 秒，1.0 为 2–12 秒，其他 1.x 为 4–12 秒。适配器和时间轴共用此规则，调整时产生 R8_DURATION_CLAMPED。
- **`ratio`**：`16:9` / `4:3` / `1:1` / `3:4` / `9:16` / `21:9` / `adaptive`（全部通过 `params.ratio` 下发，严禁拼入 `prompt`）。
- **`resolution`**：`480p` / `720p` / `1080p` / `4k`；支持 `seed`。
- **素材容量**：2.5 最高支持 `30` 图 / `10` 视频 / `10` 音频（`flash` 为 `10 / 5 / 5`）。

## 5. 运镜、多镜头与音频规则

- **运镜与转场（R1 / R4）**：通识景别、角度与推拉摇移跟环绕直接采用规范中文术语；小众镜头附带简短视觉运动解释；转场明确切换方式。
- **多镜头（R7）**：2.5 原生响应 `0-3秒… 3-7秒…` 时间段与 `镜头 1 / 镜头 2` 叙事。
- **音频与台词防字幕泄漏（R6）**：采用 `角色台词（语气）："对白内容"` 格式，降低把台词渲染为画面底部硬字幕的概率。

## 6. 已知陷阱与防呆硬规则

- **画幅强锁定防呆（[docs/STANDARD.md](../STANDARD.md) §5）**：在视频编辑（`edit`）或首尾帧（`flf2v`）模式下，画幅必须锁定为 `adaptive`（非 `adaptive` 时由防呆引擎拦截或修正告警）。
- **`camera_fixed` 版本门控**：`camera_fixed` 仅适用于早期 1.x 文生场景，2.x 及含参考图场景通过正文「固定机位」表达。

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

缺省机器版本为 `2.5`，适配器默认请求标识为 `seedance-2.5`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。普通版与 `2.5-flash` 分开选择。带 Flash 的组合展示名需重新确认，不会自动选中 Flash。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

本地正文长度上限为 3,500。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
