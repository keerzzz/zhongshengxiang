---
title: Git 企业级工作流与分支协作规范
version: 1.0.0
date: 2026-11-28
---

# Git 企业级工作流与分支协作规范

本文档定义**众生相（ADT）**的 Git 仓库拓扑、Trunk-Based 分支模型、Conventional Commits 提交标准、自动化 Git Hooks 与 GitHub Actions 合规门禁，以及 `adt-open` 开源子仓的安全剥离发布流程。

---

## 1. 仓库拓扑与第一性决策

当前阶段采用**根目录单仓管理 + `subtree split` 对外开源剥离**架构：

- **统一真源与原子联动**：`AGENTS.md`、`docs/`、`adt-open/`（Apache-2.0）与 `adt-platform/`（商业专有）位于同一 Git 历史内，一次 PR 即可原子完成“协议 Schema 修改 → TS/Python 双端引擎 → 商业 Worker/后端消费”。
- **边界硬隔离**：通过 [check-open-core-boundary.mjs](file:///home/keer/workspace/zhongshengxiang/scripts/git/check-open-core-boundary.mjs) 与 [ci-license-clean.mjs](file:///home/keer/workspace/zhongshengxiang/adt-open/scripts/ci-license-clean.mjs) 在本地 Hook 与 CI 阻断任何反向依赖与传染性许可证混入。
- **托管安全提醒（技术债声明）**：根仓库 `keerzzz/zhongshengxiang` 包含专有目录 `adt-platform/`，**必须托管在私有（Private）远端**；对外发布公开开源镜像时，命名约定为 `keerzzz/zhongshengxiang-open`，且仅允许通过 [export-adt-open.sh](file:///home/keer/workspace/zhongshengxiang/scripts/git/export-adt-open.sh) 拆出 `adt-open/` 独立历史后推送。

---

## 2. Trunk-Based 分支模型

| 分支模式 | 用途 | 生命周期 | 合并策略 |
|---|---|---|---|
| `main` | 唯一长期受保护主干，始终可构建、可部署 | 永久 | 仅允许通过 PR 合入（禁止直推与 force-push） |
| `feat/<scope-or-topic>` | 新功能、新资产管线、新页面或协议扩展 | 短生命周期（建议 1–3 天内 PR 合入） | Squash & Merge（单功能凝聚为一条主干提交） |
| `fix/<topic>` | 缺陷修复与回归补丁 | 短生命周期 | Squash & Merge |
| `docs/<topic>` | 协议文档、架构或工程说明修订 | 短生命周期 | Squash & Merge |
| `refactor/<topic>` / `test/<topic>` / `chore/<topic>` / `ci/<topic>` | 重构、测试向量补充、依赖维护、CI 调整 | 短生命周期 | Squash & Merge |
| `hotfix/<topic>` | 线上紧急故障修复（修复后同步 PR 回 `main` 并打补丁 Tag） | 即刻关闭 | Squash / Rebase |
| `release/<x.y>` | 可选发布稳固分支（仅限版本冻结窗口微调） | 随版本归档 | PR 回合 `main` |

**GitHub Branch Protection 建议配置（`main`）**：
1. 启用 **Require a pull request before merging**（至少 1 名 Reviewer，敏感路径按 [.github/CODEOWNERS](file:///home/keer/workspace/zhongshengxiang/.github/CODEOWNERS) 审核，注意在 GitHub 组织中先建立对应团队后再开启严格 Code Owner 门禁）。
2. 启用 **Require status checks to pass before merging**，必选以下三个状态检查：
   - `Hygiene, Branch & Commit Policy`
   - `adt-open TS Build, Test & RSK-LIC-01`
   - `Python Parity & RSK-LIC-02 Model Lock`
3. 启用 **Require linear history**、禁止 force-push 与分支删除。

---

## 3. 提交信息规范（Conventional Commits）

所有本地与 PR 提交均由 [check-commit-msg.mjs](file:///home/keer/workspace/zhongshengxiang/scripts/git/check-commit-msg.mjs) 校验（模板见 [.gitmessage](file:///home/keer/workspace/zhongshengxiang/.gitmessage)）：

```text
<type>(<scope>): <subject>
```

- **允许的 `type`**：`feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`、`revert`。
- **推荐 `scope`**：`schema`、`core`、`open`、`platform`、`workers`、`directus`、`web`、`mini`、`infra`、`docs`、`git`。
- **格式要求**：`subject` 长度 `3–100` 字符；`Merge ...` / `Revert "..."` / `fixup! ` / `squash! ` 自动放行。

---

## 4. 本地开发日常 SOP 与 Git Hooks

新机器拉取仓库后先执行一次环境脚本：

```bash
./scripts/git/setup-git.sh
```

脚本会自动写入仓内配置：`core.hooksPath=.githooks`、`commit.template=.gitmessage`、`pull.rebase=true`、`rebase.autoStash=true`、`fetch.prune=true`、`rerere.enabled=true`。

**常规开发流程**：

```bash
git checkout main && git pull --rebase
git checkout -b feat/core-shot-vectors
# ...编码与本地自测...
git add <files>
git commit -m "feat(core): expand 9x16 calibrated golden vectors"
git push -u origin feat/core-shot-vectors
# 通过 GitHub PR 模板与 CI 门禁合入 main
```

**三道本地自动化 Hook（[.githooks/](file:///home/keer/workspace/zhongshengxiang/.githooks)）**：
1. `pre-commit`（调用 [check-staged-hygiene.sh](file:///home/keer/workspace/zhongshengxiang/scripts/git/check-staged-hygiene.sh)）：禁止直接提交 `main`（初始化/极端应急可用 `ADT_ALLOW_MAIN_COMMIT=1` 临时放行）、校验分支命名、拦截冲突标记、`>5MB` 大二进制、私钥/Token 硬编码，并对暂存命中的 `adt-open/` 与 `adt-platform/workers/` 自动跑边界、开源许可与模型白名单检查。
2. `commit-msg`：强制 Conventional Commits 格式。
3. `pre-push`：禁止直接推送 `main`（初始化可用 `ADT_ALLOW_MAIN_PUSH=1`）、运行完整 `pnpm build/typecheck/test`、CLI 固件校验、`ci-license-clean`、`check_model_lock.py` 及 Python `pytest`（若本地 venv 存在）。

---

## 5. 版本发布与 `adt-open` 开源导出

1. **内部/整仓发布**：在 `main` 通过全量 CI 后打语义化标签并推送（触发 [release.yml](file:///home/keer/workspace/zhongshengxiang/.github/workflows/release.yml)）：
   ```bash
   git tag -a v0.2.0 -m "chore(release): v0.2.0 W1 foundation"
   git push origin v0.2.0
   ```
2. **公开 `adt-open` 独立仓导出**：使用 [export-adt-open.sh](file:///home/keer/workspace/zhongshengxiang/scripts/git/export-adt-open.sh) 通过 `git subtree split --prefix=adt-open` 仅剥离 `adt-open/` 目录历史，绝不暴露 `adt-platform/`：
   ```bash
   ./scripts/git/export-adt-open.sh adt-open-release [open-remote-name]
   ```
