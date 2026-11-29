# 词库与配方源数据说明（data/）

> 目的：记录 `data/raw/` 的数据来源、协议、分层合并与兜底机制以及旧前缀向 `zsx-spec` 四维 ID 的迁移规则。 ｜ 最后更新日期：2026-11-30

## 1. 目录结构与只读约定

- `data/raw/`（本地归档，不随公开仓库上传）：从资料包原样复制的只读源 CSV，**禁止直接手改已核对的基线行**；所有衍生 JSON 构建产物将写入 `packages/lexicon` 或构建目录，不得覆盖 `data/raw/`。

| 文件 | 行数（不含表头） | 说明 |
|---|---|---|
| `per_role.csv` | 1,679 | 人物与主体角色/造型词条（旧前缀 `PER.*`） |
| `per_act.csv` | 753 | 动作与表演词条（旧前缀 `PER.*`） |
| `world_style.csv` | 860 | 世界时空、风格、光影、色彩、材质、特效词条（旧前缀 `WLD.*`） |
| `av_camera.csv` | 611 | 视听、镜头、运镜、声音与画幅词条（旧前缀 `AV.*`，含 18 条 `AV.RATIO.*`） |
| `recipes.csv` | 112 | 特效与玩法配方主表（拆解到元素与原生模板） |
| `camera_mapping.csv` | 43 | 标准运镜到 10 个视频模型的参数/提示词映射 |
| `style_mapping.csv` | 28 | 标准风格到 10 个视频模型的参数/提示词映射 |
| `model_profiles.csv` | 177 | 10 个视频模型画像的机器可读表 |
| `permodel/elem_permodel_long.csv` | 39,030 | 3,903 行 × 10 模型的长表专属写法与支持等级 |
| `permodel/elem_permodel_wide.csv` | 3,903 | 元素对 10 模型的支持等级宽表与 `support_code` |
| `permodel/recipes_permodel.csv` | 1,120 | 112 配方 × 10 模型的专属写法与参数 JSON |

## 2. `core` 与 `extended` 两层词库说明

根据 [docs/STANDARD.md](../docs/STANDARD.md) §6：

- **core（精选基线，约 654 条）**：源自外部中台调研基线，已附带完整 `api_param_bindings` 与 `conflict_rules`。
- **extended（扩展词库，3,885 条）**：源自众生相 Phase 2 自研词库（即 `per_role` + `per_act` + `world_style` + `av_camera` 共 3,903 行剔除 18 条 `AV.RATIO.*` 后的净元素数），补充了全年龄多体型人物、10 模型逐条专属写法（`overrides`）与 112 个配方。
- **合并原则与兜底策略**（三层漏斗）：
  1. `alias_ids` / 精确英文名与标准化去停用词完全命中自动合并：`conflict_rules` 与 `api_param_bindings` 以 `core` 为准，`overrides` 与中英提示词以 `extended` 补全；
  2. 模糊相似度 `0.80–0.95` 候选输出人工复核队列，不自动覆盖；
  3. 未命中 `core` 的扩展词条按 `field / path` 树状规则继承默认冲突组，并查表 `camera_mapping` / `style_mapping` / `elem_permodel_long` 补齐绑定。

## 3. 旧前缀与 `AV.RATIO.*` 迁移规则

`data/raw/*.csv` 仍保留 Phase 2 的旧三类前缀（`PER.*` / `WLD.*` / `AV.*`）。在转换为 `zsx-spec` JSON 时，数据管线必须执行以下规范化映射：

1. `PER.*` → `D1.*`（主体与动作），原 ID 写入 `alias_ids`。
2. `WLD.*`（属于场景/时代/时间天气/特效）→ `D2.*`；属于美术风格/题材/光影/色彩/材质 → `D3.*`，原 ID 写入 `alias_ids`。
3. `AV.SOUND.*` → `SND.*`（独立声音槽位，A.1–A.4）；其余视听镜头项 → `D3.*`。
4. **`AV.RATIO.*`（共 18 条）**：画幅属于 **D4 规格层**，在转换时剥离出元素层并迁移至 `SPC.RATIO.*`，强制设置 `layer: "spec"`、`prompt_injection_allowed: false`，**严禁进入提示词正文**。

## 4. 数据许可协议

- 词库与结构化数据采用 **CC BY 4.0**（详见 [LICENSE-DATA](../LICENSE-DATA)）。
- 严禁收录任何 18+ 内容或未取得明确授权的真人肖像参考素材。
