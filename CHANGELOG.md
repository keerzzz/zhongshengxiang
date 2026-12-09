# 变更日志（CHANGELOG）

> 目的：按照 Keep a Changelog 格式记录众生相各版本的标准、词库、模型适配与工程变更。 ｜ 最后更新日期：2026-11-30

本文件格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Added
- 2D 分镜画布与 3D 导演机位首期保真升级（Phase 1A，`@zsx/spec` + `@zsx/compiler` + `@zsx/canvas` + `@zsx/stage3d` + `apps/web`，见 [RFC-0002](./docs/rfcs/0002-studio-canvas-stage3d-fidelity.md)）：
  - **帧图真实可用**：移除 `StudioView` 无文件时伪造 `zsx://studio/...` 占位图的路径，接入真实文件选择器上传本地图片并生成 DataURL，在镜头卡直接渲染缩略图，取消选择不留空卡且不触发 `@Image1` 幻觉；上传入口增加二进制结构与浏览器解码（`createImageBitmap` / `naturalWidth > 0`）校验，损坏图片（如 8 字节截断 PNG 头）被拦截并保留原图；修复默认工程同 ID 异步恢复覆盖与重载连线竞态（`hydrationRevision` + `lastEmittedBindingsRef` + `hydratedSyncId` 同步护栏），确保重载后再编辑不丢失原首帧与连线；
  - **角色单一事实源（SSOT）与有效规格一致**：2D 画布新建角色包直接写入 `project.characters`；3D 舞台演员解析先按画布资产卡 `characterPackId` 定位角色包，单绑某角色时不误摆未绑定角色；`@zsx/compiler`（`packages/compiler/src/sequence.ts`）导出共享单一事实源 `isUsableImageUri` / `isLegacyPlaceholderImageUri`（统一拦阻 `zsx://canvas-asset/`、`zsx://shot-last-frame/` 等旧占位 URI，避免生成 `@Image1` 并在 S2 标记「旧占位 · 需重新绑定」）、`resolveShotContinuityFrameUri`（续镜优先继承来源镜最新显式绑定尾帧再回退控制包）与 `resolveEffectiveShotSpecs`（S2 端口/检查器/单镜编译与 S4 整片导出一致继承 `project.defaultSpecs`）；
  - **3D 可互换观察主视口 + 导演监视器 PiP 与机位持久化**：`@zsx/stage3d` 默认采用「观察主视口 + 右上角目标画幅导演监视器 PiP（含三分线与等效焦距读数）」，移动观察视角不改拍摄机位，点击小窗可主副互换直接构图（窄屏支持收起）；按容器可用尺寸精确计算目标画幅内接安全框（`computeInscribedFrameRect`，消除 `4×7.11px` 塌缩）、按精确比例计算小窗投影视口（`computePipProjectionSize`，`9:16` 精准投影为 `108×192`，控件外框与投影画幅分离），并在导演主视口通过 `computeCanvasFovForSafeFrame` 按目标画幅与画布纵横比补偿 Three.js 画布垂直 FOV（支持工程协议的 5°–170° 镜头；快照与保存保留镜头自身的 `fovDeg`），确保横屏（`16:9` / `21:9`）与竖屏（`9:16`）边缘演员在主视口安全框与 PiP 中的入画/出画与归一化坐标一致；修复首尾帧保存丢失 `fovDeg` 的问题并补充精确坐标/朝向/FOV 数值输入与切镜条（切镜保留同一 WebGL2 上下文）；现有 2D 投影控制包显式标注「2D 投影示意图」（真实深度/彩色渲染留待下期 B）；
  - **2D 叙事场次分组 + 4 列网格 + 显式改序**：`@zsx/spec` 新增 `NarrativeSceneGroupSchema`、`Shot.narrativeSceneId`、`Project.narrativeScenes` 与 `StageBlockingActor.bodyParams`；`@zsx/canvas` 支持按叙事场次独立分组（共用同一 `SceneSpec` 的两场戏不自动合并，旧项目未分场落入「未分场」）、默认桌面每行 4 镜、停靠式顶部工具栏与低缩放总览；拖卡只改布局，点击「将此排列应用到时间轴」弹出新旧镜号对照确认并支持一步撤销改序，素材与连续性引用始终跟随原镜头；
  - **确定性验证**：全仓 `pnpm lint`（0 警告 0 错误）、`pnpm validate:data`、无缓存 `turbo run build typecheck test --force`（36/36 任务，`@zsx/compiler` 41/41、`@zsx/stage3d` 14/14、`@zsx/web` 60/60）与 Playwright Chromium 端到端 21/21（覆盖 F1–F8 及 `16:9`/`9:16` 主副视口取景一致性回归）全部通过。
