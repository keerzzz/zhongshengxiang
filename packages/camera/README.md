# `@zsx/camera`

> 目的：说明 `@zsx/camera` 镜头几何编译包的纯数学定位与协作入口。 ｜ 最后更新日期：2026-11-29

负责把 3D 空间中的相机关键帧轨迹分析为标准化的运镜类型、速度、景别与机位，映射到 `zsx-spec` 的 D3 元素 ID，并定义首尾帧 / OpenPose / 深度图控制包接口，不依赖浏览器或 WebGL。

- 协作规范与 API 草案：[AGENTS.md](./AGENTS.md)
- 架构说明：`docs/ARCHITECTURE.md`（本地归档） §5.2
