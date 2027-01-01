# 词库与配方数据说明（data/）

> 目的：记录 `data/raw/` 本地只读源数据、`data/generated/` 原子构建产物（含 16 模型 `models.json`）、公开基准词库回退机制以及旧前缀向 `zsx-spec` 四维 ID 的迁移规则。 ｜ 最后更新日期：2027-01-01

## 1. 目录边界与方案 5A 隔离约定

- **`data/raw/`（本地归档，受 `.gitignore` 保护，不随公开仓库提交）**：Phase 2 原始只读 CSV（11 张表），**严禁直接手改已核对的基线行**。
- **`data/generated/`（本地构建归档，受 `.gitignore` 保护）**：由 `pnpm build:lexicon` 调用 `@zsx/lexicon` 三层漏斗合并引擎，经临时文件 + `renameSync` 原子写入生成：
  - `elements.json`：合并后的 `core` + `extended` 四维元素词条（零 `RATIO` 残留）
  - `specs.json`：D4 生产规格项（含自 `AV.RATIO.*` 剥离迁移的 18 条 `SPC.RATIO.*`）
  - `recipes.json`：玩法与专题配方（含 `FORCE_LOCK` / `FORBID` 与各模型原生模板映射）
  - `models.json`：**16 个目标模型能力画像**（10 个视频模型 + 6 个图片模型，所有视频模型强制校验 `maxLength.limit >= 100`）
  - `merge_report.json` 与 `merge_review_queue.csv`：合并审计统计与模糊相似度人工复核队列
- **公开 Golden Fixture（随仓库与 npm 包分发）**：`packages/lexicon/fixtures/sample-lexicon.json`，供外部克隆仓库、CI `--fixtures-only` 模式及独立运行的 `npx @zsx/mcp` 开箱即用。

| 原始只读表（`data/raw/`） | 行数（不含表头） | 说明 |
|---|---|---|
| `per_role.csv` | 1,679 | 人物与主体角色/造型词条（旧前缀 `PER.*`） |
| `per_act.csv` | 753 | 动作与表演词条（旧前缀 `PER.*`） |
| `world_style.csv` | 860 | 世界时空、风格、光影、色彩、材质、特效词条（旧前缀 `WLD.*`） |
| `av_camera.csv` | 611 | 视听、镜头、运镜、声音与画幅词条（旧前缀 `AV.*`，含 18 条 `AV.RATIO.*`） |
| `recipes.csv` | 112 | 特效与玩法配方主表（拆解到元素与原生模板） |
| `camera_mapping.csv` | 43 | 标准运镜到 10 个视频模型的参数/提示词映射 |
| `style_mapping.csv` | 28 | 标准风格到 10 个视频模型的参数/提示词映射 |
| `model_profiles.csv` | 177 | 视频模型画像源表（构建阶段合并补齐 6 家图片模型共输出 16 模型 `models.json`） |
| `permodel/elem_permodel_long.csv` | 39,030 | 3,903 行 × 10 视频模型的长表专属写法与支持等级 |
| `permodel/elem_permodel_wide.csv` | 3,903 | 元素对 10 视频模型的支持等级宽表与 `support_code` |
| `permodel/recipes_permodel.csv` | 1,120 | 112 配方 × 10 视频模型的专属写法与参数 JSON |

## 2. `core` 与 `extended` 两层词库合并策略

根据 [docs/STANDARD.md](../docs/STANDARD.md) §6：

- **core（精选基线，约 654 条）**：附带完整 `api_param_bindings` 与 `conflict_rules`。
- **extended（扩展词库，3,885 条净元素）**：`per_role` + `per_act` + `world_style` + `av_camera` 共 3,903 行剔除 18 条 `AV.RATIO.*` 后的净元素集合，涵盖全年龄多体型人物、逐模型 `overrides` 与配方拆解。
- **三层漏斗合并**：
  1. `alias_ids` / 精确标准化名称命中时自动合并：`conflict_rules` 与 `api_param_bindings` 以 `core` 为准，`overrides` 与双语提示词以 `extended` 补全；
  2. 模糊相似度 `0.80–0.95` 候选输出至 `merge_review_queue.csv` 人工复核，不自动覆盖；
  3. 未命中 `core` 的扩展词条按 `field / path` 树状规则继承默认冲突组，并查表补齐模型参数绑定。

## 3. 旧前缀与 `AV.RATIO.*` 迁移规则

1. `PER.*` → `D1.*`（主体与动作），原编码保留于 `alias_ids`。
2. `WLD.*`（场景/时代/时间天气/特效）→ `D2.*`；属于美术风格/题材/光影/色彩/材质 → `D3.*`，原编码保留于 `alias_ids`。
3. `AV.SOUND.*` → `SND.*`（独立声音槽位）；其余视听镜头项 → `D3.*`。
4. **`AV.RATIO.*`（共 18 条）**：画幅属于 **D4 规格层**，构建时强制剥离至 `SPC.RATIO.*`（`layer: "spec"`，`prompt_injection_allowed: false`），**严禁进入提示词正文**。

## 4. 数据许可与校验

- 官方词库与结构化映射数据采用 [CC BY 4.0](../LICENSE-DATA)，分发时须署名、附许可链接并注明修改。构建与检索软件采用 [MIT](../LICENSE)。
- 导入的开源、商业、专有或私有数据保留原权属和许可。导入、转换或合并本身不授予再分发权。
- 运行 `pnpm validate:data`（全量校验 `data/generated/`，半残目录直接报错拒绝静默降级）与 `pnpm validate:data -- --fixtures-only`（校验公开 Golden Fixture）。
