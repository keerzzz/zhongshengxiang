# `apps/mobile`（移动端 4-Tab 只读预演壳）

> **状态：v0.2-beta（4-Tab 窄屏只读预演 WebView 壳：词库 2 列 + 底部抽屉 / 配方编译复制 / 9:16 竖屏故事板 / `@zsx/timeline` 只读预演；真机 iOS/Android 基准测试与 Tauri 移动 / Expo 最终取舍待真机实测后定）**
> 目的：说明移动端只读预演壳的功能范围、依赖隔离红线与本地构建校验方法。 ｜ 最后更新日期：2026-12-12

## 能力与依赖边界

- **四 Tab 只读架构**：`lexicon`（词库 2 列网格 + 底部详情抽屉）、`recipes`（配方编译 + 受 `blocked` 门禁保护的一键复制）、`storyboard`（9:16 竖屏故事板 + 缺图/不可寻址媒体告警 + 权限取消不改工程的相册入口）、`preview`（`@zsx/timeline` 只读顺序预演）。
- **严格零重型包依赖**：仅消费 `@zsx/spec`、`@zsx/lexicon`、`@zsx/compiler`、`@zsx/ui`、`@zsx/timeline`；**严禁引入或打包 `@zsx/canvas`、`@zsx/stage3d`、`@xyflow/react`、`three` 或 `apps/desktop`**。

## 本地校验

```bash
pnpm --filter @zsx/mobile typecheck
pnpm --filter @zsx/mobile build
pnpm --filter @zsx/mobile test
```

- 协作协议：[AGENTS.md](./AGENTS.md)
- 界面与三端外框规范：[../../DESIGN.md](../../DESIGN.md)
