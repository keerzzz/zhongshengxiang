# 变更日志（CHANGELOG）

> 目的：按照 Keep a Changelog 格式记录众生相各版本的标准、词库、模型适配与工程变更。 ｜ 最后更新日期：2027-01-02

本文件格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Added
- 跨端续编支持按工程、槽位和原件指纹补回媒体。重连时核对内容与许可，删除前显示依赖。工作流诊断可只读重开，重选并核对原节点图后可另存完整副本。
- 分镜与导出页支持从历史交付或固化生成条件下载回执模板，导入本地 JSON 对照原请求、外部改动和当前稿。支持待核对重开、按片段选择历史记录，以及撤回候选并保留费用。
- 编译台与分镜的文字优化默认读取当前有效稿，可改从自动底稿开始。分镜可从历史记录派生，逐项接受、拒绝、锁定、撤回或手动改写。可重放的修改保留结构化差异，其余保存完整正文并提示人工复核。
- Web 文字通道支持直连和受信代理的 SSE、JSON。桌面端沿用原生 JSON 桥。区域参考仅在本地预览，整理文字和请求改写分两次操作，改写只使用勾选的文字与当前镜头所需上下文。
- 时间线支持稳定的片段标识。同镜多段各自保留剪辑、生成时长、提示词版本和交付记录。旧版 ComfyUI 节点按镜头 ID 取值，重复镜头须分段交付。下载记录只表示发起下载。
- 工作台按片段保存采纳选择和人工交付单。确认前重编实际正文，断流、取消或过期响应保留原稿。恢复底稿后保留历史。外部回执按原请求关联并去重，费用未知时单独记录。
- v3 工程归档可复用经字节核验的内嵌媒体原件。保存和重开均检查 25 MiB 文件和 100 MiB 展开上限。IndexedDB 在写入事务内校验修订，拒绝过时的并发保存。旧端遇到 v3 会明确拒绝，回退时使用保留的原文件。
- 浏览器降级到 localStorage 时由一个标签页独占写入。无法安全写入时保留旧档并提示备份。手动保存的媒体清单不会再被同一次编辑的延迟写入覆盖。
- 编译器、画布、工作台与 MCP 共用最终版本和配方约束。可灵与即梦的组合展示名需确认实际版本，PixVerse 默认请求统一为 `v6-max`，保留明确的 `V6`。可编辑草稿使用 `productionIssues` 列出不可交付的原因。
- 分镜保留有序配方、文字输入与独立的音视频角色。生产清单、控制图与剪辑链接采用当前绑定，检查素材许可、派生来源、必需角色与实际输出中的规格泄漏。
- **D2/T20 视频区间返修** 支持在浏览器按时间线片段选择源帧区间或单帧，使用[本地工具](./apps/web/README.md)离线替换并核对逐帧画面、时间戳和原声。回填与当前版本及文件摘要绑定，支持定版对比、历史回放、撤回和原件恢复。桌面端沿用工程备份交换。
- **D1/T19 图片与视频离线演练**提供两个快照，千问图像 `qwen-image-2.0-pro-2026-04-22` 和万相 `wan2.7-t2v-2026-06-12` 均需显式选择，默认适配器和旧工程保持兼容。仅支持百炼北京地域、一份、纯文本。用实际编译词库、最终路由、B3 语义图层、C3 时间基准、预算与范围生成请求指纹。规格仅进入结构化参数。正文中的显式种子、时长、帧号和像素尺寸赋值会触发编译拦截。
- **Qwen 2.0 离线长度检查**针对官方 1300 Token 正文约束增加 1300 个 UTF-16 code unit 的本地长度代理。没有运营商 tokenizer，代理值不构成真实 API 可受理证明，外发仍关闭。
- **Web 与桌面续查**复用本地模拟队列，记录脱敏凭条、受理、估价、零实付、故障与模拟结果。桌面使用原生持久化与按键查询。恢复时检查原授权范围和有效期，迟到的查询不会覆盖已确认的取消。回执丢失先查，重复回调不重计，视频排队时可申请取消，过期后禁止取回。模拟回填只预览，保留定版。未启用联网、密钥读取或付费派发。回归覆盖两条路径的编译、状态恢复和浏览器重载导出。

