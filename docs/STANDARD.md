# zsx-spec 资产标准 v0.1（草案）

> 目的：定义 zsx-spec 四层架构契约、D1–D4 数据字典、编译管线、防呆规则与词库合并规范。 ｜ 最后更新日期：2027-01-02

> 融合两份调研：众生相自研词库（3,885 条元素 + 112 配方 + 10 模型归一化）与外部《AI 视频资产与提示词中台四层架构》报告（654 条精选基线词条 + 维度四元数据 + 编译防呆规则）。

## 1. 四层架构契约（最高原则：语义与结构彻底解耦）

| 层 | 名称 | 职责 | 能否进入提示词正文 |
|---|---|---|---|
| L1 | 元素层 Element | D1 主体与动作、D2 世界与时空、D3 美学与视听（6 个独立字段）、声音槽位 | **能**，由编译器按模型语序拼接 |
| L2 | 规格层 Spec | D4 生产与技术规格：输入方式、模型适配、画幅、时长帧率、分辨率、工程复用、音轨、版权合规 | **严禁**，只映射为 API 结构化字段 / 检索过滤 / 路由 / 风控 |
| L3 | 配方层 Recipe | C 端玩法与专题合集，反向绑定 L1 槽位 + L2 规格 | **不直接拼接**，作为宏触发器执行 FORCE_LOCK / FORBID |
| L4 | 归一化层 Normalize | 标准词条 + 规格 → 各模型最佳报文；词序重排、语法改写、冲突拦截 | 输出层 |

依据：时长、分辨率、画幅、种子、音频开关等写进正文无效，还会挤占注意力（Sora 2 历史指南、Wan 3.0 文档）。

## 2. 元素 D3 的六个独立字段（数据层不合并）
3.1 美术风格 · 3.2 类型题材 · 3.3 光影 · 3.4 色彩与调色 · 3.5 摄影/镜头/运镜（双轨：提示词 + Camera API）· 3.6 画质与介质质感
- **3.1 管造型与渲染管线，3.6 管信号介质与颗粒**：3.1 不写颗粒词，3.6 不写画风名。
- **D1.动作只管画内主体做什么，3.5 只管摄影机怎么动与怎么采样。**

声音槽位：A.1 BGM · A.2 环境音与拟音 · A.3 人声与对白（引号台词 + Lip-Sync）· A.4 ASMR 与白噪音。

## 3. 统一数据字典（每条资产一行 / 一个 JSON 对象）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | 是 | 语义主键，点分：`D1.ROLE.ANIMAL.PET_CAT.ragdoll`、`D3.MOVE.DOLLY.push_in`、`SPC.INPUT.i2v`、`RCP.squish_it` |
| `alias_ids` | string[] | 否 | 兼容外部编码，如 `ELM_3_5_014`、`SPC_4_1_001`、`RCP_R1_001` |
| `layer` | enum | 是 | `element` / `spec` / `recipe` |
| `dimension` | enum | 是 | `D1` `D2` `D3` `SND` `D4` `RCP` |
| `field` | string | 是 | 所属字段，如 `3.5_camera`、`A.3_voice`、`4.6_reusability` |
| `path` | string[] | 是 | L1–L4 层级名（中文） |
| `name` | {zh, en} | 是 | 展示名 |
| `prompt` | {zh, en} | element 必填 | 模型无关的标准提示词片段 |
| `prompt_injection_allowed` | bool | 是 | element=true；spec、recipe=false |
| `support` | {model: level} | 否 | `native` / `prompt` / `prompt-weak` / `unsupported` |
| `api_param_bindings` | {model: any} | 否 | 如 `{"hailuo":"[推进]","pixverse":{"camera_movement":"push_in"},"vidu":{"movement_amplitude":"small"}}` |
| `overrides` | {model: {prompt, notes}} | 否 | 模型专属写法（见各模型专属表） |
| `conflict_rules` | object | 否 | `FORCE_LOCK` `FORBID` `RECOMMEND_LOCK` `REPLACE_FOR_<model>` `LIFECYCLE_FALLBACK` `FORBID_MODELS` `FORBID_RECIPES` |
| `tier` | enum | 否 | `core`（精选基线，约 650 条）/ `extended`（扩展词库） |
| `lifecycle` | enum | 是 | `active` / `deprecated` / `retired` |
| `safety` | {nsfw, likeness, ip} | 否 | 审核标签 |
| `examples` | string | 否 | 典型示例 |
| `sources` | string[] | 否 | 依据链接 |
| `version` | semver | 是 | 词条版本 |

