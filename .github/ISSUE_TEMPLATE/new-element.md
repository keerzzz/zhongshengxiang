---
name: 新增元素词条（New Element）
about: 申请向 zsx-lexicon 新增 D1 / D2 / D3 / SND 元素词条
title: "[element]: "
labels: ["lexicon", "new-element"]
assignees: []
---

# 新增元素词条申请

> 目的：按 `docs/STANDARD.md` §3 数据字典规范收集新增元素信息，确保四层边界清晰。 ｜ 最后更新日期：2026-11-29

## 词条元数据（依据 STANDARD.md §3）
- **建议 `id`**（语义点分，如 `D1.ROLE.JOB.doctor` / `D3.MOVE.DOLLY.push_in`）：
- **`dimension`**：`D1` / `D2` / `D3` / `SND`
- **`field`**（如 `1.1_role`、`3.5_camera`、`A.3_voice`）：
- **`path`**（L1–L4 中文层级）：
- **`name.zh` / `name.en`**：
- **`prompt.zh` / `prompt.en`**（模型无关的标准提示词片段）：
- **外部编码映射（`alias_ids`，如有）**：
- **依据来源（`sources`）**：

## 合规与边界核对
- [ ] 该词条属于可入词元素层（`layer = element`, `prompt_injection_allowed = true`），**不是**画幅/时长/分辨率/种子/版权等 D4 规格字段
- [ ] D3.1（画风）未混入颗粒词，D3.6（介质）未混入画风名，D1（动作）未混入摄影机运动
- [ ] 不包含 18+（NSFW）或未授权真人肖像/受限明星名称
- [ ] 不包含“高级感 / 电影感 / cinematic look”等抽象废词（规则 R11）
