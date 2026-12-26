# `@zsx/ui` 智能体协作协议

> 目的：定义设计系统与通用交互组件包 `@zsx/ui` 的职责、接口草案、依赖限制与测试要求。 ｜ 最后更新日期：2026-12-25

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
基于 Tailwind CSS 4 + shadcn/ui（Radix）+ Lucide 提供三端共用的设计令牌、基础 UI 原语及防呆状态可视化组件（四维徽章、支持等级矩阵、`FORCE_LOCK` 锁标与 `FORBID` 禁用提示）。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
import type { DimensionKind, SupportLevel } from '@zsx/spec';

export interface GuardrailBadgeProps {
  mode: 'force_lock' | 'forbid' | 'blocked' | 'warning';
  reason: string;
  recipeName?: string;
}

export interface SupportMatrixBadgeProps {
  support: Record<string, SupportLevel>;
  selectedModel?: string;
}

export interface ElementCardProps {
  id: string;
  dimension: DimensionKind;
  nameZh: string;
  nameEn: string;
  tier?: 'core' | 'extended';
  locked?: boolean;
  forbiddenReason?: string;
}
```

## 3. 依赖白名单
- 允许依赖：`@zsx/spec`、`react`、`react-dom`、Radix UI / shadcn 原语、`lucide-react`、`tailwindcss`。
- 禁止依赖：`@zsx/canvas`、`@zsx/timeline`、`@zsx/stage3d`、`apps/*`。

## 4. 禁止事项
- **严禁**在 UI 组件中硬编码十六进制颜色（必须使用 [DESIGN.md](../../DESIGN.md) 与 `docs/design/DESIGN_SYSTEM.md`（本地归档）定义的 `--zsx-*` CSS 语义变量）。
- **严禁**在组件内部私自拼装或改写模型提示词。
- **严禁**仅靠颜色区分 `FORBID` / `FORCE_LOCK` 状态（必须带图标、`aria-disabled`、`aria-describedby` 与文字原因，且 `Button` / `ElementCard` 必须在 JS 事件层拦截 `aria-disabled` 的点击与键盘激活）。

## 5. 测试要求
- 对防呆状态（`FORCE_LOCK` 已选不可取消、`FORBID` 禁用理由与 `aria-describedby` 关联、`Button` `aria-disabled` 键盘/点击拦截、缺失模型 `SupportMatrixBadge` 未收录提示、`AppShell` 抽屉 `Escape` 关闭与背景 `inert`）编写 Vitest 组件测试。

## 6. 已完成基线
- [x] 配置 Tailwind CSS 4 `light-dark()` 主题令牌文件与亮/暗色模式切换。
- [x] 接入 shadcn/ui 基础组件与四维/支持度/防呆徽章组件。
- [x] 实现 `AppShell` 自适应五槽位壳层（窄屏抽屉支持 `Escape` 关闭与背景 `inert` 隔离）。
- [x] Phase C（C1）新增共用 `TaskStatusBadge`（覆盖 `submit_unknown` 等 11 个生命周期状态，图标 + 语义 CSS 令牌 + 中英 `aria-label`），测试见 `src/task-status-badge.test.tsx`。
