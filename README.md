# 众生相（ADT）· AI 短剧多样人物与 3D 镜头参考模板库

面向竖屏 AI 短剧创作者与编导智能体的**通用、可商用、全年龄 × 多体型 × 多物种**参考模板库与 **3D 镜头模板编译器**。

- **核心定位**：把 `人物 × 服装 × 姿势/动作 × 场景 × 画风 × 3D镜头` 标准化为可检索、可在无限画布组合摆位、可确定性编译多平台提示词与多通道控制图的资产包。
- **商业边界（Open Core）**：**只卖模板（主题套装 / Pro 会员导出 / B 端模板 API），不做在线生成**。底层协议、镜头判定引擎与离线画布 Lite 开源（Apache-2.0），全维度素材、月更平台词表、高清控制图/白模视频导出、Pro 上传图片拆解与商用授权证书收费。

---

## 文档体系导航

### 一、顶层设计与实施方案
1. **[AGENTS.md · 智能体全局工程宪章与开发守则](file:///home/keer/workspace/zhongshengxiang/AGENTS.md)**
   AI 编码智能体与研发团队必读的产品边界、Open Core 隔离铁律、许可证黑白名单、未成年安全与国标 GB 45438-2025 守则。
2. **[01 · 核心数据协议与智能体交互协议规范（ADT Protocol v0.2）](file:///home/keer/workspace/zhongshengxiang/docs/01_协议规范_ADT与智能体协议.md)**
   通用三段式信封（`asset + license + provenance`）、14 类资产卡 Schema、`Stage` 与 `adt-shot-rules@0.2` 几何判定规则、最严许可格推导、未成年预检，以及面向智能体的 `SKILL.md`、`@adt/mcp-server` 与 OpenAPI v1 契约。
3. **[02 · 统一系统架构设计文档（v2.0）](file:///home/keer/workspace/zhongshengxiang/docs/02_系统架构设计_v2.md)**
   `adt-open` / `adt-platform` 双仓架构、Next.js + Vite 混合前端、LeaferJS 无限画布 + R3F 3D 视口池化机制、Directus 12 + TypeScript Extensions 业务后端、PostgreSQL `pgvector` 分面/语义检索与五大 Python 异步/离线 Worker 拓扑。
4. **[03 · 完整双闭环流程实施方案](file:///home/keer/workspace/zhongshengxiang/docs/03_闭环流程完整实施方案.md)**
   供给生产闭环与创作变现闭环全景、五大核心业务端到端时序与 SOP、CI 五道自动化门禁与首周启动任务单。
5. **[04 · 完整工程实施计划（PRD 全量映射与 WBS 排期）](file:///home/keer/workspace/zhongshengxiang/docs/04_完整工程实施计划.md)**
   对照《需求文档》全部 59 项功能需求（`F-00`–`F-73`）与 v2 无限画布新增需求的 `100%` 追踪矩阵（RTM）、分阶段资产排产与算力预算、W1–W40+ 周级 WBS 计划、方案对冲与技术债台账及上线合规阻塞清单。
6. **[05 · Git 企业级工作流与分支协作规范](file:///home/keer/workspace/zhongshengxiang/docs/05_Git企业级工作流与分支规范.md)**
   Trunk-Based 分支策略、Conventional Commits 校验、本地三道 Git Hooks、GitHub Actions 门禁工作流以及 `adt-open` 开源子树安全剥离 SOP。

### 二、仓库全景与各子包工程规范（`docs/packages/`）
- **[00 · 仓库与子包全景说明](file:///home/keer/workspace/zhongshengxiang/docs/packages/00_仓库与包全景说明.md)**：双 Monorepo 目录树、包依赖 DAG、`pnpm + Turborepo + uv` 工具链与跨仓同步机制。
- **[01 · `@adt/schema` (`adt-schema`)](file:///home/keer/workspace/zhongshengxiang/docs/packages/01_pkg_schema.md)**：JSON Schema 2020-12 唯一真源、Schema 级 `if/then` 安全锁、TS/Zod/Pydantic v2 自动代码生成与正反例测试集。
- **[02 · `@adt/core` (`adt-core`)](file:///home/keer/workspace/zhongshengxiang/docs/packages/02_pkg_core.md)**：零 DOM 纯函数引擎（`adt-shot-rules@0.2` 截取部位法、外参与内参运镜分解、RDP 轨迹抽稀、可插拔 `platform_map` 编译器、许可格推导与 RealEstate10K 转换）。
- **[03 · `@adt/ui-tokens`、`@adt/canvas-engine` 与 `apps/canvas-lite`](file:///home/keer/workspace/zhongshengxiang/docs/packages/03_pkg_canvas_and_lite.md)**：LeaferJS 无限分镜板、R3F 视口池、三级换装悬浮栏、三环陀螺仪控件、四通道控制图 Shader（含 ScanNet 法线 X 轴翻转修正）、WebCodecs 普通/胶囊白模视频导出与开源 Lite 边界。
- **[04 · `@adt/api-client`、`apps/web` 与 `apps/mini`](file:///home/keer/workspace/zhongshengxiang/docs/packages/04_apps_web_and_mini.md)**：商业主站五大核心页面（引导捏人、无限画布 Pro 代理网格防扒、提示词矩阵、Pro 上传拆解、素材库瀑布流/商店/API/质检热力图后台）与 Taro 微信小程序端方案。
- **[05 · `directus/` 业务后端与扩展](file:///home/keer/workspace/zhongshengxiang/docs/packages/05_backend_directus.md)**：13 张核心数据表设计、入库预检 Hooks、Valkey Lua 原子限流计量网关、微信/支付宝收单、Ed25519 数字签名授权证书与手机陀螺仪信令转发。
- **[06 · `workers/` Python 异步与离线流水线](file:///home/keer/workspace/zhongshengxiang/docs/packages/06_workers_python.md)**：`common`（GB 45438 打标与回读验标）、`render`（Blender 4.2+ 44 身体与 5 机位直投 OpenPose）、`annotate`（CLIP 向量与自动质检）、`stylize`（内部 Qwen-Edit-2511 画风化与虚构音色）、`decompose`（Pro 上传图片拆解）与 `package`（多格式封包）。
- **[07 · `integrations/*`、`data/platform_map` 与 `packs/*`](file:///home/keer/workspace/zhongshengxiang/docs/packages/07_integrations_and_packs.md)**：MCP Server、Agent Skill 导出器、ComfyUI 官方兼容模板包与选图节点、Toonflow 首发分发插件、月度平台词表巡检机制与免费/商业套装规格。