- **Phase C（C1–C3 / T16–T18）任务队列、短剧结构与版本化资产继承、视频反推与多轨道时间基准（Web + 桌面端）**：
  - **C1/T16 任务队列与本地预演合成**：`@zsx/spec` 新增 `task.ts`（`TaskStatusSchema` 11 态、`TASK_TRANSITIONS`、`TaskDispatchBindingSchema` 不可变请求 + 幂等键 + 预算上限 + 授权范围、`validateDispatchBinding` 拒绝付费/联网与空正文、`OfflineDeliveryManifestSchema`）；`apps/web` 新增 `utils/task-queue.ts`、`utils/task-queue-client.ts` 与 `TaskQueuePanel`（并发上限 2、`submit_unknown` 先续查禁止盲目重发、`cancel_pending` 可见、重启按远端 ID 续查不重扣、下载失败恢复、手动外部回填与签名 URL 脱敏）。桌面端 Rust 新增 `task_queue.rs`（并发上限 2 的本地模拟队列与 `desktop_task_queue_submit/cancel/query/resume` 命令；`desktop_ffmpeg_preview_compose` 使用本地 `ffmpeg` 合成预演视频并以 `ffprobe` 核查时长/宽高/帧率/音轨；缺失 `ffmpeg` 时优雅降级保留原素材与交付清单，严格参数数组调用与路径/尺寸/色彩校验），TS 新增 `createTauriTaskQueueBridge`，`DESKTOP_BRIDGE_INIT_SCRIPT` 注入 `taskQueue` 适配器，`platform-bridge.ts` 声明 `taskQueue` 契约；`@zsx/ui` 新增共用 `TaskStatusBadge`。
  - **C2/T17 短剧结构与版本化资产**：`Project` 新增可选 `episodes`、`locations`、`assetVersions`、`assetDependencies`，`Shot` 新增可选 `episodeId`、`finalized`/`finalizedAt`、`assetVersions`、`assetStateOverrides`，`NarrativeSceneGroup` 新增可选 `locationId`/`continuityFromSceneId`/`storyOrder`/`episodeId`；新增「集 → 叙事场 → 镜头」与「物理地点」分离、倒叙/并行场景显式承接点、不可变资产版本（人物/非人、布局/雨势、服饰、道具、声音、风格与起止状态）、更新影响预览 `previewAssetUpdateImpact` 与 `applyAssetVersionUpdate`（仅更新选定未 `finalized` 镜头）及独立依赖清单导出 `buildAssetDependencyManifest`；`@zsx/compiler` `buildShotCompileInput` 合并镜头绑定的资产版本元素，已定版镜头历史不被静默改写；`apps/web` 新增 `utils/episodic-assets.ts` 与 `EpisodicAssetPanel`，提供固定「三镜递伞」验收（甲右手持伞 → 乙左手接伞 → 乙持伞回望，雨衣/细雨/雨夜石巷一致、反打视线承接）与 保留 starter 37 条基线不变，并提供 `C2_SUPPLEMENTAL_ELEMENTS` / `createC2LexiconRegistry`（用于固定 C2 验收与本地词库补充，已存在 ID 优先不覆盖）。
  - **C3/T18 视频反推与多轨道时间基准**：`Shot` 新增可选 `videoAnalysis` 与 `videoIntent`（`keepOriginalClip`/`borrowMotion`/`borrowCamera`/`changeStyle` 独立可选项）；`TimelineTrack.kind` 支持 `clip`/`action`/`camera`/`audio`/`subtitle`，`TimelineClip` 新增可选 `inSec`/`outSec`/`speed`/`interpolation`/`volume`/`colorGrade` 与五类轨道索引，`Timeline` 新增可选 `timebase` 与 `resolution`；`@zsx/spec` 新增 `timebase.ts`（`resolveTimebase` 缺省时取 `ticksPerSecond = fps * 1000`，保留显式正整数刻度、帧/秒/时间码换算与量化），`@zsx/compiler` 新增 `resolveProjectTimebase`/`buildShotMediaTiming`/`mediaTimingToParams`/`resolveShotMediaTimingParams`，仅当项目/镜头含 C3 元数据时把 D4 时间参数注入 `CompileInput.mediaTiming` 并合入 `params`（绝不入提示词正文，旧工程 `params` 形状不变）；`apps/web` 新增 `utils/video-reverse.ts`、`utils/timeline-multitrack.ts`、`VideoReversePanel`，修复 `patchShotTimelineClip` 与 `alignProjectTimeline` 保留显式源入出点/位置/多轨道字段；桌面端 Rust 通过 `ffprobe` 读取媒体时长与帧率。
  - **测试与文档**：新增 spec（`c-phase-c.test.ts`）、compiler（`c3-media-timing.test.ts`）、UI 组件（`task-status-badge.test.tsx`）、Web 单元与 UI（`c-web-desktop-phase-c.test.ts`、`c-phase-c-acceptance.test.ts`、`c-phase-c-ui.test.tsx`）、桌面 TS（`c1-desktop.test.ts`）与 Rust `task_queue` 测试，以及 Playwright 开发态 `e2e/phase-c.spec.ts` 与生产态 `e2e-prod/phase-c-prod.spec.ts`；同步更新 `docs/STANDARD.md` §10、`DESIGN.md`、`CHANGELOG.md`、16 个 `docs/models/*.md` 兼容性注记与各包 `AGENTS.md`。
  - **边界**：全部外部派发仅走本地模拟服务（付费/联网关闭），视频切点/关键帧验证使用固定测试夹具；真实运营商派发、真实模型生成、Windows/macOS 原生构建与真实 `.deb` 内点击 Phase C 新面板未在本阶段声称实测（`.deb` 按既有 A6 流程重打包并做隔离烟雾验证）。

- **Phase B（B1–B3）媒体入库、区域反推与工作流导入（Web + 桌面端）**：
  - **B1 媒体入库**：`@zsx/spec` 新增 `MediaAssetSlotSchema`/`MediaIntakeOriginSchema`、`ReferenceAssetSchema` 可选槽位/来源/检测元数据字段、`Project.mediaAssets` 与 `mediaManifest` 可选检测字段；`apps/web` 新增 `utils/media-intake.ts`（PNG/JPEG/GIF/WebP 本地格式/尺寸/元数据检测、同内容+槽位 SHA-256 去重、外链授权/过期/无权限/离线/格式不符/损坏诊断与手动本地回退、网页候选提取不联网抓取、便携媒体包构建/解析/指纹校验应用）与 `ProjectMediaAssetsSection` 面板；`/export` 增加便携媒体包导出/应用。
  - **B2 区域反推**：`RefineAdoptionSchema` 新增可选 `structuredChanges` 与 `regionAnalysis`；`apps/web` 新增 `utils/region-analysis.ts` 与 `utils/reverse-inference.ts`（固定数据与受控通道、证据/推断/目标分离、逐项采纳/拒绝/锁定/撤销、仅应用 accepted、断流保留原稿、手动改正），`ReverseInferenceDialog` 接入编译面板与 `recordRefineAdoption` 持久化；桌面端 Rust 新增 `ai_refine.rs`（仅 HTTPS 或字面 localhost、拒绝内网/元数据地址、系统钥匙串内部读取 Key、错误/内容脱敏）与 `desktop_ai_refine_available`/`desktop_ai_refine_request` 命令，TypeScript 侧新增 `createTauriAiRefineBridge`（Key 不跨越边界）；Windows 凭据管理器补齐内部读取实现。
  - **B3 语义图层与工作流导入**：`Shot.semanticLayers` 可选图层（分组/顺序/隐藏/锁定/中英提示词/参考绑定）进入 `@zsx/compiler` 自由文本编译（隐藏排除、锁定保留，未绑定参考产生 `SEMANTIC_LAYER_REFERENCE_UNBOUND`）；`Project.workflowImports` 记录导入诊断（固定工具/节点版本、缺失节点、兼容性、丢失说明、`artifactKind`、`executionPolicy` 默认 `parse_only`、显式批准重放、结果回填关联生成记录/候选与丢失说明），`SemanticLayerEditor`/`WorkflowImportPanel` 接入 Studio；`generation-records` 手工候选支持 `workflowImportId`；`integrations/comfyui/workflow_diagnostics.py` 提供离线 Python 诊断与缺失节点固定夹具。
  - **测试与边界**：新增 Web 单元/UI/夹具测试、桌面桥测试、Rust `ai_refine`/钥匙串测试、ComfyUI 诊断测试；真实 LLM、真实 ComfyUI 执行、Windows/macOS 原生构建与真实 .deb 外其余平台安装包未在本环境验证。
