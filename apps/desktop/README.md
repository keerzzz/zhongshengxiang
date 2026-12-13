# `apps/desktop`（Tauri 2 桌面端壳）

> **v0.2 Beta** 提供 Windows x64、macOS 通用和 Linux x64 安装包。付费派发关闭。
> 目的：说明众生相桌面端 Tauri 2 工程结构、运行时桥注入、系统钥匙串零明文边界、原生选文件授权读写与本地验证命令。 ｜ 最后更新日期：2026-12-12

## 架构与安全边界

- **复用 Web 静态构建 + 启动期桥注入**：`src-tauri/tauri.conf.json` 指向 `../../web/dist/app`；`src-tauri/src/lib.rs` 通过 `tauri::plugin::Builder::js_init_script` 在页面脚本执行前注入 `window.__ZSX_PLATFORM_BRIDGE__`，使 `SettingsView` 与 `ExportView` 实际运行入口直接走原生钥匙串与授权文件 IPC（`apps/web` 对 `apps/desktop` 零反向依赖）。
- **系统钥匙串（无明文回退）**：`src-tauri/src/keychain.rs` 仅暴露 `desktop_set_api_key`、`desktop_has_api_key`、`desktop_delete_api_key`（不向 WebView 回读密钥；Linux 经 `secret-tool` stdin，macOS 经 `security -i` stdin，Windows 经凭据管理器，绝不放进 argv；桌面模式下 `saveUserSettings` 强制剥离 `apiKey`，钥匙串失败时停止保存并报错）。
- **原生选文件强授权 + 原子写入**：`src-tauri/src/project_io.rs` 由 `AuthorizedPathsState` 记录原生文件选择器授予的规范化（已消解符号链接）`.zsx.json` 路径；所有读写 IPC 拒绝任何未通过原生选择器授权的路径与符号链接，写入采用 `NamedTempFile` + `sync_all` + 原子重命名（写失败保留原文件）。
- **全槽位跨端媒体巡检**：`auditPortableMediaReferences` 与 Web 端 `auditProjectPortableMedia` 覆盖 `characters.refs`、`scenes.refs`、`canvasBindings.assets.imageUri`、`shots.keyframes.imageUri` 与 `shots.controlPack.*`。
- [安装包与系统要求](../../docs/try-release.md) · [维护者构建流程](../../skills/release/SKILL.md)

## 本地校验

```bash
pnpm --filter @zsx/web build
pnpm --filter @zsx/desktop test
cargo test --offline --lib --bins --manifest-path apps/desktop/src-tauri/Cargo.toml
```

- 协作协议：[AGENTS.md](./AGENTS.md)
- 界面与三端外框规范：[../../DESIGN.md](../../DESIGN.md)
