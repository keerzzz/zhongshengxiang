# `@zsx/desktop`（Tauri 2 桌面端）

> **状态：Planned Skeleton (v0.2) — v0.1 请优先使用 `apps/web` 工作台或 `@zsx/mcp` 接入**
> 目的：说明众生相桌面端（Tauri 2）与 Web 端的差异能力、v0.2 平台桥接契约及本地密钥安全边界。 ｜ 最后更新日期：2026-12-04

本包在 v0.1 仅提供桌面端平台桥接与安全门禁 TypeScript 契约（`DESKTOP_SHELL_STATUS = "planned-v0.2"`），不包含 `src-tauri/` Rust 运行时实现。规划在后续版本复用 `apps/web` 全功能工作台，通过 Tauri 2 Rust 侧能力提供系统钥匙串 API Key 存取、本地大文件导出、系统 FFmpeg 合成及自带 Key（BYOK）直连生成队列。

- 协作规范与接口契约：[AGENTS.md](./AGENTS.md)
- 架构决策：`docs/decisions/0004-tauri-for-desktop-mobile.md`（本地归档）