- 资产工作台 Stage 1 + Stage 2 跨阶段显式绑定联动与多主体归属保真闭环（`@zsx/compiler` + `@zsx/ui` + `apps/web`）：
  - `@zsx/compiler`（`packages/compiler/src/sequence.ts`）：新增 `buildSubjectGroupFromCharacterPack` 并在 `compileProjectSequence` 中按绑定顺序为每个 `CharacterPack` 重建结构化 `subjectGroups` 传入单镜编译，使多名共享性别锚点但职业/造型不同的角色在 S4 导出与 S1 预览完全一致；修复旧版画布资产节点（`asset.id === cardId` / `edge.source === cardId`，无显式 `characterPackId` / `sceneSpecId`）的静态 `asset.elementIds` 陈旧快照污染，确保已绑定镜头实时读取 `CharacterPack` / `SceneSpec` 最新词条，未绑定的词条副本保持不变（仅涉及多镜序列层拼装，未修改 10 视频 / 6 图片模型适配器语法模板与 `docs/models/*`，10 模型 Golden 回归 `10/10` 保持不变，总计 40/40 单测通过）；
  - `@zsx/ui` & `apps/web`：上线常驻 L0 创作者导航（默认 `D1 人物与动作`）、单按钮当前主体作用域、`<dialog>` 顶层 Radix `Select` 与本地优先参考图上传、独立「本项目资产」页（显式区分「载入词条副本」与「绑定到镜头」、就地编辑同步绑定镜头、旧连线引用删除保护）及 S1 多主体发送至新镜头自动打包绑定引导弹窗。

### Added
- 角色卡片「选择 / 插入」双按钮与多主体编排工作流（`@zsx/compiler` + `@zsx/ui` + `apps/web`）：
  - `@zsx/compiler`：`applyAssetAction` 对 `D1.ROLE.*` 的 `select` 动作支持回填无主干占位或持续新增独立主体（`subject-1..N`），`insert` 动作仅在当前激活主体内替换同轴属性；`composeSubjectIdentity` 中文融合支持年龄段（`D1.ROLE.HUMAN.AGE.*`）前置修饰，确保「男性 + 壮年」稳定输出「一位三十多岁的男人」且无重复量词；
  - `@zsx/ui` & `apps/web`：移除「单选」按钮文案，全部 `D1.ROLE.*` 卡片提供「选择（新建主体）+ 插入（融入当前主体，空态置灰禁用）」双按钮；右栏新增剧情与细节补充框（`freeText`）及「AI 导演流式润色（SSE 双模）」抽屉与 D4 泄漏自动审计。

### Fixed
- 完成全分类（`D1.ACT` / `D2` / `D3` / `SND` / `RCP`）P0–P2 本体归属、互斥槽位与配方模板修复（`@zsx/lexicon` + `@zsx/compiler` + `apps/web`）：
  - `@zsx/lexicon`：为 2 条核心防呆配方 `RCP.ai_baby_podcast`（AI 萌娃播客）与 `RCP.miniature_world`（微观小人国）补齐纯净双语 `native_templates.default.fallback_prompt`（含 `{subject}`）及构成要素绑定，并重建全量 `data/generated/`（114/114 激活配方均有可用提示词）；
  - `@zsx/compiler`：新增独立 `"audio"` 作用域收口 `SND.MIX` / `SND.MOOD` / `SND.MUSIC` / `SND.AMB` / `SND.SFX` / `SND.ASMR` 及全局旁白与多角色对白 `SND.VOICE.*`，补全 `SND.MIX.silent` / `no_bgm` 自动替出互斥；将 `D2.SCENE`、`D1.ACT.MOTION_QUALITY` 6 子轴、`D3.MOVE.STATIC`（与动态运镜互替）以及 `D2.TIME.GROUP` / `D3.CAM.GROUP` / `D3.LIGHT.GROUP` / `D3.COLOR.GROUP` 核心物理单槽接入互斥规则；将 `D3.MAT.*` / `D3.LOOK.*`（除 `D3.LOOK.MONO`）归类为镜头质感附件；将 `D1.ACT.INTERACT.*` 双人/群像互动收口为全局互动附件；修正 `classifyElementSlot` 使 `D2.FX.*`、`2.3_atmosphere` 与 `SND.MUSIC/MOOD/MIX` 准确落入对应编译槽位；
  - `apps/web`：右栏已选树新增独立「声音与配乐」与「多主体互动」分组，修正 `D3 镜头` 骨架状态灯仅由 `D3` 镜头主干点亮（不被声音或质感附件误触发）。