### 3.1 规格层（D4）资产元数据
资产（模板、样片、角色包）挂载 `specs` 对象，结构沿用外部报告 Master Metadata Schema：`input_mode`、`model_compatibility{primary_routed_model, compatible_models, retired_fallback_map, support_tier, api_feature_bindings}`、`aspect_ratio`、`duration_and_fps`、`resolution_and_quality`、`ai_reusability{loop_mode, keying_friendliness, motion_amplitude_level, consistency_asset_type, character_pack_id}`、`audio_track_spec`、`rights_and_compliance{commercial_license_tier, watermark_provenance, compliance_audit_tags, audit_record_hash}`。

## 4. 编译管线（归一化层）

```
选择集(元素ID + 配方ID + 规格)
 → ① 展开配方：应用 FORCE_LOCK / FORBID
 → ② 路由：校验目标模型生命周期并按 LIFECYCLE_FALLBACK 确定最终路由模型与版本
 → ③ 校验：按最终路由模型执行互斥、生命周期、模型能力与合规防呆（见 §5）
 → ④ 渲染：槽位排序、语言、原生参数替换、负向处理
 → 输出 { prompt, negative, params, warnings, blocked[] }
```

## 5. 编译防呆规则（Guardrails）
1. **参数互斥与生命周期**：如万相 3.0 首尾帧模式拦截 reference_images / video_list；Seedance 编辑或首尾帧模式锁 `aspect_ratio=adaptive`；PixVerse 1080p 或非 5 秒禁用 fast 模式；可灵自定义音色与预设音色不可同传；已退役模型按 `LIFECYCLE_FALLBACK` 改路由（Sora 2 → 可灵 3.0 Omni / Veo 3.1）。
2. **语义冲突**：禁止同时选正午硬光与冷蓝月光；禁止推镜与变焦同时出现（除非希区柯克变焦）；禁止慢动作与延时同选；海螺不可混用 Pan 与 Truck。
3. **图生视频首帧边界**：首帧是特写时，禁止注入大远景、全景等超出首帧视野的景别（Runway、海螺）。
4. **负向与合规净化**：Runway / Luma 把否定改写为正向；Veo / 万相写入独立负向字段；按 `rights_and_compliance` 拦截非商用产出进入商用交付。
5. **口型保护**：对白/唱歌镜头禁用大远景、FPV、甩镜、虫视，景别锁定中景到近景。
6. **时间冻结**：选中“时间冻结冲击波”时禁用固定机位，推荐子弹时间或推镜。

### 配方锁定示例
| 配方 | FORCE_LOCK | FORBID |
|---|---|---|
| 万物捏捏乐 | i2v；运动幅度 2 级；固定机位 + 特写；柔光箱 | 环绕、FPV、甩镜、剧烈手持、3 级运动、大远景 |
| 毛绒化 / 手办化 | 覆写 3.1 风格与 3.6 质感 | 写实 UGC、16mm 重颗粒、VHS、CCTV |
| 老照片复活 | i2v；adaptive 画幅；运动 1 级；固定或慢推 | 拉镜、大远景、3 级运动 |
| AI 萌娃播客 | 音频驱动口型；中近景；固定机位；对白 | 静音、甩镜、希区柯克、3 级运动 |
| 微观小人国 | 移轴微距；极致微距风格 | 14mm 超广角、鱼眼、深焦 |

### 草稿与生产交付

- 先按 `Shot.recipeId`、可选的 `recipeIds` 和画布依赖顺序展开，按首见保序去重。互斥的 `FORCE_LOCK` 报告冲突来源，保留首个锁用于编辑。画布与编译使用生效模式。解除或失效的明确帧绑定不能回退到旧图。
- 可选的 `recipeInputs` 只接受已确认的语义文字 `outfit`、`scene`、`world`、`scene_b`、`new_form`。可选的 `recipeMedia.ref_video`、`recipeMedia.audio` 指向项目中类型相符的媒体 ID。媒体经角色映射进入结构化引用。规格、媒体地址及空占位符不得充当语义输入。
- `Shot.modelVersion` 可记录显式版本，快照保留原选择。缺省采用最终路由模型的默认机器值。列表的 `defaultVersion` 可回传。展示名保留作历史证据，若原解释会改变请求则报告 `MODEL_VERSION_RESELECT`，待创作者重选。实际结果分别提供最终模型、有效版本和供应商请求参数。
- 编译硬阻断时正文和参数为空。可编辑的草稿用可选 `productionIssues` 列出生产缺项。正文为空、仅有模板、关键身份或必需输入丢失、模式不支持、明确的许可限制等都不能复制、采纳、入队或生成生产件。每份生产清单逐项检查，任一失败停止该批。普通提示不单独拦截交付。
- 支持等级以词条对最终模型的显式标注为准。缺少标注时，`supportSummary` 兼容保留默认的 `prompt` 处理方式，编译器用一条 `SUPPORT_UNANNOTATED` 提醒核对。资产库筛选将未标注项单列。预检分别显示标注情况和实际输出去向。
- 实际引用按镜头、角色、来源和用途核对，可选记录来源 ID、版本、许可状态和 SHA-256。只对可核验的字节做内容匹配，保留各来源独立的许可记录。受限内容及其派生来源不能换槽复用，商用须有明确许可。重连换图需复核。隐藏图层不参与，参考图层不自动送给模型。处理同意不授予上传或付费权限。

