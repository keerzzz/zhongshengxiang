# `apps/web` 智能体协作协议

> 目的：定义全功能 Web 壳应用 `apps/web` 的范围、API 草案、依赖约束与测试要求。 ｜ 最后更新日期：2026-12-25

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
作为众生相的全功能浏览器前端壳（React 19 + Vite + 原生 History API 路由 + 原生 IndexedDB 本地存储），编排分层多级词库编译台（`/`）、轻量分镜画布（`/studio`）、3D 导演台（`/stage3d`）、生产导出清单（`/export`）与工作台设置页（`/settings`），支持纯静态托管。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
import type { Project } from '@zsx/spec';

export interface WebAppBootstrapConfig {
  defaultLocale: 'zh-CN' | 'en-US';
  storageNamespace?: string;
  enableExperimental3D?: boolean;
}

export interface LocalProjectStore {
  listProjects(): Promise<Project[]>;
  getProject(id: string): Promise<Project | undefined>;
  saveProject(project: Project): Promise<void>;
  deleteProject(id: string): Promise<void>;
}
```

## 3. 依赖白名单
- 允许依赖：全部 `packages/*`（`@zsx/spec`、`lexicon`、`compiler`、`camera`、`ui`、`canvas`、`timeline`、`stage3d`）、`react`、`react-dom`、`vite`、`@tanstack/react-virtual`、`cmdk`、`i18next`、`react-i18next`、`lucide-react`。
- 禁止依赖：`apps/desktop`、`apps/mobile`、Rust/Tauri 原生系统 API（需通过平台能力适配器注入）。

## 4. 禁止事项
- **严禁**在 `apps/web` 中重复编写模型提示词拼接或防呆校验逻辑（必须调用 `@zsx/compiler`）。
- **严禁**将用户存储在本地浏览器的参考图或 API Key 上传到任何未授权第三方服务器（BYOK API Key 默认仅存 `sessionStorage`，开发代理在启用服务端环境变量密钥时锁死上游域名并拦截内网 SSRF）。
- **严禁**在命中 D4 泄漏或 `blocked` 状态时放行 AI 润色采纳、导出或复制。

## 5. 测试要求
- 核心路由（`/`、`/studio`、`/stage3d`、`/export`、`/settings`）挂载、工程刷新恢复、S1→S2→S4 一致性与中英双语键对称测试（Vitest）。
- 端到端测试（Playwright）：资产检索 → 选配方 → 切换模型复制提示词、验证 `blocked` 拦截 UI。

## 6. 已完成基线
- [x] v0.1：React 19 + Vite + History API 架构，上线词库与配方编译台、详情弹窗、`⌘K` 与路由级 `React.lazy` 按需拆包。
- [x] v0.2：集成 `@zsx/canvas`、`@zsx/timeline` 与原生 IndexedDB 本地活跃工程自动持久化。
- [x] v0.3：接入 `@zsx/stage3d` 与 `@zsx/camera` 实现 2D/3D/分屏视图切换与多镜序列导出闭环。
- [x] Phase A（A1–A6）：统一保存状态机（本次编辑 / 已存浏览器 / 已存原生文件 / 仅内存 / 导出已发起）、跨标签页旧修订冲突拦截与 `beforeunload` 提醒、25 MiB UTF-8 导出与原生回写预检、静态词库来源/摘要与媒体清单审计、A3 主体来源/表情显式清除/非人主体防呆、A4 五种创作模式与生成前检查（Preflight）、A5 生成记录/候选回填/定版复用与润色采纳基线追踪，以及开发态 + 生产静态包 Playwright E2E 闭环。
- [x] Phase B（B1–B3）：项目媒体素材面板（槽位、来源/用途/授权、本地多选与粘贴、URL/网页候选、格式/尺寸/元数据检测、SHA-256 去重、过期/无权限/离线/格式不符/损坏诊断与手动本地回退、便携媒体包导出/应用）；区域反推对话框（证据/推断/目标分离、结构化差异逐项采纳/拒绝/锁定/撤销、断流保留原稿、手动改正、固定数据与受控通道、D4 重编译校验与持久化）；语义图层编辑器（分组/排序/隐藏/锁定/中英提示词/参考绑定）与工作流导入诊断面板（固定工具/节点版本、缺失节点、兼容性、丢失说明、仅解析不自动执行、显式批准重放、结果回填关联）；桌面端受控 AI 请求桥（Key 不进入 WebView）。
- [x] Phase C（C1–C3）：`TaskQueuePanel`（本地模拟任务队列，并发上限 2、`submit_unknown` 先续查不盲发、`cancel_pending` 可见、重启续查不重扣、离线交付清单与手动外部回填，位于 Studio 右侧检查器与 `/export` 导出面板）、`EpisodicAssetPanel`（集→叙事场→镜头与物理地点分离、倒叙/并行承接点、资产版本影响预览与 `finalized` 保护、依赖清单）、`VideoReversePanel`（切点/关键帧、人工补点、解码失败保留原文件、四个独立视频编辑意图与多轨道时间参数持久化）；新增 `utils/task-queue.ts`、`utils/task-queue-client.ts`、`utils/episodic-assets.ts`、`utils/video-reverse.ts`、`utils/timeline-multitrack.ts`；保留 37 条 starter 不变，提供 `C2_SUPPLEMENTAL_ELEMENTS` 与 `createC2LexiconRegistry` 供 C2 固定用例与本地词库合并；新增开发态/生产态 E2E（`e2e/phase-c.spec.ts`、`e2e-prod/phase-c-prod.spec.ts`）。所有外部派发仅本地模拟，未配置远端时保留离线交付清单。
