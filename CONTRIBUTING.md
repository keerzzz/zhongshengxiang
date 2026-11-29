# 贡献指南（CONTRIBUTING）

> 目的：说明向众生相提交新元素、模型适配器更新、配方、代码与文档变更的标准流程与合规底线。 ｜ 最后更新日期：2026-11-29

感谢关注并参与 **众生相（ZhongShengXiang）**！在提交任何变更前，请先阅读 [AGENTS.md](./AGENTS.md) 与 [docs/STANDARD.md](./docs/STANDARD.md)。

## 1. 你可以贡献什么

- **新元素词条**：补充 D1（全年龄多体型人物/服饰/动作）、D2（场景/时代/天气/特效）、D3（风格/光影/色彩/镜头/介质）或 `SND`（声音）词条。请使用 [new-element Issue 模板](./.github/ISSUE_TEMPLATE/new-element.md) 或参考 [skills/add-element/SKILL.md](./skills/add-element/SKILL.md)。
- **模型适配器更新**：模型语法或参数限制变化时，更新 `docs/models/<model>.md`、编译器适配器及回归样例。请参考 [skills/add-model-adapter/SKILL.md](./skills/add-model-adapter/SKILL.md)。
- **特效配方与防呆规则**：提交新配方拆解及 `FORCE_LOCK` / `FORBID` 规则，参考 [skills/add-recipe/SKILL.md](./skills/add-recipe/SKILL.md)。
- **核心代码与集成**：`packages/*`、`apps/*`、`integrations/*` 的开发，进入对应目录前请先阅读该目录的 `AGENTS.md`。

## 2. 不可违背的红线

1. **规格层（D4）严禁进入提示词正文**：画幅、时长、帧率、分辨率、种子、版权标识等只能进入结构化 `params`，禁止拼进 `prompt`。
2. **已发布 ID 不可改名**：元素与配方 ID 一经发布只能 `deprecate` 或 `retire`，旧编码写入 `alias_ids`。
3. **内容合规**：绝不收录 18+（NSFW）内容；绝不收录未获明确书面授权的真人肖像、明星姓名或受限制工作室/IP 商标直接写入通用标准提示词。
4. **破坏性标准变更先写 RFC**：修改 `zsx-spec` 核心字段或四层边界，必须先基于 [docs/rfcs/0000-template.md](./docs/rfcs/0000-template.md) 提交讨论。

## 3. 本地开发环境与提交流程

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm validate:data
```

- 提交信息遵循 **Conventional Commits**：`feat(compiler): ...`、`fix(lexicon): ...`、`docs(models): ...`、`chore(repo): ...`。
- 全部文档（含本仓库内的指南与模型档案）使用**简体中文**；代码标识符与文件名使用**英文**。
- 提交 PR 时请完整勾选 [PR 模板](./.github/PULL_REQUEST_TEMPLATE.md) 中的核对项。
