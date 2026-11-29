---
name: release
description: 当需要发布众生相新版本（npm 包、Python 包、MCP 或整体里程碑）、更新 CHANGELOG 与校验发版门禁时使用。
---

# 发版流程与 CHANGELOG 规范（release）

> 目的：规范众生相 monorepo 各子包与文档标准的版本发布门禁、语义化版本升级、CHANGELOG 归档与回溯检查。 ｜ 最后更新日期：2026-11-29

## 何时使用

- 准备发布 `@zsx/spec`、`@zsx/lexicon`、`@zsx/compiler`、`@zsx/camera`、`@zsx/mcp`、`zhongshengxiang`（Python）或月度模型适配更新版本。
- 准备将 `CHANGELOG.md` 中的 `[Unreleased]` 归档为正式版本号。

## 执行步骤

1. **检查版本语义与 RFC 门禁**：
   - 若包含 `zsx-spec` 破坏性字段变更，确认对应 RFC 已状态转为 `Accepted` 并更新了 JSON Schema。
   - 确认没有对任何已发布元素/配方 ID 进行重命名或删除（只允许 `deprecated` / `retired`）。
2. **完成模型档案与合规核查**：
   - 若本次发版包含模型适配器更新，核对 `docs/models/<model>.md`、回归样例与月度复核日期均已更新。
   - 核对未夹带未授权测试图片、18+ 内容或本地 API Key。
3. **运行全仓质量门禁**：
   - 依次执行全部校验命令，确保无错误与未处理报错。
4. **更新版本号与 `CHANGELOG.md`**：
   - 遵循 SemVer 同步更新受影响包的 `package.json` / `pyproject.toml`。
   - 将 `CHANGELOG.md` 中 `[Unreleased]` 的条目整理归档到 `## [vX.Y.Z] - YYYY-MM-DD`，按 `Added / Changed / Deprecated / Fixed / Security` 分类。
5. **创建本地 Tag 与发版提交（需维护者人工审核后推送）**：
   - 遵循 Conventional Commits：`chore(release): vX.Y.Z`。

## 校验命令

```bash
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm validate:data
```

## 示例

`CHANGELOG.md` 归档片段示例：

```markdown
## [Unreleased]

## [0.1.0] - 2026-12-15
### Added
- 发布 @zsx/spec 0.1.0 及 JSON Schema 导出
- 发布 @zsx/lexicon 0.1.0（合并 core 654 + extended 3,885 词条与 112 配方）
- 发布 @zsx/compiler 0.1.0（支持 10 个视频模型适配器与防呆校验）
```
