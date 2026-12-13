---
name: release
description: 当需要发布众生相新版本（核心 npm 包、@zsx/mcp 或整体里程碑）、更新 CHANGELOG 与执行发版治理门禁时使用。
---

# 发版流程与 CHANGELOG 规范（release）

> 目的：规范众生相 monorepo 各公开包与标准文档的版本发布门禁、语义化版本升级、Schema 零漂移校验与 CHANGELOG 归档流程。 ｜ 最后更新日期：2026-12-13

## 何时使用

- 准备发布公开 npm 包（`@zsx/spec`、`@zsx/lexicon`、`@zsx/compiler`、`@zsx/camera`、`@zsx/mcp`）、发布三端应用或归档里程碑版本。应用附件与包管理平台分开发布。
- 准备将 `CHANGELOG.md` 中的 `[Unreleased]` 条目归档为正式版本号。

## 执行步骤

1. **检查版本语义与不可变契约门禁**：
   - 若包含 `zsx-spec` 破坏性变更，确认对应 RFC（基于 `docs/rfcs/0000-template.md`）已获批且 `packages/spec/schema/` 已同步导出零漂移。
   - 确认未重命名或硬删除任何已发布元素/配方主键 ID（废弃仅允许修改 `lifecycle` 为 `deprecated` / `retired`）。
2. **完成 16 模型档案与门面双语核查**：
   - 核对 `docs/models/*.md`（10 视频 + 6 图片共 16 份档案）、Golden 回归测试、`README.md` 与 `README.en.md` 状态同步且零断链。
   - 核对公开包（如 `@zsx/mcp`）已移除 `"private": true`，具备 `"files"`、`"publishConfig": { "access": "public" }` 与可执行入口。
3. **运行全量确定性门禁**：
   - 依次执行下方全部校验命令，确认退出码均为 `0`。
4. **更新版本号与 `CHANGELOG.md`**：
   - 按 SemVer 更新目标 `package.json` 版本，整理 `CHANGELOG.md`（按 `Added / Changed / Deprecated / Fixed / Security` 分类）。
5. **创建发版提交与 Tag（需维护者确认后推送）**：
   - 遵循 Conventional Commits：`chore(release): vX.Y.Z`。

## GitHub 发布说明

1. 在 [CHANGELOG.md](../../CHANGELOG.md) 的 `## [Unreleased]` 下先写一段用户能直接看懂的变化，再用 `### Added`、`### Fixed` 等栏目记录详情。归档时保留空的 `Unreleased`，新版本标题用 `## [X.Y.Z] - YYYY-MM-DD`，预发布版可用 `## [X.Y.Z-beta.1] - YYYY-MM-DD`。
2. 修改变更日志或发布配置的 PR 会运行 [Release Notes Preview](../../.github/workflows/release-notes.yml)。合入默认分支后，也可在 Actions 手动运行。分支和 PR 只预览 `Unreleased`。在运行摘要中查看正文，或下载 `release-notes` 工件里的 `release-notes.md`。
3. 维护者确认并推送 `vX.Y.Z` 或预发布标签后，工作流从该提交读取同版本的归档条目。版本缺失、重复或正文为空时停止，避免带入其他版本。摘要链接打开预填标签、标题、简介和变更日志链接的发布表单，预发布标签会勾选预发布选项。链接过长时正文仅保留变更日志链接，完整说明仍在工件中。
4. 需要已合并 PR 和贡献者列表时，在 GitHub 的新建发布页面核对上一个标签，首次发布可留空，点击 **Generate release notes**。分类由 [release.yml](../../.github/release.yml) 按 PR 标签决定。核对最终正文，确认安装包、平台和兼容性陈述都有实测依据。

工作流仅有仓库内容读取权限。推送标签、保存发布草稿、发布 Release 和分发软件包均由维护者另行决定。

本地运行 `node scripts/release-notes.mjs` 预览未发布内容，追加 `vX.Y.Z` 可检查对应归档。运行 `node --test scripts/release-notes.test.mjs` 验证版本选择和表单字段。

## 平台安装包预发布

1. 对齐根目录、三个应用的 `package.json` 及桌面 `Cargo.toml`、`Cargo.lock`、`tauri.conf.json` 版本。Android 在 `apps/mobile/android/AndroidManifest.xml` 递增 `versionCode`。工程格式与核心包保持独立。归档变更日志并提交 PR。
2. [Release apps](../../.github/workflows/release-apps.yml) 在 PR、手动运行和版本标签上生成四个独立工件。工作流只读，无签名密钥。在目标系统的干净检出中安装锁定依赖，执行 `bash scripts/release-apps.sh linux`（也可选 `windows`、`macos`、`android`）。Linux 另执行 `node apps/web/e2e-release/verify.mjs` 复测离线页面。`dist/verification/` 仅供内部验证。
3. 合入主线且检查通过后，在维护者授权范围内推送新标签。核对标签提交、Release Notes Preview 和四个平台的检查，下载该标签运行的 `installer-*` 工件到同一空目录，核对来源。PR 工件不用于发布。
4. Android 由维护者在本地使用专用 Beta 密钥签名，保留同一签名以支持升级。使用 `apksigner sign --ks <库路径> --out <目录>/ZhongShengXiang-v<版本>-Android.apk <目录>/ZhongShengXiang-v<版本>-Android-unsigned.apk`，用交互提示或系统钥匙串提供口令。核对证书指纹并实测安装、导入和预演。不要提交或上传密钥、口令或未签名 APK 到 Release。
5. 在标签对应的干净检出上执行 `bash scripts/release-apps-stage.sh <下载目录> <新目录>`。核对四个文件、SHA-256 和[安装说明](../../docs/try-release.md)。发布草稿仅附加新目录中的 `.exe`、`.dmg`、`.deb`、已签名 `.apk`。正文列出各系统的直接下载链接、签名限制和校验值。预发布勾选 **Set as a pre-release**。公开后重新下载并逐项核对。

## 校验命令

```bash
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm validate:data && pnpm validate:data -- --fixtures-only
pnpm --filter @zsx/spec export:schema && git diff --exit-code packages/spec/schema/
pnpm check:policy
```

## 示例

`CHANGELOG.md` 归档片段示例：

```markdown
## [Unreleased]

## [0.1.0] - 2026-12-15
### Added
- 发布 `@zsx/spec`、`@zsx/lexicon`、`@zsx/compiler`、`@zsx/camera` 与 `@zsx/mcp` 0.1.0
- 支持 10 个视频模型与 6 个图片模型（共 16 个模型适配器与公开档案）
- 交付 `apps/web` 墨韵片场三列实时编译工作台
```
