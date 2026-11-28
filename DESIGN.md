---
name: "众生相 (ADT) UI、3D 视口与无限画布设计协议"
syntax: markdown
version: "0.2.0"
status: "Approved-Active"
license: "Apache-2.0"
ai_context: "Canonical design contract for AI coding agents building UI, infinite storyboard canvas, and Three.js 3D viewports across @adt/studio-ui, @adt/web, and @adt/canvas-lite."

tokens:
  default_color_scheme: "dark"
  colors:
    light:
      background: "#f4f5f7"
      foreground: "#111827"
      card: "#ffffff"
      card-foreground: "#111827"
      popover: "rgba(255, 255, 255, 0.92)"
      primary: "#2563eb"
      primary-foreground: "#ffffff"
      secondary: "#eef1f6"
      muted: "#eceff4"
      muted-foreground: "#5b6472"
      accent: "#e8eefc"
      accent-foreground: "#1e40af"
      destructive: "#dc2626"
      border: "#d8dce4"
      ring: "#2563eb"
      studio-glass: "rgba(255, 255, 255, 0.80)"
      studio-grid-dot: "#cbd5e1"
    dark:
      background: "#0b0d11"
      foreground: "#f4f5f7"
      card: "#14171f"
      card-foreground: "#f4f5f7"
      popover: "rgba(20, 23, 31, 0.88)"
      primary: "#3b82f6"
      primary-foreground: "#ffffff"
      secondary: "#1d222e"
      muted: "#191d27"
      muted-foreground: "#9ca3af"
      accent: "#1f2940"
      accent-foreground: "#93c5fd"
      destructive: "#ef4444"
      border: "#272d3b"
      ring: "#60a5fa"
      studio-glass: "rgba(16, 19, 27, 0.78)"
      studio-grid-dot: "#273043"
  radius:
    base: "0.75rem"
    lg: "var(--radius)"
    md: "calc(var(--radius) - 2px)"
    sm: "calc(var(--radius) - 4px)"
    xl: "calc(var(--radius) + 4px)"
  typography:
    font_sans: 'Inter, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Noto Sans CJK SC", sans-serif'
    font_mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
---

# `DESIGN.md` — 众生相（ADT）UI、3D 视口与无限画布设计协议

