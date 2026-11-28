---
title: 子包规范 07 · 生态集成插件、平台词表与素材包
package: "integrations/*, data/platform_map, packs/*"
repo: adt-open & adt-platform
---

# 生态集成包、平台词表与素材包（`integrations/*`、`data/platform_map`、`packs/*`）规范说明

平台不做封闭的端到端制片孤岛，而是作为**跨工具公共参考底座**嵌入创作者现有的工作流。本文档规范五大外部生态连接器与素材包标准。

---

## 1. `integrations/mcp-server`（`@adt/mcp-server`，Apache-2.0，位于 `adt-open`）
面向 Claude Desktop、Claude Code、Antigravity、Cursor、Cline、ViMax 及自研导演智能体的标准 MCP 服务（基于 `@modelcontextprotocol/sdk`）：
- **双模式启动**：
  - `npx @adt/mcp-server --local ./packs/free-v1`：完全离线读取本地免费素材包清单与 `@adt/core`，供开源用户零成本体验智能体自动分镜选姿与镜头编译；
  - `ADT_API_KEY=adt_live_xxx npx @adt/mcp-server`：连接云端 `/v1/*` 接口，检索全量 44 身体网格、古风仙侠场景并编译商业多平台词表。
- **暴露的核心能力**：
  - **Tools**：`adt_search_assets`、`adt_get_asset`、`adt_preflight_check`、`adt_compile_stage`、`adt_export_bundle`（严格对齐协议文档第 8.2 节）；
  - **Resources**：`adt://spec/shot-rules`（向大模型注入竖屏 9:16 景别截取法与 `中景=MWS` 映射规范）、`adt://packs/installed`；
  - **Prompts**：`/adt-storyboard-from-script`（引导智能体将一段 Fountain 剧本拆解为带角色短码连戏锁与合法 3D 相机关键帧的 `stage.json` 数组）。

---

## 2. `integrations/agent-skill`（`@adt/agent-skill`，Apache-2.0，位于 `adt-open`）
将任意套装或自定义配方一键编译为标准 Agent Skill 文件夹（支持 `npx skills add` 或直接放入 `.agents/skills/`）：
- 生成的 `SKILL.md` 内置强约束指令：
  1. 规定角色外观必须原样引用 `catalog.csv` 中的 `lock_phrase_zh` / `lock_phrase_en`，兼容 `zenstory-ai/drama-skills` 的 `LOCK-<ROLE>` 连戏锁格式；
  2. 规定涉及未成年角色（`infant / child / teen`）时禁止编排冲突、暴力、霸凌或成人化桥段；
  3. 规定生成多平台视频提示词时调用随附的 `scripts/compile_shot.mjs` 计算景别与运镜词，避免大模型凭空捏造矛盾的焦距与景别组合。

---

## 3. `integrations/comfyui-pack`（MIT，位于 `adt-open`）
遵循两条严守 GPL 边界的对接路线：
1. **零插件纯文件工作流包（主力，随所有套装附赠）**：
   - 目录结构完全兼容官方 `Comfy-Org/workflow_templates` 标准（`index.json` manifest + `workflow.json` + 子图蓝图 `blueprints/` + 本地相对路径控制图）；
   - 首期提供 4 套经过实测的开箱即用工作流模板（仅引用 Apache-2.0 / MIT 模型）：
     - `wf_01_qwen_edit_2511_recipe.json`（人物定妆照 + 服装卡 + 3D 直出 OpenPose/Depth → 竖屏角色镜头首帧）；
     - `wf_02_wan22_fun_camera_81f.json`（首帧 + 画布导出的 `81` 帧 `RealEstate10K` 轨迹 → 精确运镜视频）；
     - `wf_03_wan22_animate_pose.json`（角色卡 + 动作库烘焙儿童/老人比例骨架视频 → 角色表演片段）；
     - `wf_04_character_sheet_6expr.json`（单张设定图 → 多视图 + 表情六宫格自动切分）。
2. **可选轻量选图节点包（`comfyui-adt-loader`，独立以 MIT 许可发布）**：
   - 借鉴 `ai-pose-gallery` 的 4 节点体验，提供 `ADT Pose Loader`、`ADT Character Recipe`、`ADT Stage Camera Loader`（直接输出 `IMAGE` 深度/法线/骨架与 `CAMERACTRL_POSES` 轨迹）及本地目录/API Key 选图面板。由于独立以 MIT 开源供用户在本地 ComfyUI 安装，平台服务端不加载 ComfyUI 代码，无任何 GPL 传染风险。

