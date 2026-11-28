---
title: 子包规范 01 · @adt/schema (adt-schema)
package: "@adt/schema / adt-schema"
repo: adt-open
license: Apache-2.0
---

# `@adt/schema`（`packages/schema`）工程规范说明

## 1. 包定位与职责
`@adt/schema` 是整个众生相（ADT）生态的**协议唯一真源（Single Source of Truth）**。它以 `JSON Schema Draft 2020-12` 定义所有 14 类资产卡、3D 镜头布局 `Stage`、组合配方 `Recipe`、套装 `Pack`、授权证书 `Certificate` 及智能体 MCP 工具入参，并自动构建输出：
1. TypeScript 静态类型定义（`.d.ts`）与运行时 `Zod` / `Ajv` 高性能校验器；
2. Python `Pydantic v2` 数据模型包（`adt_schema`），供五大 Worker 直接导入；
3. Directus JSON 字段校验规则与 OpenAPI `components.schemas` 片段。

## 2. 目录结构
```text
packages/schema/
├── schemas/
│   ├── common/
│   │   ├── identifier.schema.json       # adt:<type>:<slug>:<ver> 与 Base32 短码正则
│   │   ├── subject.schema.json          # 年龄6档×性别×体型4档×物种×骨架族条件约束
│   │   ├── rating.schema.json           # general/teen 分级与 minor_safe 联动 if/then 规则
│   │   ├── license.schema.json          # VRM meta + Civitai 商用枚举 + 快照哈希必填规则
│   │   ├── provenance.schema.json       # GB 45438-2025 27位编码 + AIGC JSON + C2PA 字段
│   │   └── envelope.schema.json         # 三段式通用信封基类
│   ├── cards/
│   │   ├── body.schema.json
│   │   ├── character.schema.json
│   │   ├── outfit.schema.json
│   │   ├── pose.schema.json
│   │   ├── motion.schema.json
│   │   ├── scene.schema.json
│   │   ├── prop.schema.json
│   │   ├── expression.schema.json
│   │   ├── voice.schema.json            # 含 is_synthetic=false 强制 real_person_consent 规则
│   │   ├── style.schema.json
│   │   ├── shot.schema.json
│   │   ├── camera.schema.json
│   │   ├── transition.schema.json
│   │   └── stage-card.schema.json       # 信封 + stage.schema.json（第14类独立可售卖镜头卡）
│   ├── stage.schema.json                # 3D 镜头布局负载 + gate + keyframes + derived + override
│   ├── recipe.schema.json               # 多维配方槽位 + preflight + license_resolved
│   ├── pack-and-cert.schema.json        # SKU 套装与 Ed25519 授权证书
│   ├── manifest.schema.json             # 导出包根目录 adt-manifest.json 校验规范
│   └── agent-mcp.schema.json            # MCP 5 大标准工具的 Input/Output Schema
├── scripts/
│   ├── build-ts.mjs                     # 生成 src/generated/types.ts 与 zod.ts
│   ├── build-py.py                      # 调用 datamodel-code-generator 生成 python/adt_schema/
│   └── cli-validate.mjs                 # adt-validate 命令行校验工具
├── fixtures/
│   ├── valid/                           # 14 类标准合法黄金样例（含小满 4岁女童、75岁拄拐老人等）
│   └── invalid/                         # 必挂反例（如幼童+strong体型、少年+conflict动作、NC许可入库、真人音色缺授权书）
├── src/
│   └── index.ts
├── python/
│   └── pyproject.toml                   # PyPI 包名: adt-schema
└── package.json
```

## 3. 核心条件校验逻辑（Schema 级硬门禁）
除了常规字段类型与枚举检查外，必须在 JSON Schema 原生层使用 `allOf` + `if / then / else` 固化以下四条业务铁律（不依赖上层代码自觉）：
1. **未成年安全锁**：
   - `if`: `properties.subject.properties.age_band.enum: ["infant", "child", "teen"]`
   - `then`: 强制 `rating.content_rating == "general"`、`rating.minor_safe == true`、`rating.violence == "none"`；若 `type == "motion"`，强制 `motion.conflict_flag == false`。
2. **幼童体型解剖锁**：
   - `if`: `properties.subject.properties.age_band.enum: ["infant", "child"]`
   - `then`: `subject.body_type` 禁止取值 `"strong"`。
3. **真人声音授权锁**：
   - `if`: `properties.voice.properties.is_synthetic.const: false`
   - `then`: `voice.real_person_consent` 必须匹配 `^s3://.+\.(pdf|png|jpg)$`。
4. **入库许可白名单锁**：
   - `license.spdx` 禁止匹配 `.*-NC.*`、`NOASSERTION`、`NONE`；当 `license.spdx == "CC-BY-4.0"` 时，`license.credit` 必须为 `"required"` 且 `license.credit_text` 长度 `≥ 5`。

## 4. 对外导出接口
- **TypeScript (`@adt/schema`)**：
  - `validateCard(data: unknown): ValidationResult<AdtCard>`
  - `validateStage(data: unknown): ValidationResult<AdtStage>`
  - `validateRecipe(data: unknown): ValidationResult<AdtRecipe>`
  - 全量 TS 类型：`AdtCard`, `AdtCharacterCard`, `AdtStage`, `AdtRecipe`, `AdtLicense`, `AdtProvenance` 等。
- **Python (`adt_schema`)**：
  - `AdtCardAdapter.validate_python(payload)` / `validate_json(raw)`（基于 Pydantic v2 `TypeAdapter` 判别联合 `Annotated[Union[...], Field(discriminator="type")]`）。
- **CLI**：`npx @adt/schema validate ./packs/free-v1/**/*.json`（用于本地打包与 CI 门禁）。

## 5. 测试验收标准
- `fixtures/valid/` 下全部 20+ 份样例在 TS `Ajv/Zod` 与 Python `Pydantic v2` 下双端校验 `100%` 通过；
- `fixtures/invalid/` 下全部 15+ 份违规反例双端校验 `100%` 抛出预期错误路径，决不允许一端放行、另一端报错。