### Fixed
- 修复配方核心双语提示词构建与编译展开（`@zsx/lexicon` + `@zsx/compiler` + `scripts/validate-data.mjs` + `apps/web`）：
  - `@zsx/lexicon` + `scripts/validate-data.mjs`：新增 `sanitizeRecipePromptText` 清洗 `recipes.csv` / `recipes_permodel_long.csv` 中的 `[整体设定]` / `5秒，9:16竖屏` / `overall_soundscape: (见声音列...)` 等 D4 与备注文本，写入纯净双语 `fallback_prompt.{zh,en}` 与 `"default"` 后备条目并在 `validate-data.mjs` 加入配方 D4 泄漏及备注校验（12/12 单测通过）；
  - `@zsx/compiler`：新增 `resolveRecipeFallbackPrompt` 并在 `collectNormalizedSlots` 展开激活配方的核心提示词、将 `{subject}` 自动替换为已选主体（或默认「画面中的主体」/`the subject`）且执行 R4/R11 净化（如 `RCP.027`「毒液变身」跨 16 模型稳定输出共生体变身文案；34/34 单测通过）；
  - `apps/web`：`AssetDetailDialog.tsx` 为配方补充双语标准提示词展示并同步 16 模型实时对比预览（27/27 单测与 10/10 Playwright 端到端通过）。
- 修复 `@zsx/compiler` 多版本 `params.model` 拼接遗漏：`kling.ts` 非 4.0 分支补充 `kling-` 前缀输出 `kling-3.0`，`veo.ts` 改为按 `ctx.modelVersion` 输出 `veo-3.0-generate-001` / `veo-3.1-generate-001`（补充多版本回归单测，30/30 通过）。
- 修复 `@zsx/lexicon` 与 `@zsx/compiler` 词库覆写污染及英文告警直出问题：
  - `@zsx/lexicon` + `scripts/validate-data.mjs`：在 `merge.ts` 新增 `isMetaAnnotationText` 清洗规则（移除调研备注、`camera_control ... or prompt`、`…` 占位符等元文本污染，使全库 4,351 条词条 37,959 条模型覆写 0 污染并重建本地 `data/generated/`，同时清洗公开 `sample-lexicon.json` 对应样例并在 `validate-data.mjs` 增加 `[POLLUTED_OVERRIDE]` 确定性拦截）；
  - `@zsx/compiler`：按 `input.language`（界面语言而非目标模型首选语言）全量中英双语化 11 家适配器与 4 段编译管线（`expand-recipes` / `guardrails` / `route` / `rules`）的全部告警与阻断说明（29/29 单测通过）；
  - `apps/web`：`CompilerPanel` 默认隐藏大写规则码前缀（仅在 `/settings` 开启开发者模式时展示），并在 `StudioView` 同步本地化 `@zsx/timeline` 产生的时长钳制告警（24/24 Vitest 单测与 10/10 Playwright 端到端通过）。
- 修复 `@zsx/compiler` 可灵适配器（`packages/compiler/src/adapters/kling.ts`）多主体拼接与空段头缺陷：中文/英文主体槽分别以 `、` / `, ` 连接、外观槽以 `，` / `, ` 连接，并在 `[Overall Settings]` / `[Audio]` 无实际内容时自动省略空段头（补充回归单测，27/27 通过）。

