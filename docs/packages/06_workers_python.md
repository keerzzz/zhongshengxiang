---
title: 子包规范 06 · Python 3.12 异步与离线 Worker 集群
package: "adt-workers (common, render, annotate, stylize, decompose, package)"
repo: adt-platform
license: Proprietary (调用的外部开源模型严格锁定 Apache-2.0 / MIT / CC0)
---

# `workers/`（五大 Python 异步与离线流水线）规范说明

## 1. 总体架构与隔离原则
所有 Python Worker 统一使用 `Python 3.12` + `uv` Workspace 管理，通过 `Celery + Valkey` 消费任务，读写 S3/OSS 对象存储并通过内部签名 HTTP 接口写回 Directus。
- **GPL 进程级隔离铁律**：`Blender`（GPL-3.0）、`pedalboard`（GPL-3.0）及内部生产用 `ComfyUI`（GPL-3.0）只能作为**独立操作系统进程或独立容器服务**通过命令行（`subprocess`）或本地 HTTP API 调用，我方 Python Worker 代码不链接其源码。
- **模型版本与许可硬锁定**：所有模型权重通过 SHA256 哈希与仓库快照锁定在配置文件 `model_lock.toml` 中，CI 自动校验严禁引入任何 NC / 研究许可权重（如严禁将 `Qwen-Image-Edit-2511` 升级为非商用的 `Qwen-Image-2.1`，严禁使用 `DA3-Large` 替代 `DA3-Small/Metric-Large`）。

```text
workers/
├── pyproject.toml                   # uv workspace 根配置
├── model_lock.toml                  # 生产白名单模型版本、HF 仓库、许可与 SHA256 锁文件
├── common/                          # adt_worker_common：S3 客户端、国标 GB 45438 显隐式打标与验标器、C2PA 封装
├── render/                          # Blender 4.2+ 无头身体生成 + BVH 重定向 + 5机位渲染
├── annotate/                        # rtmlib DWPose + DA3/MoGe + Chinese-CLIP + MediaPipe 自动质检
├── stylize/                         # 仅内部生产线：Qwen-Edit-2511 画风化 + Qwen3-TTS 音色 + Wan2.2 样片
├── decompose/                       # 在线 Pro 服务：上传参考图安全审核与多组件拆解
└── package/                         # CHARX / ComfyUI / SKILL / OTIO 封包与预览图斜向水印生成
```

---

## 2. 公共合规组件：`workers/common`（国标 GB 45438-2025 出口守门员）
任何 Worker 向生产存储桶上传图片、视频或音频前，**必须**调用 `adt_worker_common.labeling.stamp_and_verify()`：
1. **显式标识绘制**：
   - 图片（Pillow）：右下角距边距 `2.5%` 处绘制 `"人工智能生成合成"` 或 `"AI生成"`，字高精确设为 $\lceil 0.052 \times \min(W, H) \rceil$（留 `0.2%` 安全余量防缩放舍入低于 `5%` 国标线）；
   - 视频（`ffmpeg drawtext`）：从 `t=0` 起持续 `2.2s`（或按参数常驻全片）绘制同等比例角标。
2. **隐式元数据写入（唯一一份 `AIGC` JSON）**：
   - 先清理历史残留 `AIGC` 键，确保单文件仅存唯一一份；
   - PNG 写入 `tEXt:AIGC`；JPEG/WebP 写入 `XMP-xmp:AIGC`；MP4 写入 `-movflags use_metadata_tags -metadata AIGC='{"AIGC":{...}}'` 及 XMP 包；
   - 若开启 C2PA，调用 `c2pa-python` 写入 `ingredients` 资产链并签名。
3. **闭环回读自检（Post-Write Verification）**：落盘后立即用 `ffprobe` / `exiftool` / 自研解析器回读文件，断言 `AIGC.Label == "1"` 且 `ProduceID` 非空，校验失败直接抛异常阻断入库或发包。

---

## 3. 五大专职 Worker 流水线详述

### 3.1 `workers/render`（3D 身体与多机位渲染流水线）
- **核心任务**：
  1. `build_base_bodies`：驱动 `Blender 4.2+` + `MPFB2`（CC0 资产，辅以 `Anny` Apache-2.0 参数校准）按年龄滑杆校准表生成 44 个标准人类身体（幼年/儿童 3 体型 + 少年/青年/中年/老年 4 体型 × 男女），导出高精度 `high_glb`（供离线渲染与企业版）、减面 `web_proxy_glb`（`< 8,000` 面，供 Web 画布流式加载）与 `capsule_glb`（Seedance 胶囊替身），统一骨骼命名为 `VRM Humanoid`；
  2. `render_pose_5view`：加载指定身体 + 姿势（`Shisei` 重摆或自有短剧姿势库）→ 固定 5 机位（`front 0°`, `three_quarter 35°`, `side 90°`, `top +35°`, `low -25°`，`9:16` `1080×1920`）一次输出：`clay`（Workbench 白模）、`depth`（16-bit 逆深度）、`normal`（已翻转 X 轴的 ScanNet 配色法线）、`lineart`（Freestyle/边缘白线黑底）以及**直接由 Blender 3D 骨骼相机矩阵投影绘制的精确 `openpose` 图与 `coco_wholebody_133` JSON**（彻底保证 4 岁幼童 4–5 头身骨架不失真）；
  3. `bake_motion_preview`：将 `CMU` / `Adult2Child`（CC BY 4.0）/ `100STYLE`（CC BY 4.0）/ `Kimodo SOMA` 的 BVH 动作重定向到目标年龄身体，烘焙 `GLB` 动画与 `openpose_mp4`、`depth_mp4`。

