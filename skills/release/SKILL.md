---
name: release
description: 当需要发布众生相新版本（核心 npm 包、@zsx/mcp 或整体里程碑）、更新 CHANGELOG 与执行发版治理门禁时使用。
---

# 发版流程与 CHANGELOG 规范（release）

> 目的：规范众生相 monorepo 各公开包与标准文档的版本发布门禁、语义化版本升级、Schema 零漂移校验与 CHANGELOG 归档流程。 ｜ 最后更新日期：2026-12-04

## 何时使用

- 准备发布公开 npm 包（`@zsx/spec`、`@zsx/lexicon`、`@zsx/compiler`、`@zsx/camera`、`@zsx/mcp`）或归档里程碑版本（注：`apps/desktop`、`apps/mobile`、`integrations/{python,comfyui,skills-pack}` 在 v0.1 标注为 `Planned (v0.2)`，暂不对外发布空包）。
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