### Added
- 完成面向可用性与闭环体验的四阶段工作台升级（`@zsx/ui` + `@zsx/canvas` + `apps/web`）：
  - `@zsx/ui`：`ElementCard` 新增 `showSemanticId`（默认隐藏）与可选 `16:9` `previewImage` 预览槽位及垂直居中对齐修复；`SupportMatrixBadge` 支持点击交互与模型本地化标签映射；`NativeDialog` 新增 `headerActions` 与固定 `footer` 槽位（16/16 单测通过）；
  - `@zsx/canvas`：导出中文端口映射 `CANVAS_PORT_LABELS`，支持共享资产与参考图节点选中回调（`selectedAssetId` / `onSelectAsset`）、`showSemanticIds` 控制、移除 `ShotNodeCard` 底部无效纯文本端口行，并补充镜卡复制/复制镜头/3D 预演/删除快捷操作条（7/7 单测通过）；
  - `@zsx/stage3d`：落地 4 项 Three.js 工程护栏——精确锁死 `three@0.174.0` / `@react-three/fiber@9.8.2` / `@react-three/drei@10.7.9` / `@pixiv/three-vrm@3.6.0` 版本；拆出纯 TS 子出口 `@zsx/stage3d/headless` 与独立视口 `@zsx/stage3d/viewport`；新增 `disposeObject3D` 递归显存回收与 `webglcontextlost` / `webglcontextrestored` SVG 降级恢复护栏，保持与 `@zsx/camera` 的渲染后端可替换边界（10/10 单测通过）；
  - `apps/web`：收口左侧导航轨底部入口至 `/settings` 全页设置台（语言/主题/开发者语义 ID 开关/默认模型与多版本偏好/词库 JSON 导入与版本检查）；L3 孙分类改为 `flex-wrap` 自动换行（默认 12 项 + 展开全部）并为维度与分面按钮补齐悬浮提示；新增槽位单选替换与多选叠加互斥校验（`selection-cardinality.ts`）；重构全交互式 `AssetDetailDialog`（移除多余全库 `← / →` 翻页，保留 16 模型本地实时对比与一键同步、双语标准提示词分栏复制、配方要素下钻、折叠元数据与吸底 `+ 选用`）；右栏 `CompilerPanel` 将已选要素置顶并支持点击看详情，新增桌面端可折叠右侧编译台与隐藏态自动浮出的底部悬浮预览 `SelectionDock`；升级 `/studio` 为 3 标签精准要素库与「镜头 / 共享资产 / 参考图」分化节点检查器，并在编译栏增加「追加到当前镜头」；基于 `@zsx/stage3d/viewport` + `React.lazy` 实现 3D 视口按需懒加载（实测首屏 `index` 主包由 `2,338.7 kB` 降至 `1,210.16 kB`，`Stage3DViewport` 拆为 `1,125.92 kB` 独立分包；23/23 Vitest 单测与 10/10 Playwright 端到端通过）。

### Changed
- 下沉并校准资产选词正交单/多选边界与图片/视频模态闭环（`@zsx/lexicon` + `@zsx/compiler` + `@zsx/ui` + `apps/web`）：
  - `@zsx/lexicon`：按红线 2 将 14 条非创作型 `SND.SYNTAX.*` 模型语法文档标记为 `lifecycle: "deprecated"`（保留 ID 不删除，前端默认仅展示 4,337 条 `active` 词条；11/11 单测通过）；
  - `@zsx/compiler`：新增单一事实源模块 `pipeline/cardinality.ts`（`getExclusiveSlotGroup` / `toggleElementSelection` / `mergeElementSelections` / `isElementApplicableToModality`），纠偏 `D2.TIME` / `D3.SHOT` / `D3.COLOR` 粗暴整类单选误杀，改按正交物理轴精准约束单选替换并保留多角色/多场景加选自由（33/33 单测通过）；
  - `@zsx/ui` & `apps/web`：删除前端重复互斥表改为薄消费 `@zsx/compiler`，`ElementCard` 与详情弹窗显性区分 `单选` / `替换` / `+ 选用`，切到 6 家图片模型时为纯视频/声音词条提供「仅视频生效」柔和提示与可选「仅看图片适用」筛选（不硬锁跨模态复用；`@zsx/ui` 17/17、`@zsx/web` 26/26 与 Playwright 10/10 通过）。
