# `apps/web` 智能体协作协议

> 目的：定义全功能 Web 壳应用 `apps/web` 的范围、API 草案、依赖约束与测试要求。 ｜ 最后更新日期：2026-11-29

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
作为众生相的全功能浏览器前端壳（React 19 + Vite + TanStack Router/Query + Dexie IndexedDB），编排欢迎页、资产库、详情弹窗与画布/时间轴/3D 工作台路由，支持纯静态托管。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
import type { Project } from '@zsx/spec';

export interface WebAppBootstrapConfig {
  defaultLocale: 'zh-CN' | 'en-US';
  storageNamespace: string;
  enableExperimental3D: boolean;
}

export interface LocalProjectStore {
  listProjects(): Promise<Project[]>;
  getProject(id: string): Promise<Project | undefined>;
  saveProject(project: Project): Promise<void>;
  deleteProject(id: string): Promise<void>;
}
```

## 3. 依赖白名单
- 允许依赖：全部 `packages/*`（`@zsx/spec`、`lexicon`、`compiler`、`camera`、`ui`、`canvas`、`timeline`、`stage3d`）、`react`、`vite`、`@tanstack/react-router`、`@tanstack/react-query`、`dexie`、`i18next`。
- 禁止依赖：`apps/desktop`、`apps/mobile`、Rust/Tauri 原生系统 API（需通过平台能力适配器注入）。

## 4. 禁止事项
- **严禁**在 `apps/web` 中重复编写模型提示词拼接或防呆校验逻辑（必须调用 `@zsx/compiler`）。
- **严禁**将用户存储在本地浏览器的参考图或 API Key 上传到任何未授权第三方服务器。

## 5. 测试要求
- 核心路由（`/`、`/library`、`/studio/:projectId`）可构建与挂载烟雾测试（Vitest）。
- 端到端测试（Playwright，v0.1+）：资产检索 → 选配方 → 切换模型复制提示词、验证 `blocked` 拦截 UI。

## 6. 待办
- [ ] v0.1：搭建 Vite + TanStack Router 骨架，上线欢迎引导页、资产库列表页与详情弹窗（F5/F6）。
- [ ] v0.2：集成 `@zsx/canvas`、`@zsx/timeline` 与 Dexie 本地项目持久化（F8/F9）。
- [ ] v0.3：接入 `@zsx/stage3d` 与 `@zsx/camera` 实现 2D/3D 视图无缝切换（F11/F12）。
