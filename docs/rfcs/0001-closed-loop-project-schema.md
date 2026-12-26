# RFC-0001：全链路闭环工程文件扩展 Schema（Closed-Loop Project Schema）

> 目的：为工作台全链路闭环（角色定妆 → 3D 走位与控制图 → 镜头重拍快照 → 画布共享资产连线 → 工程持久化）提供向后兼容的 `zsx-spec` 领域扩展定义。 ｜ 最后更新日期：2026-12-24

- **RFC 编号**：`0001`
- **标题**：全链路闭环工程文件扩展 Schema（Closed-Loop Project Schema）
- **状态**：`Accepted`
- **作者**：ZhongShengXiang Core Team
- **影响范围**：`@zsx/spec` / `JSON Schema` / `@zsx/stage3d` / `@zsx/canvas` / `apps/*`

---

## 1. 背景与动机（Motivation）

现有 `zsx-spec`（v0.1.0）已定义 `CharacterPackSchema`、`ShotSchema` 与 `ProjectSchema` 的核心骨架，但在端到端工作台闭环中存在以下信息断层：
1. **角色多视角参考图与默认音色缺失**：`ReferenceAssetSchema` 仅有 `role`（包含 `full_body` / `expression` 等），缺少标准正交视角标记 `angle`（`front` / `side` / `back` / `three_quarter`）；`CharacterPackSchema` 缺少与词库 `SND.*` 音色要素绑定的 `defaultVoiceId`。
2. **3D 舞台走位与控制图引用未落盘**：`@zsx/stage3d` 产出的角色走位（坐标、朝向、动作、VRM 模型地址）与导出控制图（首帧/尾帧/OpenPose/深度图及分辨率画幅）缺少在 `ShotSchema` 中的标准化载体。
3. **镜头重拍（Retake）历史不可追溯**：同一镜头在不同模型或参数迭代下的重拍快照无法随工程文件保存与恢复。
4. **轻量分镜画布语义绑定与项目级风格圣经**：跨镜头共享的画布资产节点（`CanvasAssetSpec`）与语义端口连线（`CanvasEdgeSpec`），以及项目级全局风格约束 `styleBibleIds` 需要持久化在 `ProjectSchema` 中；同时必须严格排除纯 UI 状态（如 `shotPositions` 节点坐标、`customCategories` 自定义折叠分类等），避免污染标准协议。

---

## 2. 提案详情（Proposal）

所有新增字段与子 Schema 均为**可选（optional）**，在 `packages/spec/src/domain.ts` 中定义并导出至 `packages/spec/schema/*.schema.json`：

1. **`ReferenceAssetSchema` 扩展**：
   - `angle?: "front" | "side" | "back" | "three_quarter"`
2. **`CharacterPackSchema` 扩展**：
   - `defaultVoiceId?: ElementId`（强校验 `D1./D2./D3./SND.` 前缀，用于绑定 `SND.*` 默认音色要素）
3. **新增镜头闭环子 Schema 与 `ShotSchema` 扩展**：
   - `StageBlockingActorSchema`：`actorId`, `characterPackId?`, `position: Vec3Tuple ([number, number, number])`, `rotationYDeg`, `poseId?`, `vrmUrl?`
   - `ShotControlPackRefSchema`：`firstFrameUri?`, `lastFrameUri?`, `openPoseUri?`, `depthMapUri?`, `width`, `height`, `aspectRatio`
   - `ShotRetakeSnapshotSchema`：`id`, `label`, `createdAt`, `elements: ElementId[]`, `targetModel?`, `specs: SpecMetadata`, `compiledPromptPreview?`
   - `ShotSchema` 新增可选字段：`stageBlocking?: StageBlockingActor[]`、`controlPack?: ShotControlPackRef`、`retakes?: ShotRetakeSnapshot[]`
4. **新增画布绑定子 Schema 与 `ProjectSchema` 扩展**：
   - `CanvasAssetSpecSchema`：`id`, `kind ("asset" | "image" | "prompt" | "recipe")`, `label`, `elementIds?`, `recipeId?`, `imageUri?`, `promptText?`, `characterPackId?`, `sceneSpecId?`
   - `CanvasEdgeSpecSchema`：`id`, `source`, `target`, `portType ("subject" | "world" | "style" | "sound" | "first_frame" | "last_frame" | "ref_image" | "canonical_prompt")`
   - `ProjectSchema` 新增可选字段：`styleBibleIds?: ElementId[]`、`canvasBindings?: { assets: CanvasAssetSpec[]; edges: CanvasEdgeSpec[] }`