---

## 4. `integrations/toonflow-plugin`（位于 `adt-platform`，插件前端代码 MIT）
Toonflow（`HBAI-Ltd/Toonflow-app`，2.3万★ MIT）聚集了大量国内短剧创作者，作为平台 **P1–P2 首发外部获客与 API 变现渠道**：
- 以 Toonflow 插件市场标准扩展包形态发布：用户在 Toonflow 设置中填入免费或付费 `ADT_API_KEY`（未填时默认可浏览使用免费基础包）；
- 在 Toonflow 画布侧栏直接按“年龄段 × 性别 × 体型”检索众生相角色卡、姿势卡与场景卡，一键将带锁定词的角色 `@资产` 与 3D 白模预演镜头导入 Toonflow 分镜节点。

---

## 5. `data/platform_map` 与多平台交付转换器（位于 `adt-platform`）
- **月度词表巡检机制（`platform_map@YYYY-MM`）**：
  - 视频大模型迭代极快（如 Runway 下线数值相机滑杆、Vidu `"推"` 实指 `zoom in`、Seedance 2.5 新增胶囊白模颜色映射句式、可灵不同模型版本对 `camera_control` JSON 的支持差异）。
  - 每月 1 日由专人 + 自动化评测脚本跑一遍 `5` 大主流平台（`可灵 Kling`、`即梦 Seedance`、`Vidu`、`Wan`、`Higgsfield`）的标准测试集（每类运镜 × 3 次），更新 `data/platform_map/YYYY-MM.json` 并将实测命中率写入版本说明，驱动 Pro 用户持续订阅留存。
- **平台主体包与剪辑工程转换器**：
  - 一键导出 **可灵主体包**（4 视角对齐图 + 锁定描述 + 虚构音色 WAV + `<<<element_1>>>` 调用示例）、**即梦多参考包**（明确标注图1锁人、图2锁景、视频1胶囊白模锁运镜的官方推荐提示词）、**Vidu RefHub 包**；
  - 时间线导出标准 `.otio`（直接进 DaVinci Resolve / Premiere），并附独立自研的轻量 **OTIO → 剪映专业版草稿 JSON（`draft_content.json`）转换器**（零拷贝 AGPL 项目代码，纯按公开 JSON 字段映射生成视频轨、字幕安全区占位轨与干声音轨）。

---

## 6. `packs/`（免费基础素材包与商业主题套装规范）
- **`packs/free-v1`（CC BY 4.0，随 `adt-open` 同步发布）**：
  - 规模：`4` 年龄段（儿童/青年/中年/老年）× 男女 × 标准体型 = `8` 个基准身体 GLB；`20` 个高频日常与基础情绪姿势 × `5` 机位 × 五层图 = `500` 组控制图；`3` 款发型、`3` 套现代服饰（校服/休闲/职场）；`2` 个现代 3D 场景（现代客厅、校园走廊）；`2` 张画风卡（二次元、漫画）。
  - 许可与导流：全部基于 `MPFB2`（CC0）与 `Shisei`（CC0）自产，统一采用 **CC BY 4.0** 授权，强制署名文案为 `"参考模板来自 众生相 ADT 模板库"`，并在文件隐式元数据与 README 嵌入在线完整版链接实现自然增长回流。
- **商业主题套装（`PK-*`，P1 首批上架 10 套）**：
  - 规划选题：`PK-GUFENG-FAMILY-01`（古风宫廷全家福）、`PK-GRAND-WARM-01`（祖孙同框·温情日常）、`PK-CAMPUS-YOUTH-01`（校园青春群像，严格全年龄合规）、`PK-OFFICE-DRAMA-01`（都市职场交锋，仅成人角色）、`PK-HOSPITAL-CARE-01`（现代医院陪护与急救）、`PK-XIANXIA-INTRO-01`（仙侠师徒与山林外景）等。
  - 每个套装根目录必含通过自动校验的 `adt-manifest.json`、`LICENSES/` 快照与全套多格式交付物。