### 3.2 `workers/annotate`（特征抽取与自动质检预筛流水线）
- **核心任务**：
  1. **多模态向量化**：使用 `Chinese-CLIP`（MIT）提取资产主图与中英文标题/标签的 `768` 维归一化向量写入 PostgreSQL `pgvector`；
  2. **自动质检打分（Auto-QC Gate）**：
     - **手部解剖检查**：写实/3D 图运行 `MediaPipe Hand Landmarker` + ONNX 版手部检测器，二次元图运行 `anime_hand_detection`（OpenRAIL ONNX），统计单手可见指尖数异常或关节反折风险；
     - **未成年头身比与防成人化检查**：对标为 `infant / child` 的画风化产物，运行 `rtmlib`（Apache-2.0）测量头高与身长比值及 `MediaPipe Face Landmarker` 眼线位置比（幼童须 `≥ 0.53`），若偏离至成人骨相（如 `> 6.5` 头身）则自动打标 `"疑似儿童成人化"` 送人工重点复核；
     - **表情达标度量**：用 `MediaPipe` 52 维 ARKit blendshape 核验“喜/怒/哀/惊”对应主系数是否落入表情卡目标区间。

### 3.3 `workers/stylize`（仅限内部离线生产线的 AI 生成 Worker）
> **严格隔离声明**：本 Worker 队列不暴露任何用户侧触发入口，仅由管理员在离线生产批次中调度，产出经人工质检入库后作为静态模板售卖。
- **图像画风化与角色设定表**：调用锁定的 `Qwen-Image-Edit-2511` / `Qwen-Image-2512`（Apache-2.0，自建 GPU 池或 DashScope 企业接口）配合 `IP-Adapter` 基础版与自有画风卡，将 3D 白模/深度转化为二次元、漫画、水彩、古风定妆照与 `3×2` 表情六宫格（自动裁切对齐并配合 `PixelSmile` Apache-2.0 微调强度）。
- **虚构音色与 BGM 生产**：调用 `Qwen3-TTS VoiceDesign` / `VoxCPM2`（Apache-2.0）按年龄段×性别提示词生成零真人隐私风险的虚构干声参考 → `Fun-CosyVoice 3.0` 合成标准试听句 → 非人怪物/机甲角色经 `pedalboard` 独立脚本施加预设效果链；BGM 模板采用 `ACE-Step 1.5`（MIT）生成并留存 `seed` 与 `prompt`。
- **动作参考样片**：调用 `Wan2.2-Animate-14B` / `SCAIL` / `One-to-All-Animation` / `VACE`（均为 Apache-2.0/MIT）生成驱动效果演示视频。

### 3.4 `workers/decompose`（在线 Pro 用户上传参考图拆解流水线）
响应 `POST /v1/decompose`，单张图目标端到端耗时 `< 15s`：
1. **安全与未成年初审**：内容安全过滤（色情/暴恐直接拒收）；检测是否包含疑似未成年人真人照片——**若命中疑似未成年人，强制降级为仅输出匿名 2D/3D 骨架与场景深度图，丢弃一切像素图层与外貌描述**；
2. **RGBA 语义分层**：调用 `Qwen-Image-Layered`（Apache-2.0）+ `BiRefNet`（MIT）/ `SAM 2`（Apache-2.0）将原图拆解为独立背景层、主体轮廓遮罩与前景道具层；
3. **2D + 3D 姿态恢复（零 SMPL 依赖）**：运行 `rtmlib` 提取 `133` 点 2D 骨架 + `MediaPipe Pose` 提取 3D 世界坐标关键点，求解局部关节旋转四元数映射到最接近头身比的 `MPFB2` 标准白模身体；
4. **场景几何与镜头反推**：运行 `DA3-Small`（Apache-2.0）与 `MoGe-2`（MIT）估计度量深度图、地面法线与水平/垂直 FOV，结合 2D 关键点画框截断位置调用 `adt_core.shot_rules` 反推出初始相机 `focal_mm`、`pos`、`look_at` 与景别；
5. **零人脸特征虚构化封装**：使用视觉语言模型仅生成泛化服装形制、色彩与场景氛围文本（**严禁运行 InsightFace/ArcFace 提取人脸特征向量，不在存储中保留可还原真人面部的角色卡**），打包为 `owner_user_id` 专属私有组件写回 Directus。

### 3.5 `workers/package`（多格式导出封包流水线）
- 消费导出与套装构建任务，按协议第 8 节组装 `.charx`、`ComfyUI workflow_templates` ZIP、`SKILL.md + catalog.csv`、`.otio`、可灵/即梦/Vidu 主体参考包；
- 自动汇总包内所有资产的 `license_snapshot` 原文生成 `LICENSES/` 目录、`CREDITS.txt`（若有 CC BY 资产）及包含全部 SHA256 校验和与 `license_resolved` 的根目录 `adt-manifest.json`；
- 对所有媒体文件统一走 `workers/common` 完成 GB 45438-2025 显隐式打标与验标。
