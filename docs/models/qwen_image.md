# 模型档案：千问图像 Qwen-Image（阿里云 `qwen-image-plus`）

> 目的：记录千问图像（`qwen-image-plus` / `max`）适配器的中文原生语义表达、独立 `negative_prompt` 映射与结构化参数约束。 ｜ 最后更新日期：2026-12-25

- **模型键名**：`qwen_image`
- **模态**：`image`（静态图像生成、中式美学场景与牌匾海报文字精准排版）
- **默认版本代号**：`max`（对应接口模型 `qwen-image-plus`）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 提示词结构

- **中文层次化构图公式**：`主体与角色分组特征 → 姿态神情与互动动作 → 空间环境、朝代背景与天象氛围 → 景别机位与构图关系 → 光影冷暖、材质肌理与艺术画风介质`
- 对中式传统建筑、时代服饰形制及画面内合法招牌/书卷文字排版理解准确。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`bilingual`（中文原生优先，同时支持英文提示词）。
- **长度上限**：`≤ 4,000` 字符。

## 3. 负向处理策略（规则 R5）

- **模式**：`dedicated_field`（支持独立 `negative_prompt` 参数）。
- 负向排除词统一写入 `result.negative` 与 `params.negative_prompt`（如「低质量，模糊，水印，多余文字，肢体残缺，画面畸变」），保持正向 `prompt` 语义纯净。

## 4. 原生参数与钳制范围（规则 R8）

- **`model`**：`qwen-image-plus`。
- **`aspect_ratio` / `size`**：支持 `1:1` / `16:9` / `9:16` / `4:3` / `3:4` 标准画幅与 `1080p` / `2k` 清晰度档位映射（超宽 `21:9` 自动钳制至 `16:9` 并输出 `warnings`）。
- **`seed`** 与参考图参数：通过结构化 `params` 输出，严格执行 D4 规格层零正文注入。

## 5. 已知陷阱与防呆边界

- 传入视频专属运镜、时长或 `SND.*` 声音元素时，自动执行静态图像模态降级与剥离，并在 `warnings` 中透明反馈。

## A1–A6 兼容性注记（2026-12-24）

- **主体与表情模式**：`subjectGroups[].expressionMode` 支持 `inherit` / `override` / `clear` / `neutral`；本适配器按最终有效输入渲染，清除/中性主体不输出默认表情词，扁平元素与分组冲突按主体来源解析。
- **非人主体**：不套用成人年龄、人形骨架或人类皮肤纹理；无适用骨架时预演与控制包明确降级，跨物种动作仅输出 `warnings`。
- **D4 与开放参数**：规格层仅进入 `params` / 路由 / 校验，绝不进入 `prompt` 正文；`params` 为开放记录，嵌套键不视为未知字段。
- **静态图片边界**：视频专属时长与 `SND.*` 音频槽位自动忽略并记录 `warnings`；推镜/运镜等视频运动指令按静态降级或忽略处理，预检不得将其标为进入正文。
- **实测状态**：未经运营商侧真实调用实测的能力保持 `unverified`，不得声称已通过或已减少抽卡；变更须同步本档案、回归样例与 `CHANGELOG.md`。


## Phase C（C2–C3）资产版本与时间基准兼容性注记（2026-12-25）

- **资产版本继承（C2/T17）**：`buildShotCompileInput` 合并镜头显式绑定的 `Shot.assetVersions` 所指向的不可变资产版本元素（仅合并词条 ID，经既有 `expandRecipes → route → validate → render` 管线编译）；`Shot.finalized` 镜头按已绑定的历史版本编译，不受后续共享资产新版本静默覆盖。
- **意图与规格解耦（C3/T18）**：`Shot.videoIntent` 中 `borrowMotion`/`borrowCamera`/`changeStyle` 对应的语义说明（`motionNote`/`cameraNote`/`targetStyleNote`）作为自由文本参与编译；`keepOriginalClip`、源入出点（`inSec`/`outSec`）、时间线位置、速度、插值、音量、转场、调色、帧率、画幅与时间基准（`timeline.timebase`，默认 24fps、固定 `fps*1000` ticks/秒）仅进入结构化 `params`（`keep_original_clip`/`borrow_motion`/`borrow_camera`/`change_style`/`timeline_*_frame`/`source_*_sec`/`speed`/`interpolation`/`volume`/`transition_*`/`color_grade`/`*_track_index`/`timebase`），**严禁写入 prompt 正文**。当项目未启用 C3 时间基准/多轨道元数据时，保持既有 `params` 形态不变。
- **Golden 回归**：16 个模型适配器模板与既有 Golden 快照未改动；C3 时间基准与 D4 隔离单测见 `packages/compiler/src/c3-media-timing.test.ts` 与 `apps/web/src/c-phase-c-acceptance.test.ts`。