- 优化首页三列心智分区与模型版本联动（`apps/web`）：将原本错置于左栏底部的 D4 折叠输出规格条迁移至右侧 `CompilerPanel` 模型区正下方（左栏回归纯粹分类目录树），移除标题栏孤立的 `v2.5` 下拉框，通过 `getModelDisplayLabel` 解耦品牌名与版本号并在 `compiler-model-switcher` 底部嵌入随选中模型联动的多版本分段切换条（同步更新模型按钮标签、`Params JSON`、编译器版本门禁与 `/settings` / `⌘K` / 详情弹窗；25/25 Vitest 单测与 10/10 Playwright 端到端通过）。
- 对齐 `DESIGN.md` 与 `AGENTS.md` §5 协议落地的组件库与多语言全量重构：
  - `@zsx/ui`：基于 `@radix-ui/react-{slot,select,tabs,switch,tooltip}` 与 `cva` 补全 7 个标准 shadcn/ui 原语（`Button` / `Input` / `Badge` / `Select` / `Tabs` / `Switch` / `Tooltip`），移除未使用占位类型 `UiComponentToken`，并全面修复 `ElementCard`（去除中英双行堆叠改为严格单语展示）、`GuardrailBadge`、`SupportLevelDot`、`SupportMatrixBadge` 英文写死问题（10/10 单测通过）；
  - `apps/web`：以正式 `i18next` + `react-i18next` 替换手写 `WEB_MESSAGES`（支持 `localStorage` 持久化、`<html lang>` 与 `document.title` 同步、清理模型名称与画布端口枚举混排），全面替换为 `@zsx/ui` 原语 + `cmdk`（`CommandDialog`）+ `@tanstack/react-virtual`（`ElementGrid` 虚拟滚动替换 48 条手动分页）并删除相关死代码（15/15 单测与 8/8 Playwright 端到端验收通过）。
- 重构 Web 端统一外壳与无 `#` 路由（`@zsx/ui` + `apps/web`）：启用 `AppShell` 左侧固定 `56px` 导航轨（`/` 词库、` /studio` 分镜、`/stage3d` 3D 及底部导入/中英/主题工具），将顶栏收口为单行 `48px` 上下文条并移除分镜次级重复工具栏，使用原生 History API 替代 `#` Hash 路由（保留 `/#/studio` 等旧链接自动重定向清理），并同步更新 `DESIGN.md`。
- 升级 `AGENTS.md` 协作根协议：纳入第一性原理、十二荣十二耻、四大拒绝、五步闭环、四条核心执行约束（验证反馈/根因收敛/按需防御/按需抽象）、元规则、极致减法/方案对冲及表达规范，并同步已定项目基线（三元协议、6 家图片模型、VRM 策略、方案 5A 与四层双语）。

### Fixed
- 修复 `packages/compiler` Vidu 模型适配器遗漏渲染 `@1` / `@2` 参考图槽位文本的问题（`packages/compiler/src/adapters/vidu.ts`）。
- 修复 `apps/web` 本地完整词库加载覆盖 Starter 演示要素的问题（`mergeLocalWithStarterBundle` 按 ID/alias 去重合并），并修复 `StudioView` 左栏全量渲染与校验卡顿（改为 `40` 条分页增量校验）及 `Stage3DViewport` 外传 `aspectRatio` 实时同步。

### Added
- 落地词库列表「方案 A（2+1+1 空间分层）+ 方案 B（分面过滤与已激活筛选芯片栏）」融合设计：
  - `@zsx/ui`：基于 `@radix-ui/react-{collapsible,popover}` 与语义地标新增 `Collapsible`、`Popover` 与 `Breadcrumb` 标准原语（13/13 单测通过）；
  - `apps/web`：新增 `apps/web/src/utils/taxonomy.ts` 以 2 段语义前缀归并 `core`/`extended` 双树分裂并实现排除自身分面计数；左栏重构为 L0 维度（含独立 `配方` 目录浏览全部 114 配方）+ 2 级 `Collapsible` 树 + 自动解锁展开的折叠式 D4 规格区；中栏新增 `LibraryFilterHeader.tsx`（面包屑 + 搜索 + 虚线分面 `Popover` + L3 孙分类胶囊 + Active Filter 芯片栏 + 网格/紧凑列表切换）与 `RecipeGrid.tsx`，`ElementGrid.tsx` 支持双视图密度与虚拟化 L3 分组标题（17/17 单测与 9/9 Playwright 端到端测试通过）。
