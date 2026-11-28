---
title: 子包规范 03 · 无限画布引擎与开源画布 Lite
package: "@adt/ui-tokens, @adt/canvas-engine, apps/canvas-lite"
repo: adt-open
license: Apache-2.0
---

# `@adt/ui-tokens`、`@adt/canvas-engine`、`@adt/studio-ui` 与 `apps/canvas-lite` 规范说明

> **设计交互与视觉真源**：组件外观、主题 `color-scheme`、`@xyflow/react` DAG 无限画布、`Three.js` 五通道视口及底部播放时间轴，统一以 [DESIGN.md](file:///home/keer/workspace/zhongshengxiang/DESIGN.md) 为准。

## 1. 模块组成与关系
这三个包共同构成前端核心创作层，全部位于公开仓库 `adt-open`（Apache-2.0），确保社区可独立离线运行 `canvas-lite`，同时商业主站 `apps/web` 直接复用 `@adt/canvas-engine` 挂载全量云端素材与 Pro 能力：
- **`@adt/ui-tokens`**：定义中性灰工作台色彩变量（浅色默认 / 暗色切换）、字体排印、圆角阴影，以及统一的 **许可徽章（`CC0` / `CC BY` / `Pro可商用` / `仅参考`）**、**未成年全年龄安全绿标** 与 **GB 45438 角标样式**。
- **`@adt/canvas-engine`**：封装 **LeaferJS 无限分镜画布 + Three.js/R3F 3D 镜头视口池 + 悬浮换装/镜头面板 UI 框架 + 四通道控制图与白模视频浏览器端渲染器**。
- **`apps/canvas-lite`**：零后端依赖的 Vite + React 19 单页应用，内置加载本地 `packs/free-v1` 静态清单，包含静态引导首页、精简设计页（三环控件、最多 3 个关键帧）与通用词表提示词页。

---

## 2. `@adt/canvas-engine` 核心子系统设计

### 2.1 LeaferJS 无限画布文档图（Storyboard Graph）
- 选用 `leafer-ui`（MIT，国产高性能 2D Canvas 引擎，后续小程序端可直接复用同构渲染层），**严禁引入 `tldraw`**。
- 画布节点类型：
  1. `ShotFrameNode`：默认 `9:16`（可切 `16:9`）分镜镜头框，顶栏显示镜号（`S01`）、自动判定景别胶囊（如 `近景 MCU · 缓推`）与档位锁标；底部连接点支持拉出贝塞尔连线箭头建立分镜顺序；
  2. `CharacterRefNode` / `SceneRefNode` / `ImageCardNode`：可自由摆放在镜头框旁并用虚线关联到对应镜头框的角色槽或场景槽；
  3. `StickyNoteNode`：导演台词/备注便签（支持 Fountain 对白片段高亮）。
- **视口虚拟化与 WebGL 池**：
  - 全局仅维护 `1` 个主交互 R3F `<Canvas>`（双击某 `ShotFrameNode` 进入 3D 编辑态时挂载到该框坐标或全屏展开）和 `1` 个后台静默离屏 `WebGLRenderer`（用于在左侧面板换姿势/换场景时异步刷新受影响镜头框的首帧快照图）。其余所有镜头框在 LeaferJS 中仅绘制静态快照纹理，确保同画布 `50+` 个镜头框流畅缩放平移不掉帧。

### 2.2 换装捏脸式左侧悬浮面板（3-Tier Wardrobe Dock）
使用 `dnd-kit` + `react-rnd` 实现可拖拽、可折叠、可左右停靠的毛玻璃悬浮层：
- **一级分类窄栏**：`👤人物`、`👗服装`、`💇发型`、`🧍姿势/动作`、`🏯场景`、`🪑道具`、`🎨画风`、`🎥镜头预设`、（插槽扩展位：平台版注入 `⬆上传拆解(Pro)`）。
- **二级资产网格**：内置 `@tanstack/react-virtual` 虚拟滚动，顶部放置胶囊筛选条（年龄 6 档、性别、体型 4 档、免费/Pro）；每个缩略图右上角展示分级与档位角标。
- **三级细节抽屉**：选中某角色后展开颜色色板、年龄段对应的身高/头身比微调、昼夜天气变体切换、底部常驻 `🎲 随机搭配` / `↩ 撤销` / `💾 存为组合`。
- **未成年动态过滤**：只要当前选中角色的 `age_band ∈ {infant, child, teen}`，二级网格自动隐藏所有 `conflict_flag = true` 的动作与非全年龄服饰，并显示柔和提示条。

### 2.3 右侧镜头/陀螺仪/关键帧悬浮面板与底部时间轴
- **相机滑杆与数值框**：焦距（`14–135mm`）、物距（`0.4–15m`）、机位高度（`0.1–12m`）、环绕角（`-180°..180°`）、俯仰角（`-85°..85°`）、滚转角（`-45°..45°`）；辅助叠加层支持一键开关 **三分构图线** 与 **竖屏短剧安全区遮罩（底部 18% 字幕区 + 顶部 8% UI 区）**。
- **画面内三环陀螺仪控件（3-Ring Gyro Gizmo）**：叠加在 3D 视口内的透明交互环，红/绿/蓝三环分别精确对应 `Pitch / Yaw(Pan) / Roll`，外加纵向推拉阻尼手柄；移动端 H5 打开时可直接绑定 `DeviceOrientation` 传感器把手机当作取景器转动（平台版额外注入扫码双端 WebSocket 遥控插槽）。
- **关键帧时间轴**：开源 Lite 版上限 `3` 个关键帧；平台完整版解锁无限关键帧、每段独立缓动曲线（`linear / easeIn / easeOut / easeInOutCubic`）及 `30fps` 实时运镜录制（松手自动调用 `@adt/core` 的 RDP 算法抽稀生成关键帧）。

### 2.4 浏览器端确定性多通道渲染与视频编码器
全部基于 MIT 许可代码自研封装（参考 `whitebox-stage`、`greybox-previs-studio`、`open-pose-editor` 思路，**严禁拷贝 `CozyClay` AGPL 或 `ComfyUI Load3D` GPL 代码**）：
1. **深度通道（`InverseDepthShader`）**：计算线性视空间逆深度并归一化写入 16-bit PNG（或高精 RGBA 打包后用 `upng-js` 编码为真 16-bit 灰度 PNG），近白远黑。
2. **法线通道（`ScanNetNormalShader`）**：严格输出 `R = -Nx * 0.5 + 0.5`（左红）、`G = Ny * 0.5 + 0.5`（上绿）、`B = Nz * 0.5 + 0.5`（前蓝），通过单元测试像素断言验证左侧法线为纯红而非青色。
3. **3D 骨骼直投 OpenPose（`BonePose2DRenderer`）**：从角色 `VRM Humanoid` 骨骼实时读取三维关节点投影到 2D 画布，按 ControlNet `limbSeq` 顺序与 18 色表绘制骨骼棒与关节点；当角色为 `capsule` 模式或非人 `creature` 时自动按协议跳过人体骨架并输出深度/剪影遮罩。
4. **白模参考视频确定性导出（`WebCodecsVideoExporter`）**：
   - 不依赖实时帧率波动的录屏，而是按固定时间步长 $\Delta t = 1 / \text{fps}$（如 `16fps` 共 `81` 帧）逐帧驱动动画与相机插值、离屏渲染、烙印右下角 `≥54px` `"AI生成"` 显式角标（首 2 秒或全程），交由浏览器 `VideoEncoder (WebCodecs)` + `mp4-muxer`（MIT）封装 H.264 MP4；在不支持 WebCodecs 的环境回退至服务端 `package worker` 或 `ffmpeg.wasm`。
   - **一键切换白模模式**：`标准解剖白模` vs `Seedance 2.5 胶囊替身模式`（将角色网格切换为带正面视线圆点与分色编码的躯干胶囊体，专门消除四肢遮挡对视频大模型动作生成的干扰）。

---

## 3. `apps/canvas-lite`（开源版）严格边界清单
为确保开源版“小而完整、开箱能出一套现代短剧镜头”，同时清晰保持商业付费梯度并规避生成式服务备案风险，`canvas-lite` 构建配置强制遵守：
- **包含**：静态引导首页、无限画布设计页（完整 `adt-shot-rules@0.2` 判定、三环控件、3 关键帧、四通道 `1080×1920` 控制图与白模视频导出、本地 `.adt.json` 项目存取）、提示词矩阵页（仅通用中英词表）。
- **硬排除（编译期无代码注入）**：无图片上传拆解入口、无任何外部大模型 API 调用代码、无商业平台月更 `platform_map`、无扫码遥控后端、无 Directus SDK 依赖。
