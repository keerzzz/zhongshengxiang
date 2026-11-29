# 变更日志（CHANGELOG）

> 目的：按照 Keep a Changelog 格式记录众生相各版本的标准、词库、模型适配与工程变更。 ｜ 最后更新日期：2026-11-29

本文件格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Added
- 初始化众生相 monorepo 骨架（pnpm workspace + Turborepo + TypeScript strict + Vitest + Oxlint）。
- 建立 `AGENTS.md` 根协议与全部 `packages/*`、`apps/*`、`integrations/*` 子协议及 API 类型草案。
- 迁入 `docs/PRD.md`、`docs/ARCHITECTURE.md`、`docs/STANDARD.md`、`docs/CONTEXT_SUMMARY.md`。
- 完成 `docs/design/` 四份设计文档（`DESIGN_SYSTEM.md`、`IA_AND_PAGES.md`、`INTERACTION_SPEC.md`、`WIREFRAMES.md`）。
- 新增 5 条架构决策记录 `docs/decisions/0001`–`0005`、RFC 模板 `docs/rfcs/0000-template.md` 与 `docs/glossary.md`。
- 整理产出 10 个视频模型档案 `docs/models/`（kling、seedance、hailuo、vidu、wan、pixverse、veo、runway、luma、pika）。
- 新增 6 个智能体技能 `skills/*`（add-element、add-model-adapter、add-recipe、compile-prompt、data-pipeline、release）。
- 迁入 `data/raw/` 全部只读 Phase 2 CSV 源数据及 `scripts/validate-data.mjs` 占位脚本。
- 新增 `LICENSE`（Apache-2.0 核心/集成）、`LICENSE-AGPL`（AGPL-3.0-only 工作台/应用壳）、`LICENSE-DATA`（CC BY 4.0 数据）、社区治理文档与 `.github/` 模板及 CI 工作流。
- 新增 `DESIGN.md`（公开简化版 UI 与三端设计总览）与 `README.en.md`（英文开源门面，与 `README.md` 互链）。
- 落实方案 5A：公开仓库仅托管协议规范、标准与模型档案，内部设计/决策与 `data/raw/` 保留于本地归档。
