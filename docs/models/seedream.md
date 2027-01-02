# 模型档案：即梦图片 Seedream（字节跳动）

> 目的：记录即梦图片 Seedream 4.0 适配器的中英双语构图结构、独立 `negative_prompt` 参数映射与分镜首帧一致性规范。 ｜ 最后更新日期：2026-12-25

- **模型键名**：`seedream`
- **模态**：`image`（静态图像 / 短剧角色设定图与分镜首帧）
- **默认版本代号**：`4.0`
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 提示词结构

- **自然语言分层构图公式**：`画面风格与介质基调 → 主体角色造型（支持多主体分组锚定） → 姿态神情与道具细节 → 场景时代与天象环境 → 景别机位与构图 → 光影层次与色彩质感`
- 对中文美学词汇（古风服化道、国漫赛璐珞、胶片颗粒、中式建筑空间）具备原生高精度理解，适合作为 Seedance 2.5 视频分镜的首帧资产生成器。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`bilingual`（中文原生优先，同时完整支持英文提示词）。
- **长度上限**：`≤ 4,000` 字符。

## 3. 负向处理策略（规则 R5）

- **模式**：`dedicated_field`（拥有独立 `negative_prompt` 参数）。
- 负向排除项输出至 `result.negative` 与 `params.negative_prompt`（如「水印，文字，字幕，低清晰度，手部畸形，多余肢体」），不在正向 `prompt` 中混入否定长句。

## 4. 原生参数与钳制范围（规则 R8，结构化 `params` 输出）

- **`model`**：默认 `seedream-4.0`。
- **`aspect_ratio`**：支持 `1:1` / `16:9` / `9:16` / `4:3` / `3:4` / `21:9` / `3:2` / `2:3`（不支持 `adaptive`，传入非标画幅自动钳制并输出 `warnings`）。
- **`resolution`**：`1080p` / `2k` / `4k`。
- **`seed`** 与参考图绑定：通过 `params` 结构化下发；严格遵守红线 1，画幅与分辨率绝不拼入 `prompt` 正文。

## 5. 静态模态降级与防呆边界

- 传入视频专属时长（`duration_sec`）或音频元素（`SND.*`）时自动忽略并记录 `warnings`。
- 多角色同框场景建议配合 `subjectGroups` 显式隔离各角色服饰与位置，避免属性交叉污染。

## A1–A6 兼容性注记（2026-12-24）

- **主体与表情模式**：`subjectGroups[].expressionMode` 支持 `inherit` / `override` / `clear` / `neutral`；本适配器按最终有效输入渲染，清除/中性主体不输出默认表情词，扁平元素与分组冲突按主体来源解析。
- **非人主体**：不套用成人年龄、人形骨架或人类皮肤纹理；无适用骨架时预演与控制包明确降级，跨物种动作仅输出 `warnings`。
- **D4 与开放参数**：规格层仅进入 `params` / 路由 / 校验，绝不进入 `prompt` 正文；`params` 为开放记录，嵌套键不视为未知字段。
- **静态图片边界**：视频专属时长与 `SND.*` 音频槽位自动忽略并记录 `warnings`；推镜/运镜等视频运动指令按静态降级或忽略处理，预检不得将其标为进入正文。
- **实测状态**：未经运营商侧真实调用实测的能力保持 `unverified`，不得声称已通过或已减少抽卡；变更须同步本档案、回归样例与 `CHANGELOG.md`。


## Phase C（C2–C3）资产版本与时间基准兼容性注记（2026-12-25）

- **资产版本继承（C2/T17）**：`buildShotCompileInput` 合并镜头显式绑定的 `Shot.assetVersions` 所指向的不可变资产版本元素（仅合并词条 ID，经既有 `expandRecipes → route → validate → render` 管线编译）；`Shot.finalized` 镜头按已绑定的历史版本编译，不受后续共享资产新版本静默覆盖。
- **意图与规格解耦（C3/T18）**：`Shot.videoIntent` 中 `borrowMotion`/`borrowCamera`/`changeStyle` 对应的语义说明（`motionNote`/`cameraNote`/`targetStyleNote`）作为自由文本参与编译；`keepOriginalClip`、源入出点（`inSec`/`outSec`）、时间线位置、速度、插值、音量、转场、调色、帧率、画幅与时间基准（`timeline.timebase`，默认 24 fps，`ticksPerSecond` 缺省取 `fps * 1000`，保留显式正整数，按原始秒数分别换算帧和 tick）仅进入结构化 `params`（`keep_original_clip`/`borrow_motion`/`borrow_camera`/`change_style`/`timeline_*_frame`/`source_*_sec`/`speed`/`interpolation`/`volume`/`transition_*`/`color_grade`/`*_track_index`/`timebase`），**严禁写入 `prompt` 或 `negative` 正文**。当项目未启用 C3 时间基准/多轨道元数据时，保持既有 `params` 形态不变。
- **Golden 回归**：16 个模型适配器模板与既有 Golden 快照未改动；C3 时间基准与 D4 隔离单测见 `packages/compiler/src/c3-media-timing.test.ts` 与 `apps/web/src/c-phase-c-acceptance.test.ts`。

## 生产交付核对

缺省机器版本为 `4.0`，适配器默认请求标识为 `seedream-4.0`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

本地正文长度上限为 4,000。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