5. **纯 UI 状态排除边界**：
   - `shotPositions`（画布节点二维坐标）、`customCategories`（面板分类折叠/自定义分组）、视口缩放/平移等纯视图状态**严禁进入 `ProjectSchema`**，由前端工作台本地存储（如 IndexedDB / `localStorage`）独立管理。

核心约束核查：
- [x] 是否严格保持「D4 规格层严禁进入提示词正文」？— 是。`defaultVoiceId`、`styleBibleIds`、`retakes[].elements`、`canvasBindings.assets[].elementIds` 均复用 `ElementIdSchema`（仅限 `D1./D2./D3./SND.`）；`retakes[].specs` 复用 `SpecMetadataSchema`（`layer: "spec"` 与 `prompt_injection_allowed: false` 隔离不变）；`ShotControlPackRefSchema` 仅存储结构化媒体 URI 与尺寸参数，不进入正文本体。
- [x] 是否遵守「已发布元素 ID 不可改名或删除」？— 是。未对任何已发布元素 ID 或既有字段做改名或删除。

---

## 3. 破坏性与兼容性分析（Breaking Changes & Migration）

- **无破坏性变更**：所有新增属性均为 `.optional()`，存量 `CharacterPack`、`Shot` 与 `Project` JSON 文档无需任何迁移即可直接通过新 Schema 校验。
- **下游影响**：`@zsx/spec` 导出的 `character-pack.schema.json`、`shot.schema.json`、`project.schema.json` 会新增对应可选属性定义；Python / MCP / ComfyUI 消费方按标准 JSON Schema 增量兼容。

---

## 4. 防呆与模型适配影响（Guardrails & Adapters）

- 不修改现有 `conflict_rules`、防呆规则 R1–R6 或 10+6 模型档案。
- `ShotRetakeSnapshotSchema.elements`、`CharacterPackSchema.defaultVoiceId`、`ProjectSchema.styleBibleIds` 与 `CanvasAssetSpecSchema.elementIds` 均强制通过 `ElementIdSchema` 校验，防止 `SPC.*` / `RCP.*` ID 混入元素槽位。

---

## 5. 备选方案（Alternatives Considered）

- **备选方案 A：将 `shotPositions` 等画布 UI 坐标一并写入 `ProjectSchema.canvasBindings`**：放弃。原因：画布节点坐标与面板分组属于特定端（Web/Desktop）的视图状态，不应耦合进跨平台、无 UI 依赖的 `zsx-spec` 领域标准。
- **备选方案 B：新增独立的 `ProjectBundleSchema` 包裹 `ProjectSchema`**：放弃。原因：增加顶层结构复杂度，直接向后兼容扩展 `ProjectSchema` 可让现有单文件工程导入导出零成本升级。

---

## 6. 未决问题与评审决议（Open Questions & Resolution）

- 已评审通过（`Accepted`）：按上述向后兼容可选字段方案在 `@zsx/spec` 落地，并同步重新导出 `packages/spec/schema/*.schema.json`。

## 7. 后续兼容扩展（2026-12-24，A1–A6 闭环升级）

以下均为可选字段，不改变既有字段语义，不构成破坏性变更：

- `ReferenceAssetSchema` 增加来源/授权/指纹/重连字段：`source?`、`purpose?`、`version?`、`sha256?`、`license_status?`、`missing_reason?`、`original_uri?`、`relinked_at?`、`size_bytes?`、`mime_type?`。
- `ProjectSchema` 增加可选 `lexiconRef?`、`mediaManifest?`、`generationRecords?`、`refineAdoptions?`；`ShotSchema` 增加可选 `derivedFromGeneration?` 与 `subjectGroups[].expressionMode?`。
- 兼容策略：未知字段/旧版（0.0.x）/未来版本以只读兼容打开并允许另存兼容副本；重连换图建立新引用版本并重核授权；媒体清单不重复内嵌大内容；25 MiB 按 UTF-8 字节计算。
- 下游影响：重新导出 `character-pack.schema.json`、`project.schema.json`、`shot.schema.json` 并同步 Python 资源；MCP/ComfyUI 消费方增量兼容。
