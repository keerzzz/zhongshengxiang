# 众生相 ZhongShengXiang

**简体中文** | [English](./README.en.md)

> 目的：众生相开源项目的总览入口、核心定位、16 模型支持矩阵、模块就绪状态、仓库目录结构与快速开始指南及软件与数据许可。 ｜ 最后更新日期：2027-01-01

> **AI 短剧的「人物 + 镜头」编译层**：一次设定角色、表演、场景与镜头，编译成跨视频/图片模型可直接执行的提示词、结构化 API 参数与控制图规格。
> Open asset standard & model-neutral compiler for AI short drama — characters, performance, scenes and camera.

众生相是一个开源基础设施项目，面向 **AI 短剧 / 漫剧创作者**、**独立工作室**与**开源工作流开发者**。它把「角色、表演、场景、美学镜头、声音」拆解为可复用的标准化资产，在工作台、分镜画布与时间轴上编排成镜头序列，最终**输出各家模型专属语法的提示词、结构化参数与控制包**。

主流生成平台（可灵、即梦、海螺、Veo、Midjourney 等）的资产与语法彼此割裂。众生相不重造生成模型，只做模型之上的**中立、开放、可迁移编译层**；并严守最高架构红线——**语义与结构解耦：规格层（D4）严禁进入提示词正文**。

---

## 我们和其他项目有什么不同

- **可嵌入的编译层**。面向 Jellyfish、DramaClaw、OpenMontage 等短剧工作台，众生相提供 npm 包、JSON Schema 和 MCP Server。Python SDK、ComfyUI 自定义节点和外部 Agent 技能包已提供 Alpha 源码。
- **面向视频叙事的参数化 3D 替身与镜头几何**：不同于静态姿势图库，众生相支持全年龄多体型 VRM 3D 替身摆位，并将 3D 相机关键帧确定性编译为 D3 运镜词与首尾帧控制图规格。
- **确定性防呆与跨模型重写**：每个元素具备不可变语义点分 ID、16 模型支持度矩阵及 `FORCE_LOCK` / `FORBID` 防呆规则（自动完成时长画幅钳制、零否定词正向改写、防字幕台词格式化与参数冲突阻断）。

详见 [docs/STANDARD.md](./docs/STANDARD.md) 资产标准、[DESIGN.md](./DESIGN.md) 界面设计规范与 [docs/glossary.md](./docs/glossary.md) 术语表。

---

## 模块状态总览

| 模块 / 包名 | 说明 | 当前状态 | 软件许可 |
|---|---|---|---|
| `@zsx/spec` | `zsx-spec` 四层架构 Zod 定义、层隔离校验与 JSON Schema 导出 | **v0.1 Ready** | MIT |
| `@zsx/lexicon` | 词库合并引擎（`core` + `extended` 三层漏斗）、检索索引与公开基准词库 | **v0.1 Ready** | MIT |
| `@zsx/compiler` | 四步编译管线、防呆规则引擎与 **10 视频 + 6 图片（16 模型）**适配器 | **v0.1 Ready** | MIT |
| `@zsx/camera` | 3D 相机关键帧路径几何分析、标准运镜词推导与控制图通道契约 | **v0.1 Ready** | MIT |
| `@zsx/ui` · `@zsx/canvas` · `@zsx/timeline` · `@zsx/stage3d` | 「墨韵片场 / 素纸分镜」双主题组件库、轻量资产连线画布、时间轴播放器与 R3F/VRM 3D 舞台 | **v0.1 Ready** | MIT |
| `apps/web`（`@zsx/web`） | Web 全功能三列实时编译工作台（支持多角色分组、配方锁禁、多模型对比与本地持久化） | **v0.2 Beta** | MIT |
| [`integrations/mcp`](./integrations/mcp/README.md)（`@zsx/mcp`） | `zsx-mcp` 通过 stdio 提供查词、配方查询、16 模型列表和提示词编译四个工具，错误信息中的宿主机路径经过脱敏 | **v0.1 Ready** | MIT |
| `apps/desktop` | Tauri 2 桌面壳，提供系统钥匙串、原生选择文件和原子保存。付费派发关闭 | **v0.2 Beta · Windows / macOS / Linux** | MIT |
| `apps/mobile` | Android 与窄屏 Web 端，提供词库、配方复制、分镜和只读时间轴预演 | **v0.2 Beta · Android / Web** | MIT |
| [`integrations/python`](./integrations/python/README.md) | 离线校验 JSON 结构、查询公开词库样例。编译需显式配置 MCP stdio 服务 | **v0.2 Alpha** | MIT |
| [`integrations/comfyui`](./integrations/comfyui/README.md) | 四个离线节点支持选词、读取配方约束、导入预编译结果和控制图。工作流诊断只解析，不执行 | **v0.2 Alpha** | MIT |
| [`integrations/skills-pack`](./integrations/skills-pack/README.md) | `zsx-director` 使用上述四个 MCP 工具。四个目标宿主的安装验收状态均为 `experimental` | **v0.2 Alpha** | MIT |

