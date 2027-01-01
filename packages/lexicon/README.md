# `@zsx/lexicon`

> 目的：说明 `@zsx/lexicon` 词库与配方索引包的职责、数据来源与约束入口。 ｜ 最后更新日期：2027-01-01

负责从 `data/raw/` 构建并合并 `core`（约 654 条）+ `extended`（3,885 条）元素词库与 112 个特效配方，提供中英文检索、支持等级查询与 `alias_ids` 反查能力。

软件采用 MIT。随包的 `fixtures/sample-lexicon.json` 由[众生相](https://github.com/keerzzz/zhongshengxiang)提供（Data from ZhongShengXiang (zsx-spec / zsx-lexicon)），按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。导入的数据仍适用原许可。

- 协作规范与 API 草案：[AGENTS.md](./AGENTS.md)
- 源数据说明：[data/README.md](../../data/README.md)
- 数据构建技能：[skills/data-pipeline/SKILL.md](../../skills/data-pipeline/SKILL.md)
