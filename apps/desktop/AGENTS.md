# `apps/desktop` 智能体协作协议

> **状态：Planned Skeleton (v0.2) — 当前仅承载桌面桥接类型与门禁契约，Tauri Rust 壳计划于 v0.2+ 落地**
> 目的：定义桌面端壳应用 `apps/desktop`（Tauri 2 + 本地密钥 + 自带 Key 直连生成）的职责、接口契约与安全禁区。 ｜ 最后更新日期：2026-12-04

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
以 Tauri 2 复用 `apps/web` 前端构建产物，提供 Rust 侧系统钥匙串 API Key 安全存取、本地大容量工程文件读写、系统 FFmpeg 导出与自带 API Key 直连视频/图片模型后台生成队列。v0.1 阶段仅维护零运行时的平台桥接契约与 `blocked` 派发门禁校验，不引入未消费的 `@zsx/web` 源码依赖以保持构建链精简。

## 2. 公开契约（TypeScript）

```ts
import type { CompileResult, TargetModelId } from "@zsx/compiler";

export const DESKTOP_SHELL_STATUS = "planned-v0.2" as const;

export interface KeychainBridge {
  setApiKey(provider: TargetModelId, secret: string): Promise<void>;
  hasApiKey(provider: TargetModelId): Promise<boolean>;
  deleteApiKey(provider: TargetModelId): Promise<void>;
}

export interface LocalGenerationJob {
  readonly jobId: string;
  readonly shotId: string;
  readonly compiled: CompileResult;
  readonly status: "queued" | "running" | "succeeded" | "failed";
  readonly outputPath?: string;
  readonly errorMessage?: string;
}

export interface DesktopRunnerBridge {
  enqueueGeneration(compiled: CompileResult): Promise<LocalGenerationJob>;
  cancelGeneration(jobId: string): Promise<void>;
}
```

## 3. 依赖白名单
- 允许依赖：`@zsx/spec`、`@zsx/compiler` 类型契约；后续实现 `src-tauri/` 时接入 `@zsx/web` 构建产物与 Tauri 2 SDK。
- 禁止依赖：`apps/mobile`。

## 4. 禁止事项
- **严禁**将用户 API Key 写入明文配置文件、项目 JSON、Git 仓库或日志输出。
- **严禁**在未通过 `canDispatchCompiledJob(compiled)`（即 `compiled.blocked.length === 0` 且 `prompt` 非空）检查的情况下发起任何收费模型 API 调用。
- **严禁**在 Rust 侧重新实现一套提示词拼接逻辑。

## 5. 测试要求
- 测试桌面端 D4 规格隔离契约校验与对 `blocked` 任务的强制派发拦截（零 `TODO` 占位假测试）。

## 6. 待办（v0.2+）
- [ ] 初始化 `src-tauri/` Rust 工程壳与系统钥匙串命令绑定。
- [ ] 实现本地 FFmpeg 首尾帧与预演视频合成队列。
- [ ] 实现自带 Key 直连各大模型 API 的异步轮询与本地归档。
