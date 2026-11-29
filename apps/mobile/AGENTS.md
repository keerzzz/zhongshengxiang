# `apps/mobile` 智能体协作协议

> 目的：定义移动端轻量应用 `apps/mobile` 的功能范围、接口草案、平台策略与禁止事项。 ｜ 最后更新日期：2026-11-29

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
作为众生相的移动端轻量壳（首选 Tauri 2 移动端，若原生交互/WebView 性能不足则切换 Expo），仅提供资产浏览、配方一键复制、项目查看、时间轴顺序预演与系统分享/相册导入。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
import type { Project } from '@zsx/spec';
import type { TargetModelId } from '@zsx/compiler';

export interface MobileCapabilityScope {
  canBrowseLexicon: true;
  canCopyCompiledPrompt: true;
  canViewProject: true;
  canPlayTimelinePreview: true;
  canEditNodeGraph: false;
  canEdit3DStage: false;
}

export interface MobileShareBridge {
  copyPromptToClipboard(text: string, model: TargetModelId): Promise<void>;
  importPhotoFromAlbum(): Promise<{ localUri: string; width: number; height: number } | null>;
  openProjectSummary(project: Project): void;
}
```

## 3. 依赖白名单
- 允许依赖：`@zsx/spec`、`@zsx/lexicon`、`@zsx/compiler`、`@zsx/ui`、`@zsx/timeline`（只读播放模式）。
- 禁止依赖：`@zsx/canvas`（不在小屏做复杂连线）、`@zsx/stage3d`（不在移动端做重型 3D 编辑）、`apps/desktop`。

## 4. 禁止事项
- **严禁**在移动端塞入复杂的 React Flow 节点连线编辑或重型 3D 模型编辑（详见 `docs/ARCHITECTURE.md`（本地归档） §2）。
- **严禁**在移动端绕过 `@zsx/compiler` 自行拼接模型提示词。

## 5. 测试要求
- 测试移动端只读项目加载、单模型提示词复制与时间轴只读播放器渲染。

## 6. 待办
- [ ] v1.0：完成移动端窄屏资产库与配方复制视图。
- [ ] v1.0：接入时间轴只读预演与相册参考图快速导入。
- [ ] 评估 Tauri 2 移动端 WebView 性能，决定是否保留 Tauri 或切换 Expo。