本次仅提供这三个 Alpha 集成包的源码，不发布到软件包注册表。

---

## 支持的模型矩阵（16 个模型适配器 · v0.1 已就绪）

### 视频生成模型（10 家）
- [可灵 Kling 4.0 / 4.0 Flash](./docs/models/kling.md) · [即梦 / Seedance 2.5 / 1.5 Pro](./docs/models/seedance.md) · [海螺 Hailuo / MiniMax H3](./docs/models/hailuo.md) · [Vidu Q3](./docs/models/vidu.md) · [通义万相 Wan 3.0](./docs/models/wan.md)
- [PixVerse V6-max / V6](./docs/models/pixverse.md) · [Google Veo 3.1](./docs/models/veo.md) · [Runway Gen-4.5](./docs/models/runway.md) · [Luma Ray 3.2](./docs/models/luma.md) · [Pika H3 Flex](./docs/models/pika.md)

### 图片与首帧生成模型（6 家）
- [Midjourney v7](./docs/models/midjourney.md) · [即梦图片 Seedream 4.0](./docs/models/seedream.md) · [Nano Banana (Gemini Image)](./docs/models/nano_banana.md) · [GPT Image (`gpt-image-1`)](./docs/models/gpt_image.md) · [FLUX (`flux-1.1-pro`)](./docs/models/flux.md) · [千问图像 Qwen-Image](./docs/models/qwen_image.md)

词条可按模型标注 `native`（原生参数）、`prompt`（正文表达）、`prompt-weak`（表达效果不稳定）或 `unsupported`（不支持）。资产库单列未标注项，编译器汇总提示 `SUPPORT_UNANNOTATED`，请核对输出。该提示本身不影响交付。已退役模型（如 `sora_2`）通过 `LIFECYCLE_FALLBACK` 路由至可用模型。

---

## 资产四维正交体系

- **D1 主体与动作**：全年龄多体型人类、动物、幻想生物、机器人、二次元与群体锚点 · 服化道配件 · 12 大类表演与微表情（支持 `subjectGroups` 多角色防串色分组）
- **D2 世界与时空**：空间场景 · 时代背景 · 时间与天象氛围 · 物理与视觉特效元素
- **D3 美学与视听（6 个独立正交字段）**：`3.1` 美术风格 · `3.2` 题材与情绪 · `3.3` 光影设计 · `3.4` 色彩与调色 · `3.5` 摄影与运镜（景别/机位/运镜/光学/构图/变速/转场） · `3.6` 画质介质与肌理
- **声音（`SND`）**：BGM 配乐 · 环境音与物理拟音 · 人声与对白 · ASMR（独立槽位，静音或图片模型编译时自动剥离并提示）
- **D4 生产与规格（`SPC`，严禁进入提示词正文）**：输入模式（`t2v`/`i2v`/`flf2v`/`t2i` 等）、模型路由、画幅、时长帧率、分辨率、工程复用、音轨规格、版权与内容合规（仅映射为 API `params` 与风控门禁；唯一受控尾部 CLI 序列化特例见 [Midjourney 档案](./docs/models/midjourney.md)）