## 6. 两份词库如何合并与兜底策略
- 外部报告 654 条为 **core 精选基线**（每条已带 API 绑定与冲突规则），众生相 3,885 条为 **extended 扩展层**；重复词条以 `core` 的 `conflict_rules` 与 `api_param_bindings` 为准，以 `extended` 的 `overrides` 与中英提示词补全。
- **三层漏斗合并机制**：
  1. `alias_ids` / 精确英文名命中，以及标准化去停用词后中英文完全命中者，执行自动合并并保留原编码至 `alias_ids`；
  2. 模糊相似度介于 `0.80–0.95` 的候选对**不自动覆盖**，输出至人工复核队列并暂标 `needs_review`；
  3. 对未命中 `core` 的约 3,200+ 条 `extended` 词条，采用**按 `field / path` 树状规则继承兜底**（如 `D3.LIGHT.*` 继承光源冲突组、`D3.MOVE.*` 继承运动互斥组、`D3.SPEED.*` 继承时间流速互斥组、`SND.VOICE.*` 继承口型保护），同时自动查表 `camera_mapping` / `style_mapping` / `elem_permodel_long` 补全 `api_param_bindings` 与 `support`。
- **分级拦截原则**：100% 确定报错或违反红线的规则走 `blocked` 硬拦截；未实测或类别推断的潜在冲突默认降级为 `warnings` 软告警，宁告警不误杀。
- 外部报告未覆盖、我们有：全年龄多体型人物、10 模型逐条专属写法、112 配方。我们未覆盖、外部有：D4 完整枚举、防呆规则、生命周期字段。

## 7. 版本与治理
- 标准本身 semver；破坏性变更走 RFC（`docs/rfcs/`）。
- 模型档案每月复核，变更写入 CHANGELOG；退役模型保留为 `retired` 以兼容存量资产。

## 8. 主体、表情与兼容性补充（A1–A6 闭环升级）

- **主体身份与表情模式**：`ShotSubjectGroup` 新增可选 `expressionMode`（`inherit` / `override` / `clear` / `neutral`）。`inherit` 继承角色卡默认表情；`override` 只使用分组显式 `actionIds`；`clear` 移除该主体在本镜的默认表情且不输出替代词；`neutral` 输出明确中性且不叠加默认表情。未设置时按 `inherit` 兼容旧工程。扁平 `elements` 中与已归属主体表情重复的词条按主体来源解析，不做全局字符串删除。
- **非人主体**：动物、植物、幻想生物、机器人、商品与拟人化主体不得默认套用成人年龄、人形骨架或人类皮肤纹理；无适用人形骨架时控制包明确降级（文字/参考图/轮廓），有意拟人化（如 `D1.ROLE.OBJECT.NATURE.sunflower`）保留并说明。跨物种动作推断只输出 `warnings`，不阻断。
- **开放参数与未知字段**：`params` 为开放记录（`z.record(z.string(), z.unknown())`），其中的嵌套键不属于未知字段；`Project` 封闭领域对象的未知字段按稳定 ID 路径保留，未来信封字段（`format` / `formatVersion` / `schemaVersion`）原样保留，重排不串位、已删除字段不复活。
- **词库与媒体来源**：`Project.lexiconRef` 记录工程原始要求词库（来源、版本、摘要、计数、模型档案版本、缺失项）；当前可用词库与实际编译来源单独记录，缺词保留 ID 与编译快照并显式告警。`Project.mediaManifest` 记录媒体槽位、来源、用途、版本、内容指纹（可解码时按字节 SHA-256）、授权状态与重连状态；`blob:`、本机绝对/相对路径、旧占位与签名/过期 URL 不可作为跨端可携带资产；清单不重复内嵌大内容。
- **生成记录与润色采纳**：`Project.generationRecords` 保存不可变生成条件快照、批次、候选、采用/放弃/失败/重试原因与费用（已知/未知/多币种）；`Project.refineAdoptions` 保存润色基线、润色版本、差异、来源与确定性重编译结果。历史记录不因后续角色卡或草稿修改而改写。
- **兼容与只读**：未知字段、旧版（0.0.x）与未来版本工程以只读兼容打开，不自动写入本地库；仅允许显式另存兼容副本或确认迁移后升级。重连/换图必须建立新引用版本并重核授权，不得沿用旧指纹或 `license_status=verified`。
- **模型档案与回归**：凡涉及编译器、适配器或模型行为的改动，须同步更新 `docs/models/<model>.md`、对应回归样例与 `CHANGELOG.md`；10 个视频模型与 6 个图片模型的 Golden/适配回归与 16 模型 D4 隔离测试为合并门槛。