> **唯一设计真源**：本文件位于仓库根目录，与 [AGENTS.md](file:///home/keer/workspace/zhongshengxiang/AGENTS.md) 协同生效。所有涉及界面布局、`shadcn/ui` 组件选型、色彩主题、`@xyflow/react` 无限画布与 `Three.js` 3D 视口的前端研发及 AI 编程智能体，必须严格遵循本契约。

---

## 1. 核心产品气质与技术栈边界（对齐 `RSK-LIC-01`）

### 1.1 视觉定位
- 对标 **Blender / ComfyUI / Figma / 剪映专业版** 的高信噪比专业创作工作台：**中性暗灰底（`#0b0d11`）+ 细描边毛玻璃悬浮层 + 单一克制电光蓝高亮（`#3b82f6`）**。
- **中心让位法则**：界面装饰必须克制，把 100% 视觉焦点让给中央 **3D 白模明暗、16-bit 线性深度灰度、ScanNet RGB 法线与 OpenPose 荧光骨架**。

### 1.2 双仓共享栈与许可白名单
| 层级 | 包 / 目录 | 技术选型 | 许可与约束 |
|---|---|---|---|
| **Token 真源** | [ui-tokens](file:///home/keer/workspace/zhongshengxiang/adt-open/packages/ui-tokens/src/index.ts) | `ADT_TIER_BADGES` / `ADT_COMMERCIAL_BADGES` / `ADT_GB45438_CORNER_SPEC` | `Apache-2.0`，严禁写死散落色值 |
| **共享 UI & 画布引擎** | [studio-ui](file:///home/keer/workspace/zhongshengxiang/adt-open/packages/studio-ui/src/index.ts) | `shadcn/ui` New York 原语 + `Tailwind v4` + `@xyflow/react` + `three` / `OrbitControls` + `lucide-react` | `Apache-2.0`（引入三方库限 `MIT / Apache-2.0 / ISC / BSD`），**零 `node:*`** |
| **纯算内核** | [canvas-engine](file:///home/keer/workspace/zhongshengxiang/adt-open/packages/canvas-engine/src/index.ts) | `StoryboardGraph`、`WebGLViewportPool`、`UPNG` 16-bit PNG、2D 回退软光栅 | `Apache-2.0` |
| **端侧应用** | [canvas-lite](file:///home/keer/workspace/zhongshengxiang/adt-open/apps/canvas-lite/src/App.tsx) / [web](file:///home/keer/workspace/zhongshengxiang/adt-platform/apps/web/src/App.tsx) | React 19 + Vite 6 + `@tailwindcss/vite` | `canvas-lite` 零商业依赖；`apps/mini` 保留 2D Canvas/预渲染 MP4 |

- **架构修订声明**：Web 端无限分镜画布与 3D 视口正式定型为 **`@xyflow/react`（MIT）+ 原生封装 `three` / `OrbitControls`（MIT）+ `shadcn/ui`（MIT）**，替代早期文档中未接通的 Web 端 `LeaferJS + R3F` 规划；底层仍沿用统一 `StagePayload` 与 `StoryboardGraph` 数据契约。
- **禁入黑名单**：`GPL*`、`AGPL*`、`SSPL`、`BUSL`、`MSCL`、`Commons Clause`（含 `tldraw`、`CozyClay`、`ComfyUI Load3D`、`DavidHDev/canvas-ui`、`Magic UI Pro / Cult Pro`）。

---

## 2. 主题真源、CSS 层序与 Tailwind v4 规则

1. **`color-scheme` 唯一真源（禁止独立 `.dark` 类分叉）**：
   - 根样式 [styles.css](file:///home/keer/workspace/zhongshengxiang/adt-open/packages/studio-ui/src/styles.css) 必须以 `:root { color-scheme: light dark; }` 为基础，全部语义 Token 使用 CSS `light-dark(lightVal, darkVal)` 函数定义；
   - 由 `<head>` 中紧跟 `<meta name="color-scheme">` 的同步内联脚本防 FOUC（未设置偏好时默认注入 `"dark"`），并通过 [useStudioTheme](file:///home/keer/workspace/zhongshengxiang/adt-open/packages/studio-ui/src/lib/utils.ts) 同步 `<meta>`、Three.js 背景色及 `<ReactFlow className="dark | light">`（**必须**显式注入 `.react-flow.dark / .light` 以覆盖 `@xyflow/react` 内置 `color-scheme: light dark`）；
   - 严禁使用 `matchMedia()` 在系统主题变化时反向删除用户已固定的存储偏好。
2. **Tailwind v4 `@layer` 与跨仓 `@source` 规则**：
   - `@adt/studio-ui/styles.css` 按严格顺序声明 `@layer theme, base, xyflow, components, utilities;` 与 `@xyflow/react/style.css`，**库内部不写 `@import "tailwindcss";`**；
   - 消费应用入口 `src/styles.css`（如 [web/styles.css](file:///home/keer/workspace/zhongshengxiang/adt-platform/apps/web/src/styles.css) 与 [canvas-lite/styles.css](file:///home/keer/workspace/zhongshengxiang/adt-open/apps/canvas-lite/src/styles.css)）顶部必须写 `@import "tailwindcss";` + `@import "@adt/studio-ui/styles.css";` + 精确指向 `packages/studio-ui/src` 的相对 `@source` 路径，确保响应式断点和毛玻璃样式全量打包进产物。
3. **表单与强调色**：根元素统一 `accent-color: var(--primary);`，高对比语义遵循 `Badge` 变体（`success` 翠绿=免费/未成年安全、`default` 主蓝=Pro/主控、`warning` 琥珀=Pro预览警示、`destructive` 警示红=报错/下架）。

---

## 3. 工作台四层空间拓扑（`/studio` 规范）

`/studio` 必须占据完整视口 `calc(100vh - 58px)`，严禁退化为普通网页三栏表格流：

```text
z-30  [顶部悬浮药丸: S01 / S02 / +加分镜 / 后插 / 删镜 / 全选·排列·撤回 / 项目工程(.adt.json)]
      [底部-时间轴与全片交付条: ▶ 成片播放 · 时间游标 · 可拖动平移片段轨(独立把手重排/点击滚轮调时长) · 总提示词 · 成片监视/导出]
z-20  [左/右 FloatingPanel: 默认贴边滑入/滑出（收起留窄拉手），亦可拖标题栏自由漂浮，双击复位]
z-10  [中央形态切换视口窗（单一 WebGL 常驻引擎）：
       - 默认/单镜编辑态：跟随当前镜头节点缩放展开，标题仅显示 `MWS · eye_level` + `55mm · 2.23m` + `<Minimize2 />`；内置 `白模|深度|法线|骨架|线稿 · 胶囊 · 安全区` 通道底栏；Esc/双击标题/双击画布空白区收起回缩至所属镜头节点
       - 序列成片监视态（SequenceMonitor）：点击 ▶ 或成片导出时自动滑出，接管唯一 WebGL 视口实时预览全片转场、安全区与 `GB 45438` 水印，并支持整片序列包导出]
z-0   [全屏 @xyflow/react 点阵无限画布: 节点含缩略图/时长/剧情备注/合规状态点，可连线/跳连/点×断开/点击切换转场(cut/dissolve/match_cut)/双击放大编辑 + 左下 Controls + 全景右下 MiniMap]
```

- **双态即时流转**：默认以 `edit` 态展开当前选中镜头（平滑从对应节点位置放大）；按 `Esc`、点击右上 `<Minimize2 />`、双击编辑卡标题或双击画布空白区即回缩停靠回该镜头节点且不销毁 WebGL 上下文；点击时间轴 `▶` 自动切换为独立的 `SequenceMonitor` 成片监视浮窗进行全片预览与序列打包导出。
- **防重叠原则**：使用 `StudioWorkspace` 顶中悬浮药丸时，`InfiniteStoryboardCanvas` 必须关闭自身重复的 `top-center` `<Panel>`；右侧抽屉贴边展开时，画布右下 `<MiniMap>` 自动左移让位，不与面板重叠。
- **窄屏适配（`< 1024px`）**：左右 `FloatingPanel` 默认折叠为边缘窄拉手按钮，按需滑出，保证侧边栏窄窗不挤压 3D 视口与底部时间轴。

---

## 4. `shadcn/ui` 组件使用与页面密度规则

- **Buttons（[ui.tsx](file:///home/keer/workspace/zhongshengxiang/adt-open/packages/studio-ui/src/components/ui.tsx)）**：工具条与列表选项统一用 `<Button size="sm">`，所有按钮保持 `min-h-8 min-w-8`（`>= 32px`）；禁止使用无样式原生 `<button>`。
- **Cards & FloatingPanel**：常规页面块用 `<Card>`（`rounded-xl border bg-card`），画布浮层统一用 `<FloatingPanel>`（`.studio-glass-panel`，`rounded-2xl backdrop-blur-xl`，可折叠标题栏带 `GripHorizontal` 标识）。
- **图标体系**：功能按钮与状态标统一使用 `lucide-react` SVG（`aria-hidden="true"`），**禁止**使用 raw emoji 充当主功能图标。
- **页面防膨胀拆分**：根 `App.tsx` 只负责路由调度与全局模态框（控制在 `~300` 行内），商业各域独立拆入 `apps/web/src/pages/*`，逐步收敛为经 `@adt/api-client` 访问后端。

---

## 5. `Three.js` 3D 视口、资产演进与渲染契约（对齐 `RSK-GEO-01`）

### 5.1 几何投影与通道真实性
- **透视 FOV**：依据当前门罩有效像面高度 `effective_mm[1]`（`9:16` 取 `24mm`、`16:9` 取 `20.25mm`）与 `focal_mm` 精确换算垂直视场角。
- **坐标锚定**：角色骨骼、环境道具（客厅沙发/落地灯/庭院柱阶）与地面网格统一挂载至 `actor.transform.pos`（道具位于角色后方相对负 Z 区间，严禁阻挡机位）。
- **五通道实时输出**：`clay`（PBR 双光泥塑）、`depth`（GLSL 线性逆深度，近白远黑）、`normal`（GLSL `R = 0.5 - 0.5 * Nx` ScanNet 左红约定）、`openpose`（3D 空间骨骼球柱）、`lineart`（GLSL Fresnel 轮廓线稿）。
- **事件隔离**：`OrbitControls` 仅在 `"start" / "end"` 用户交互期回写相机坐标，严禁由程序化 props 同步帧触发 `"change"` 回写（彻底杜绝 `React #185`）；`onSnapshot` 须经 `> 200ms` 防抖与等价去重。
- **无 GPU 回退**：WebGL 初始化异常时无缝降级为 `@adt/canvas-engine` 2D `synthesizeControlBuffers`。

### 5.2 3D 资产模型演进标准（解决当前积木占位感）
1. **当前阶段基线**：未导入外部二进制网格前，视口允许以程序化人体作为几何管线验证体；若停留在纯 JS 几何阶段优化，需优先补齐**地面投影接收平面 + 全 Mesh `castShadow/receiveShadow` + `LatheGeometry` 连续躯干曲线 + 简化五官/手掌朝向锚点**，消除浮空与塑料感。
2. **P1-α / P1-β 终态标准**：必须切换为由 `Blender 4.2+` + `MPFB2` 导出的真实 **`< 8k` 面 `web_proxy_glb` / `VRM 1.0`** 网格，通过 `GLTFLoader` 加载真实解剖拓扑、五指与面部轮廓，并由骨骼四元数驱动姿势与地面接触阴影。

---

## 6. 无障碍（a11y）、原生弹窗与表单契约

1. **原生 `<dialog>`**：阻断弹窗一律使用 `<dialog>` + `.showModal()`；禁止手写 `role="dialog"` / `aria-modal` / 自制 Focus Trap；强制添加 `dialog:modal { overscroll-behavior: contain; }` 与 `dialog::backdrop { overflow: hidden; overscroll-behavior: contain; }`，支持 `closedby="any"` 及指针落点轻点关闭兜底。
2. **工具栏键盘导航（`StudioDockToolbar`）**：设置 `role="toolbar"`、`aria-label`、`role="group"`、`role="separator"` 与 `focusgroup="toolbar wrap"`（无原生支持时启用左右方向键 Roving Tabindex 回退）；`aria-pressed` **仅**用于有开关状态的切换按钮，禁止挂在复制/导出等一次性动作按钮上。
3. **表单校验**：采用 `noValidate` + 失焦/提交同步 `aria-invalid`、`aria-describedby`、`:user-invalid` 及 `aria-live="polite"` 状态播报。

---

## 7. 明确禁区（NEVER DO THIS）

- ❌ **禁止**在 `shadcn/ui` 组件之外裸写硬编码 hex 颜色（如 `#123456`）或无变量 Tailwind 颜色类，所有主题色必须走 CSS 变量（`bg-card`、`text-foreground`、`border-border` 等）。
- ❌ **禁止**在 `@adt/studio-ui` 或 `apps/canvas-lite` 中引入带 `GPL / AGPL / Commons Clause` 的三方 UI/3D 库，或反向导入 `adt-platform/*`。
- ❌ **禁止**用普通多栏 CSS Grid 替代 `/studio` 的全屏 React Flow + 毛玻璃悬浮层结构。
- ❌ **禁止**在 React `useEffect` 中无条件把 `OrbitControls` 阻尼帧或未去重快照写回 `Stage` 状态。
- ❌ **禁止**把“程序化几何占位体”包装成已具备美术级人体精度（必须如实标注模型来源为程序化占位 vs 真实 `web_proxy_glb`）。

---

## 8. 确定性验收标准 & 待关联文件清单

### 验收门禁
- `node adt-open/scripts/ci-license-clean.mjs`：`0` 违规依赖；
- `pnpm --dir adt-open build && typecheck && test` 与 `pnpm --dir adt-platform build && typecheck && test`：全量通过（含真实 Headless Chrome 渲染断言）；
- Chrome DevTools 实测：`WebGL` 3D 渲染正常、`React Flow` 暗色节点一致、`0` 未捕获 Console Error。

### 审批通过后待联动的协议与文档清单（当前尚未修改以下文件）
1. [AGENTS.md](file:///home/keer/workspace/zhongshengxiang/AGENTS.md) —— 加入 `DESIGN.md` 至唯一文档真源索引，并对齐双仓前端栈基线（`@adt/studio-ui` + `@xyflow/react` + `three`）；
2. [docs/01_协议规范_ADT与智能体协议.md](file:///home/keer/workspace/zhongshengxiang/docs/01_协议规范_ADT与智能体协议.md) —— 关联 FOV、ScanNet 法线与 3D 视口展示契约；
3. [docs/02_系统架构设计_v2.md](file:///home/keer/workspace/zhongshengxiang/docs/02_系统架构设计_v2.md) —— 更新前端包关系与 4 层画布拓扑；
4. [docs/03_闭环流程完整实施方案.md](file:///home/keer/workspace/zhongshengxiang/docs/03_闭环流程完整实施方案.md) —— 绑定 `DESIGN.md` 第 8 节自动化浏览器验收门禁；
5. [docs/04_完整工程实施计划.md](file:///home/keer/workspace/zhongshengxiang/docs/04_完整工程实施计划.md) —— 同步更新 W5–W10 技术债修正与 `web_proxy_glb` 接入路径；
6. [docs/packages/00_仓库与包全景说明.md](file:///home/keer/workspace/zhongshengxiang/docs/packages/00_仓库与包全景说明.md)、[03_pkg_canvas_and_lite.md](file:///home/keer/workspace/zhongshengxiang/docs/packages/03_pkg_canvas_and_lite.md)、[04_apps_web_and_mini.md](file:///home/keer/workspace/zhongshengxiang/docs/packages/04_apps_web_and_mini.md) —— 补全 `@adt/studio-ui` 说明与页面拆分规范。
