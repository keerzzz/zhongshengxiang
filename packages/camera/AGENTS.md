# `@zsx/camera` 智能体协作协议

> 目的：定义镜头几何编译器 `@zsx/camera` 的职责、公开接口草案、依赖限制与测试要求。 ｜ 最后更新日期：2026-11-29

> **核心定位与最高原则**：众生相 = AI 短剧的「人物 + 镜头」编译层，是可被集成的层而非又一个全流程应用。**最高原则：语义与结构解耦——规格层（D4）严禁进入提示词正文**。完整约束参见根协议 [AGENTS.md](../../AGENTS.md)。

## 1. 职责
将 3D 相机路径关键帧与目标主体包围盒几何信息解析为运镜类型、速度、景别、机位，映射为标准的 D3 元素 ID，并定义首尾帧、OpenPose 与深度图控制包的导出接口。

## 2. 公开 API 草案（TypeScript 签名，仅类型占位）

```ts
import type { Element } from '@zsx/spec';

export interface CameraKeyframe {
  timeSec: number;
  position: [number, number, number];
  target: [number, number, number];
  fovDeg: number;
  rollDeg?: number;
}

export interface SubjectBounds {
  center: [number, number, number];
  heightMeters: number;
  headPosition?: [number, number, number];
}

export interface CameraAnalysisResult {
  moveElementIds: string[];
  shotSizeElementId?: string;
  angleElementId?: string;
  speed: 'very_slow' | 'slow' | 'medium' | 'fast' | 'crash';
  distanceMeters?: number;
  notes?: string[];
}

export interface ControlPackExportSpec {
  includeFirstFrame: boolean;
  includeLastFrame: boolean;
  includeOpenPose: boolean;
  includeDepthMap: boolean;
  width: number;
  height: number;
}

export interface CameraGeometryCompiler {
  analyzePath(keyframes: CameraKeyframe[], subject?: SubjectBounds): CameraAnalysisResult;
  mapToElements(analysis: CameraAnalysisResult): Element[];
}
```

## 3. 依赖白名单
- 允许依赖：`@zsx/spec`、`@zsx/lexicon`、`@zsx/compiler`（按需仅调用只读校验/类型）。
- 禁止依赖：Three.js 渲染上下文、WebGL、React、DOM 或任何 UI/平台库（几何计算必须保持纯数学与无头环境可运行）。

## 4. 禁止事项
- **严禁**在 `@zsx/camera` 中直接引入 `three` / WebGL DOM API（3D 视口渲染属于 `@zsx/stage3d`，本包只做纯数学几何分析与 ID 映射）。
- **严禁**输出未在 `@zsx/lexicon` 注册的臆造 D3 运镜 ID。

## 5. 测试要求
- 使用合成相机关键帧序列（推、拉、左摇、右移、环绕、升降、希区柯克变焦）验证识别精度与 D3 ID 映射准确性。
- 验证速度和距离（规则 R2，如 `slow 10 cm push`）的定量计算在边界数值下不溢出或 NaN。

## 6. 已完成基线
- [x] 实现 6 自由度位移/角度/FOV 变化量分析算法（含闭合往返极值检测与共线俯仰去重）。
- [x] 对接 `@zsx/lexicon` 中的标准运镜、景别与机位元素 ID。
- [x] 定义与 `@zsx/stage3d` 对接的控制图导出元数据格式（`buildControlPackManifest`）。