### 8.1 采纳与恢复

- 创作基线按有序主体及动作、对白、自由文本、配方及展开结果、可见图层和锁定内容、词条与覆盖词、实际绑定的资产和引用、空间、语言、最终模型版本与规格核对。UI 展开状态和无关镜头名称不参与选择。
- 编译台的未入轨草稿以本次请求和当前创作条件为准。送到分镜后重新建立目标身份。分镜用可选的 `refineSelection` 和 `refineClipSelection` 表示当前采用的版本。多段共用须先列出受影响的片段并由创作者选择，再逐段核对。条件变化使旧选择失效。查看底稿只影响预览，恢复底稿写入 `null`。历史末项不能自动成为当前稿，旧档依据不足时须重新确认。
- 复制、交付和新一次优化默认取同一份有效正文。显式选择自动底稿或历史稿时，本次改写以选定原文为准。选择身份与创作条件分开核对。同文不同采纳 ID、恢复底稿或改选片段都会使旧请求与确认失效。
- 历史的 `baselinePrompt` 始终记录自动底稿，`diff` 表示该底稿到交付正文的差异。仅当原底稿可准确定位全部已接受项、实际应用集合一致且重放结果与最终正文逐字相等时，才保存可逐项撤回的差异。撤回后重新核对剩余集合。无法重放时按整稿复核，保留旧记录和冻结请求。派生历史稿需重新确认并追加记录。
- 流式文本须按通道协议完整结束。截断、格式错误、空稿、超时、取消和过期响应保留原稿，不自动重发。完整候选作为替换正文重编，复核角色、动作归属、对白、锁定语义和实际负向。无法可靠定位的文字改动交给创作者核对。规范化或裁剪后的实际交付文本须再次展示并确认。

### 8.2 工程归档与写入

- 不需要扩展的旧工程可保持原格式。使用新选择、稳定片段标识、多配方、交付快照或重复内嵌媒体等语义时，备份采用 `format=zsx-project`、`formatVersion=3` 和 `archiveExtension.kind=zsx-project-archive-v3`。领域对象的新字段均为可选。旧端明确拒绝超出其能力的版本，保留原文件用于回退。兼容副本按稳定身份保留未知字段，不靠数组位置重新配对。
- 已知归档格式中的较新工程版本可在顶栏只读预览，仍须完整校验媒体绑定、容量和工程结构。兼容副本从校验并展开后的内容重建引用。无法识别的格式不可预览，原文件保留。
- 同一可解码的内嵌媒体地址只存一份原件。扩展表记录原件位置、引用位置、媒体类型、字节数与 SHA-256。重开时先核对路径和字节，再恢复各处内容。槽位、来源、版本与用途许可各自保留。原件缺失或校验不符须重连，不能拿地址当作内容摘要。
- 文件上限为 25 MiB（26,214,400 字节），按最终 UTF-8 备份计入时间线、媒体表、历史和未知字段。展开的工程内容另限 100 MiB，读写都排除归档信封和引用表。上限值可以保存。导入、采纳、固化、回填、补包和另存均需先检查容量。IndexedDB 在同一读写事务中核对修订并写入，事务完成后才报告成功。失败、超限和冲突保留上次有效版本。
- 浏览器无法写入 IndexedDB 时，localStorage 的同一工程集合共用一个存储键。仅允许持有该集合独占 Web Lock 的页面写入或删除，页面退出时释放。在锁内按工程修订核对并仅替换目标条目。无锁或其他页面持锁时保留原文件，未保存的编辑只留在内存。可导出备份或重试。

## 9. Phase B（B1–B3）媒体入库、区域反推与工作流导入

