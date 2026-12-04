# `@zsx/mobile`（移动端轻量应用）

> **状态：Planned Skeleton (v0.2) — v0.1 请优先使用响应式 `apps/web` 工作台或 `@zsx/mcp` 接入**
> 目的：说明众生相移动端的轻量只读定位（浏览、复制、项目查看、预演）、v0.2 契约与选型策略。 ｜ 最后更新日期：2026-12-04

本包在 v0.1 仅提供移动端 4-Tab 竖屏只读预演壳的能力边界与 `ProjectSchema` 校验契约（`MOBILE_SHELL_STATUS = "planned-v0.2"`），不包含原生移动端打包壳代码。规划面向 iOS / Android（首选 Tauri 2 移动端，备选 Expo），聚焦外出查词、切模型复制配方、查看短剧分镜项目与时间轴播放预演。

- 协作规范与接口契约：[AGENTS.md](./AGENTS.md)
- 架构决策：`docs/decisions/0004-tauri-for-desktop-mobile.md`（本地归档）
