# Pull Request 核对清单

> 目的：确保所有合并进众生相主分支的代码、数据与文档遵守四层解耦契约与社区合规规范。 ｜ 最后更新日期：2026-11-29

## 变更类型
- [ ] 标准 / Schema（`packages/spec`，破坏性变更已附 RFC）
- [ ] 词库 / 配方（`data/`、`packages/lexicon`）
- [ ] 编译器 / 模型适配（`packages/compiler`、`docs/models/`）
- [ ] 镜头几何 / 3D / UI / 应用壳（`camera` / `stage3d` / `ui` / `canvas` / `timeline` / `apps/*`）
- [ ] 集成 / 文档 / 工程配置（`integrations/*`、`docs/*`、`skills/*`）

## 变更摘要
简要说明修改动机、影响范围与验证方式。

## 必须勾选的红线核查
- [ ] **规格层不入词**：任何 D4（`layer = "spec"`）字段均未拼接进输出 `prompt` 正文
- [ ] **ID 不可变**：未重命名或删除已发布元素/配方 ID（仅通过 `lifecycle` 标记废弃）
- [ ] **模型适配同步**（如涉及编译器）：已同步更新 `docs/models/<model>.md`、回归样例与 `CHANGELOG.md`
- [ ] **分层依赖正确**：底层包（`spec` / `lexicon` / `compiler` / `camera`）未引入任何 UI 或平台依赖
- [ ] **内容合规**：不涉及 18+、未授权真人肖像或未授权外部素材
- [ ] **全部检查通过**：本地已通过 `pnpm lint`、`pnpm typecheck`、`pnpm build`、`pnpm test`、`pnpm validate:data`
