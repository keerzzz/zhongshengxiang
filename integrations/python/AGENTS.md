# `integrations/python` 智能体协作协议

> 目的：定义 Python pip 集成包（`zhongshengxiang`）的职责、JSON Schema 校验接口、API 草案与禁止事项。 ｜ 最后更新日期：2026-11-29

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
提供面向 Python 开发者、数据脚本与 ComfyUI 节点的 pip 集成包：基于 `@zsx/spec` 导出的 JSON Schema 校验 `Element`/`Spec`/`Recipe`/`Shot`/`Project`，并提供词库查询与编译桥接接口。

## 2. 公开 API 草案（TypeScript 签名等价契约与 Python 入口）

```ts
// 与 @zsx/spec JSON Schema 及 @zsx/compiler 对齐的跨语言契约等价表示
export interface PythonZsxFacade {
  validateAsset(payload: Record<string, unknown>, kind: 'element' | 'spec' | 'recipe' | 'project'): boolean;
  searchElements(query: string, dimension?: 'D1' | 'D2' | 'D3' | 'SND'): Record<string, unknown>[];
  compilePrompt(input: Record<string, unknown>): {
    prompt: string;
    negative?: string;
    params: Record<string, unknown>;
    warnings: string[];
    blocked: string[];
  };
}
```

```python
# Python 侧预期公开模块（占位规划）
# from zhongshengxiang import validate_with_schema, load_lexicon, compile_prompt
```

## 3. 依赖白名单
- 允许消费：`packages/spec/schema/*.schema.json`、`packages/lexicon` 导出的标准 JSON 数据、以及轻量 Python 依赖（如 `jsonschema` / `pydantic`）。
- 禁止引入：UI 框架或重型深度学习推理框架（如 PyTorch）。

## 4. 禁止事项
- **严禁**维护一套与 `packages/spec` 脱节的私有 Schema（校验事实来源必须是 `packages/spec/schema/` 导出的 JSON Schema）。
- **严禁**在 Python 侧绕过 D4 规格隔离与防呆拦截。

## 5. 测试要求
- 使用 `pytest` 校验对 `packages/spec/schema/` 的加载与正/反例校验。
- 校验 `blocked` 场景与 D4 规格未泄漏进 `prompt` 字符串。

## 6. 待办
- [ ] 在 `packages/spec` 导出 JSON Schema 后，编写 `zhongshengxiang` 包源码与 `pytest` 用例。
- [ ] 提供无外部依赖或纯标准库 + `jsonschema` 的轻量编译/查词接口，供 `integrations/comfyui` 直接复用。
