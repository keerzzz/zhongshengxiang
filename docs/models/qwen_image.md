# 模型档案：千问图像 Qwen-Image（阿里云 `qwen-image-max`）

> 目的：记录千问图像（`qwen-image-max` / `max`）适配器的中文原生语义表达、独立 `negative_prompt` 映射与结构化参数约束。 ｜ 最后更新日期：2026-12-25

- **模型键名**：`qwen_image`
- **模态**：`image`（静态图像生成、中式美学场景与牌匾海报文字精准排版）
- **默认版本代号**：`max`（对应接口模型 `qwen-image-max`）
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

- **`model`**：`qwen-image-max`。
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
- **意图与规格解耦（C3/T18）**：`Shot.videoIntent` 中 `borrowMotion`/`borrowCamera`/`changeStyle` 对应的语义说明（`motionNote`/`cameraNote`/`targetStyleNote`）作为自由文本参与编译；`keepOriginalClip`、源入出点（`inSec`/`outSec`）、时间线位置、速度、插值、音量、转场、调色、帧率、画幅与时间基准（`timeline.timebase`，默认 24 fps，`ticksPerSecond` 缺省取 `fps * 1000`，保留显式正整数，按原始秒数分别换算帧和 tick）仅进入结构化 `params`（`keep_original_clip`/`borrow_motion`/`borrow_camera`/`change_style`/`timeline_*_frame`/`source_*_sec`/`speed`/`interpolation`/`volume`/`transition_*`/`color_grade`/`*_track_index`/`timebase`），**严禁写入 `prompt` 或 `negative` 正文**。当项目未启用 C3 时间基准/多轨道元数据时，保持既有 `params` 形态不变。
- **Golden 回归**：16 个模型适配器模板与既有 Golden 快照未改动；C3 时间基准与 D4 隔离单测见 `packages/compiler/src/c3-media-timing.test.ts` 与 `apps/web/src/c-phase-c-acceptance.test.ts`。

## D1/T19 千问图像纯文本演练（2026-12-25）

工作台需显式选择 `qwen-image-2.0-pro-2026-04-22` 和 `t2i`。未选时沿用 `max` 对应的 `qwen-image-max`。旧工程不自动升级。

| 核对项 | 结论与范围 |
| --- | --- |
| 接口和地域 | [千问图像 API](https://help.aliyun.com/zh/model-studio/qwen-image-api) 列出该快照，候选使用中国内地北京地域同步 POST，路径为 `/api/v1/services/aigc/multimodal-generation/generation`。其他地域不自动切换。 |
| 输入 | 单条 `user` 消息仅含一段 `text`。正文使用最终编译或仍有效的润色结果。图像编辑、参考图、控制图及私有链接均不进入该路径。 |
| 参数 | `parameters` 放 `n=1`、`size`（宽*高）、`prompt_extend=false`、可选 `seed` 和 `negative_prompt`。官方总像素范围为 512² 至 2048²。演练沿用适配器的五种画幅，本地另检查宽高比在 1:4 至 4:1 之间，运营商的极限宽高比待验证。官方接口把正文上限写为 1300 Token，超出部分自动截断。离线演练额外限制为 1300 个 JavaScript UTF-16 code unit，作为本地长度代理，不代表 Token 计数或真实接口验收。通用适配器对旧 `qwen-image-max` 保留 4000 字符上限。 |
| 估价 | [百炼模型价格](https://help.aliyun.com/zh/model-studio/model-pricing) 列出每张 0.50 元。演练仅一张，以整数分比较预算。此处不抵扣赠送额度。 |
| 取消与取回 | 选定的同步路径没有核实可取消的排队任务或按幂等键反查接口。响应中的图片链接有效期 24 小时。演练中的任务 ID、按键续查、过期和重试均为桩行为，不能据此重发超时的真实请求。 |
| 账号与实测 | 账号、地域匹配的密钥、模型授权、额度、折扣、限流、真实出图及数据处理条件均待验证。联网和付费均关闭。 |

编译器和演练预检会拦截正文中的显式规格赋值，例如 `seed=93842`、`duration_sec=5` 和 `size=1280*720`。请在规格面板配置这些参数。

回归见 [适配器样例](../../packages/compiler/src/d1-text-routes.test.ts)、[离线生命周期](../../apps/web/src/d1-offline.test.ts) 和 [生产导出与重载](../../apps/web/e2e-prod/d1-offline-prod.spec.ts)。

## 生产交付核对

缺省机器版本为 `max`，适配器默认请求标识为 `qwen-image-max`。模型列表的 `defaultVersion` 可回传，档案展示名只用于展示。退役路由后以最终模型的 `modelVersion` 为准。复制和生产清单同时检查 `blocked`、`productionIssues` 和正文，判定规则见[标准 §5](../STANDARD.md#5-编译防呆规则guardrails)。

通用适配器的本地正文长度上限为 4,000。若选 D1 的 2.0 演练快照，还须单独执行 §11 的 1,300 个 UTF-16 码元检查。按[标准 §8–10](../STANDARD.md#81-采纳与恢复)核对目标片段和选用稿。候选整稿按当前版本重编，裁剪后须重新确认。复制、下载与冻结请求使用同一份最终正文和负向。