- **A1–A6 桌面/Web 闭环升级（工程可靠保存、词库与媒体边界、主体表情一致性、五模式预检、生成记录与双端往返）**：
  - **A1 工程可靠保存与双端往返**：`@zsx/spec` 新增 `project-compat.ts` 与 `hash.ts`（25 MiB UTF-8 字节边界、当前/旧版/未来版本与未知字段保留、信封字段不误判）；`apps/web` 本地工程库改为串行写入、revision 递增、IndexedDB→localStorage→memory 回退并上报 `too_large`/`stale_revision`/`quota_exceeded`；桌面端 `project_io.rs` 与 `platform-bridge.ts` 统一原生授权路径、原子写入、取消不落盘、未知字段/旧版/未来版本无损往返。
  - **A2 生产词库与媒体边界**：生产构建将 `data/generated` 全量词库（4353 元素 / 105 specs / 118 recipes / 16 模型）打包为同源静态资源 `__zsx_local_lexicon.json`，缺失时回退 37 条 starter 并显式告警；`Project.lexiconRef` 记录来源/版本/摘要/计数/模型档案版本/缺失项；`Project.mediaManifest` 记录图片/视频/音频/VRM/URL 的来源、用途、版本、sha256、授权与缺失原因，签名/过期 URL、blob URL、绝对/相对路径、旧占位均判为不可携带；错误重连文件不覆盖已确认引用。
  - **A3 主体表情与风格一致性**：`ShotSubjectGroup.expressionMode`（`inherit`/`override`/`clear`/`neutral`）统一预演、单镜复制、序列导出与生产导出的有效输入；角色卡默认表情在本镜显式清除/中性时不再进入正文或驱动替身；自由文本表情冲突告警且保留原文；非人主体剥离人形皮肤纹理，3D 预演使用中性轮廓且不落盘成人年龄/人形骨架默认值；`D1.ACT.EXPR.*` 不参与身体姿态识别。
  - **A4 五模式预检**：`apps/web/src/utils/mode-preflight.ts` 覆盖 `t2i/i2i/t2v/i2v/v2v` 与 8 个协议子模式，复用编译器输出与模型档案，逐项列出编译状态、可导出类型、当前端执行状态、实测状态（未实测标 `unverified`）与要求去向；`v2v` 保留用户意图且不静默转为抽帧 i2v；`blocked` 任务禁止复制/采纳/导出生产请求/派发，草稿仍可编辑；`StudioView` 展示预检面板。
  - **A5 生成记录与定版**：`Project.generationRecords` 固化不可变生成条件快照（含请求指纹、角色/场景/参考图/相机/参数/词库版本），支持候选回填、定版、撤销定版、重试、全放弃、从定版候选派生下一镜与费用未知标注；`Project.refineAdoptions` 持久化 AI 润色采纳的基线、差异与确定性重编译结果；`StudioView` 提供生成记录面板。
  - **A6 双端往返与真实安装包**：新增 `scripts/a6-roundtrip.mjs`（14 场景）、`apps/web/e2e-prod/a6-web-desktop-roundtrip.spec.ts` 与 `scripts/a6-real-deb-smoke.mjs`，覆盖 Web/桌面归档往返、未知字段/旧版/未来版本、取消保存/导入、25 MiB 边界与真实 `.deb` 安装包启动验证。
- **3D 替身静态表情通道与主体身份归属闭环（`@zsx/compiler` + `@zsx/stage3d` + `apps/web`）**：
  - **`@zsx/compiler`**：从 `resolveSpatialDirectiveBindings` 提取并公开最小身份匹配函数 `resolveSubjectGroupActorBindings`（零猜测、`actorId` 精确优先、缺失/冲突/重复不降级猜测、仅唯一 `characterPackId` 回退），既有空间诊断与 16 模型适配器输出保持不变。
  - **`@zsx/stage3d`**：新增无 Three.js 依赖的 `headless` 静态表情映射（`expressions.ts`：`D1.ACT.EXPR.BASIC.JOY.smile_soft → happy`，权重 `0.75`，明确标注待真实合规 VRM 资产标定）与局部复位控制器（`vrm-expressions.ts`：只还原实际修改槽位，严禁调用全局 `resetValues()`，兼容 `isBinary` 预设、缺失管理器/预设/空绑定检测与覆盖提示）；`Stage3DViewport` 展示演员表情预演状态与来源，不修改 `StageActor`/`Project`/`Spec` 或提示词正文。
  - **`apps/web`**：`STARTER_LEXICON_BUNDLE` 直接复用公开夹具 `@zsx/lexicon/fixtures/sample-lexicon.json` 的 `smile_soft`（离线 37 条，合并全量词库时本地优先零重复）；新增共用 `actor-expressions.ts` 复用 `compileShotWithSpatial(...).built.effectiveSubjectGroups` 与 `resolveSubjectGroupActorBindings` 派生只读演员表情；`StudioView` 补充「主体分组与表情归属」管理（区分单演员移除与整镜移除、显式覆盖时提示角色卡默认仍在正文、未归属全局表情不驱动替身、重绑失效演员）；`ShotRetakeSnapshot` 持久化与恢复 `subjectGroups` / `freeText`（旧版缺字段快照保留当前分组并显式提示）。
  - **已验证边界与待验证项**：已在真实 WebGL 主视口使用两份 CC0 MakeHuman / VRM Public License 1.0 写实成人角色资产完成 `smile_soft → happy (0.75)` 中性/微笑/局部复位、双演员隔离、共享角色包双实例互换、重拍恢复及异步延迟加载实测；因尚未覆盖动漫风、全年龄体型与 `isBinary: true` 合规真实 VRM 资产，且柔和微笑强度需人工观感确认，当前仍保留 `weight: 0.75` 与 `calibrated: false`；GNM / MHR / MPFB2 仍处于调研与离线实验评估阶段。

### Changed
- **软件许可**：项目自有软件（核心包、工作台、三端应用、集成和仓库脚本）统一采用 [MIT](./LICENSE)，允许闭源商用，副本或实质性部分须保留版权和许可声明。官方词库与结构化映射仍采用 [CC BY 4.0](./LICENSE-DATA)。第三方依赖、素材与导入数据保留原权属和许可，导入不授予再分发权。已发布版本的既有许可不变。

