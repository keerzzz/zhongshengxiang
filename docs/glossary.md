# 众生相术语表（Glossary）

> 目的：统一规范众生相项目内所有文档、Schema 字段、编译器规则与 UI 中使用的核心中英文术语定义。 ｜ 最后更新日期：2026-11-29

| 术语 | 英文 / 标识 | 定义 |
|---|---|---|
| **四维正交体系** | `D1` / `D2` / `D3` / `D4` + `SND` | 将 AI 视频创作拆分为 D1 主体与动作、D2 世界与时空、D3 美学与视听（6 个独立字段）、声音独立槽位（`SND`）以及只作筛选不入词的 D4 生产与规格。 |
| **元素层（L1）** | `Element`（`layer: "element"`） | 描述画面可见与可听内容的最小标准词条，`prompt_injection_allowed = true`，由编译器按目标模型语序拼接进正文。 |
| **规格层（L2 / D4）** | `Spec`（`layer: "spec"`） | 描述输入方式、模型兼容、画幅、时长帧率、分辨率、工程复用、音轨、版权合规的结构化元数据，`prompt_injection_allowed = false`，**严禁进入提示词正文**。 |
| **配方层（L3）** | `Recipe`（`layer: "recipe"`） | 面向创作玩法与专题的组合宏（如“万物捏捏乐”），不直接拼接词条，而是展开为元素绑定并触发 `FORCE_LOCK` / `FORBID` 规则。 |
| **归一化层（L4）** | `Normalization Layer` | 编译器将标准规范提示词与 D4 规格转换为指定模型最佳提示词正文、独立负向、API 参数及告警的过程。 |
| **规范提示词** | `CanonicalPrompt` | 与具体模型无关的中间结构化表示，按标准槽位组织元素 ID、文本补充、参考素材、音频与多镜头切分。 |
| **语义点分 ID** | Semantic Dotted ID | 元素与配方的唯一不可变主键（如 `D3.MOVE.DOLLY.push_in`、`SPC.INPUT.i2v`、`RCP.squish_it`），发布后永不改名。 |
| **别名编码** | `alias_ids` | 用于兼容外部中台编码（如 `ELM_3_5_014`）及 Phase 2 历史前缀（如 `PER.*` / `WLD.*` / `AV.*`）的映射数组。 |
| **核心基线 / 扩展词库** | `core` / `extended`（`tier`） | `core` 指源自外部调研的约 654 条高规则密度精选基线；`extended` 指自研 3,885 条扩展词库（含全年龄人物与 10 模型逐条重写）。 |
| **支持等级** | `support`（`native` / `prompt` / `prompt-weak` / `unsupported`） | 衡量某元素在特定模型上的实现能力：`native` 原生 API 参数、`prompt` 文本稳定可达、`prompt-weak` 可写但不稳、`unsupported` 模型不支持。 |
| **强制锁定** | `FORCE_LOCK` | 配方或防呆规则对某些槽位/D4 规格施加的不可修改约束（UI 上展示锁图标，如锁定 `i2v` 与特写）。 |
| **禁止规则** | `FORBID` | 配方或语义互斥规则禁用的元素、模型或组合（UI 上置灰并提示原因，编译器内拦截）。 |
| **推荐锁定** | `RECOMMEND_LOCK` | 强建议但不强制阻断的默认配置（如子弹时间配推镜），以 `warnings` 提示用户。 |
| **生命周期与退役回退** | `lifecycle` / `LIFECYCLE_FALLBACK` | 词条或模型的生命周期状态（`active` / `deprecated` / `retired`）；模型退役时编译器按回退映射自动改路由并给出告警。 |
| **防呆规则引擎** | Guardrails | 编译器内独立校验阶段，覆盖参数互斥、语义冲突、I2V 首帧边界、负向/合规净化、口型保护与时间冻结规则。 |
| **镜头几何编译** | Camera Geometry Compilation | `@zsx/camera` 将 3D 场景中的相机路径关键帧解析为运镜类型、速度、景别、机位并映射为 `D3` 元素 ID 的过程。 |
| **3D 替身与角色包** | VRM Avatar / `CharacterPack` | 基于 `@pixiv/three-vrm` 的全年龄多体型参数化 3D 人体模型，与外貌词条、参考图共同组成可跨镜头复用的角色包。 |
| **镜头卡** | `Shot` | 画布与时间轴的基本编排单元，关联元素槽位、D4 规格、目标模型、时长、关键帧与可选相机路径。 |