- 新增 `@zsx/compiler` 资产与模型绑定保真回归测试套件（`packages/compiler/src/index.test.ts`）：覆盖 16 模型独立 `overrides`、Hailuo / PixVerse / Luma / Kling `api_param_bindings`、Kling / Seedance / Wan / Vidu 多模态 `canonicalOverrides.references` 及 Veo 参考图锁 8s、10 视频与 6 图片模型模态分化及零 D4 泄漏校验（26 项单测通过）。
- 打通 `apps/web` 分镜工作室共享画布资产连线至 `@zsx/compiler` 实时编译输入（`resolveShotCompileBindings`）：支持 `asset`/`image`/`prompt`/`recipe` 连线自动并入 `elementIds`/`recipeIds`/`canonicalOverrides.references`/`hasReferenceAssets`，在右栏检查器展示「画布连线共享资产」面板、快捷连入参考图、一键断开连线与 Veo 8s 时长自动同步，并新增 Vitest 集成测试与第 6 项 Playwright 端到端验收（6/6 通过）。
- 新增 `@zsx/web` Playwright 真实浏览器端到端验收套件（`apps/web/playwright.config.ts`、`apps/web/e2e/workbench.spec.ts`）：在真实 Chromium + SwiftShader WebGL 下覆盖 v0.1 全量词库/剪贴板/跨模型 `<dialog>`/`⌘K`/主题切换/`FORBID` 与 `blocked` 拦截、v0.2 分镜画布/时间轴钳制与真实 IndexedDB 持久化、v0.3 3D 导演台运镜回写与 PNG 控制包像素尺寸校验（5/5 通过）。
- 完成 Sprint 6 `@zsx/camera`、`@zsx/stage3d` 与 `apps/web` v0.3 2D/3D 导演台落地：
  - `@zsx/camera`：实现零 DOM / 零 Three.js 的纯数学 6 自由度相机轨迹分析器（希区柯克变焦、环绕轨道、推拉/横移/升降、摇/俯仰/滚转/变焦、R2 定量速度定级、9 档景别与俯仰/荷兰角机位），严格映射至已注册的 42 条标准 D3 元素 ID，定义 `ControlPackManifest` 规范并附 13 项 Vitest 单测；
  - `@zsx/stage3d`：基于 `three` + `@react-three/fiber` v9 + `@react-three/drei` v10 + `@pixiv/three-vrm` v3 实现全年龄多体型 VRM 1.0 参数化替身与 OpenPose 18 关键点推导、WebGL 与无头 SVG 双模预演视口、`exportControlPack`（首尾帧/OpenPose/深度图尺寸与画幅精确匹配），及 7 项 jsdom 单测；
  - `apps/web` v0.3：在 `StudioView` 集成「2D 分镜画布 / 3D 导演台 / 2D+3D 分屏」视图切换、时间轴与 3D 预演同步、基于 `@zsx/camera` 识别结果自动校验回写镜头 D3 要素并重编提示词，及 9 项集成单测。
- 完成 Sprint 5 `@zsx/canvas`、`@zsx/timeline` 与 `apps/web` v0.2 分镜工作室落地：
  - `@zsx/canvas`：实现基于 `@xyflow/react` + `zustand` 的轻量分镜画布（仅跨镜头共享角色包/参考图/全局风格/配方拉线）、8 端口连线校验矩阵、`validateDropElementOnShot` 配方 `FORBID` / `SPC.*` 拖放前置拦截及 6 项 jsdom 单测；
  - `@zsx/timeline`：复用 `@zsx/compiler` 实现全 16 模型时长规则与自动钳制引擎（离散吸附与 Veo 参考图锁 8s）、自研 `<canvas>` 刻度标尺、默认 `44px` 紧凑条可展开多轨关键帧的 `TimelinePlayer`（支持 `readOnly` 只读态）及 7 项 jsdom 单测；
  - `apps/web` v0.2：集成「词库编译台 / 分镜工作室」顶栏视图切换与 Hash 路由同步、`LocalProjectStore`（IndexedDB + `localStorage` 降级与 `ProjectSchema` 校验）、「古镇雪夜橘猫」三镜示范项目、`StudioView` 画布/时间轴/右侧实时编译器联动，及 7 项 v0.1+v0.2 集成单测。