### Fixed
- 词条未标注对最终模型的支持度时，编译器汇总提示一次。资产库筛选、预检和词条详情单列未标注状态，保留可交付的结果。
- 即梦 1.5 Pro 的简写和完整请求标识都保留 Pro 后缀。时长范围不变。海螺 H3 各子型号仍共用同一请求标识。
- 编译器按最终语言核验双语锁文，缺少已绑定的角色卡、商用用途冲突、仅剩空模板时保留草稿。连续镜头沿有效来源追溯首帧。画幅检查覆盖全角冒号和比例号。
- 词库与分镜的复制入口检查当前有效稿和生产缺项，剪贴板拒绝写入时提示失败。交付标识冲突时分别保留只读历史和回执。
- 移动端重开 v3 归档时验证并展开原件。桌面端按归档实际字节数校验保存预算。
- 正文和负向能识别全角冒号、比例号和带画幅标记的比例。商用授权用途、静音后的空内容、空分段、失联的角色卡、跨语言锁文和连续帧沿用同一套交付检查。
- 移动端可读回 v3 共享媒体，桌面端按去重后的备份检查容量。重复交付编号可分别查看，未能唯一定位时保留原回执并暂停写入。
- 底部选区和资产详情页复制编译正文时提示尚缺的条件。镜头聚焦框等待实际复制成功再显示完成。
- 移动端和桌面队列会保留有生产缺项的草稿，阻止复制或入队。移动端按模型类型选择文生图或文生视频。MCP、Python 和外部技能示例区分草稿、硬阻断和普通警告。
- 分镜固化、导出与人工交付单使用同一份实际编译词库信息。旧工程与显式选用的模型版本分开记录，缺失提示随工程更新。同条件保存和重复下载复用原请求，换词库另存新条件。重连时按编号区分同名参考素材，关键帧同时显示序号与时间。
- 同一工程切换页面后仍可完成已选择的图片导入。存储写满时保留原稿并提示保存失败，补包冲突提示不再被迟到的保存结果覆盖。
- 明确失败、截断或过期的响应不再进入可采纳状态。未报告完成状态的完整旧响应须人工核对。采纳失败保留候选和旧版本，重试保存无需再次请求改写。
- 同字段的独立修改可单独撤回。已知 v3 归档中的未来版本只读预览会先核对并展开媒体，另存兼容副本时保留历史和原请求的媒体绑定。
- **模型编译与提示** 万相和 Veo 按组保留一次声音标签，Pika H3 Flex 只写一次模板字幕排除。Runway、Luma、Nano Banana、GPT Image 和 FLUX 分开提示未写入的排除项与实际正向改写。PixVerse 区分正文排除句和正向改写，并提示推镜的变焦近似。GPT Image 提醒核对尺寸映射。海螺 H3 和 Pika H3 Flex 标明模板环境音来源，包括静音时仍保留的描述。
- **Luma 循环互斥** 编译器按渲染使用的 5 秒或 10 秒档位校验循环请求，修复了 7.5 秒至不足 8 秒的请求被调整为 10 秒后仍可开启循环的问题。
- **海螺、即梦和可灵时长** 编译器与时间轴共用版本时长规则。编译台和 Studio 使用最终路由的规则，未剪辑的唯一片段可随镜头时长更新。保存重开与本地导出保留剪辑状态。可灵 Flash 仍需显式版本输入，Web 版本选项不变。
- **PixVerse 与 Pika 时长（2026-12-27）** 时间轴与适配器按最终版本共用时长规则。PixVerse V6、V6-max、C1 支持 1–15 秒整数，V5.6 保留 5、8、10 秒。Pika H3-Flex 支持 5–15 秒整数，2.5 保留 5、10 秒。极速模式仍检查原始时长。
- **C3/T18 时间基准与五轨重排（2026-12-26）** 单镜、序列和 Web 多轨直接按秒换算帧与 tick。编译器导出 `resolveShotMediaTiming` 供 Web 读取单镜时间。FCPXML 按相邻帧边界计算时长。重排保留五轨索引、裁切、变速和转场，保存时保留自定义刻度与缺省出点。同镜多段按原位置保留，时间表单只修改显示的首段。旧工程无需迁移。
- **Python 和 ComfyUI 离线集成（2026-12-26）** Python 查词按目标模型排除明确禁用项。ComfyUI 区分镜头内嵌规格和完整词条，正负提示词若含选定规格 ID 则阻断。工作流离线诊断区分空节点清单与默认配置，缺少节点映射或参数信息时提示兼容性受限。
- **万相时间轴与离线预检（2026-12-26）** 显式选择万相纯文本快照后可按整秒调整至 2–15 秒，默认版本沿用 5 秒和 10 秒两档。手动调整同步更新对应片段与镜头规格，按新时长重新估价并重置确认，保存重开后保留原裁切与音频设置。
- **D1 离线演练队列（2026-12-26）** 队列已满或原生存储明确拒绝写入时，恢复后可按原预算重新确认同一请求。续查不触发重发，未知受理继续按原键核对。桌面端从原生完成时刻计算模拟结果的 24 小时有效期，并保留并发续查期间的有效进度与取消回执。
- **Phase C 续查与导出（2026-12-26）** 修正旧归档单任务受理计数和部分恢复后的任务编号冲突。断网时保留查询失败，迟到的取消不再覆盖已就绪结果。无法解析的队列不会替换当前任务。下载操作按实际状态开放，导出页区分同一规则命中的中英文诊断。
- **Phase C 复审 P1/P2 整改（2026-12-25）**：
  - **复审** 收紧到当前实例预演目录和精确授权文件，拒绝覆盖，探测不符时降级。按实传词库补齐缺失的版本词条，雨夜与雨量分离，切镜清空回填草稿。
  - **P1-1 桌面 FFmpeg IPC 路径安全**：`ffmpeg_preview_compose` 输出默认限定在受控预览沙箱 `<os-temp>/zsx-preview-sandbox<随机后缀>`（或原生选择器精确授权文件），`ffmpeg_probe` 限定沙箱内或选择器授权媒体；父目录 `canonicalize`、拒绝符号链接目标与符号链接父目录、强制媒体后缀白名单；修复 `resolve_tool` 将 `ZSX_FFMPEG_PATH` 拼接成 `ffmpegprobe` 的 bug（新增 `ZSX_FFPROBE_PATH` 与同目录 `ffprobe` 解析）。
  - **P1-2 队列计费与状态机**：修复 Web 将服务端全局 `acceptedSubmissionIndex` 写入单任务 `acceptedSubmissions` 导致重启累加膨胀（$N(N+1)/2$）的问题，单任务计数固定为 0/1、服务级按独立远端任务计数；Rust `submit` 查重覆盖 `persisted_tasks`（并发满时同幂等键不再产生重复持久化记录），`restore_persisted_tasks` 重建 `idempotency_index`；Rust 与 Web `cancel` 统一校验状态机转换，拒绝终态与 `result_ready`（`taskCanRequestCancel`）。
  - **重启与下载恢复**：下载失败后续查仍保留本地重试入口，远端已有结果不会覆盖本地失败或归档状态。桌面端仅对账既有受理记录时，新增计费为零。Web 禁用非法取消操作，编译结果缺失或正文为空时停止模拟派发。
  - **P1-3 资产版本替换语义**：`buildShotCompileInput` 对已绑定版本的 `assetId` 剔除其它旧版本遗留词条（包括来自 `sceneSpec.elements`/`shot.elements`/画布边的残留项），保证 `v1→v2` 升级是替换而非叠加（`shot-2` 只含倾盆大雨不含蒙蒙细雨），且不修改源 `project`/`shot` 数据；补充 compiler 与 Web 回归测试。
  - **P1-4 & P2 面板状态隔离与清理**：`VideoReversePanel`/`EpisodicAssetPanel`/`TaskQueuePanel` 绑定 `${project.id}:${shotId}` key 并在 `project.id`/`shot.id`/外部持久化字段变化时同步本地表单状态；`TaskQueuePanel` 的 `backfillShotId` 与手动回填覆盖映射按 `project.id` 隔离；`EpisodicAssetPanel` 从当前 `project.assetVersions` 动态派生默认资产与版本、编译校验改用传入的 `registry` prop；移除 `TaskQueuePanel` 未使用的 `onProjectChange` prop；修复 E2E 缺失 `await` 与空语句并补齐导出持久化与跨镜头不串写断言。
