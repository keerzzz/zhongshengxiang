# `@zsx/timeline` 智能体协作协议

> 目的：定义自研时间轴与底部播放器包 `@zsx/timeline` 的职责、接口草案、模型时长约束与测试要求。 ｜ 最后更新日期：2026-12-26

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
基于自研 `dnd-kit` + Canvas 刻度 + Zustand 提供底部播放器与多镜头时间轴，按目标模型约束默认时长与合法档位、编辑关键帧并驱动顺序预演。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
import type { InputMode } from '@zsx/spec';
import type { TargetModelId } from '@zsx/compiler';

export interface TimelineKeyframe {
  id: string;
  timeOffsetSec: number;
  label: string;
  payloadType: 'pose' | 'camera' | 'expression' | 'image';
}

export interface TimelineClip {
  shotId: string;
  title: string;
  targetModel: TargetModelId;
  modelVersion?: string;
  inputMode?: InputMode;
  hasReferenceAssets?: boolean;
  durationSec: number;
  allowedDurations?: number[];
  minDurationSec?: number;
  maxDurationSec?: number;
  keyframes: TimelineKeyframe[];
}

export interface TimelinePlayerProps {
  clips: TimelineClip[];
  currentTimeSec: number;
  isPlaying: boolean;
  readOnly?: boolean;
  onResizeClip?: (shotId: string, nextDurationSec: number) => void;
  onSeek?: (timeSec: number) => void;
}
```

## 3. 模型时长对齐规则
- 镜头卡入轨时默认时长按目标模型自动初始化，拖拽改时长时强制钳制/吸附至目标模型合法范围（依据 [docs/models/](../../docs/models/) 与 `docs/design/INTERACTION_SPEC.md`（本地归档） §3）：
  - Veo 3.1：离散 `4 / 6 / 8s`（参考图锁定 `8s`）；Hailuo 2.3：离散 `6 / 10s`；Luma Ray 3.2：离散 `5 / 10s`；Kling 4.0：`3–30s`；Seedance 2.5：`≤ 30s`；Vidu Q3：`1–16s`；Runway Gen-4.5：`2–10s` 整数。
  - [万相](../../docs/models/wan.md)显式选择 `wan2.7-t2v-2026-06-12` 且为无参考素材的文生视频时，允许 2–15 秒整秒。未指定版本、默认版本或带参考素材时沿用 5 秒和 10 秒两档。

## 4. 依赖白名单
- 允许依赖：`@zsx/spec`、`@zsx/compiler`、`@zsx/ui`、`@dnd-kit/core`、`zustand`。
- 禁止依赖：`apps/*`。

## 5. 禁止事项
- **严禁**允许时间轴导出无合法模型档位校验的任意小数时长给受限模型而不产生钳制警告。
- **严禁**将时间轴时长直接拼接写入提示词正文。

## 6. 测试要求
- 测试切换目标模型（如 Kling 12s → Veo）时的时长自动钳制与离散刻度吸附逻辑，以及多镜头独立保留钳制告警（`warningsByShotId`）。
- 测试 `TimelinePlayer` 原样透传越界请求时长由 Store/上层生成 `R8_DURATION_CLAMPED` 告警，以及短时长标尺精确像素换算。
- 测试关键帧增删改与越界保护（`0 ≤ timeOffsetSec ≤ durationSec`）。

## 7. 已完成基线
- [x] 实现 Canvas 刻度标尺与缩放条（与轨道共享横向滚动容器）。
- [x] 实现轨道重排与按目标模型规则钳制/吸附时长及告警聚合。
- [x] 实现关键帧子轨与顺序播放状态机（含移动端只读模式）。
- [x] Phase C（C3）多轨道与时间基准：`TimelineTrack.kind` 兼容 `clip`/`action`/`camera`/`audio`/`subtitle`；轨道时间换算以 `@zsx/spec` `resolveTimebase`（缺省时取 `ticksPerSecond = fps * 1000`，保留显式正整数刻度）为统一基准，时间参数只进入 D4 `params` 与轨道结构，严禁拼入提示词正文。
