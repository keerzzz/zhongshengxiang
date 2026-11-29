# `apps/desktop` 智能体协作协议

> 目的：定义桌面端壳应用 `apps/desktop`（Tauri 2 + 本地密钥 + 自带 Key 直连生成）的职责、接口草案与安全禁区。 ｜ 最后更新日期：2026-11-29

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
以 Tauri 2 复用 `apps/web` 前端构建产物，提供 Rust 侧系统钥匙串 API Key 安全存取、本地大容量工程文件读写、系统 FFmpeg 导出与自带 API Key 直连视频/图片模型后台生成队列（v0.3）。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
import type { CompileResult, TargetModelId } from '@zsx/compiler';

export interface KeychainBridge {
  setApiKey(provider: TargetModelId, secret: string): Promise<void>;
  hasApiKey(provider: TargetModelId): Promise<boolean>;
  deleteApiKey(provider: TargetModelId): Promise<void>;
}

export interface LocalGenerationJob {
  jobId: string;
  shotId: string;
  compiled: CompileResult;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  outputPath?: string;
  errorMessage?: string;
}

export interface DesktopRunnerBridge {
  enqueueGeneration(compiled: CompileResult): Promise<LocalGenerationJob>;
  cancelGeneration(jobId: string): Promise<void>;
}
```

## 3. 依赖白名单
- 允许依赖：`@zsx/web` 构建产物、Tauri 2 JS/Rust SDK、`@zsx/compiler` 类型契约。
- 禁止依赖：`apps/mobile`。

## 4. 禁止事项
- **严禁**将用户 API Key 写入明文配置文件、项目 JSON、Git 仓库或日志输出。
- **严禁**在未检查 `compiled.blocked.length === 0` 的情况下发起任何收费模型 API 调用。
- **严禁**在 Rust 侧重新实现一套提示词拼接逻辑。

## 5. 测试要求
- 测试前端桥接层对 `blocked` 任务的强制拦截与错误包装。
- 后续接入 Rust 单元测试验证钥匙串读写失败退化与并发队列隔离。

## 6. 待办
- [ ] v0.3：初始化 `src-tauri/` Rust 工程壳与系统钥匙串命令绑定。
- [ ] v0.3：实现本地 FFmpeg 首尾帧与预演视频合成队列。
- [ ] v0.3：实现自带 Key 直连各大模型 API 的异步轮询与本地归档（F13）。