- **媒体资产槽位与入库（B1）**：`MediaAssetSlotSchema` 定义 `subject`/`action`/`environment`/`scene`/`prop`/`wardrobe`/`style`/`voice`/`reference`；`MediaIntakeOriginSchema` 定义 `file`/`paste`/`url`/`webpage`/`imported`/`generated`/`unknown`。`ReferenceAssetSchema` 新增可选 `slot`/`origin`/`detected_format`/`detected_width`/`detected_height`/`has_metadata`，`Project.mediaAssets` 保存工程级素材库；`mediaManifest` 条目新增可选 `relativeRef`/`assetSlot`/`origin`/`detectedFormat`/`width`/`height`/`hasMetadata`。入库前在本地检测 PNG/JPEG/GIF/WebP 格式、尺寸与已有元数据（不解码像素内容、不联网抓取）；同内容+槽位按 SHA-256 去重。外部直链、网页候选与签名 URL 必须显式授权且不自动抓取；过期、无权限、离线、格式不符、损坏与未授权均返回可诊断问题并保留手动本地选择回退。便携媒体包（`zsx-portable-media-pack`，schemaVersion `1.0.0`）内嵌 data URL 并按指纹校验后应用，超限条目跳过。
- **工作台文字审阅**使用明确选择的同镜本地参考，只发送预览中的必要文字。手动录入、显式本地示例、服务整理文字分别标记来源。勾选观察、推断或目标后才可另行请求改写。已确认内容、关联、接收方或创作条件改变后重新核对。服务明确失败时拒绝候选。结构完整且无失败信号的旧响应若缺完成元数据，标为未报告并交由人工复核。
- **区域反推与结构化差异（B2）**：`RefineAdoptionSchema` 新增可选 `structuredChanges`（字段、前后值、`add`/`remove`/`replace`、`pending`/`accepted`/`rejected`/`locked`、证据/推断/目标/区域关联）与 `regionAnalysis`（图像/视频、是否含元数据、归一化区域框、证据/推断/目标三列、时间码、来源）。原始记录证据、模型推断与用户目标分列；仅 `accepted` 条目按顺序应用到基线；`locked` 与 `rejected` 保持基线不变，`undo` 重置为 `pending`。模型输出仅为候选，采纳必须经 `@zsx/compiler` 确定性重编译与 D4 隔离校验；桌面端受控请求由 Rust 侧读取系统钥匙串并在内部使用，API Key 永不返回 WebView。
- **语义图层与工作流导入（B3）**：`Shot.semanticLayers` 新增可选图层（`id`/`name`/`group`/`order`/`hidden`/`locked`/`layerKind`/`prompt` zh/en/`notes`/参考资产绑定），编译时按 `order` 稳定顺序进入自由文本，`hidden` 图层排除、`locked` 图层保留；`referenceUri` 缺少 `referenceAssetId` 产生 `SEMANTIC_LAYER_REFERENCE_UNBOUND` 告警。`Project.workflowImports` 记录导入工作流诊断：`format`/`formatVersion`/`toolName`/`toolVersion`、节点类型与固定节点版本、缺失节点、兼容性（`compatible`/`partial`/`incompatible`）、告警与丢失说明、`artifactKind`（纯文本/API 请求/原生工程/媒体/控制包/画布/可执行请求/ComfyUI 工作流）、`rawSha256`、`executionPolicy`（默认 `parse_only`，仅显式批准后为 `approved_contract_replay`）与结果回填关联（`generationRecordId`/`candidateId`/`resultBackfilledAt`）。导入只解析诊断，不自动执行；回填结果写入生成记录并记录丢失说明。
- **图片局部返修（D2/T20 离线路径）**：`Shot.localImageRetakes` 保存不可变的局部合成记录，含原底图、实际合成底图（可能是上一返修输出）、替换图、alpha 蒙版和输出的 `Project.mediaAssets` ID、父返修记录、位置、透明度、混合模式、处理授权确认及固定的蒙版通道/颜色通道语义；`Shot.activeLocalImageRetakes` 保存每个底图当前采用的返修记录，撤回到原图时删除对应绑定。图片 URI、字节 SHA-256、入库来源和许可状态均由 B1 `Project.mediaAssets` 保存，不放入 `AssetVersion`。相同字节且相同槽位按 B1 规则复用已有媒体记录，返修 lineage 可引用该记录；`origin` 仍表示媒体入库来源。处理授权确认不表示获得素材许可，`restricted` 许可状态不能由该确认覆盖。返修只在本地执行，不能表示模型生成。定版镜头禁止新增或切换返修绑定，旁镜数据保持不变。
  - 返修历史引用的五种媒体均不能删除或覆盖。重连和便携包只能按接收工程的内容指纹补回原文件。受限输入的派生结果不能跨镜头、跨槽位或经重复导入继续使用，仍可撤回到独立获准的原图。
  - 当前支持本地 8 位 PNG。WebGL 2 无法读取原始像素时停止合成。保存或切换版本前按实际备份格式计入时间线、媒体清单和保留字段，超出 25 MiB 时保留原工程。

