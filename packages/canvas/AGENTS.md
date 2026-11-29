# `@zsx/canvas` 智能体协作协议

> 目的：定义分镜画布包 `@zsx/canvas` 的职责、节点/连线接口草案、依赖白名单与测试要求。 ｜ 最后更新日期：2026-11-29

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
基于 React Flow（`@xyflow/react`）+ Zustand + `dnd-kit` 实现分镜画布，管理资产卡、图片卡、提示词卡与镜头卡的节点拖拽、端口类型校验连线与局部预览。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
import type { Shot } from '@zsx/spec';

export type StoryboardNodeKind = 'asset' | 'image' | 'prompt' | 'shot' | 'recipe';

export interface StoryboardNodeData {
  id: string;
  kind: StoryboardNodeKind;
  label: string;
  shot?: Shot;
  elementIds?: string[];
  recipeId?: string;
}

export interface CanvasConnectionRule {
  sourceKind: StoryboardNodeKind;
  targetKind: StoryboardNodeKind;
  portType: 'subject' | 'world' | 'style' | 'sound' | 'first_frame' | 'last_frame' | 'ref_image' | 'canonical_prompt';
}

export interface StoryboardCanvasProps {
  projectId: string;
  readOnly?: boolean;
  onSelectShot?: (shotId: string | null) => void;
}
```

## 3. 依赖白名单
- 允许依赖：`@zsx/spec`、`@zsx/lexicon`、`@zsx/compiler`、`@zsx/ui`、`@xyflow/react`（MIT）、`@dnd-kit/core`、`zustand`。
- 禁止依赖：`tldraw`（商业授权不符）、`apps/*`。

## 4. 禁止事项
- **严禁**引入商业授权受限的画布库（如 `tldraw`）。
- **严禁**在画布连线逻辑中跳过配方 `FORBID` 前置拦截（参见 `docs/design/INTERACTION_SPEC.md`（本地归档） §1.1）。

## 5. 测试要求
- 测试端口连线合法性校验矩阵（合法连接通过、非法端口连接被拒绝）。
- 测试从外部拖入 `FORBID` 元素到已绑定配方镜头卡时的拦截逻辑。

## 6. 待办
- [ ] 搭建 React Flow 四类标准卡片与自定义端口样式。
- [ ] 对接 `@zsx/compiler` 触发右侧实时预编译与防呆反馈。
- [ ] 接入 `dnd-kit` 支持从左侧资产抽屉直接拖入节点或镜头卡。
