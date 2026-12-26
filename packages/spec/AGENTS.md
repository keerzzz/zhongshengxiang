# `@zsx/spec` 智能体协作协议

> 目的：定义 `zsx-spec` 标准包的职责边界、Zod Schema 契约、JSON Schema 导出规则与单测要求。 ｜ 最后更新日期：2026-12-25

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层（开放资产标准 + 跨模型编译器 + 镜头几何编译器 + 全年龄多体型 3D 替身），是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
用 Zod 定义 `zsx-spec` 全套资产、规格、配方、角色包、镜头、项目与规范提示词数据结构，并导出供跨语言校验的标准 JSON Schema 到 `schema/`。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
export type LayerKind = 'element' | 'spec' | 'recipe';
export type DimensionKind = 'D1' | 'D2' | 'D3' | 'SND' | 'D4' | 'RCP';
export type SupportLevel = 'native' | 'prompt' | 'prompt-weak' | 'unsupported';
export type LifecycleState = 'active' | 'deprecated' | 'retired';

export interface Element {
  id: string;
  alias_ids?: string[];
  layer: 'element';
  dimension: 'D1' | 'D2' | 'D3' | 'SND';
  field: string;
  path: string[];
  name: { zh: string; en: string };
  prompt: { zh: string; en: string };
  prompt_injection_allowed: true;
  support?: Record<string, SupportLevel>;
  api_param_bindings?: Record<string, unknown>;
  overrides?: Record<string, { prompt: string; notes?: string }>;
  conflict_rules?: Record<string, unknown>;
  tier?: 'core' | 'extended';
  lifecycle: LifecycleState;
  safety?: { nsfw?: boolean; likeness?: boolean; ip?: boolean };
  examples?: string;
  sources?: string[];
  version: string;
}

export interface Spec { /* D4 Master Metadata Schema: input_mode, model_compatibility, aspect_ratio, duration_and_fps, resolution_and_quality, ai_reusability, audio_track_spec, rights_and_compliance */ }
export interface Recipe { /* layer: 'recipe', prompt_injection_allowed: false, FORCE_LOCK / FORBID */ }
export interface CharacterPack { /* id, name, elements[], refs[], vrmParams */ }
export interface Shot { /* id, elements[], recipeId?, specs, durationSec, keyframes[], cameraPath? */ }
export interface Project { /* id, name, characters[], scenes[], shots[], timeline */ }
export interface CanonicalPrompt { /* slot-based model-agnostic IR */ }
export interface ModelProfile { /* id, versions, language, maxLength, negativePolicy, nativeCapabilities */ }
```

## 3. 依赖白名单
- 仅允许依赖：`zod`（以及开发/测试工具 `typescript`、`vitest`）。
- 被依赖方：`@zsx/lexicon`、`@zsx/compiler`、`@zsx/camera`、上层组件包、`apps/*`、`integrations/mcp`。

## 4. 禁止事项
- **严禁**依赖任何 UI 库（React / Tailwind）、浏览器 DOM、`fs` 平台耦合代码，或上层包。
- **严禁**允许 `layer === 'spec'` 或 `layer === 'recipe'` 的对象通过 `prompt_injection_allowed: true` 校验。
- **严禁**未经 RFC（[docs/rfcs/0000-template.md](../../docs/rfcs/0000-template.md)）对已发布字段做破坏性改名或删除。

## 5. 测试要求
- 对所有核心 Schema（`Element`、`Spec`、`Recipe`、`CharacterPack`、`Shot`、`Project`、`CanonicalPrompt`、`ModelProfile`）覆盖合法与非法边界测试用例。
- 必须包含强制单元测试：断言 `layer: 'spec'` + `prompt_injection_allowed: true` 会被 Zod `.refine()` 严格拒绝。
- 验证 `schema/` 导出的 JSON Schema 与 TypeScript 类型及 Python 校验器一致。

## 6. 完成状态
- [x] 使用 Zod 完整实现 [docs/STANDARD.md](../../docs/STANDARD.md) §3 与 §3.1 定义的全部 Schema（含 RFC-0001 与 RFC-0002 向后兼容扩展）。
- [x] 编写构建脚本自动导出无损层前缀正则 JSON Schema 到 `packages/spec/schema/*.schema.json`，并与 `integrations/python` 校验 Schema 字节级同步。
- [x] 补充完整的语义点分 ID 原生正则校验、规格层零 `overrides` 严格约束与版本区间校验。
- [x] 完成 Phase A（A1–A5）向后兼容扩展：工程原始版本与未知字段审计、词库版本摘要（`lexiconRef`）与便携媒体清单（`mediaManifest`）、镜头表情显式清除（`expressionMode`）、生成批次/候选/定版记录（`generationRecords`）及润色采纳追踪（`refineAdoptions`）。
- [x] 完成 Phase B（B1–B3）向后兼容扩展：媒体资产槽位/入库来源/检测元数据与 `Project.mediaAssets`、语义图层 `Shot.semanticLayers`、润色采纳的结构化差异与区域分析、工作流导入诊断记录 `Project.workflowImports`（固定工具/节点版本、缺失节点、兼容性、`artifactKind`、`executionPolicy` 与结果回填关联）；全部为可选字段，未改变既有元素 ID 与 9 个 schema 文件集合。
- [x] 完成 Phase C（C1–C3）向后兼容扩展：新增 `timebase.ts`（`MediaTimebaseSchema`、`resolveTimebase` 缺省时取 `ticksPerSecond = fps * 1000`，保留显式正整数刻度、帧/秒/时间码换算）、`task.ts`（`TaskStatusSchema` 11 态与 `TASK_TRANSITIONS`、`TaskDispatchBindingSchema` 幂等键/预算/授权范围、`validateDispatchBinding`、`OfflineDeliveryManifestSchema`）；`domain.ts` 增加 `episodes`/`locations`/`assetVersions`/`assetDependencies`、`Shot.episodeId`/`finalized`/`assetVersions`/`assetStateOverrides`/`videoAnalysis`/`videoIntent` 及多轨道 `Timeline` 扩展。全部为可选新增字段，既有 9 个导出 schema 文件集合与已发布 ID 不变；修改后必须执行 `export:schema` 与 Python `sync_assets.py` 并校验字节一致。
- 复审注记：`taskCanRequestCancel` 与 `TASK_TRANSITIONS` 一致限定仅 `submit_unknown`/`queued`/`accepted`/`running` 可进入 `cancel_pending`；`submit_unknown` 允许经续查直接流转至 `result_ready`（远端已完成）；单任务 `billing.acceptedSubmissions` 为 0/1 语义。