- **补包与重连** 补包使用接收工程的项目标识、实际槽位和已有内容指纹。包内摘要只证明传入内容与清单相符。缺少接收端依据、同槽多份冲突内容或目标被移动时，保留现有内容并指出重连位置。改变内容须保留版本来源并重新核验许可。补包与重连不得改写已固化请求、人工交付历史、待核对回执或受保护的返修历史。
- **工作流原件与诊断** 原件采用 UTF-8 原文摘要，重选时核对来源及节点图并列明版本、连接和输入。只有明确审阅原件后才能导出原字节副本。诊断文件只读，记录里的批准、回填和执行状态仅供查阅。缺节点、空图和重复记录编号不允许批准重放。
- **工作流回填** 创作者先指定导入工作流、原生成记录和目标片段，再按回执添加候选。保留请求快照、差异、未知费用和撤销历史。缺少唯一归属时保持未关联，当前自由文本不能替代原请求。导入不会触发执行。

## 10. Phase C（C1–C3）任务队列、短剧版本继承与多轨道时间基准

- **统一任务状态机（C1/T16）**：`TaskStatusSchema` 定义 11 个生命周期状态：`submit_unknown`、`queued`、`accepted`、`running`、`cancel_pending`、`canceled`、`result_ready`、`download_failed`、`archived`、`failed`、`expired`；合法转换由 `TASK_TRANSITIONS` 与 `applyTaskTransition` 裁决（`canceled`/`archived`/`failed`/`expired` 为终态）。每次派发绑定不可变 `TaskDispatchBinding`（`idempotencyKey`、`requestFingerprint`、`prompt`、`params`、`budgetLimit`、`authorizationScope`）；`validateDispatchBinding` 默认拒绝付费/联网派发与空正文。`submit_unknown` 状态下禁止盲目重发，必须先按幂等键或已保存的 `remoteTaskId` 续查；单任务的 `billing.acceptedSubmissions` 只记录该任务是否被接受（0 或 1），绝不写入服务端全局递增序号，服务端级 `acceptedSubmissions` 按独立已接受远端任务数计算，重启恢复不会累加膨胀。取消转换由 `taskCanRequestCancel` / `TASK_TRANSITIONS` 约束，`result_ready` 与终态（`archived`/`failed`/`expired`/`canceled`）拒绝取消。重启续查（`resumeTasksAfterRestart`）按远端记录对账，不重复扣费。队列并发上限固定 `MAX_CONCURRENCY = 2`。日志与导出持久化前通过 `sanitizeTaskRecordForLog` 剥离签名 URL。
- **本地预演合成与降级**：桌面端 Rust `task_queue.rs` 提供 `desktop_task_queue_submit/cancel/query/resume` 与 `desktop_ffmpeg_preview_compose`/`desktop_ffmpeg_probe` 命令。FFmpeg/ffprobe 以参数数组直接调用（不经 shell），并强制执行路径与沙箱授权红线（P1-1 整改）：输出路径默认必须直接位于受控预览沙箱目录 `<os-temp>/zsx-preview-sandbox<随机后缀>` 内（父目录 `canonicalize`、拒绝符号链接文件与符号链接父目录），或属于原生文件选择器已精确授权的文件路径（`AuthorizedPathsState`）；探测路径仅允许沙箱内媒体文件或经选择器精确授权的单个媒体文件。仅传文件名时由原生解析到本实例目录，不覆盖已有文件。媒体路径必须属于受控后缀（`.mp4/.webm/.mov/.mkv` 及常见音频后缀），严禁覆盖任意非媒体文件；同时严格校验时长（`0 < d ≤ 600s`）、尺寸（`16..4096`）与帧率（`0 < fps ≤ 120`）。二进制查找支持 `ZSX_FFMPEG_PATH`、`ZSX_FFPROBE_PATH`，`ffprobe` 缺省取 `ZSX_FFMPEG_PATH` 同目录的 `ffprobe`（不做字符串拼接）。合成后必须用 ffprobe 核查时长、宽高、帧率与音轨（`hasAudio`/`audioChannels`）。当系统缺失 `ffmpeg`/`ffprobe` 时返回 `degraded: true` 并保留原素材路径与离线交付清单，不伪造输出、不崩溃。未配置远端服务时，Web 端 `buildOfflineDeliveryManifest` 保留离线交付清单并支持手动外部结果回填（`applyExternalBackfill`）。
- **短剧层级与资产版本（C2/T17）**：`Project.episodes`（`EpisodeSchema`）、`Shot.episodeId`、`NarrativeSceneGroup.episodeId` 构成「剧本 → 集（Episode）→ 叙事场（NarrativeSceneGroup）→ 镜头（Shot）」组织；物理地点独立存于 `Project.locations`（`PhysicalLocationSchema`），通过 `NarrativeSceneGroup.locationId` 关联，使多个叙事场可共享同一物理地点。剪辑时间线顺序由 `timeline.clips[].startSec` 决定；故事因果承接由 `storyOrder`（`linear`/`flashback`/`parallel`）与 `continuityFromSceneId` 显式指定，倒叙/并行场景可另选承接点且不改变时间线顺序。
- **版本化资产与更新影响预览**：`Project.assetVersions`（`AssetVersionSchema`）为人物及非人主体、场景布局与环境（如 `environment.rainIntensity`）、服饰、道具、声音、风格提供不可变版本记录及起止状态（`startState`/`endState`）；`Project.assetDependencies` 记录逻辑依赖边，可导出独立清单 `buildAssetDependencyManifest`。镜头通过 `Shot.assetVersions`（assetId → versionId）绑定具体版本；编译合并版本元素时会剔除同一 `assetId` 其它旧版本携带的词条（即使它们残留在 `shot.elements`/`sceneSpec.elements` 中也不叠加），版本升级真正替换旧语义且不修改源 `project`/`shot` 数据；`Shot.assetStateOverrides` 记录单镜状态覆盖。更新共享资产前必须先调用 `previewAssetUpdateImpact` 预览受影响场次/镜头；`applyAssetVersionUpdate` 仅更新选定且未 `finalized` 的镜头，`finalized === true` 镜头永不静默改写。逻辑组件与依赖清单可按交换需要单独导出。
- **视频反推与意图解耦（C3/T18）**：`Shot.videoAnalysis` 记录切点 `cutPoints`、关键帧 `keyframes`、源入出点 `sourceInSec`/`sourceOutSec`、人工补点 `manualSupplements` 与解码状态；解码失败时置 `decodeFailed: true`、`originalEditAborted: true`、`originalFileRetained: true`、`fallbackMode: 'manual_frame_pick'`，明确中止原视频编辑路径并保留原文件可回看。`VideoEditIntentSchema`（`Shot.videoIntent`）将 `keepOriginalClip`（保留原片）、`borrowMotion`（借动作）、`borrowCamera`（借运镜）、`changeStyle`（换风格）拆分为独立布尔项，禁止混为一谈。
- **多轨道与共享媒体时间基准**：`TimelineTrackSchema.kind` 扩展支持 `clip`/`action`/`camera`/`audio`/`subtitle`（保留原 `video`/`control` 兼容）；`TimelineClipSchema` 新增可选 `inSec`/`outSec`/`speed`/`interpolation`/`volume`/`colorGrade` 及五类轨道索引。`@zsx/spec` 的 `resolveTimebase` 优先读取 `timeline.timebase.fps`，其次读取 `timeline.fps`，均缺省时取 24。每秒刻度数 `ticksPerSecond` 缺省时取 `fps * 1000`。`MediaTimebaseSchema` 接受的显式正整数原样生效。例如 24 fps 下，缺省为 24000 tick/秒，显式 1000 则每 tick 为 1 毫秒，两者每帧均为 1/24 秒。
- **片段边界** 按原始秒数计算 `endSec = startSec + durationSec`，显式 `outSec` 优先，缺省时按 `(inSec ?? 0) + durationSec * (speed ?? 1)` 计算。Web 与编译器对非负秒数分别取 `Math.round(seconds * fps)` 和 `Math.round(seconds * ticksPerSecond)`，不预先舍入到毫秒。重排时相邻片段共用同一秒值，FCPXML 片长取结束帧减开始帧。`verifyTimebaseParity` 只比较 TypeScript 路径，原生解码精度需另行验证。
- **五轨与重排** 镜头和片段一一对应时，Web 重排按新镜头顺序从零连续放置，保留各段的五轨索引和源入出点等字段。同镜多段时，镜头列表顺序无法唯一确定片段顺序，保留已有片段的位置与顺序。时间表单只修改选中的片段，序列按各段自己的位置和参数编译。
- **片段身份** `TimelineClip.clipId` 可选。可编辑工程中同一镜头多次出现时，各段取得不同的稳定标识。重排携带原标识，复制新建标识。旧工程仅在一一对应时可用 `shotId` 匹配。位置、时长、片名或正文相同都不能证明两个片段相同。重名、缺失或不明确的目标须先选段。
- **回执文件** `ExternalReceiptSchema` 以 `receiptId` 和 `mediaUri` 标识外部结果。人工交付单使用 `deliveryId`、`itemId`，工作流使用 `workflowImportId`、`recordId`。两条路径分别复核保存时的请求指纹、工程、镜头、片段、修订、模型与版本。缺少定位依据时仅可手动选择与已报信息一致的原请求，或将未关联结果保存到可选的 `pendingExternalReceipts`。同一编号在工程内只登记一次。核对后关联和移出待核对列表须一次保存。
- **外部改动与费用** 可选的 `externalModifications` 保留外部工具报告的实际值，显式清空和未报告分开。费用已知需金额与币种。待核对结果不进入生成记录及费用统计。撤回已登记候选保留费用和历史，歧义批次或候选不能按编号批量改写。
- **交付与回执** `generationRecords` 固化工程、目标镜头和片段、修订、源入出点、速度、时基、生成时长、有效版本、采用稿、词库和引用、正文、负向与结构参数。相同请求可复用快照。每次交付及不同结果仍须区分。`download_initiated` 仅表示发起下载。预览、文件下载和实际生成分别记录。人工交付单保存在可选的 `offlineDeliveries`。回填只更新原请求的选中条目，同一回执不重复计费。撤销选择保留历史，费用未知与零费用分开。
- **消费范围** 清单与控制包面向按镜头 ID 取值的旧节点，同镜多段须分别选择并导出。CSV 与 Markdown 用于核对分镜和文字，完整参数与引用见生产清单。FCPXML 保留剪辑位置、变速和轨道。生成时长不得改写显式剪辑。整批含不合格片段时停止该批，允许另选合格片段。定版只供查看或派生草稿。
- **D4 严格隔离（Phase C 强制）**：上述时间基准、帧号、源入出点、速度、插值、音量、转场、调色、轨道索引以及 `keepOriginalClip` 等结构参数，仅在 `hasExplicitMediaTimingMetadata` 为真时由 `buildShotCompileInput` 写入 `CompileInput.mediaTiming` 并合入 `params`，绝不进入 `prompt` 或 `negative`；资产版本中的 `layer === 'spec'` 词条不会被当作元素注入正文。未启用 C3 元数据的旧工程保持原有 `params` 形状与单镜/序列一致性。

