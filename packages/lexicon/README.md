# `@zsx/lexicon`

> 目的：说明 `@zsx/lexicon` 词库与配方索引包的职责、数据来源与约束入口。 ｜ 最后更新日期：2026-11-29

负责从 `data/raw/` 构建并合并 `core`（约 654 条）+ `extended`（3,885 条）元素词库与 112 个特效配方，提供中英文检索、支持等级查询与 `alias_ids` 反查能力。

- 协作规范与 API 草案：[AGENTS.md](./AGENTS.md)
- 源数据说明：[data/README.md](../../data/README.md)
- 数据构建技能：[skills/data-pipeline/SKILL.md](../../skills/data-pipeline/SKILL.md)
