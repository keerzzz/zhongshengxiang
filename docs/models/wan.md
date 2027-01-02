# 模型档案：通义万相 Wan（阿里云）

> 目的：记录通义万相（`wan-3.0` / `wan-2.7` 及 2.6/2.5/2.2/2.1）的中文官方可控词典、独立负向参数与首尾帧互斥防呆规则。 ｜ 最后更新日期：2027-01-01

- **模型键名**：`wan`
- **默认版本代号**：`3.0`（API 模型标识归一化为 `wan-3.0`；兼容 `wan-2.7`、`wan-2.6`、`wan-2.5`、`wan-2.1`）
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 官方提示词结构

- **文生视频进阶公式**：`主体（角色与造型） + 场景（时代/环境/天象） + 运动（表演动作与运镜） + 美学控制（光源/光线/景别/构图/焦段/色调） + 风格化 + 声音描述`
- **图生视频（I2V）**：聚焦运动演进与镜头运动，不重复与首帧冲突的静态设定。
- **参考生视频（`wan-3.0` / `wan-2.7`）**：`参考素材指代（图1 / 视频1） + 动作 + 场景 + 台词与音效`。
- **音效分组** 本地编译器把拟音和环境音放在同一组，组首只写一次 `音效：`。带前缀和不带前缀的脚步声词条得到相同的正文，`环境音：` 等不同标签保留。字幕排除仍写入独立负向字段。

## 2. 语言与长度限制（规则 R10 / R12）

- **本地编译语言** 适配器选用中文词条和中文声音标签，提示消息跟随界面语言。
- **长度上限**：
  - `wan-3.0` / `wan-2.7`：`prompt ≤ 5,000` 字符
  - `2.5 / 2.6`：`≤ 1,500` 字符；`2.1 / 2.2`：`≤ 800` 字符
  - `negative_prompt`：`≤ 500` 字符

## 3. 负向处理策略（规则 R5）

- **模式**：`dedicated_field`（拥有独立 `negative_prompt` 字段，映射至 `result.negative` 与 `params.negative_prompt`）。
- 典型负向基线：「低分辨率，画面残缺，多余手指，比例失调，字幕，水印，模糊」；无对白或无配乐时同步在句内补充「无台词 / 无背景音乐」。

## 4. 原生参数与钳制范围（规则 R8）

- **`model` 归一化**：默认输出 `wan-3.0`。
- **`size` / `resolution`**：按画幅与清晰度档位（`480p` / `720p` / `1080p`）映射标准像素尺寸（如 `1280*720`、`720*1280`），不在提示词正文拼接分辨率数字。
- **`prompt_extend`**：精细分镜控制时默认设为 `false`，防止服务端改写覆盖既定机位构图。
- **`duration`、`seed`、`audio_url`**：经 `params` 下发；2.7/3.0 已移除旧版 `shot_type` 参数，单镜头约束转为正文表达。

## 5. 官方中文词典、多镜头与参考语法

- **可控美学词典直连**：
  - 光影：日光、火光、阴天光、柔光、硬光、侧光、高对比度、边缘光、顶光、背光、实用光
  - 景别与构图：特写、近景、中近景、中景、全景、广角、中心构图、对称构图、左右侧重构图
  - 机位与运镜：平拍、俯拍、仰拍、过肩、航拍、镜头推进、镜头拉远、镜头左移、环绕运镜、固定镜头、移轴摄影、延时拍摄
  - 风格：毛毡风格、3D卡通、像素风格、黏土风格、赛博朋克、勾线插画、废土风格
- **多镜头（R7）**：支持 `第1个镜头[0-3秒]…` 与「硬切转场 / 叠化转场」。
- **参考指代（R9）**：中文用 `图1` / `视频1`，英文用 `Image 1` / `Video 1`。

## 6. 已知陷阱与防呆硬规则

- **首尾帧与参考素材互斥拦截（[docs/STANDARD.md](../STANDARD.md) §5）**：`wan-3.0` 在首尾帧（`flf2v`）模式下**严禁同时传入 `reference_images` 或 `video_list`**，命中时编译器直接返回 `blocked` 阻断。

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

## D1/T19 万相纯文本演练（2026-12-25）

显式选择 `wan2.7-t2v-2026-06-12` 和 `t2v`，保留默认 `3.0` 的既有输出。演练限定一个镜头、一条视频、无上传素材。

| 核对项 | 结论与范围 |
| --- | --- |
| 接口和地域 | [文生视频 API](https://help.aliyun.com/zh/model-studio/text-to-video-api-reference) 列出该快照。候选使用中国内地北京地域异步 POST，路径为 `/api/v1/services/aigc/video-generation/video-synthesis`，异步请求头 `X-DashScope-Async: enable`。其他地域不自动切换。 |
| 输入 | 仅用 `input.prompt` 和可选 `input.negative_prompt`。无输入媒体、音频 URL 或控制图。保留原片、带参考素材和非文生视频的请求不适用。 |
| 参数与时基 | `parameters` 使用 `resolution`、`ratio`、整数 `duration`（2 至 15 秒）、`prompt_extend=false` 及可选 `seed`。时长必须匹配片段。C3 的帧、时间刻度、入出点与轨道信息只用于本地条件绑定，禁止写入正文或未经核实的运营商请求字段。 |
| 估价 | [百炼模型价格](https://help.aliyun.com/zh/model-studio/model-pricing) 列出 720P 每秒 0.60 元，1080P 每秒 1.00 元。演练以整数分乘片长，与用户输入的上限比较。 |
| 取消与取回 | [异步任务管理](https://help.aliyun.com/zh/model-studio/manage-asynchronous-tasks) 规定仅 `PENDING` 可申请取消，需查询至最终状态。任务和结果链接均有 24 小时有效期。演练在结果首次可取时启动本地 24 小时计时，重复回调不续期。真实请求回执丢失后按客户端幂等键反查的能力待验证。 |
| 账号与实测 | 账号与地域、模型授权、额度、折扣、限流、音画质量和真实费用待验证。未发起真实创建、查询、取消或下载。 |

编译器和演练预检会拦截正文中的显式规格赋值，例如 `seed=93842`、`duration_sec=5` 和 `size=1280*720`。请在规格面板配置这些参数。

[时间轴](../../packages/timeline/src/duration.ts)在上述纯文本快照下允许 2–15 秒整秒，默认版本仍显示 5 秒和 10 秒两档。手动改时长会同步目标镜头、规格和对应片段，保留源入出点与音轨。离线演练按新时长更新估价，原确认失效。保存重开和导出由生产构建回归覆盖。

回归见 [适配器样例](../../packages/compiler/src/d1-text-routes.test.ts)、[离线生命周期](../../apps/web/src/d1-offline.test.ts) 和 [生产导出与重载](../../apps/web/e2e-prod/d1-offline-prod.spec.ts)。

## 生产交付核对

缺省机器版本为 `3.0`，适配器默认请求标识为 `wan-3.0`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

本地正文长度上限为 5,000，2.2 版为 800，2.6 版为 1,500。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