- **A1–A6 退回整改（R01–R14，2026-12-24）**：
  - **R01 隔离原生验收**：`scripts/a6-real-deb-smoke.mjs` 改为每次运行独立临时 HOME/XDG/显示/会话，只回收本次自建目录与 PID，绝不删除用户数据目录或按进程名结束程序；新增哨兵与读回工程断言，任一断言失败使脚本非零退出。
  - **R02–R04 保存、兼容与重连**：持久修订随稿件写入，按读入修订在写入边界判冲突（`stale_revision` 保留双方版本）；降级重启选最新持久稿；事务中止返回明确结果且队列继续；开放参数（`params`）不再误报未知字段；未来信封与未知字段按稳定 ID 回填，重排不串位、删除字段不复活；兼容/未来稿重连保持只读与兼容上下文，不覆盖同 ID 本地稿；换图建立新引用版本并重置指纹与授权。
  - **R11/R12/R14 词库与媒体**：工程原始要求词库（`lexiconRef`）与当前可用词库（`availableLexiconRef`）、实际编译来源（`compiledLexiconRef`）分离，按工程真实依赖计算缺失；统一媒体审计范围与内容指纹（可解码按字节 SHA-256，未知保持未知）；清单对嵌入内容不再重复内嵌完整 data URI；可分享副本净化本机路径与敏感签名 URL，保留 25 MiB 限制。
  - **R09/R10 主体**：扁平/分组/角色卡/画布/舞台与 MCP 统一 `expressionMode`；非人主体建卡、材质、预演与控制包不套用成人年龄/人形骨架/人类皮肤纹理；跨物种动作告警；无适用骨架明确降级并保留有意拟人化。
  - **R07/R08 预检与润色**：五模式预检复用实际编译与最终路由，展示原意/最终模式、最终模型版本、真实去向与当前端能力；blocked 对应动作无副作用；润色采纳绑定基线，基线变化需重新确认，复制/固化/导出/重开使用同一活动版本。
  - **R05/R06 回填、费用与定版**：生产入口移除示例写入，支持从零手工录入候选、外部修改、原因、币种与实付；费用聚合保留已知部分并标注未知；重复固化复用快照、跨批次仅保留一个有效定版、改选/撤销/恢复/重试/全弃可追溯；派生下一镜读取已确认版本与快照，视频不写首帧图片槽。
  - **R13 文档与双语**：更新 `docs/models/*.md`（16 个模型）、`docs/STANDARD.md`、`docs/glossary.md`、`docs/rfcs/0001-closed-loop-project-schema.md`、`docs/rfcs/0002-shot-subject-groups-and-freetext.md` 与动态中英文文案。
- **`@zsx/stage3d`（真实 VRM 1.0 骨盆高度、四姿态手臂坐标系与蒙皮足底动态接地修复）**：`applyPoseToVrm` 改为通过 `WeakMap<VRM, number>` 记录每个 VRM 实例的初始规范化 `hips` 静息高度，并在采样前按先祖先（`updateWorldMatrix(true, false)`）后场景子树（`updateMatrixWorld(true)`）的顺序同步 `SkinnedMesh.bindMatrixInverse`，仅基于经 `index`、`drawRange`、材质组与 `material.visible` 筛选且按 `skinIndex`/`skinWeight` 实际受 `hips` 子树非零权重驱动的可绘制顶点（通过 `inv(vrm.scene.matrixWorld) * mesh.matrixWorld` 剥离父级缩放与位移）按 `(vrm, pose)` 缓存动态接地偏移，在 `idle`/`walk`/`sit`/`reach` 四姿态、跨镜头身高/位姿同时切换及共享骨架固定根顶点场景下消除鞋底穿地与悬空污染（无网格场景保留 `sit` 相对 `-0.36` 兜底）；同时按 VRM 1.0 规范化骨骼坐标系修正四姿态上臂 Z 轴方向、前臂 Y 轴屈肘及 `reach` 右臂前伸朝向，并补齐局部屈肘、姿态往返复位、冷缓存跨镜头缩放、非连续索引与共享骨架逐顶点权重回归测试。
- **`@zsx/stage3d`（缺陷 A）**：`mapD1ActionToStagePose` 在身体姿态识别前隔离全部 `D1.ACT.EXPR.*`，消除 `eyebrow_raise` 误判为 `reach` 及干扰 `walk_casual` 顺序的问题。
- **`@zsx/lexicon`（缺陷 B）**：`inheritDefaultConflictRules` 的口型保护规则改用语义路径与完整英文单词边界匹配，消除 `sing` 子串对 17 条非演唱动作（15 条扩展告警、2 条核心阻断）的误判，同时完整保留 7 条真实演唱与对白正例。
- **`@zsx/stage3d`（缺陷 C 及边界加固）**：`createStage3DStore` 的 `addActor` 改用 `BigInt` 单调递增序列并支持 `reservedActorIds`（避免 `actor-9007199254740992` 等超安全整数 ID 导致死循环），同时将默认出生坐标与历史身份序号解耦，按当前场景空位排布以消除反复增删或高编号引用引发的位置漂移。
- **`apps/web` & `@zsx/stage3d`**：`deriveActorExpressionsForShot` 与 `Stage3DViewport` / `Stage3DScene` 的演员表情及 VRM 加载错误字典改用 `Map` / 无原型对象与自有属性读取，兼容 `constructor`、`__proto__`、`toString` 等合法角色 ID；`Workbench.handleAppendToCurrentShot` 改为直接复用 `@zsx/compiler` 的 `buildShotCompileInput` 物化既有有效主体分组，保留镜头直接绑定与画布连线派生的角色卡归属；`ShotFocusDialog` 删除词条时同步清理 `subjectGroups`。

## [0.2.0-beta.2] - 2026-12-13

按设备选择一个安装包。Windows x64 用 `.exe`，macOS 用 Intel 与 Apple Silicon 通用的 `.dmg`，Ubuntu 24.04 x86-64 用 `.deb`，Android 用 `.apk`。详见[安装说明](./docs/try-release.md)。

### Added
- Windows 接入系统文件选择器和凭据管理器。桌面三端复用同一套工程校验和原子保存逻辑，付费派发保持关闭。
- Android 应用内置四标签移动端，支持离线浏览、系统文件选择器和只读分镜预演。

### Changed
- 发布附件仅保留平台安装包。来源和许可证随应用分发，示例工程保留在仓库，离线 HTML 仅用于回归测试。

## [0.2.0-beta.1] - 2026-12-13

本次预发布包含 Web 工作台、Linux x86-64 桌面程序和移动 Web 只读预演。下载对应附件，打开《雪巷灯影》示例工程，即可查看同一组分镜。详见[运行说明](./docs/try-release.md)。移动端已在窄屏 Chromium 验证，iOS 和 Android 真机待测。