---

## 仓库结构

```text
zhongshengxiang/
├── AGENTS.md                  # 根智能体与贡献者协作协议（必读）
├── CLAUDE.md                  # 指向 AGENTS.md
├── DESIGN.md                  # 「墨韵片场 / 素纸分镜」UI 设计令牌与三端布局规范
├── LICENSE                    # 项目自有软件（MIT）
├── LICENSE-DATA               # 官方词库与结构化映射（CC BY 4.0）
├── README.md                  # 简体中文门面（与 README.en.md 互链同步）
├── README.en.md               # 英文门面（English README）
├── SECURITY.md                # 受支持版本、披露 SLA 与安全合规边界
├── docs/                      # 公开标准文档：STANDARD、glossary、rfcs、16 模型档案
│   ├── rfcs/                  # zsx-spec 破坏性变更 RFC 模板
│   └── models/                # 10 个视频模型 + 6 个图片模型中文档案（共 16 份）
├── skills/                    # 7 项仓库维护技能，与下方的外部 Agent 技能包分开
├── packages/                  # 共用核心层与工作台组件层
│   ├── spec/                  # [v0.1 Ready] 资产标准 Zod 与 JSON Schema
│   ├── lexicon/               # [v0.1 Ready] 词库合并引擎、检索索引与 Golden 词库
│   ├── compiler/              # [v0.1 Ready] 四步编译管线、防呆引擎与 16 模型适配器
│   ├── camera/                # [v0.1 Ready] 相机路径几何编译与控制图契约
│   ├── ui/                    # [v0.1 Ready] Tailwind v4 + Radix 双主题设计系统
│   ├── canvas/                # [v0.1 Ready] React Flow 轻量分镜共享资产画布
│   ├── timeline/              # [v0.1 Ready] 分镜时间轴与预演播放器组件
│   └── stage3d/               # [v0.1 Ready] Three.js + R3F + VRM 3D 替身舞台
├── apps/                      # 三端客户端壳应用
│   ├── web/                   # [v0.2 Beta] Web 全功能实时编译工作台（React 19 + Vite）
│   ├── desktop/               # [v0.2 Beta] 跨平台桌面壳、系统钥匙串与工程归档
│   └── mobile/                # [v0.2 Beta] Android 与窄屏 Web 端 4-Tab 只读预演
├── integrations/              # 外部生态集成
│   ├── mcp/                   # [v0.1 Ready] stdio MCP Server（zsx-mcp），内置公开词库样例作为回退
│   ├── python/                # [v0.2 Alpha] Python SDK 校验与可选 MCP 编译桥
│   ├── comfyui/               # [v0.2 Alpha] 4 个离线节点、示例工作流与只读诊断
│   └── skills-pack/           # [v0.2 Alpha] 外部 Agent 技能 zsx-director 与校验脚本
├── data/                      # 数据管线说明（原始只读 data/raw/ 仅本地归档）
├── scripts/                   # 词库原子构建、完整性校验与企业级变更分级门禁脚本
└── .github/                   # Issue / PR 模板与分级门禁 CI（含 Schema 漂移与 E2E 检查）
```

---

## 按片段交付与恢复

同一镜头可以在时间线上出现多次。先选片段，再核对生效模型版本、提示词、素材许可和剪辑范围。向只按镜头 ID 取值的旧版 ComfyUI 节点交付时，每个文件中同一镜头只选一段。回填时选原交付单和片段，撤销只清除本段的当前选择。

“优化提示词”默认使用当前交付稿，也可显式选择自动底稿。查看底稿只切换预览，恢复底稿会保存选择并保留历史。定版镜头须先派生草稿。分镜可从历史稿继续编辑。只有能按原底稿准确重放的差异才支持逐项撤回，其余按整稿复核。

