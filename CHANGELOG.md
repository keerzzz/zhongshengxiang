# 变更日志（CHANGELOG）

> 目的：按照 Keep a Changelog 格式记录众生相各版本的标准、词库、模型适配与工程变更。 ｜ 最后更新日期：2026-12-04

本文件格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Added
- 新增非破坏性标准扩展提案 [RFC-0002](./docs/rfcs/0002-shot-subject-groups-and-freetext.md)（`@zsx/spec` + `@zsx/compiler` + `@zsx/mcp` + `apps/web`）：为 `ShotSchema` 补充可选 `subjectGroups`、`freeText` 与 `sceneSpecId` 字段，打通 S1 词库编译台 → S2 分镜工作室 → S4 场记表/清单导出的多主体归属与剧情自由文本保真链路，并重新导出 `packages/spec/schema/` 全部 9 份带原生正则前缀约束的 JSON Schema。
- 新增 6 份图片模型中文档案（[midjourney.md](./docs/models/midjourney.md)、[seedream.md](./docs/models/seedream.md)、[nano_banana.md](./docs/models/nano_banana.md)、[gpt_image.md](./docs/models/gpt_image.md)、[flux.md](./docs/models/flux.md)、[qwen_image.md](./docs/models/qwen_image.md)）并同步修订全部 10 份视频模型档案、6 份内置作业技能与中英双语 `README.md` / `README.en.md`。
- 补齐 `LICENSE-AGPL`（GNU AGPL v3 完整官方正文）、`LICENSE-DATA`（CC BY 4.0 完整授权条款与署名规范）及 `SECURITY.md`（支持版本矩阵、披露响应 SLA 与密钥/路径安全边界）。
- 角色卡片「选择 / 插入」双按钮与多主体编排工作流（`@zsx/compiler` + `@zsx/ui` + `apps/web`）：
  - `@zsx/compiler`：`applyAssetAction` 支持 `D1.ROLE.*` 新建独立主体（`subject-1..N`）或融入当前主体，`composeSubjectIdentity` 支持中文年龄段前置修饰且无重复量词；
  - `@zsx/ui` & `apps/web`：全部 `D1.ROLE.*` 卡片提供「选择 + 插入」双按钮；右栏新增剧情与细节补充框（`freeText`）及「AI 导演流式润色（SSE 双模）」抽屉与确定性 D4 泄漏审计。
- 完成四阶段工作台、词库分类（2+1+1 空间分层 + 分面过滤）、分镜工作室（v0.2）与 2D/3D 导演台（v0.3）核心能力落地：
  - `@zsx/spec` / `@zsx/lexicon` / `@zsx/compiler` / `@zsx/camera`：全套 Zod + JSON Schema 层隔离契约、RFC 4180 CSV 三层漏斗合并管线、四步编译管线与 10 视频 + 6 图片模型适配器、纯数学 6 自由度相机轨迹分析器及 4,351 条词库全量冒烟测试；
  - `@zsx/ui` / `@zsx/canvas` / `@zsx/timeline` / `@zsx/stage3d`：「墨韵片场 / 素纸分镜」Tailwind v4 语义令牌与 shadcn/ui 原语、`@xyflow/react` 轻量分镜画布、16 模型时长自动吸附时间轴、基于 `three@0.174.0` + `@pixiv/three-vrm@3.6.0` 的双出口 3D 替身视口与控制包导出；
  - `apps/web` & `@zsx/mcp`：统一 `AppShell` 无 `#` 路由工作台（`/` 词库、`/studio` 分镜、`/stage3d` 3D、`/export` 场记表与生产清单门禁、`/settings` 设置台）、Playwright Chromium + SwiftShader 端到端测试套件，以及支持 4 大标准工具的 `@zsx/mcp` Server。

### Changed
- 调整 `@zsx/compiler` 四步编译管线执行顺序为 `expandRecipes → routeModel → validateGuardrails → renderModel`，使废弃模型（如 `sora_2`）先路由至替代模型再执行目标模型防呆校验；统一 `cardinality.ts` 与 `rules.ts` 人类特征融合逻辑；规范化多版本 `params.model`（`seedance-2.5`、`wan-3.0`、`viduq3`、`kling-4.0`/`kling-3.0`、`veo-3.1-generate-001`/`veo-3.0-generate-001`）。
- 完善可发布包元数据与 v0.1 边界声明：移除 `@zsx/{spec,lexicon,compiler,camera,mcp}` 的 `"private": true` 并配置导出清单；将尚未进入 v0.1 实现范围的 `apps/{desktop,mobile}` 与 `integrations/{python,comfyui,skills-pack}` 显式标注为 `Planned Skeleton (v0.2)`，移除空占位文件并替换为真实 `@zsx/spec` 契约单测。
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