在 Web 工作台里，你可以按场次整理分镜，在 3D 舞台预览拍摄机位，再导出场记表和工程文件。工程会保留角色分组和镜头补充文本。编译器支持 10 个视频模型和 6 个图片模型，画幅、时长等规格通过结构化参数传递。

### Added
- Web 和移动 Web 提供可下载的独立 HTML，内含公开样例词库。Linux 桌面复用 Web 工作台，支持原生文件选择器、工程原子保存和系统钥匙串。桌面付费派发关闭。
- 移动 Web 可浏览词库、复制配方结果，按剪辑顺序只读预演分镜。示例工程含三张原创图片，三镜共 12 秒。
- GitHub Actions 校验应用版本与变更日志，构建、试运行三端附件并生成 SHA-256 校验清单。发布由维护者确认。
- **默认机位双人单镜空间编译（分支 1 / 阶段 S0–S2，`@zsx/spec` + `@zsx/lexicon` + `@zsx/camera` + `@zsx/stage3d` + `@zsx/compiler` + `@zsx/mcp` + `apps/web`）**：
  - **`@zsx/spec`**：`ShotSubjectGroupSchema` 新增可选 `actorId` 与 `characterPackId`（存档往返保真，向后兼容旧档）；新增 `SpatialSubjectDirectiveSchema`（必填非空 `actorId`、4 档 `screenZone`、3 档 `depthLayer`、8 向 `bodyHeading` 及可选显式 `gazeIntent`），并重新导出全部 9 份 JSON Schema。
  - **`@zsx/lexicon`**：抽离共享基础口型/视线词条 `SPATIAL_DIALOGUE_BASE_ELEMENTS`（中性化 `D1.ACT.DIALOGUE.lip_sync`、复用 `D1.ACT.VOICE.SPEAK.talk_camera`、新增 `D1.ACT.DIALOGUE.lip_sync_off_axis`），按主 ID/别名去重同步分发至 Web starter、词库构建管线（`mergeLexiconSources`）与公开 MCP fixture（`sample-lexicon.json`）。
  - **`@zsx/camera`（唯一几何事实源）**：新增 `spatial.ts`，统一 `rollDeg` 投影、近裁剪面、`u/v` 与多部位（头/胸/髋/足）入画判定、按 `timeSec` 排序取首末帧、消费配方锁定后的有效画幅（`adaptive` 无实际尺寸时不臆测）及共享缺省机位路径 `DEFAULT_STAGE_CAMERA_PATH_KEYFRAMES`；`@zsx/stage3d` 投影与默认预设委托 `@zsx/camera` 且 `headless` 保持零 Three.js 依赖。
  - **`@zsx/compiler`（零 `@zsx/camera` 依赖）**：新增唯一共享镜头输入构造器 `buildShotCompileInput` 与配方画幅解析器 `resolveEffectiveShotAspectRatio`；`buildSubjectGroupFromCharacterPack` 保留 `characterPackId`；空间指令严格按 `actorId` 归属（`characterPackId` 仅在本镜 1-to-1 候选唯一且无显式绑定冲突时回退，歧义或冲突跳过并发告警）；直视/偏轴互斥改为单主体（`subjectGroup`）作用域（`SUBJECT_GAZE_DIRECTION_CONFLICT`）；Runway I2V 透传 `params.promptImage` 并在缺首帧时发 `RUNWAY_I2V_MISSING_FIRST_FRAME` 告警，Runway FLF2V 保持既有基线路由不变；Kling 显式分段在 `[Overall Settings]` 注入一次空间锚点且完整保留用户分段；同步更新 `docs/models/runway.md` 与 `docs/models/kling.md`。
  - **`@zsx/mcp` & `apps/web`**：修复 MCP `compile_prompt` 的 `attachmentIds` 映射断层（按规范角色拆回对应演员的 `traitIds/lookIds/actionIds/voiceIds` 并透传绑定键与 `spatialDirectives`）；`apps/web` 通过 `shot-spatial-compile.ts` 统一 S2 检查器、就绪判定、复制与 S4 整片导出；3D 舞台写回保留 `actorId`/`characterPackId` 并在首次显式摆位时保存有效 `cameraPath`（只浏览零改写）；新增公开 `vite preview` 生产回放 Playwright 配置（`playwright.prod.config.ts`）。
