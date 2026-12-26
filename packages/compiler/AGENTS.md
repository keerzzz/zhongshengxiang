# `@zsx/compiler` 智能体协作协议

> 目的：定义核心编译包 `@zsx/compiler` 的四步编译管线、防呆规则、R1–R12 归一化规则、依赖白名单与强约束测试要求。 ｜ 最后更新日期：2026-12-25

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
实现四步编译管线 `expandRecipes → route → validate(guardrails) → render(model)`，把标准元素、配方与 D4 规格安全编译为指定模型的 `{ prompt, negative, params, warnings, blocked }`，并提供项目级分镜序列编译与导出（`compileProjectSequence` / `toShotManifestCsv` / `toBasicFcpxml`）。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
import type { CanonicalPrompt, Spec } from '@zsx/spec';

export type TargetModelId =
  | 'kling'
  | 'seedance'
  | 'hailuo'
  | 'vidu'
  | 'wan'
  | 'pixverse'
  | 'veo'
  | 'runway'
  | 'luma'
  | 'pika'
  | 'midjourney'
  | 'seedream'
  | 'nano_banana'
  | 'gpt_image'
  | 'flux'
  | 'qwen_image';

export interface CompileInput {
  elementIds: string[];
  recipeIds?: string[];
  specs: Spec;
  targetModel: TargetModelId;
  modelVersion?: string;
  canonicalOverrides?: Partial<CanonicalPrompt>;
}

export interface CompileWarning {
  code: string;
  message: string;
  field?: string;
}

export interface CompileBlockedIssue {
  ruleId: string;
  message: string;
  conflictingIds?: string[];
  suggestedFix?: string;
}

export interface CompileResult {
  model: TargetModelId;
  routedFromModel?: string;
  prompt: string;
  negative?: string;
  params: Record<string, unknown>;
  warnings: CompileWarning[];
  blocked: CompileBlockedIssue[];
}

export interface PromptCompiler {
  compile(input: CompileInput): CompileResult;
}
```

## 3. 核心规范：防呆规则与 R1–R12
- **每模型独立 adapter 文件**：10 个视频模型 + 首批 6 家图片模型（Midjourney 命令行参数后缀形式 + 5 家标准 JSON API `params`）在 `src/adapters/<model>.ts` 独立维护，配合版本门控表（如 `vidu.q3` 忽略 `style`/`movement_amplitude`/`bgm`）。
- **必须覆盖 [docs/STANDARD.md](../../docs/STANDARD.md) §5 防呆规则**：参数互斥与 `LIFECYCLE_FALLBACK`、光影/运镜/速度语义冲突、I2V 首帧景别边界、负向与商用合规净化、口型镜头景别保护、时间冻结推荐。
- **必须落实 `normalization_rules.md` 规则 R1–R12**：双写保险、速度词表、IP 描述性风格替换（R4）、三派负向处理（R5）、台词/音效格式（R6）、多镜头/拆任务（R7）、时长/画幅钳制（R8）、参考 Keep/Drop（R9）、无运行时机翻（R10）、抽象禁用词替换（R11）、按优先级裁剪长度预算（R12）。

## 4. 依赖白名单
- 允许依赖：`@zsx/spec`、`@zsx/lexicon`。
- 禁止依赖：`@zsx/camera`、任何 UI/DOM/React/Tauri 包。

## 5. 禁止事项
- **严禁将任何 `layer === 'spec'` 的 D4 值注入输出 `prompt` 文本**。
- **严禁**改动或新增模型写法而不附带 Golden 回归样例与 `docs/models/<model>.md` 更新。
- **严禁**在未经过 `validate()` 拦截的情况下放行 `blocked` 状态给下游生成。

## 6. 测试要求
- **视频黄金回归测试（10 模型）**：以「古镇雪夜橘猫」Canonical Prompt 对 10 个视频模型分别做输出快照回归测试。
- **图片适配回归测试（6 模型）**：覆盖 6 家图片模型（Midjourney CLI 后缀与 5 家 JSON API `params`）及图片/视频跨模态提示词约束。
- **D4 隔离测试（16 模型强制）**：单元测试必须断言任何 D4 规格字段值（如分辨率、FPS、版权等级、seed）绝不出现在 16 个目标模型的 `CompileResult.prompt` 中。
- **防呆覆盖测试**：覆盖所有 6 大类防呆拦截、`retired` 模型自动回退路由、A3 主体来源/显式清除/非人主体保护与 A4 五模式生成前检查（Preflight）。

## 7. 已完成基线
- [x] 实现 `expandRecipes`、`route`、`validate(guardrails)`、`render` 四阶段纯函数及自由文本 D4 泄漏硬拦截（`D4_SPEC_IN_FREETEXT_FORBIDDEN`）。
- [x] 实现 10 个视频模型 + 6 个图片模型适配器、全语义槽位（含 `edit`/`speed`/`era`/`texture`/`other`）映射与版本门控表。
- [x] 建立 10 视频 Golden 回归 + 6 图片适配回归 + 16 模型 D4 隔离测试集、A3 主体分组融合与显式清除、A4 五模式生成前检查（Preflight）与序列导出 Fail-Closed 校验。
- [x] Phase C（C2–C3）扩展：`buildShotCompileInput` 合并镜头显式绑定的 `Shot.assetVersions` 对应不可变资产版本元素（已定版镜头按绑定版本编译），并将 `Shot.videoIntent` 的 `motionNote`/`cameraNote`/`targetStyleNote` 语义说明纳入自由文本；新增 `resolveProjectTimebase`/`buildShotMediaTiming`/`mediaTimingToParams`/`resolveShotMediaTimingParams`，仅当项目/镜头含 C3 时间基准或多轨道元数据（`hasExplicitMediaTimingMetadata`）时通过 `CompileInput.mediaTiming` 在 `renderModel` 阶段合入 `params`（D4 严格不入提示词正文，未启用时保持原 `params` 形状以维持单镜/序列一致）。16 个模型档案已附 Phase C 兼容性注记，回归见 `src/c3-media-timing.test.ts`。
- 复审注记：`buildShotCompileInput` 合并 `Shot.assetVersions` 时剔除同一 `assetId` 其它非绑定版本的词条（含 `sceneSpec`/`shot.elements`/画布边残留），实现版本替换语义且不修改源对象，回归见 `src/c2-version-replace.test.ts`。
