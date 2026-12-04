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

## 3. 依赖白名单与四项工程防呆护栏
- 允许依赖：`@zsx/spec`、`@zsx/camera`、`@zsx/ui`、`three`、`@react-three/fiber`、`@react-three/drei`、`@pixiv/three-vrm`、`zustand`。
- 禁止依赖：`apps/*`。
- **关键帧协议说明**（参见本地 `docs/decisions/0005-license-pending.md`）：首选自研相机关键帧系统；因本包已归属 AGPL-3.0-only，若后续引入 `Theatre.js` 亦不与本包协议冲突。

### 四项工程防呆护栏
1. **精确版本锁定**：`package.json` 中强制锁定 `three` (`0.174.0`)、`@types/three` (`0.174.0`)、`@react-three/fiber` (`9.8.2`)、`@react-three/drei` (`10.7.9`)、`@pixiv/three-vrm` (`3.6.0`) 的精确版本号（禁用 `^` 浮动范围），防止 R3F/Three.js 小版本漂移破坏渲染或类型。
2. **`headless` 与 `viewport` 子路径拆分**：
   - `@zsx/stage3d/headless`（`src/headless.ts` → `vrm.ts` / `control-pack.ts` / `store.ts`）：纯 TypeScript 逻辑与类型导出，**严禁**任何 `three`、`@react-three/*`、`@pixiv/three-vrm` 直接或传递导入。
   - `@zsx/stage3d/viewport`（`src/components/Stage3DViewport.tsx`）：React + Three.js 视口组件，供上层应用按路由/模式（`React.lazy` + `Suspense`）按需懒加载。
   - `@zsx/stage3d`（`src/index.ts`）：保持向后兼容全量导出。
3. **GPU `dispose()` 与 `webglcontextlost` 生命周期契约**：
   - `disposeObject3D`（`src/dispose.ts`）递归遍历 `Object3D`，按 `Set` 去重释放几何体、单/数组材质及其纹理；`ProceduralActorMesh` 在卸载、`vrmUrl` 变更或异步加载过期时必须释放 `VRM.scene`；`Stage3DLifecycleGuard` 在卸载时释放 `scene` 与 `gl.renderLists`。
   - `Stage3DViewport` 通过 `attachWebGLContextListeners` 监听 `webglcontextlost`（调用 `event.preventDefault()`）与 `webglcontextrestored`，上下文丢失时降级至 SVG 预演并展示 `stage3d-retry-webgl-btn` 重建入口。
4. **`@zsx/camera` 后端可插拔边界**：所有相机运动插值、基底计算与 `D3.MOVE.*` / `D3.SHOT.*` / `D3.ANGLE.*` 识别逻辑必须收敛在 `@zsx/camera`（零 Three.js 依赖）；`@zsx/stage3d` 仅消费 `@zsx/camera` 接口并负责渲染，确保未来可平滑切换至桌面原生/自研渲染后端。

## 4. 禁止事项
- **严禁**将 3D 数学运镜识别逻辑写死在 R3F 组件内（必须通过 `@zsx/camera` 解耦调用）。
- **严禁**收录未获明确开源/商用授权的 VRM 模型或包含 18+ 特征的替身资产。

## 5. 测试要求
- 测试 `VrmBodyParams` 体型参数边界钳制与序列化兼容性。
- 测试 `rollDeg` 相机滚转投影一致性、`projectSegmentToScreen` 近裁剪面安全裁剪、`disposeObject3D` 释放 `skeleton`/`uniforms` 纹理及 `checkVrmMetaCompliance` 红线 4 拦截。
- 验证首尾帧、OpenPose 与深度通道导出尺寸与宽高比一致性。

## 6. 已完成基线
- [x] **VRM 替身选型策略（已定）**：前期基于具备明确开源/商用授权的 VRM 1.0 标准人形骨骼基底实现参数化体型与缩放映射，并内置 `vrm.meta` 红线 4 合规校验。
- [x] 搭建 R3F 场景、TransformControls 摆位、双视角机位预览窗与无 WebGL 环境 SVG 双视图降级。
- [x] 实现深度图、OpenPose 骨骼映射与首尾帧离屏渲染导出通道（含近平面裁剪与 `rollDeg` 统一）。