- 新增非破坏性标准扩展提案 [RFC-0002](./docs/rfcs/0002-shot-subject-groups-and-freetext.md)（`@zsx/spec` + `@zsx/compiler` + `@zsx/mcp` + `apps/web`）：为 `ShotSchema` 补充可选 `subjectGroups`、`freeText` 与 `sceneSpecId` 字段，打通 S1 词库编译台 → S2 分镜工作室 → S4 场记表/清单导出的多主体归属与剧情自由文本保真链路，并重新导出 `packages/spec/schema/` 全部 9 份带原生正则前缀约束的 JSON Schema。
- 新增 6 份图片模型中文档案（[midjourney.md](./docs/models/midjourney.md)、[seedream.md](./docs/models/seedream.md)、[nano_banana.md](./docs/models/nano_banana.md)、[gpt_image.md](./docs/models/gpt_image.md)、[flux.md](./docs/models/flux.md)、[qwen_image.md](./docs/models/qwen_image.md)）并同步修订全部 10 份视频模型档案、6 份内置作业技能与中英双语 `README.md` / `README.en.md`。
- 补齐 `LICENSE-AGPL`（GNU AGPL v3 完整官方正文）、`LICENSE-DATA`（CC BY 4.0 完整授权条款与署名规范）及 `SECURITY.md`（支持版本矩阵、披露响应 SLA 与密钥/路径安全边界）。
- 2D 分镜画布与 3D 导演机位首期保真升级（Phase 1A，`@zsx/spec` + `@zsx/compiler` + `@zsx/canvas` + `@zsx/stage3d` + `apps/web`，见 [RFC-0002](./docs/rfcs/0002-studio-canvas-stage3d-fidelity.md)）：
  - **帧图真实可用**：移除 `StudioView` 无文件时伪造 `zsx://studio/...` 占位图的路径，接入真实文件选择器上传本地图片并生成 DataURL，在镜头卡直接渲染缩略图，取消选择不留空卡且不触发 `@Image1` 幻觉；上传入口增加二进制结构与浏览器解码（`createImageBitmap` / `naturalWidth > 0`）校验，损坏图片（如 8 字节截断 PNG 头）被拦截并保留原图；修复默认工程同 ID 异步恢复覆盖与重载连线竞态（`hydrationRevision` + `lastEmittedBindingsRef` + `hydratedSyncId` 同步护栏），确保重载后再编辑不丢失原首帧与连线；
  - **角色单一事实源（SSOT）与有效规格一致**：2D 画布新建角色包直接写入 `project.characters`；3D 舞台演员解析先按画布资产卡 `characterPackId` 定位角色包，单绑某角色时不误摆未绑定角色；`@zsx/compiler`（`packages/compiler/src/sequence.ts`）导出共享单一事实源 `isUsableImageUri` / `isLegacyPlaceholderImageUri`（统一拦阻 `zsx://canvas-asset/`、`zsx://shot-last-frame/` 等旧占位 URI，避免生成 `@Image1` 并在 S2 标记「旧占位 · 需重新绑定」）、`resolveShotContinuityFrameUri`（续镜优先继承来源镜最新显式绑定尾帧再回退控制包）与 `resolveEffectiveShotSpecs`（S2 端口/检查器/单镜编译与 S4 整片导出一致继承 `project.defaultSpecs`）；
  - **3D 可互换观察主视口 + 导演监视器 PiP 与机位持久化**：`@zsx/stage3d` 默认采用「观察主视口 + 右上角目标画幅导演监视器 PiP（含三分线与等效焦距读数）」，移动观察视角不改拍摄机位，点击小窗可主副互换直接构图（窄屏支持收起）；按容器可用尺寸精确计算目标画幅内接安全框（`computeInscribedFrameRect`，消除 `4×7.11px` 塌缩）、按精确比例计算小窗投影视口（`computePipProjectionSize`，`9:16` 精准投影为 `108×192`，控件外框与投影画幅分离），并在导演主视口通过 `computeCanvasFovForSafeFrame` 按目标画幅与画布纵横比补偿 Three.js 画布垂直 FOV（支持工程协议的 5°–170° 镜头；快照与保存保留镜头自身的 `fovDeg`），确保横屏（`16:9` / `21:9`）与竖屏（`9:16`）边缘演员在主视口安全框与 PiP 中的入画/出画与归一化坐标一致；修复首尾帧保存丢失 `fovDeg` 的问题并补充精确坐标/朝向/FOV 数值输入与切镜条（切镜保留同一 WebGL2 上下文）；现有 2D 投影控制包显式标注「2D 投影示意图」（真实深度/彩色渲染留待下期 B）；
  - **2D 叙事场次分组 + 4 列网格 + 显式改序**：`@zsx/spec` 新增 `NarrativeSceneGroupSchema`、`Shot.narrativeSceneId`、`Project.narrativeScenes` 与 `StageBlockingActor.bodyParams`；`@zsx/canvas` 支持按叙事场次独立分组（共用同一 `SceneSpec` 的两场戏不自动合并，旧项目未分场落入「未分场」）、默认桌面每行 4 镜、停靠式顶部工具栏与低缩放总览；拖卡只改布局，点击「将此排列应用到时间轴」弹出新旧镜号对照确认并支持一步撤销改序，素材与连续性引用始终跟随原镜头；
  - **确定性验证**：全仓 `pnpm lint`（0 警告 0 错误）、`pnpm validate:data`、无缓存 `turbo run build typecheck test --force`（36/36 任务，`@zsx/compiler` 41/41、`@zsx/stage3d` 14/14、`@zsx/web` 60/60）与 Playwright Chromium 端到端 21/21（覆盖 F1–F8 及 `16:9`/`9:16` 主副视口取景一致性回归）全部通过。
- 资产工作台 Stage 1 + Stage 2 跨阶段显式绑定联动与多主体归属保真闭环（`@zsx/compiler` + `@zsx/ui` + `apps/web`）：
  - `@zsx/compiler`（`packages/compiler/src/sequence.ts`）：新增 `buildSubjectGroupFromCharacterPack` 并在 `compileProjectSequence` 中按绑定顺序为每个 `CharacterPack` 重建结构化 `subjectGroups` 传入单镜编译，使多名共享性别锚点但职业/造型不同的角色在 S4 导出与 S1 预览完全一致；修复旧版画布资产节点（`asset.id === cardId` / `edge.source === cardId`，无显式 `characterPackId` / `sceneSpecId`）的静态 `asset.elementIds` 陈旧快照污染，确保已绑定镜头实时读取 `CharacterPack` / `SceneSpec` 最新词条，未绑定的词条副本保持不变（仅涉及多镜序列层拼装，未修改 10 视频 / 6 图片模型适配器语法模板与 `docs/models/*`，10 模型 Golden 回归 `10/10` 保持不变，总计 40/40 单测通过）；
  - `@zsx/ui` & `apps/web`：上线常驻 L0 创作者导航（默认 `D1 人物与动作`）、单按钮当前主体作用域、`<dialog>` 顶层 Radix `Select` 与本地优先参考图上传、独立「本项目资产」页（显式区分「载入词条副本」与「绑定到镜头」、就地编辑同步绑定镜头、旧连线引用删除保护）及 S1 多主体发送至新镜头自动打包绑定引导弹窗。
- 角色卡片「选择 / 插入」双按钮与多主体编排工作流（`@zsx/compiler` + `@zsx/ui` + `apps/web`）：
  - `@zsx/compiler`：`applyAssetAction` 支持 `D1.ROLE.*` 新建独立主体（`subject-1..N`）或融入当前主体，`composeSubjectIdentity` 支持中文年龄段前置修饰且无重复量词；
  - `@zsx/ui` & `apps/web`：全部 `D1.ROLE.*` 卡片提供「选择 + 插入」双按钮；右栏新增剧情与细节补充框（`freeText`）及「AI 导演流式润色（SSE 双模）」抽屉与确定性 D4 泄漏审计。
- 完成四阶段工作台、词库分类（2+1+1 空间分层 + 分面过滤）、分镜工作室（v0.2）与 2D/3D 导演台（v0.3）核心能力落地：
  - `@zsx/spec` / `@zsx/lexicon` / `@zsx/compiler` / `@zsx/camera`：全套 Zod + JSON Schema 层隔离契约、RFC 4180 CSV 三层漏斗合并管线、四步编译管线与 10 视频 + 6 图片模型适配器、纯数学 6 自由度相机轨迹分析器及 4,351 条词库全量冒烟测试；
  - `@zsx/ui` / `@zsx/canvas` / `@zsx/timeline` / `@zsx/stage3d`：「墨韵片场 / 素纸分镜」Tailwind v4 语义令牌与 shadcn/ui 原语、`@xyflow/react` 轻量分镜画布、16 模型时长自动吸附时间轴、基于 `three@0.174.0` + `@pixiv/three-vrm@3.6.0` 的双出口 3D 替身视口与控制包导出；
  - `apps/web` & `@zsx/mcp`：统一 `AppShell` 无 `#` 路由工作台（`/` 词库、`/studio` 分镜、`/stage3d` 3D、`/export` 场记表与生产清单门禁、`/settings` 设置台）、Playwright Chromium + SwiftShader 端到端测试套件，以及支持 4 大标准工具的 `@zsx/mcp` Server。

