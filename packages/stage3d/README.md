# `@zsx/stage3d`

> 目的：说明 `@zsx/stage3d` 3D 导演台预演与控制图通道包的定位与关联文档入口。 ｜ 最后更新日期：2026-12-22

基于 `three.js` + React Three Fiber + `@react-three/drei` + `@pixiv/three-vrm` 构建的 3D 替身导演台（支持 `@zsx/stage3d/headless` 与 `@zsx/stage3d/viewport` 拆分），配合 `@zsx/camera` 输出标准 D3 运镜 ID 及首尾帧/OpenPose/深度控制包，并提供只读派生静态 VRM 1.0 表情预演通道（当前首个映射 `D1.ACT.EXPR.BASIC.JOY.smile_soft → happy`，待合规真实 `.vrm` 资产标定）。

- 协作规范与 API 契约：[AGENTS.md](./AGENTS.md)
- 公开设计规范：[DESIGN.md](../../DESIGN.md)
- 本地详稿归档：`docs/design/INTERACTION_SPEC.md`（本地归档） §4
