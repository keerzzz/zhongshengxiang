# 模型档案：Midjourney（v7）

> 目的：记录 Midjourney v7 图片模型适配器的视觉短语结构、`--no` 负向处理，以及众生相全仓**唯一允许尾部受控 CLI 参数投影**的特例边界说明。 ｜ 最后更新日期：2026-12-24

- **模型键名**：`midjourney`
- **模态**：`image`（静态图像生成 / 首帧概念图）
- **默认版本代号**：`v7`
- **生命周期**：`active`
- **规范与实现参考**：[docs/STANDARD.md](../STANDARD.md) · [packages/compiler/AGENTS.md](../../packages/compiler/AGENTS.md)

## 1. 提示词结构与静态画面降级

- **高密度视觉短语序列**：`[Subject & Wardrobe/Props] , [Pose & Expression] , [Environment & Era/Weather] , [Composition, Shot & Angle] , [Lighting, Color Palette & Texture] , [Art Style & Medium]`
- **静态模态降级规则**：
  - 视频连续运镜（如 `push_in`、`orbit`）自动收敛为静态景别、机位透视或动态模糊构图提示，并在 `warnings` 标注静态模态转换；
  - 视频时长（`duration_sec`）与声音槽位（`SND.*`）在图片模态下不生效，自动剥离并输出降级 `warnings`。

## 2. 语言与长度限制（规则 R10 / R12）

- **首选语言**：`en`（纯英文高密度视觉描述）。
- **长度上限**：`≤ 4,000` 字符。

## 3. 负向处理策略（规则 R5）

- **模式**：`cli_flag_no`。
- 负向排除词（来自防呆规则与元素负向约束）归一化为去重英文短语，同步写入结构化 `result.negative` / `params.no`，并在受控尾部序列化为 `--no <items>`。

## 4. 受控 CLI 参数后缀投影特例（红线 1 架构边界说明）

Midjourney 原生命令交互以尾部 `--flag` 作为唯一原生参数传递语法，因此它是众生相 16 个模型适配器中**唯一允许在渲染末尾投影受控 CLI 参数后缀的特例**：

1. **输入侧严格隔离不变**：调用方传入的画幅、版本、种子及风格化强度仍**必须**置于 `specs`（D4，`layer: "spec"`，`prompt_injection_allowed: false`）。若调用方在 `elementIds` 或 `freeText` 中私自手写 `--ar 9:16`、`1080p` 等规格词，防呆引擎（`validateGuardrails`）照常触发 `D4_SPEC_IN_FREETEXT_FORBIDDEN` 硬拦截（`blocked`）。
2. **仅限受控白名单参数序列化**：仅适配器最后一步渲染器可将已校验的 `params` 投影为尾部标准后缀：
   - `--ar <ratio>`（支持 `1:1` / `16:9` / `9:16` / `4:3` / `3:4` / `21:9` / `3:2` / `2:3`）
   - `--v <version>`（默认 `7` / `v7`）
   - `--stylize <0-1000>`、`--chaos <0-100>`、`--weird <0-3000>`、`--seed <uint>`
   - `--no <negative_terms>`
3. **非 CLI 内部治理元数据绝不泄漏**：`SPC.*` 主键、`character_pack_id`、`watermark_provenance`、`commercial_license_tier` 等 D4 工程与合规字段**严禁**出现在输出文本或 CLI 后缀中。

## 5. 已知陷阱与防呆边界

- 严禁在 `--no` 后堆叠带 `not` / `without` 的双重否定词（仅写需排除的名词本身，如 `--no text, watermark, extra limbs`）。
- 剔除 R11 空洞修饰词，优先采用明确摄影胶片介质、布光角度与焦段词条。

## A1–A6 兼容性注记（2026-12-24）

- **主体与表情模式**：`subjectGroups[].expressionMode` 支持 `inherit` / `override` / `clear` / `neutral`；本适配器按最终有效输入渲染，清除/中性主体不输出默认表情词，扁平元素与分组冲突按主体来源解析。
- **非人主体**：不套用成人年龄、人形骨架或人类皮肤纹理；无适用骨架时预演与控制包明确降级，跨物种动作仅输出 `warnings`。
- **D4 与开放参数**：规格层仅进入 `params` / 路由 / 校验，绝不进入 `prompt` 正文；`params` 为开放记录，嵌套键不视为未知字段。
- **静态图片边界**：视频专属时长与 `SND.*` 音频槽位自动忽略并记录 `warnings`；推镜/运镜等视频运动指令按静态降级或忽略处理，预检不得将其标为进入正文。
- **实测状态**：未经运营商侧真实调用实测的能力保持 `unverified`，不得声称已通过或已减少抽卡；变更须同步本档案、回归样例与 `CHANGELOG.md`。