## 11. D1/T19 纯文本离线演练

- 演练快照只针对当前选中的片段。切换片段或创作条件后，旧确认失效。摘要凭条留在演练队列，不能作为 §9–10 的外部回执。

- 以 Studio 的最终编译结果和生成前检查为准。仅支持显式选中的[千问文生图](./models/qwen_image.md)和[万相文生视频](./models/wan.md)快照。导入工作流仍受 B3 执行策略约束，演练不重放任何工作流。拒绝阻断、模式或路由不一致、引用媒体、空提示词、规格泄漏及预算不足的请求。
- 请求指纹覆盖工程、镜头修订、实际编译词库、语义图层、版本、模式、语言、正文、参数、视频时基、运营商与地域、空素材授权列表、一份、估价、预算和仅允许本地演练的操作范围。确认只对这个指纹有效。D4 仅进入结构化字段。完整请求只在内存中使用。
- Web 本地队列与桌面原生队列分开记账，桌面桥失败后只查原任务。先写入摘要凭条，提交结果未知时按键查询。单任务受理最多一次，实际收费次数和金额均为零。只有尚未开始的视频演练能请求取消，确认前保留并发占位。取回失败可重试，模拟结果到期后禁止取回。
- 模拟回填仅供预览，不写入工程、生成记录、定版或真实采纳统计。运营商授权、凭据托管、实际费用、结果保留策略和真实回调须另行核实。离线确认不授予联网或付费权限。

