# `@zsx/stage3d` 智能体协作协议

> 目的：定义 3D 替身预演与控制图渲染包 `@zsx/stage3d` 的职责、接口草案、VRM/授权限制与测试要求。 ｜ 最后更新日期：2026-11-29

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
基于 `three` + `@react-three/fiber` + `@react-three/drei` + `@pixiv/three-vrm` 搭建全年龄多体型 3D 替身摆位、道具场景、相机路径预览以及首尾帧/OpenPose/深度/法线控制图渲染通道。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
import type { CameraKeyframe, ControlPackExportSpec } from '@zsx/camera';

export interface VrmBodyParams {
  ageStage: 'child' | 'teen' | 'adult' | 'elder';
  heightMeters: number;
  shoulderRatio: number;
  bodyMassRatio: number;
}

export interface StageActor {
  id: string;
  vrmUrl: string;
  bodyParams: VrmBodyParams;
  position: [number, number, number];
  rotationYDeg: number;
  poseId?: string;
}

export interface StageExportResult {
  firstFrameDataUrl?: string;
  lastFrameDataUrl?: string;
  openPoseDataUrl?: string;
  depthMapDataUrl?: string;
}

export interface Stage3DViewportProps {
  actors: StageActor[];
  cameraPath: CameraKeyframe[];
  previewTimeSec: number;
  onExportControlPack?: (spec: ControlPackExportSpec) => Promise<StageExportResult>;
}
```

## 3. 依赖白名单
- 允许依赖：`@zsx/spec`、`@zsx/camera`、`@zsx/ui`、`three`、`@react-three/fiber`、`@react-three/drei`、`@pixiv/three-vrm`、`zustand`。
- 禁止依赖：`apps/*`。
- **关键帧协议说明**（参见本地 `docs/decisions/0005-license-pending.md`）：首选自研相机关键帧系统；因本包已归属 AGPL-3.0-only，若后续引入 `Theatre.js` 亦不与本包协议冲突。

## 4. 禁止事项
- **严禁**将 3D 数学运镜识别逻辑写死在 R3F 组件内（必须通过 `@zsx/camera` 解耦调用）。
- **严禁**收录未获明确开源/商用授权的 VRM 模型或包含 18+ 特征的替身资产。

## 5. 测试要求
- 测试 `VrmBodyParams` 体型参数边界钳制与序列化兼容性。
- 在 Playwright / 无头 WebGL 环境（v0.3 阶段）验证首尾帧与深度通道导出尺寸与宽高比一致性。

## 6. 待办
- [ ] **VRM 替身选型策略（已定）**：前期基于具备明确开源/商用授权的 VRM 1.0 标准人形骨骼基底实现参数化体型与缩放映射，确保后期用户增长后可无缝替换为自研高精度多体型 VRM 而不改动上层画布与项目 JSON。
- [ ] 搭建 R3F 场景、TransformControls 摆位与双视角机位预览窗。
- [ ] 实现深度图、OpenPose 骨骼映射与首尾帧离屏渲染导出通道。
