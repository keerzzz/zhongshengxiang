# `@zsx/desktop`（Tauri 2 桌面端）

> 目的：说明众生相桌面端（Tauri 2）与 Web 端的差异能力及本地密钥安全边界。 ｜ 最后更新日期：2026-11-29

桌面端复用 `apps/web` 全功能工作台，并借助 Tauri 2 Rust 侧能力补充系统钥匙串存 API Key、本地大文件导出、系统 FFmpeg 合成及 v0.3 的自带 Key 直连生成队列。

- 协作规范与接口草案：[AGENTS.md](./AGENTS.md)
- 架构决策：`docs/decisions/0004-tauri-for-desktop-mobile.md`（本地归档）
