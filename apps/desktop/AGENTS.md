# `apps/desktop` 智能体协作协议

> **状态：v0.2 Beta · Windows、macOS、Linux 安装包，平台验收见对应版本的发布记录。**
> 目的：定义桌面端壳应用 `apps/desktop` 的职责、接口契约与安全禁区。 ｜ 最后更新日期：2026-12-25

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
Tauri 2 加载 `apps/web/dist/app`，通过原生桥提供钥匙串写入、存在性查询和删除，以及用户选择的 `.zsx.json` 文件读取与原子保存。Linux 使用 `secret-tool`、Secret Service 和 `zenity`，macOS 使用系统钥匙串和文件选择器，Windows 使用 Win32 通用对话框和凭据管理器。v0.2 关闭付费派发，`DesktopRunnerBridge` 仅为后续队列契约。

## 2. 公开契约（TypeScript）

```ts
import type { CompileResult, TargetModelId } from "@zsx/compiler";

export const DESKTOP_SHELL_STATUS = "v0.2-beta" as const;
export type DesktopKeychainProvider = TargetModelId | "ai_refine";

export interface KeychainBridge {
  setApiKey(provider: DesktopKeychainProvider, secret: string): Promise<void>;
  hasApiKey(provider: DesktopKeychainProvider): Promise<boolean>;
  deleteApiKey(provider: DesktopKeychainProvider): Promise<void>;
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
- 允许依赖：`@zsx/spec`、`@zsx/compiler` 类型契约。`src-tauri/` 接入 `@zsx/web` 构建产物与 Tauri 2 SDK。
- 禁止依赖：`apps/mobile`。

## 4. 禁止事项
- **严禁**将用户 API Key 写入明文配置文件、项目 JSON、Git 仓库或日志输出。
- **严禁**在未通过 `canDispatchCompiledJob(compiled)`（即 `compiled.blocked.length === 0` 且 `prompt` 非空）检查的情况下发起任何收费模型 API 调用。
- **严禁**在 Rust 侧重新实现一套提示词拼接逻辑。

## 5. 测试要求
- 测试桌面端 D4 规格隔离契约校验与对 `blocked` 任务的强制派发拦截（零 `TODO` 占位假测试）。

## 6. 已完成基线与待办（v0.2+）
- [x] 初始化 `src-tauri/` Rust 工程壳，绑定系统钥匙串和原生文件选择命令（25 MiB UTF-8 预检、原子写入与未知字段无损保留）。
- [x] Linux `.deb` 安装包（`ZhongShengXiang_0.2.0-beta.2_amd64.deb`）隔离环境真实桌面端烟雾与 A1–A6 工程往返验收（23/23 通过）。
- [x] Phase B 受控 AI 润色通道：`ai_refine.rs` 仅在 Rust 侧通过系统钥匙串内部读取 `ai_refine` Key（Linux `secret-tool`、macOS `security`、Windows Credential Manager，密钥永不返回 WebView），校验端点仅允许 HTTPS 或字面 localhost 并拒绝内网/链路本地/元数据地址；`desktop_ai_refine_available` / `desktop_ai_refine_request` 命令与 `createTauriAiRefineBridge` 已接通，错误与内容脱敏。
- [ ] 验收 Windows、macOS 目标平台桌面安装包。
- [x] 实现本地 FFmpeg 首尾帧与预演视频合成队列（Phase C 本地预演合成与 ffprobe 核查已接通，本地模拟队列驱动）。
- [ ] 实现自带 Key 直连各大模型 API 的异步轮询与本地归档。
- [x] Phase C（C1）任务队列与本地预演合成：Rust `task_queue.rs` 实现并发上限 2 的本地模拟队列（`submit_unknown` 先按幂等键/远端 ID 续查、不盲目重发、重启续查不重扣、`cancel_pending` 可见）与 `desktop_task_queue_submit/cancel/query/resume` 命令；`desktop_ffmpeg_preview_compose` 使用本地 `ffmpeg` 合成预演视频并以 `ffprobe` 核查时长、宽高、帧率与音轨，缺失 `ffmpeg` 时返回 `degraded` 保留原素材不崩溃；全部外部命令使用参数数组（无 shell），FFmpeg 输出仅允许本实例独立预览目录（或原生选择器精确授权文件），不覆盖已有文件、probe 仅允许沙箱或选择器授权媒体，父目录 canonicalize、拒绝符号链接与非媒体后缀；支持 `ZSX_FFMPEG_PATH`/`ZSX_FFPROBE_PATH` 二进制定位；队列取消严格遵循 `TASK_TRANSITIONS`；TS 桥 `createTauriTaskQueueBridge` 在 IPC 前执行 `canDispatchCompiledJob` 与付费/幂等键门禁，`DESKTOP_BRIDGE_INIT_SCRIPT` 注入 `taskQueue`。