### Changed
- 调整 `@zsx/compiler` 四步编译管线执行顺序为 `expandRecipes → routeModel → validateGuardrails → renderModel`，使废弃模型（如 `sora_2`）先路由至替代模型再执行目标模型防呆校验；统一 `cardinality.ts` 与 `rules.ts` 人类特征融合逻辑；规范化多版本 `params.model`（`seedance-2.5`、`wan-3.0`、`viduq3`、`kling-4.0`/`kling-3.0`、`veo-3.1-generate-001`/`veo-3.0-generate-001`）。
- 完善可发布包元数据与 v0.1 边界声明：移除 `@zsx/{spec,lexicon,compiler,camera,mcp}` 的 `"private": true` 并配置导出清单；桌面与移动应用现为 Beta。Python SDK、ComfyUI 节点与 Agent 技能包以 Alpha 源码提供，本次未向软件包注册表发布。
- 优化 `apps/web` 首屏分包与运行性能：将 `StudioView`、`ExportView`、`SettingsView`、`AssetDetailDialog`、`CommandDialog` 及 `Stage3DViewport` 全部改为 `React.lazy` 按需加载并拆分 `vendor-ui` / `zsx-core` 基础包；搜索输入接入 `useDeferredValue`；抽离 `StudioTimelineController` 消除 `canvas2d` 播放态 10Hz 全画布重渲染。
- 下沉资产选词正交单/多选边界与模态闭环（`@zsx/lexicon` + `@zsx/compiler` + `@zsx/ui` + `apps/web`）：将 14 条非创作型 `SND.SYNTAX.*` 标记为 `lifecycle: "deprecated"`（严守红线 2 永不删改已发布 ID），按正交物理轴精准控制单选替换与多选叠加。
- 加固治理门禁与 CI 工作流（`scripts/classify-change.mjs`、`scripts/validate-data.mjs`、`scripts/build-lexicon.mjs`、`.github/workflows/ci.yml`）：固定全部 GitHub Actions 40 位 Commit SHA，增加底层 4 包单向依赖与零 UI 污染检查、JSON Schema 零漂移校验、16 模型档案完整性校验、原子文件写入及独立 `web-e2e` 任务。

### Fixed
- 严守红线 1（规格层 D4 严禁入词）全链路闭环加固（`@zsx/spec` + `@zsx/lexicon` + `@zsx/compiler` + `apps/web` + `docs/models/hailuo.md`）：
  - 移除 `SpecItemSchema` / `SpecSchema` 冗余 `overrides` 字段；新增 `D4_SPEC_IN_FREETEXT_FORBIDDEN` 硬拦截规则，阻断 `freeText` 与分段提示词中夹带 CLI 参数（`--ar`、`--seed`）、分辨率（`1080p`、`4k`）、帧率（`24fps`）、画幅（`9:16`、`16:9`）或 `SPC.*` 标识；
  - `AiRefineDrawer` 在检出 D4 泄漏且未一键剥离前强制禁用「采用润色结果」按钮；`CompilerPanel` 在 `blocked` 或外部润色覆盖态自动隐藏「零 D4 泄漏已验证」徽章；修正 `hailuo.md` 历史违规示例。
- 补全 16 家模型适配器全槽位投射与重写保真（`@zsx/compiler`）：补齐 `edit`、`speed`、`era`、`texture`、`referencesText`、`inlineExclusions` 与 `other` 槽位跨模型投射；修复 `sanitizeStrictlyPositive` 剥离否定词后残留缺陷名词问题；修复 `applyR4IpStyleRewrite` 误删整段 `freeText` 问题并覆盖 `segments` 分段。
- 修复 `@zsx/lexicon` 构建与注册表边界缺陷：修复 `parseCsv` 空行吞并、`core-parser` 跨配方污染与括号截断、`inheritance.ts` 真实词条 ID 对齐、`registry.ts` 跨层别名污染、`merge.ts` 长度/时长单位锚定与 16 模型完整画像生成，并剥离公开产物中的内部 `sources` 溯源字段。
- 修复 `@zsx/camera` 与 `@zsx/stage3d` 几何与显存缺陷：修复闭合往返轨迹峰值识别与共线 Y 轴重复标签；对齐 `Stage3DScene` / `control-pack` 的 `rollDeg` 旋转符号与近裁剪面截断；稳定化 `Stage3DScene` 错误回调引用避免调参重拉取 VRM；补齐 `SkinnedMesh.skeleton`（`boneTexture`）、`ShaderMaterial` 纹理及 `blob:` URL 释放。
- 修复 `@zsx/ui`、`@zsx/canvas`、`@zsx/timeline` 与 `apps/web` 交互防呆与持久化闭环：
  - `Button` 在 `aria-disabled="true"` 时拦截鼠标与 `Enter`/`Space` 键盘激活；`ElementCard` 禁止取消 `FORCE_LOCK` 锁定项；`ExportView`、`ShotNodeCard`、`ShotFocusDialog` 与 `CommandDialog` 在 `blocked` / `FORBID` 状态下全面封锁导出、复制与选用操作；
  - `@zsx/canvas` 连线与绑定操作接入 `@zsx/compiler` 全量语义防呆预检；`@zsx/timeline` 移除前置静默截断以保留 `R8_DURATION_CLAMPED` 告警并统一标尺与轨道横向滚动容器；
  - `apps/web` 新增 `zsx-active-project-id` 持久化与防抖自动保存（刷新页面自动恢复激活项目）、`resolveShotCompileBindings` 与 `compileProjectSequence` 端口过滤对齐，以及 `zh-CN` / `en-US` 全量翻译键树 100% 对称（消除 `studioD3SyncLabel`、`studioStageMode2D`、`closeDetail` 等漏翻键）。

### Security
- 加固 `apps/web` 开发代理与本地密钥存储安全（`vite.config.ts`、`user-settings.ts`）：服务端 `ZSX_AI_API_KEY` 严格锁定至 `ZSX_AI_BASE_URL`（拒绝携带服务端密钥转发至自定义 `upstreamBaseUrl`），新增同源 `Origin` 校验与环回/链路本地/内网 SSRF 地址拦截；前端 BYOK `apiKey` 默认仅存于当前标签页 `sessionStorage`（需显式开启「记住密钥」才写入 `localStorage`）。
- 加固外部输入边界、URI 协议白名单与脱敏防护（`@zsx/compiler`、`@zsx/ui`、`@zsx/canvas`、`@zsx/stage3d`、`@zsx/mcp`、`apps/web`）：CSV 导出转义公式注入前缀（`= + - @ \t \r`）；图片与模型预览 URL 限定安全协议并校验 VRM 1.0 商用/合规元数据（拦截 NSFW 与 `onlyAuthor` 资产）；词库/项目/参考图导入增加体积上限与逐条 Schema 净化；`@zsx/mcp` 扩展 5 类本地路径脱敏规则并校验 `ZSX_DATA_DIR` 完整性。
