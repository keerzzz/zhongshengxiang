# 众生相 ZhongShengXiang

**简体中文** | [English](./README.en.md)

> 目的：众生相开源项目的总览入口、定位说明、支持模型矩阵、仓库目录结构与快速开始指南。 ｜ 最后更新日期：2026-11-30

> AI 短剧的「人物 + 镜头」编译层：一次设定角色、表演、场景与镜头，编译成任何模型都能用的提示词、参数与控制图。
> Open asset standard & model-neutral compiler for AI short drama — characters, performance, scenes and camera.

众生相是一个开源项目，面向 **AI 短剧 / 漫剧创作者**、**小型工作室**与**开源工作流开发者**。它把「角色、表演、场景、风格、镜头、声音」拆成可复用的标准化资产，在画布与时间轴上编排成分镜，最后**输出可直接粘贴或接入 API 的各家模型完整提示词、参数与首尾帧控制包**。

当前主流平台（即梦、可灵、海螺……）的资产只能在自家模型里用。众生相不做生成模型，只做模型之上的那一层：**中立、开放、可迁移**；并严格遵循「语义与结构解耦」原则——**规格层（D4）严禁进入提示词正文**。

---

## 我们和其他项目有什么不同

- **不是又一个全流程短剧工作台**：Jellyfish、DramaClaw、OpenMontage 等已经在做。众生相是可以被它们集成的「标准 + 编译器」层（npm / pip / MCP / ComfyUI / Agent 技能）。
- **不是静态参考图库**：不同于 ai-pose-gallery-zh 的静态图片，我们提供参数化 3D 替身（全年龄、多体型 VRM），并面向视频与镜头。
- **不只是提示词模板**：每个元素有语义点分 ID、版本和 10 个模型的支持等级与防呆规则；3D 相机路径能精确编译成各模型的运镜写法与首尾帧控制图。

详见 [docs/STANDARD.md](./docs/STANDARD.md) 资产标准与 [docs/glossary.md](./docs/glossary.md) 术语表。

## 核心能力

| 模块 | 说明 | 状态 |
|---|---|---|
| 资产标准 `zsx-spec` | 四层架构（元素 / D4 规格 / 配方 / 归一化）、防呆规则与 JSON Schema | 规范已定，骨架就绪 |
| 元素词库 `zsx-lexicon` | `core`（约 654 基线）+ `extended`（3,885 条）：主体与动作 / 世界与时空 / 美学与视听 / 声音 | 源数据就绪 |
| 特效配方 `zsx-recipes` | 112 个热门玩法（捏捏、手办、拥抱、地球拉远…），支持 `FORCE_LOCK` / `FORBID` | 源数据就绪 |
| 归一化适配器 `zsx-adapters` | 同一标准提示词 → 10 个视频模型 + 规划图片模型的专属写法与参数 | 规则与档案就绪 |
| Web 提示词工具 | 选资产 → 拼配方 → 一键复制各模型提示词 | 规划中（v0.1） |
| 分镜画布 + 播放器 | 卡片连线、时间轴预演、整体提示词输出 | 规划中（v0.2） |
| 3D 替身预演与几何编译 | 替身摆位、相机路径 → 运镜词 + 首尾帧 + OpenPose/深度图 | 规划中（v0.3） |
| ComfyUI / MCP / Python / 技能 | 在现有工作流与 AI Agent 中直接调用资产与编译器 | 规划中（v0.1+） |

## 支持的模型（适配器 v0）

- **视频（10 个，档案见 [docs/models/](./docs/models/)）**：可灵 4.0 · 即梦/Seedance 2.5 · 海螺 H3 / 2.3 · Vidu Q3 · 通义万相 3.0 · PixVerse V6 · Veo 3.1 · Runway Gen-4.5 · Luma Ray 3.2 · Pika H3 Flex
- **图片（首批 6 家，规划中）**：Midjourney · 即梦图片/Seedream · Nano Banana · GPT Image · Flux · 千问图像

每个元素对每个模型标注支持等级：`native`（原生参数）/ `prompt`（提示词可达）/ `prompt-weak`（可写但不稳）/ `unsupported`。

## 资产四维体系

- **D1 主体与动作**：主体类型（人类/动物/幻想生物/机器人/拟人物体/二次元/群体）· 服化道 · 动作与表演（12 大类）
- **D2 世界与时空**：空间场景 · 时代背景 · 天象氛围 · 物理与特效元素
- **D3 美学与视听**（数据层 6 个独立字段）：美术风格 · 题材情绪 · 光影 · 色彩 · 材质 · 景别/机位/运镜/光学/构图/速度/转场 · 画质介质
- **声音（`SND`）**：BGM · 环境音与拟音 · 人声与对白 · ASMR（独立槽位，适配原生出声模型）
- **D4 生产与规格（`SPC`，严禁进入提示词正文）**：输入方式、适配模型、画幅、时长帧率、分辨率、循环/绿幕/运动幅度/复用、音轨、版权与合规

