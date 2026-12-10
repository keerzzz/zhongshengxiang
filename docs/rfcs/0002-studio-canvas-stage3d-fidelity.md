# RFC-0002：叙事场次分组与 3D 舞台替身体型持久化扩展

> 目的：为 2D 分镜画布按叙事场次分组（独立于可复用的 `SceneSpec` 物理场景资产包）与 3D 舞台非角色包替身的体型参数持久化提供向后兼容的 `zsx-spec` 扩展定义。 ｜ 最后更新日期：2026-12-09

- **RFC 编号**：`0002`
- **标题**：叙事场次分组与 3D 舞台替身体型持久化扩展（Narrative Scene Groups & Stage Actor Body Persistence）
- **状态**：`Accepted`
- **作者**：ZhongShengXiang Core Team
- **影响范围**：`@zsx/spec` / `JSON Schema` / `@zsx/canvas` / `@zsx/stage3d` / `@zsx/compiler` / `apps/*`

---

## 1. 背景与动机（Motivation）

在首期 2D 分镜画布与 3D 导演台真实交付流中存在两处模型层语义缺口：
1. **叙事场次与物理场景资产包混淆**：同一部短剧中，第 1 场（夜·客厅对峙）与第 2 场（晨·客厅和解）常复用同一个物理空间资产包 `SceneSpec`（例如 `scene-living-room`），但两者在剧本叙事与分镜板上属于独立场次，不能因共用 `SceneSpec` 被自动合并；旧项目未标记场次的镜头需平滑归入「未分场」。
2. **3D 舞台临时替身体型刷新丢失**：`StageBlockingActorSchema` 仅保存了 `position`、`rotationYDeg`、`poseId` 与 `vrmUrl`，未保存 `bodyParams`（`VrmBodyParams`）。在 3D 舞台中直接添加的临时替身（无对应 `CharacterPack`）在调整年龄段/身高/体型后，切镜或重载工程会丢失体型并回退为默认成人。

---

## 2. 提案详情（Proposal）

所有新增结构与字段均为**可选（optional）**，在 [domain.ts](../../packages/spec/src/domain.ts) 中定义并导出至 `packages/spec/schema/*.schema.json`：

1. **新增 `NarrativeSceneGroupSchema` 与 `ProjectSchema` 扩展**：
   - `NarrativeSceneGroupSchema`：`{ id: string, name: string | BilingualText, order?: number }`
   - `ProjectSchema` 新增可选字段：`narrativeScenes?: NarrativeSceneGroup[]`
2. **`ShotSchema` 扩展**：
   - 新增可选字段：`narrativeSceneId?: string`（关联 `Project.narrativeScenes[].id`；未设置或未匹配时归入 UI 层的「未分场」分组）
3. **`StageBlockingActorSchema` 扩展**：
   - 新增可选字段：`bodyParams?: VrmBodyParams`（复用 `VrmBodyParamsSchema`）

核心约束核查：
- [x] 是否严格保持「D4 规格层严禁进入提示词正文」？— 是。`narrativeScenes`、`narrativeSceneId` 与 `bodyParams` 均为工程结构与 3D 几何元数据，不参与文本提示词拼接。
- [x] 是否遵守「已发布元素 ID 不可改名或删除」？— 是。未对任何已发布元素 ID 或既有字段做改名或删除。
- [x] 是否排除纯 UI 布局状态？— 是。画布二维坐标（`shotPositions`）与分屏折叠态仍严格保留在前端本地存储，不进入 `ProjectSchema`。

---

## 3. 破坏性与兼容性分析（Breaking Changes & Migration）

- **无破坏性变更**：存量工程文件（不含 `narrativeScenes`、`narrativeSceneId`、`stageBlocking[].bodyParams`）可直接通过新 Schema 校验，所有无场次镜头自动落入「未分场」。
- **下游影响**：重新导出 `shot.schema.json`、`project.schema.json`，Python / MCP / ComfyUI 消费方增量兼容。