- 完成 Sprint 4 `@zsx/ui`、`apps/web` v0.1 与 `@zsx/mcp` 核心落地：
  - `@zsx/ui`：建立「墨韵片场 / 素纸分镜」Tailwind CSS v4 `light-dark()` 语义令牌、无硬编码色值 `AppShell` / `DimensionBadge` / `SupportMatrixBadge` / `GuardrailBadge` / `ElementCard` / 原生 `<dialog>` `NativeDialog` / `ThemeToggle` 组件及 6 项 jsdom 单测；
  - `apps/web` v0.1：实现 React 19 + Vite 三列实时编译工作台（左栏筛选与 D4 隔离参数区、中栏防呆分页网格与配方 `FORBID` 45% 置灰禁用、右栏 16 模型切换与 `@zsx/compiler` 实时输出、`⌘K` 快速命令与详情弹窗）及 4 项 jsdom 集成测试；
  - `@zsx/mcp`：实现基于 `@modelcontextprotocol/sdk` 的 stdio MCP Server 与 4 大标准工具（`search_elements`、`compile_prompt`、`get_recipe`、`list_models`），支持本地完整词库与公开 Golden Fixture 无缝降级加载、路径脱敏及 12 项协议/编译单测。
- 完成 Sprint 3 `@zsx/compiler` 核心实现：实现四步编译管线（`expandRecipes → validateGuardrails → routeModel → renderModel`）、全部 6 类防呆拦截、R1–R12 归一化规则、10 视频 + 6 图片模型独立适配器及 22 项 Golden / D4 红线回归单测。
- 完成 Sprint 2 `@zsx/lexicon` 核心实现与数据管线：实现 RFC 4180 CSV 解析、四维 ID 映射（剥离 18 条 `AV.RATIO.*` 至 `SPC.RATIO.*`）、`core`/`extended` 三层漏斗合并与树状规则继承、`LexiconRegistry` 检索注册表、公开 Golden Fixture 及全量 `scripts/validate-data.mjs` 校验器。
- 完成 Sprint 1 `@zsx/spec` 核心实现：定义 Element / Spec / Recipe / CharacterPack / Shot / Project / CanonicalPrompt / ModelProfile 全套 Zod Schema 与层隔离强校验，并导出 9 份标准 JSON Schema 至 `packages/spec/schema/`。
- 新增企业级 Git 分级提交流程：`scripts/classify-change.mjs`（Tier 0/1/2 自动分级与治理门禁）、`.github/CODEOWNERS`、升级版 `.github/PULL_REQUEST_TEMPLATE.md` 与分层 CI `.github/workflows/ci.yml`。
- 初始化众生相 monorepo 骨架（pnpm workspace + Turborepo + TypeScript strict + Vitest + Oxlint）。
- 建立 `AGENTS.md` 根协议与全部 `packages/*`、`apps/*`、`integrations/*` 子协议及 API 类型草案。
- 迁入 `docs/PRD.md`、`docs/ARCHITECTURE.md`、`docs/STANDARD.md`、`docs/CONTEXT_SUMMARY.md`。
- 完成 `docs/design/` 四份设计文档（`DESIGN_SYSTEM.md`、`IA_AND_PAGES.md`、`INTERACTION_SPEC.md`、`WIREFRAMES.md`）。
- 新增 5 条架构决策记录 `docs/decisions/0001`–`0005`、RFC 模板 `docs/rfcs/0000-template.md` 与 `docs/glossary.md`。
- 整理产出 10 个视频模型档案 `docs/models/`（kling、seedance、hailuo、vidu、wan、pixverse、veo、runway、luma、pika）。
- 新增 6 个智能体技能 `skills/*`（add-element、add-model-adapter、add-recipe、compile-prompt、data-pipeline、release）。
- 迁入 `data/raw/` 全部只读 Phase 2 CSV 源数据及 `scripts/validate-data.mjs` 占位脚本。
- 新增 `LICENSE`（Apache-2.0 核心/集成）、`LICENSE-AGPL`（AGPL-3.0-only 工作台/应用壳）、`LICENSE-DATA`（CC BY 4.0 数据）、社区治理文档与 `.github/` 模板及 CI 工作流。
- 新增 `DESIGN.md`（公开简化版 UI 与三端设计总览）与 `README.en.md`（英文开源门面，与 `README.md` 互链）。
- 落实方案 5A：公开仓库仅托管协议规范、标准与模型档案，内部设计/决策与 `data/raw/` 保留于本地归档。