## 仓库结构

```text
zhongshengxiang/
├── AGENTS.md                  # 根协作协议（所有智能体与贡献者必读）
├── CLAUDE.md                  # 指向 AGENTS.md
├── DESIGN.md                  # 简化版 UI 与三端设计总览
├── README.md                  # 中文自述入口
├── README.en.md               # 英文开源门面（English README）
├── docs/                      # 公开标准文档：STANDARD、glossary、rfcs、10 模型档案
│   ├── rfcs/                  # 标准破坏性变更 RFC 模板
│   └── models/                # 10 个视频模型档案
├── skills/                    # 仓库内置智能体技能（add-element / add-recipe / compile-prompt 等）
├── packages/                  # 三端共用核心与组件（核心只写一遍）
│   ├── spec/                  # 资产标准（Zod → JSON Schema，Apache-2.0）
│   ├── lexicon/               # 元素词库与配方数据（Apache-2.0）
│   ├── compiler/              # 标准提示词 → 各模型 prompt / params / warnings / blocked（Apache-2.0）
│   ├── camera/                # 镜头几何编译：相机路径 → 运镜词 / 首尾帧 / 控制图（Apache-2.0）
│   ├── ui/                    # 设计系统（Tailwind v4 + shadcn/ui，AGPL-3.0）
│   ├── canvas/                # 分镜画布（React Flow，AGPL-3.0）
│   ├── timeline/              # 底部播放器 / 时间轴（AGPL-3.0）
│   └── stage3d/               # 3D 预演（three.js + R3F + VRM，AGPL-3.0）
├── apps/                      # 三端壳应用（AGPL-3.0）
│   ├── web/                   # Web 全功能（React 19 + Vite）
│   ├── desktop/               # 桌面端（Tauri 2，v0.3 自带 API Key 直连生成）
│   └── mobile/                # App 轻量版（Tauri 2 移动端 / Expo）
├── integrations/              # 外部生态集成（Apache-2.0）
│   ├── python/                # Python pip 包 + JSON Schema 校验
│   ├── comfyui/               # ComfyUI 自定义节点
│   ├── mcp/                   # MCP Server
│   └── skills-pack/           # 外部 Agent 技能分发包
├── data/                      # 数据说明（原始只读源 data/raw/ 仅本地保留）
├── scripts/                   # 数据构建与校验脚本
└── .github/                   # Issue / PR 模板与 CI 工作流
```

技术栈：TypeScript（主）· Rust（Tauri 壳）· Python（pip / ComfyUI / 数据脚本）。详见 [AGENTS.md](./AGENTS.md)。

## 快速开始（当前为骨架阶段）

```bash
git clone https://github.com/keerzzz/zhongshengxiang.git
cd zhongshengxiang
pnpm install
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm validate:data
```

## 路线图

- **v0.1（0–3 个月）**：资产标准 + 词库 + 配方 + 编译器开源；静态 Web 提示词工具；核心配方实测样片；ComfyUI 节点、MCP 与 Agent 技能
- **v0.2（3–6 个月）**：分镜画布、底部播放器、剧本导入自动拆分镜
- **v0.3（6–12 个月）**：3D 替身预演、相机路径转运镜词、首尾帧包导出；桌面端自带 API Key 直连生成；云端协作内测
- **v1.0（12 个月+）**：图片分析入场景、真实 3D 重建、App 端、企业私有化

## 参与贡献

欢迎提交：新元素、模型适配更新（模型迭代极快，最需要社区共建）、配方与实测样片、防呆规则补充。请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [AGENTS.md](./AGENTS.md)。

## 协议

- 核心标准、编译器与生态集成（`packages/spec`、`lexicon`、`compiler`、`camera`、`integrations/*`）：[Apache-2.0](./LICENSE)
- 工作台组件与三端应用壳（`packages/ui`、`canvas`、`timeline`、`stage3d`、`apps/*`）：[AGPL-3.0-only](./LICENSE-AGPL)（如需商业闭源双授权请联系维护者）
- 词库与结构化映射数据（`data/`）：[CC BY 4.0](./LICENSE-DATA)
- 示例图片、样片与 3D 替身：单独标注授权，仅收录自产或具备明确开源/商用授权的素材

## 免责声明

本项目仅输出提示词、参数与控制图结构，生成行为由使用者在各模型平台或自有 API 完成。严禁用于侵犯肖像权、生成 18+ 或违法违规内容；含真人肖像的使用须取得明确授权，并遵守所在地关于 AI 生成内容标识的规定。