优化服务与生成模型分别设置。发送前核对接收方和实际文字。分镜中的区域参考图仅在本机预览。可手写观察，也可先请求整理文字，再勾选需要的观察、推断和目标，单独发起改写。候选经重编译和确认后才用于交付。失败、截断或取消会保留原稿。详见[文字审阅和通道设置](./apps/web/README.md#文字审阅和通道设置)。

在另一端续编，先打开工程备份，再用便携媒体包补回指纹匹配的原件。工作流诊断可以只读查看。导出工作流副本时需重选原件。回执 JSON 可对照原请求、外部实际改动和当前稿，缺少原请求时可存为待核对。详见[跨端交付与回执](./apps/web/README.md#跨端交付与回执)。

备份上限为 25 MiB。包含片段标识、采纳选择或重复内嵌媒体等扩展的工程使用 v3 归档。请保留原文件供旧版使用，旧版会拒绝无法安全读取的 v3 文件。详见[工程兼容与交付规则](./docs/STANDARD.md#8-主体表情与兼容性补充a1a6-闭环升级)。

浏览器无法写入 IndexedDB 时，只有取得独占写入权的标签页可保存到 localStorage。若提示仅保存在内存，请先下载备份，或在关闭其他写入页后重试。

## 快速开始

**下载安装**。在 [GitHub Releases](https://github.com/keerzzz/zhongshengxiang/releases) 选择一个文件。Windows x64 用 `.exe`，macOS 通用版用 `.dmg`，Ubuntu 24.04 x86-64 用 `.deb`，Android 11 及以上用 `.apk`。详见[安装、签名与校验说明](./docs/try-release.md)。本次不含 iOS 安装包。

```bash
git clone https://github.com/keerzzz/zhongshengxiang.git
cd zhongshengxiang
pnpm install

# 全量静态检查、构建、单测、词库校验与治理门禁
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm validate:data
pnpm check:policy

# 启动 Web 编译工作台
pnpm --filter @zsx/web dev

# 启动 MCP Server（stdio）
pnpm --filter @zsx/mcp start
```

---

## 路线图

- **v0.1（核心包）**：开放 `zsx-spec` 标准与 JSON Schema、词库合并与检索、16 模型（10 视频 + 6 图片）编译器与防呆引擎、3D 相机几何编译器、`apps/web` 编译工作台及 `@zsx/mcp` Server
- **v0.2 Beta**：Web 工作台、三种桌面安装包和 Android 只读预演。Python、ComfyUI 和 Agent 技能包处于 Alpha 阶段。
- **v0.3**：桌面端自带 API Key（BYOK）多模型异步生成队列、FFmpeg 首尾帧预演合成与团队资产包共享
- **v1.0**：图像反推分镜场景拆解、深度控制包闭环与企业级私有化部署

---

## 参与贡献

欢迎提交新元素词条、模型适配器跟进更新、实测玩法配方与防呆规则！提交前请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)、[SECURITY.md](./SECURITY.md) 与根协议 [AGENTS.md](./AGENTS.md)。

## 开源协议

- **项目自有软件**（核心包、工作台组件、三端应用、集成与仓库脚本）采用 [MIT](./LICENSE)。允许私用、商用、修改、分发和开发闭源衍生产品，无须公开下游源码或另购商业授权。软件的所有副本或实质性部分须保留版权和许可声明。
- **官方词库与结构化映射**（含随包提供的词库样例）仍采用 [CC BY 4.0](./LICENSE-DATA)。分发时须署名、附许可链接并注明修改。
- **第三方依赖、素材和导入数据**保留原权属与许可。导入开源、商业、专有或私有数据本身不授予再分发权。示例图片、样片与 3D 替身仅收录自产或获明确授权的素材。

此前已发布的版本和软件包仍适用各自发布时的许可。

## 免责声明

本项目仅提供标准化提示词编译、结构化参数映射与控制图规格，实际音视频/图像生成由使用者在各第三方平台或自有 API 账户下完成。严禁用于生成 18+（NSFW）、侵犯他人肖像权/著作权或任何违法违规内容；涉及真人形象的工作流须事先取得合法明确授权，并遵守所在地关于 AI 生成内容标识的法律法规。