## 12. 视频区间返修（D2/T20 离线交换）

- 返修按原工程、目标片段与任务指纹定位，先核对归属再登记媒体。重排后仍跟随原片段，拒绝跨工程、跨片段或已过期的回执。图片局部返修沿用 §9。

- 单个 `TimelineClip.localVideoRetake` 保存原片素材 ID、原片字节 SHA-256、不可变版本列表和可选的当前版本 ID。各版本保存父版本 ID、替换片和输出的素材 ID、处理授权、创建时间及工具回执。未指定当前版本时使用原片。同镜多段各自独立，时间线重排保留片段上的历史。定版镜头仅可查看和对比。旧工程无片段时按既有顺序解析。
- 选择以源片显示帧为准，编号从 0 开始，起帧包含、止帧不含，单帧的止帧为起帧加一。遵循 §10 的源入出点和取整规则，替换片从第 0 帧开始。变速只影响缺省源出点和时间线播放，不烘焙到成片。输出始终是全长度的源片副本，原音轨直接复制。轨道、转场、速度、调色及正文保持原值。
- 工作台仅导出明确授权的本地任务。任务含当前片段及版本的指纹、时基、范围、两份内嵌素材及摘要。独立工具核对原始字节、解码帧、PTS 与音轨，拒绝无变化、丢帧及不支持的媒体。回执的任务摘要绑定整个任务文件。浏览器核对本次任务、输入与产物字节摘要及预览可解码性。回执来自本地工具，不提供数字签名。此流程不发起模型请求。
- 素材存入 `Project.mediaAssets`，单份最多 5 MiB，实际备份最多 25 MiB。受限素材和跨片段的派生结果不可采用，历史素材不可删除或换成其他内容。许可、容量、过期任务或工具错误均保留原片和既有历史。
