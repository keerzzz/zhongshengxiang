---
title: 众生相（ADT）· 核心数据协议与智能体交互协议规范
version: 0.2.0
date: 2026-11-27
status: Draft-Frozen (P1 Baseline)
license: Apache-2.0
---

# 众生相（ADT）· 核心数据协议与智能体交互协议规范（ADT Protocol v0.2）

本文件定义 AI 短剧多样人物与镜头参考模板库（项目代号：**众生相 / ADT**，AI Drama Template）的底层契约。协议覆盖五层标准：
1. **资产数据协议（Asset Protocol）**：14 类模板卡的统一信封与专有 Schema；
2. **3D 镜头编译协议（Stage & `adt-shot-rules@0.2`）**：三维几何摆位到影视镜头词、控制图与相机轨迹的确定性转换规范；
3. **组合与预检协议（Recipe & Preflight Protocol）**：多维槽位拼装、最严许可格（Lattice）自动推导与未成年安全硬拦截；
4. **溯源与合规标识协议（Provenance & GB 45438 Protocol）**：国标显隐式标识与 C2PA 内容凭证规范；
5. **智能体交互协议（Agent Protocol）**：面向外部导演/漫剧智能体（MCP、Agent Skill、A2A、REST API）与内部研发/质检智能体的标准工具契约。

> **唯一真源原则**：本协议的机器可读定义为 `packages/schema/` 下的 JSON Schema（Draft 2020-12）。TypeScript 类型、Zod 校验器、Python Pydantic v2 模型、Directus 字段校验及 MCP 工具入参均由该 Schema 自动生成，禁止在各端手写分叉定义。前端 UI、3D 视口投影与无限画布交互约束以仓库根目录 [DESIGN.md](file:///home/keer/workspace/zhongshengxiang/DESIGN.md) 为准。

---

## 1. 设计原则与命名约定

1. **拥抱开放标准，拒绝重复造轮子**
   - 3D 运行时交付统一采用 `glTF 2.0 / GLB`（右手坐标系，`Y-up`，单位米 `m`，相机默认朝向 `-Z`）；二次元人形扩展采用 `VRM 1.0`；
   - 角色卡归档兼容 `Character Card V3` 的 `CHARX`（ZIP 容器）并在 `data.extensions.x_adt` 挂载视觉与声学锚点；
   - 许可元数据语义对齐 `VRM 1.0 meta` 与 `Civitai` 商用枚举；
   - 多镜头时间线交换采用 `OpenTimelineIO (OTIO)`，对白与动作小样采用 `Fountain` 语法；
   - 溯源采用 `C2PA 2.x` + 强制性国标 `GB 45438-2025`。
2. **单卡单维度解耦（Orthogonal Slot Locking）**
   - 基准身体卡只管年龄/性别/体型解剖比例；姿势卡不绑定服装与面孔；服装卡不绑定特定角色；画风卡独立于主体；仅在 `Recipe`（2D 配方）或 `Stage`（3D 镜头布局）组合时发生绑定与编译。
3. **三段式资产信封（Tri-Part Envelope）**
   - 任意 ADT 资产卡在逻辑上均由三大域组成，并在根 JSON 对象平铺展开：**资产主体域**（顶层标识、`subject`、`rating`、`files[]` 及与 `type` 同名的专有负载对象，不额外嵌套 `"asset"` 键）+ **权利许可域**（`license` 对象）+ **溯源标识域**（`provenance` 对象，附 `qc` 质检状态）。
4. **安全与商用红线前置入 Schema**
   - 安全分级 `rating` 与许可对象 `license` 为必填顶层结构，缺失或冲突直接在 Schema 层拒绝入库与导出。
5. **向前兼容与扩展隔离**
   - 协议小版本升级只增字段、不改已有字段语义与枚举值；第三方或实验性字段一律放入 `x_ext` 命名空间。

---

## 2. 全局标识符与版本规范

### 2.1 标准 URI 标识符（Canonical ID）
格式：`adt:<type>:<slug>:<ver>`
- `<type>`：`character | body | outfit | pose | motion | scene | prop | expression | voice | style | shot | camera | transition | stage | recipe | pack`
- `<slug>`：`^[a-z0-9]+(?:-[a-z0-9]+)*$`（全小写语义短名）
- `<ver>`：正整数版本号（从 `1` 递增；资产文件或锁定词实质变更必须 `+1`，历史版本只读归档以保证已售套装与 C2PA 溯源永久可解析）。
- 示例：`adt:body:child-f-standard:1`、`adt:pose:sit-stool-01:2`、`adt:stage:courtyard-grandpa-kid:1`。

### 2.2 短码（Short Code，供提示词引用与智能体速记）
格式：`<Prefix><6位 Crockford Base32>`（剔除易混淆字符 `I, L, O, U`）

| 前缀 | 卡类型 (`type`) | 中文名 | 前缀 | 卡类型 (`type`) | 中文名 |
|---|---|---|---|---|---|
| `C` | `character` | 角色卡 | `V` | `voice` | 音色卡 |
| `B` | `body` | 基准身体卡 | `Y` | `style` | 画风卡 |
| `O` | `outfit` | 服装卡 | `H` | `shot` | 镜头语法卡 |
| `P` | `pose` | 姿势卡 | `K` | `camera` | 运镜预设卡 |
| `M` | `motion` | 动作片段卡 | `T` | `transition` | 转场卡 |
| `S` | `scene` | 场景卡 | `G` | `stage` | 3D 镜头布局卡 |
| `R` | `prop` | 道具卡 | `X` | `recipe` | 组合配方单 |
| `E` | `expression` | 表情卡 | `Z` | `pack` | 主题套装商品 |

---

## 3. 通用资产信封（Universal Card Envelope）

所有 14 类资产卡共享以下顶层 JSON 结构：

```json
{
  "adt_version": "0.2",
  "id": "adt:pose:sit-chair-01:1",
  "short_code": "P7K2Q9A",
  "type": "pose",
  "tier": "free",
  "packs": ["PK-MODERN-FAMILY-01"],
  "title": {
    "zh": "坐矮凳·双手放膝",
    "en": "Sitting on low stool, hands resting on knees"
  },
  "tags": ["日常", "坐姿", "乖巧"],
  "subject": {
    "species": "human",
    "age_band": "child",
    "age_years": 4,
    "gender": "female",
    "body_type": "standard",
    "skeleton_family": "human_child",
    "head_to_body": 5.2,
    "height_m": 1.05,
    "ethnicity_hint": "east_asian"
  },
  "rating": {
    "content_rating": "general",
    "minor_safe": true,
    "violence": "none"
  },
  "files": [
    {
      "role": "clay",
      "view": "front",
      "format": "png",
      "uri": "s3://adt-assets/pose/sit-chair-01/v1/front_clay.png",
      "preview_uri": "s3://adt-previews/pose/sit-chair-01/v1/front_clay_wm.webp",
      "width": 1080,
      "height": 1920,
      "bytes": 412908,
      "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    }
  ],
  "license": {},
  "provenance": {},
  "qc": {
    "status": "pass",
    "auto_checks": {
      "finger_count_ok": true,
      "minor_proportion_ok": true,
      "aigc_metadata_ok": true
    },
    "reject_reason": null,
    "reviewer": "usr_reviewer_01",
    "reviewed_at": "2026-11-27T22:00:00+08:00"
  },
  "x_ext": {}
}
```

### 3.1 人物与物种维度网格枚举（`subject`）
| 字段 | 允许枚举值 | 约束说明 |
|---|---|---|
| `species` | `human \| animal \| anthro \| creature \| mecha \| na` | 场景/镜头/转场等无主体卡填 `na` |
| `age_band` | `infant` (1–3岁) \| `child` (4–11岁) \| `teen` (12–17岁) \| `young` (18–35岁) \| `middle` (36–59岁) \| `elder` (60+岁) \| `na` | 人类基准身体全覆盖 6 档年龄 |
| `gender` | `male \| female \| na` | 人类角色必填 `male` 或 `female` |
| `body_type` | `slim \| standard \| strong \| plump \| na` | **硬约束**：`age_band ∈ {infant, child}` 时禁止 `strong`，人类基准身体共计 `2×2×3 + 4×2×4 = 44` 个标准格 |
| `skeleton_family` | `human_adult \| human_child \| human_infant \| quadruped \| bird \| serpent \| mecha \| custom \| na` | 决定动作重定向拓扑与 OpenPose / AP-10K 投影策略 |
| `head_to_body` | 浮点数（`2.0` – `9.0`） | 写实参考锚点：`infant≈4.0`, `child≈5.0–6.0`, `teen≈6.5–7.0`, `adult≈7.0–8.0` |

### 3.2 商业档位与安全分级硬规则（`tier` & `rating`）
- `tier`: `"free" | "pro" | "pack"`（开源版仅打包 `tier === "free"` 且允许再分发的 CC0 / CC BY 4.0 资产）。
- `rating.content_rating`: `"general" | "teen"`（平台严禁收录 `"mature"` 或任何 18+/擦边/性暗示内容）。
- **未成年保护不变量（Schema JSON `if/then` 强制校验）**：
  当 `subject.age_band ∈ {"infant", "child", "teen"}` 时：
  1. `rating.content_rating` 必须等于 `"general"`；
  2. `rating.minor_safe` 必须等于 `true`；
  3. `rating.violence` 必须等于 `"none"`；
  4. `tags` 与专有动作/服装/表情字段禁止包含冲突暴力（`slap`, `shove`, `fight`, `bullying`）、超龄情感或成人化妆造（`sexy`, `lingerie`, `swimwear_revealing`, `domineering_ceo`, `scheming`）。

---

## 4. 14 类资产卡专有负载规范（Type-Specific Payloads）

除第 3 节通用信封外，每类卡挂载与其 `type` 同名的专有对象：

### 4.1 基准身体卡 `body`（3D 画布与离线渲染底座）
```json
"body": {
  "generator": "mpfb2",
  "macro_params": { "age": 0.10, "gender": 0.0, "weight": 0.5, "muscle": 0.25, "height": 0.48 },
  "rig_standard": "vrm_humanoid_1.0",
  "anatomical_landmarks": {
    "eye_line_ratio": 0.56,
    "posture_preset": "neutral"
  },
  "meshes": {
    "high_glb": "s3://.../body_high.glb",
    "web_proxy_glb": "s3://.../body_proxy_low.glb",
    "capsule_glb": "s3://.../body_capsule.glb"
  }
}
```
> 注：Pro 档身体在浏览器端未购状态下仅下发 `web_proxy_glb`（减面代理网格），防止原始高精度拓扑被抓取。

### 4.2 角色卡 `character`（CHARX 归档兼容）
```json
"character": {
  "name": "小满",
  "anchors": {
    "lock_phrase_zh": "4岁东亚小女孩，齐刘海双马尾，圆脸婴儿肥，大黑眼珠，无妆感，5头身儿童比例",
    "lock_phrase_en": "4-year-old East Asian little girl, blunt bangs with twin ponytails, chubby cheeks, dark round eyes, no makeup, 5-head child proportions",
    "negative_lock": "mature, makeup, lipstick, sharp chin, adult proportions",
    "face": { "shape": "round_chubby", "eyes": "dark_round", "eye_line_ratio": 0.56, "marks": [] },
    "hair": { "style": "twin_ponytails_blunt_bangs", "color": "#1C1B1A" }
  },
  "variables_default": {
    "outfit": "adt:outfit:kid-overalls-red:1",
    "voice": "adt:voice:child-f-bright-01:1",
    "body": "adt:body:child-f-standard:1"
  },
  "views": ["front", "three_quarter", "side", "back"],
  "expression_sheet": "adt:expression:xiaoman-basic6:1",
  "style_variants": {
    "anime": "s3://.../xiaoman_anime.png",
    "watercolor": "s3://.../xiaoman_watercolor.png",
    "guofeng": "s3://.../xiaoman_guofeng.png"
  },
  "vrm_uri": null
}
```
- **CHARX 打包规范**：导出 `.charx`（ZIP）时，根目录包含 `card.json`（含 `spec: "chara_card_v3"`, `spec_version: "3.0"`, `data.extensions.x_adt` 完整 ADT 信封）、`assets/views/*.png`、`assets/expr/*.png`、`assets/voice/*.wav`、`LICENSES/*.txt` 与 `adt-manifest.json`。

### 4.3 服装卡 `outfit`
```json
"outfit": {
  "category": "hanfu",
  "era": "ming",
  "gender_fit": ["female"],
  "age_fit": ["young", "middle"],
  "structure_tags": ["交领", "马面裙", "琵琶袖", "云肩"],
  "prompt": {
    "zh": "明制交领织金马面裙，浅碧色暗花绸缎上袄，象牙白云肩",
    "en": "Ming dynasty cross-collar blouse in pale celadon brocade paired with gold-woven mamianqun pleated skirt and ivory cloud collar"
  },
  "color_palette": ["#B8D0C8", "#C89F5D", "#F4EFE6"],
  "views": ["front", "three_quarter", "side", "back"],
  "vrm_wearable_glb": null
}
```

### 4.4 姿势卡 `pose`
```json
"pose": {
  "category": "daily",
  "action_tag": "sit_chair",
  "persons": 1,
  "interaction": null,
  "views": ["front", "three_quarter", "side", "top", "low"],
  "layers": ["clay", "depth", "normal", "lineart", "openpose"],
  "keypoints_format": "coco_wholebody_133",
  "keypoints_2d": { "front": [] },
  "bone_rotations_vrm": { "hips": [0, 0, 0, 1], "leftUpperLeg": [-0.707, 0, 0, 0.707] },
  "camera_5view": {
    "front": { "yaw_deg": 0, "pitch_deg": 0, "fov_deg": 35, "distance_m": 3.0 }
  }
}
```

### 4.5 动作片段卡 `motion`
```json
"motion": {
  "category": "elder_specific",
  "action_tag": "walk_with_cane",
  "emotion": "calm",
  "persons": 1,
  "duration_s": 3.2,
  "fps": 30,
  "frames": 96,
  "loop": true,
  "rig_standard": "vrm_humanoid_1.0",
  "age_fit": ["elder"],
  "conflict_flag": false,
  "retarget_source": "100style:old_walk_01",
  "tracks": {
    "bvh": "s3://.../walk_cane.bvh",
    "glb": "s3://.../walk_cane.glb",
    "openpose_mp4": "s3://.../walk_cane_pose.mp4",
    "depth_mp4": "s3://.../walk_cane_depth.mp4"
  }
}
```

### 4.6 场景卡 `scene` 与 4.7 道具卡 `prop`
```json
"scene": {
  "genre": "ancient",
  "era_style": "qing_northern_official",
  "indoor": false,
  "scale_ref": { "ground_y": 0, "ceiling_m": null },
  "camera_presets": [
    { "id": "cam_wide_main", "name_zh": "正院全景", "pos": [0, 1.6, 5.5], "look_at": [0, 1.2, -2.0], "focal_mm": 28 }
  ],
  "variants": [
    { "id": "day_clear", "time": "day", "weather": "clear", "hdri": "polyhaven:kloppenheim_06", "preview_uri": "s3://..." },
    { "id": "night_rain", "time": "night", "weather": "rain", "hdri": "polyhaven:moonless_golf", "preview_uri": "s3://..." }
  ],
  "props_fixed": [{ "prop_id": "adt:prop:stone-table:1", "state": "intact", "pos": [1.6, 0, -1.2], "rot_y_deg": 0 }],
  "panorama_exr": "s3://.../equirect_8k.exr",
  "scene_glb": "s3://.../courtyard.glb"
}
```
```json
"prop": {
  "category": "handheld_ancient",
  "hand_held": true,
  "default_attach_bone": "rightHand",
  "states": [
    { "id": "closed", "desc_zh": "合拢折扇", "glb": "s3://.../fan_closed.glb", "ref_png": "s3://..." },
    { "id": "open", "desc_zh": "展开水墨折扇", "glb": "s3://.../fan_open.glb", "ref_png": "s3://..." },
    { "id": "broken", "desc_zh": "扇骨断裂破损", "glb": "s3://.../fan_broken.glb", "ref_png": "s3://..." }
  ]
}
```

### 4.8 表情卡 `expression`、4.9 音色卡 `voice`、4.10 画风卡 `style`
- **`expression`**：包含 `emotion`（基础 7 类 + 短剧扩展 20 类）、`intensity`（`1..3`）、`facs_au`（如 `["AU1","AU4","AU15"]`）、`arkit52`（52 维 `0..1` 权重字典）、`vrm_preset`、`danbooru_tags`（已剔除成人标签）、`prompt.{zh,en}` 及六宫格切片 URI。
- **`voice`**：包含 `age_band`、`gender`、`timbre_tags`、`emotions[]`、`is_synthetic`（布尔）、`real_person_consent`（**硬规则**：`is_synthetic === false` 时必须为非空书面授权书 URI，未满 14 周岁须附加监护人单独同意书 URI）、`generator_recipe`（如 `qwen3-tts-voicedesign` 提示词与采样率 `48000Hz`）。
- **`style`**：兼容 `sdxl_prompt_styler` 模板语法，`{ "key": "guofeng", "prompt_template": { "zh": "{prompt}，中国古风工笔重彩插画，细腻线条", "en": "{prompt}, Chinese classical gongbi illustration, delicate ink lines" }, "negative": "photorealistic, 3d render, modern plastic", "recommended_models": [{ "name": "Qwen-Image-Edit-2511", "license": "Apache-2.0" }] }`。

### 4.11 镜头语法卡 `shot`、4.12 运镜预设卡 `camera`、4.13 转场卡 `transition`
- **`shot`**：竖屏短剧单镜或连镜语法预设（如 `hook_0_3s` 前三秒钩子、正反打对话），含 `aspect: "9:16"`、`safe_area: { "subtitle_bottom": 0.18, "ui_top": 0.08, "action_right": 0.12 }`、`shot_size`、`angle`、`fountain_snippet`。
- **`camera`**：参数化运镜蓝图，含 `primitives[]`、`speed`、`trajectory_preset` 与 `platform_map_key`。
- **`transition`**：含 `kind`（如 `whip_pan`, `match_cut`, `fade_black`）、`duration_s`、`gl_transition_name`（MIT `gl-transitions`）、`ffmpeg_xfade` 及 `otio_uri`。

---

## 5. 3D 镜头布局与自动判定协议（`stage` & `adt-shot-rules@0.2`）

`stage` 是第 14 类资产卡（短码前缀 `G`）：在无限画布工程内作为镜头框节点负载（`StagePayload`）内嵌存储；当保存为独立可售卖/可经 API 调用的“镜头模板”商品或资产（对应需求 `F-29b`）时，包裹第 3 节通用资产信封（`id = "adt:stage:<slug>:<ver>"`，挂载顶层 `"stage": { ... }` 专有负载及 `exports` 文件列表）。

### 5.1 坐标系、传感器门罩与骨骼标准
1. **世界坐标系**：右手系，`Y` 轴垂直向上（地面 `Y = 0`），长度单位为**米（m）**，旋转角度单位为**度（deg）**或四元数，相机局部坐标系看向 `-Z`、`+Y` 为上、`+X` 为右（与 `glTF 2.0` / `Three.js` 一致）。
2. **传感器门罩（Sensor Gate）**：显式定义 `gate: { "sensor_mm": [36, 24], "fit": "vertical_crop_9x16" }`。
   - 在全画幅 `36×24mm` 横置传感器上做 `9:16` 竖幅中心裁切时，有效感光面宽 `13.5mm`、高 `24.0mm`、对角线 `27.536mm`（全画幅对角线 `43.267mm`，等效系数 `1.571`）。因此标称 `35mm` 镜头在竖屏裁切下的对角视角等效于全画幅约 `55mm` 标准镜头，垂直视场角 $\text{vFOV} = 2\arctan\left(\frac{24}{2f}\right)$。
3. **骨骼挂点命名**：人类角色统一使用 `VRM 1.0 Humanoid` 标准骨骼名（`head`, `neck`, `chest`, `spine`, `hips`, `leftShoulder`, `rightHand`, `leftUpperLeg`, `leftLowerLeg`, `leftFoot` 等）；非人角色在各自 `body` 卡内声明 `landmark_map: { "top": "...", "eye": "...", "shoulder": "...", "chest": "...", "waist": "...", "knee": "...", "foot": "..." }`，缺省时回退至 3D 包围盒（AABB）分位点。

### 5.2 `stage` 数据结构
```json
"stage": {
  "canvas_node_id": "frame_shot_01",
  "next_shot_ids": ["frame_shot_02"],
  "scene": { "id": "adt:scene:courtyard:1", "variant": "day_clear" },
  "style": "adt:style:guofeng:1",
  "subject_slot": "A",
  "secondary_slots": ["B"],
  "actors": [
    {
      "slot": "A",
      "body": "adt:body:child-f-standard:1",
      "character": "adt:character:xiaoman:1",
      "outfit": "adt:outfit:kid-overalls-red:1",
      "pose": "adt:pose:sit-stool-01:1",
      "motion": null,
      "expression": "adt:expression:happy-2:1",
      "transform": { "pos": [0.0, 0.0, -2.0], "rot_y_deg": 15.0, "scale": 1.0 }
    },
    {
      "slot": "B",
      "body": "adt:body:elder-m-slim:1",
      "character": null,
      "outfit": null,
      "pose": null,
      "motion": { "id": "adt:motion:walk-with-cane:1", "time_offset_s": 0.4 },
      "expression": null,
      "transform": { "pos": [1.1, 0.0, -2.8], "rot_y_deg": -25.0, "scale": 1.0 }
    }
  ],
  "props": [
    { "id": "adt:prop:folding-fan:1", "state": "open", "attach_to": "B.leftHand", "transform_local": { "pos": [0, 0, 0], "rot_euler_deg": [0, 0, 0] } }
  ],
  "camera": {
    "gate": { "sensor_mm": [36, 24], "fit": "vertical_crop_9x16", "effective_mm": [13.5, 24.0] },
    "fps": 16,
    "frames": 81,
    "duration_s": 5.0,
    "keyframes": [
      { "frame": 0, "t_s": 0.0, "focal_mm": 35.0, "pos": [0.0, 0.95, 0.25], "look_at": [0.0, 0.50, -2.0], "roll_deg": 0.0, "easing": "easeInOutCubic" },
      { "frame": 80, "t_s": 5.0, "focal_mm": 35.0, "pos": [0.0, 0.88, -0.85], "look_at": [0.0, 0.72, -2.0], "roll_deg": 0.0, "easing": "linear" }
    ],
    "derived": {
      "rule_version": "adt-shot-rules@0.2",
      "shot_size_start": "FS",
      "shot_size_end": "MS",
      "framing": "two_shot",
      "angle_start": "eye_level",
      "angle_end": "eye_level",
      "dutch": false,
      "lens_band": "medium",
      "moves": [
        { "primitive": "push_in", "speed": "slow", "magnitude": 0.49 }
      ],
      "metrics": {
        "lowest_visible_landmark": ["foot", "waist"],
        "subject_height_in_frame": [0.57, 1.04],
        "elevation_deg": [3.8, 4.0],
        "eq_focal_ff_mm": [55.0, 55.0],
        "vfov_deg": [37.85, 37.85],
        "roll_deg": [0.0, 0.0]
      }
    },
    "override": null
  },
  "safe_area": { "subtitle_bottom": 0.18, "ui_top": 0.08 },
  "prompt_locks": { "subject": false, "scene": false, "camera": false, "style": false }
}
```
> **铁律**：`camera.derived` 完全由 `@adt/core` 引擎根据 3D 几何实时计算写入，**严禁人工或智能体直接覆写 `derived` 字段**。若导演/智能体需做特殊艺术处理，必须写入 `camera.override: { "field": "shot_size_end", "value": "MCU", "reason": "强调面部情绪" }`，提示词编译器优先读取 `override` 并保留原始 `derived` 供溯源重算。

### 5.3 `adt-shot-rules@0.2` 确定性判定算法规范
1. **关键点透视投影**：对首帧（`frame=0`）与末帧（`frame=N-1`）及中间极值帧，提取 `subject_slot` 角色的 7 个高度特征点（`top`, `eye`, `shoulder`, `chest`, `waist`, `knee`, `foot`）世界坐标，经相机 `View × Projection` 矩阵投影至归一化设备坐标 `NDC ∈ [-1, 1]²`。
2. **景别判定（截取部位法 + 全身画高比法）**：
   - 若 `top` 与 `foot` 均在画框内（全身可见），计算主体像素高度占画框高度比例 $r = \frac{y_{\text{top}} - y_{\text{foot}}}{2}$：
     - $r \ge 0.50 \Rightarrow \text{FS}$（全景，Full Shot）
     - $0.20 \le r < 0.50 \Rightarrow \text{LS}$（远景，Long Shot）
     - $r < 0.20 \Rightarrow \text{ELS}$（大远景，Extreme Long Shot）
   - 若身体下沿被画框底边截断，按画框内最低可见特征点判定：
     - `foot` 可见 $\Rightarrow \text{FS}$（全景）
     - `knee` 可见 $\Rightarrow \text{MWS}$（中景，Medium Wide Shot，膝以上）
     - `waist` 可见 $\Rightarrow \text{MS}$（中近景/半身，Medium Shot，腰以上）
     - `chest` 可见 $\Rightarrow \text{MCU}$（近景，Medium Close-Up，胸以上）
     - `shoulder` 可见 $\Rightarrow \text{CU}$（特写，Close-Up，肩以上）
     - 仅 `eye`/`head` 局部可见 $\Rightarrow \text{ECU}$（大特写，Extreme Close-Up）
   - **中英术语防错映射**：中文影视教材五分法的**“中景”对应英文 `MWS`（膝以上）**，中文**“中近景/半身”对应英文 `MS`（腰以上）**。提示词编译器禁止将 `MS` 直译为中文“中景”。
3. **取景构成（Framing）**：统计画框内可见躯干关键点 $\ge 2$ 个的角色数量，输出 `single | two_shot | three_shot | group`；若存在非主体角色背对相机（朝向夹角 $<45^\circ$）且遮挡画框边缘 $10\%–35\%$ 宽度，则附加判定为 `ots`（过肩镜头 Over-the-Shoulder）。
4. **机位角度（Angle & Dutch）**：计算主体 `eye` 点指向相机光心向量与水平面的仰角 $\theta = \text{atan2}(y_{\text{cam}} - y_{\text{eye}}, d_{xz})$：
   - $y_{\text{cam}} > 10\text{m}$ 且 $\theta > 25^\circ \Rightarrow \text{aerial}$（高空鸟瞰）
   - $\theta > 60^\circ \Rightarrow \text{overhead}$（正俯视顶拍）
   - $10^\circ < \theta \le 60^\circ \Rightarrow \text{high}$（俯拍）
   - $-10^\circ \le \theta \le 10^\circ \Rightarrow \text{eye\_level}$（平视）
   - $-60^\circ \le \theta < -10^\circ \Rightarrow \text{low}$（仰拍）
   - $\theta < -60^\circ \Rightarrow \text{worm}$（虫视极低机位）
   - 相机局部 $+Y$ 轴与世界 $+Y$ 轴在成像平面投影夹角 $|\phi| > 8^\circ \Rightarrow \text{dutch} = \text{true}$（荷兰角斜拍）。
5. **焦段分档（Lens Band）**：按全画幅对角线等效焦距 $f_{\text{eq}} = f \times \frac{43.267}{\sqrt{w_{\text{gate}}^2 + h_{\text{gate}}^2}}$ 判定：`<18mm` 为 `ultra_wide`、`18–35mm` 为 `wide`、`35–70mm` 为 `medium`、`>70mm` 为 `long`。
6. **运镜基元分解（Extrinsic vs Intrinsic Motion Primitives）**：
   - 严格区分**相机外参平移**（`push_in / pull_out / truck_left / truck_right / pedestal_up / pedestal_down`）、**外参旋转**（`pan_left / pan_right / tilt_up / tilt_down / roll_cw / roll_ccw`）、**内参焦距变化**（`zoom_in / zoom_out`）与**复合运动**：
     - `dolly_zoom`（希区柯克变焦）：`push_in + zoom_out` 或 `pull_out + zoom_in` 且主体画幅占比变化 $<15\%$；
     - `arc_left / arc_right`（环绕）：横向平移与反向 `pan` 耦合，且主体中心在 `NDC.x` 偏移 $<0.15$；
     - `follow`（跟随）：主体世界坐标发生位移，相机同向平移使主体在画内位置保持稳定。
   - 速度分档：按每秒归一化位移（$\Delta d / d_0 / \Delta t$）或角速度（$\text{deg/s}$）切分 `slow | medium | fast`。

### 5.4 多通道控制图与轨迹导出硬规范（下游零错位契约）
| 导出产物 | 文件名约定 | 像素/编码与数学规范 |
|---|---|---|
| 首帧/尾帧参考图 | `first_frame.png` / `last_frame.png` | `1080×1920`（Pro）或 `540×960` 带水印（未购预览），RGBA 8-bit PNG |
| 逆深度图 | `depth_16bit.png` + `depth_meta.json` | **近白远黑**（ControlNet / MiDaS 惯例），16-bit 无符号单通道 PNG，附 `{ "near_m": ..., "far_m": ..., "mode": "inverse_linear" }` |
| 视空间法线图 | `normal_scannet.png` | **ScanNet / ControlNet 1.1 标准配色**：`R = 左 (-X_view)`、`G = 上 (+Y_view)`、`B = 朝向相机 (+Z_view)`。**实现时必须将 Three.js 默认视空间法线的 R 通道取反（`1.0 - r`）** |
| 骨骼姿态图 | `openpose.png` + `keypoints.json` | 由 3D 骨骼直接透视投影绘制（确保幼童/老人头身比不成人化），黑底 `#000000`，严格采用 ControlNet `draw_bodypose` 18 点连接顺序与 18 色表（整体亮度 `×0.6`）；非人角色 `openpose` 置 `null` 并导出剪影遮罩 `mask.png`（四足动物可选导出 AP-10K 17 点图） |
| 线稿边缘图 | `lineart.png` | **白线黑底**（法线/深度不连续边缘检测 Sobel Pass） |
| 白模参考视频 | `whitebox_clay.mp4` / `whitebox_capsule.mp4` | WebCodecs 逐帧确定性编码 H.264 MP4；同时提供**普通白模**与 **Seedance 2.5 胶囊/躯干模式**（隐藏四肢细碎摆动、仅保留躯干体积与朝向标记，专门喂给参考生视频模型控运镜与走位） |
| 相机轨迹 | `camera_track.gltf` + `camera_realestate10k.txt` | `RealEstate10K` 19 列格式：`timestamp fx fy cx cy 0 0 r11 r12 r13 t1 r21 r22 r23 t2 r31 r32 r33 t3`（OpenCV `w2c` 坐标系：`+X`右、`+Y`下、`+Z`前，内参按宽高归一化）；面向 Wan-Fun Control-Camera 时帧数强制对齐 **$4k+1$**（默认 `81` 帧 `@16fps`） |
| 平台提示词包 | `prompts_compiled.json` | 包含中性中英文提示词 + 基于独立版本化词表 `platform_map@YYYY-MM` 编译的各平台专属提示词与 API 参数片段（如可灵分段式、即梦 Seedance 运镜前置与白模对应句式、Vidu `"推=zoom in"` 词典修正、Wan 英文轨迹提示词、Higgsfield 预设名映射） |

---

## 6. 组合、许可推导与安全预检协议（Recipe, License & Preflight）

### 6.0 组合配方单结构（`Recipe`）
用于底部常驻配方 Dock（`F-20..F-24`）、JSON 配方导出（`F-40`）与一键生成自定义套装下单：
```json
{
  "adt_version": "0.2",
  "id": "adt:recipe:palace-xiaoman-01:1",
  "short_code": "X8M2N4P",
  "type": "recipe",
  "slots": {
    "character": "adt:character:xiaoman:1",
    "outfit": "adt:outfit:kid-overalls-red:1",
    "pose": { "id": "adt:pose:sit-chair-01:1", "view": "three_quarter", "layer": "openpose" },
    "scene": { "id": "adt:scene:courtyard:1", "variant": "day_clear", "view": "cam_wide_main" },
    "style": "adt:style:guofeng:1",
    "camera": "adt:camera:dolly-in-slow:1",
    "motion": null,
    "stage": null,
    "extra_refs": []
  },
  "target": { "aspect": "9:16", "platforms": ["general", "kling", "seedance"] },
  "prompt_compiled": { "zh": "...", "en": "...", "by_platform": {} },
  "tier_resolved": "pro",
  "license_resolved": {},
  "preflight": { "ok": true, "errors": [], "warnings": [] }
}
```

### 6.1 许可对象（`license`）与入库白名单
```json
"license": {
  "spdx": "CC-BY-4.0",
  "license_url": "https://creativecommons.org/licenses/by/4.0/",
  "license_snapshot": "s3://adt-licenses/zenodo-4079507-CC-BY-4.0.txt",
  "source_url": "https://zenodo.org/records/4079507",
  "authors": ["Y. Dong et al. (Adult2Child / Kinder-Gator 2.0)"],
  "commercial": "allowed",
  "conditions": ["attribution"],
  "redistribute": true,
  "modification": "allowed",
  "credit": "required",
  "credit_text": "Motion derived from Kinder-Gator 2.0 (CC BY 4.0)",
  "ai_use": { "as_reference": true, "train": false },
  "verified_by": "usr_legal_01",
  "verified_at": "2026-11-27"
}
```
- **入库白名单**：仅允许 `CC0-1.0`、`CC-BY-4.0`（强制写入 `credit_text`）、Apache-2.0 / MIT 权重模型的平台自产产物（如锁定版本的 `Qwen-Image-Edit-2511`/`2512`、`Wan2.2`、`Qwen3-TTS`）及 `MPFB2/Anny` CC0 底模渲染资产。有条件商用资产（如 `HY-Motion-1.0` 限非欧英韩且 MAU<100万、`Kimodo SOMA` 附 NVIDIA Notice）必须写入 `conditions[]`，严禁进入开源免费包。
- **绝对禁入黑名单**：一切 `CC-BY-NC*`、学术研究许可、`SMPL/SMPL-X/SMIL/MANO/FLAME/AGORA` 衍生品、`CMU OpenPose` 原版、`InsightFace` 系、`FLUX.1-dev` 系、`Qwen-Image-2.1`、ギア系禁再分发图片、`Daz/Reallusion/Mixamo` 原始资产、标 `NoAI` 的 3D 资产及真人未授权肖像/声音。

### 6.2 组合产物许可格推导算法（Strictest-Wins Lattice）
给定配方 `Recipe` 或镜头 `Stage` 引用的资产集合 $A = \{a_1, \dots, a_n\}$，推导函数 `resolveLicense(A)` 规则如下：
1. **商用等级偏序**：`non_commercial < image_only < allowed_with_conditions < allowed`，取 $\min_{a \in A} \text{commercial}(a)$；
2. **商业档位偏序**：`free < pro < pack`，`tier_resolved` 取最高付费门槛档位；
3. **布尔交集**：`redistribute = ∀a. a.redistribute`，`modification = ∀a. (a.modification === "allowed")`；
4. **署名与条件并集**：若任一资产 `credit === "required"`，则合成物 `credit = "required"` 并去重拼接所有 `credit_text`；`conditions = \bigcup_{a \in A} a.conditions`。

### 6.3 服务端与客户端同构预检规则（`preflight`）
| 规则码 | 级别 | 触发条件 | 处置动作 |
|---|---|---|---|
| `PF_ERR_QC_NOT_PASS` | `error` | 任一引用资产 `qc.status !== "pass"` | 拦截保存与导出 |
| `PF_ERR_MINOR_UNSAFE` | `error` | 存在 `age_band ∈ {infant,child,teen}` 角色，且同配方/同镜头任一资产 `minor_safe === false` 或 `content_rating !== "general"` 或 `violence !== "none"` | 强制拦截，前端隐藏不兼容选项，服务端返回 `422 Unprocessable Content` |
| `PF_ERR_MINOR_CONFLICT_ACTION` | `error` | 包含未成年角色的镜头中出现任一 `motion.conflict_flag === true` 或冲突互动标签（扇耳光、推搡、霸凌、打斗、亲密戏） | 强制拦截 |
| `PF_ERR_NON_COMMERCIAL_PACK` | `error` | 试图将 `commercial === "non_commercial"` 资产打包为商用套装或签发商用证书 | 强制拦截 |
| `PF_WARN_ATTRIBUTION_REQUIRED` | `warning` | `license_resolved.credit === "required"` | 允许导出，自动在导出包生成 `CREDITS.txt` 并在 UI 高亮署名提示 |
| `PF_WARN_TEXT_CAMERA_HITRATE` | `info` | 包含复杂复合运镜且目标平台仅支持纯文本提示词 | 提示用户同时下载白模参考视频或相机轨迹文件 |

---

## 7. 溯源与国标 AI 标识协议（Provenance & GB 45438-2025）

所有由平台离线生产线生成的模板媒体及画布导出的控制图/白模视频，必须在**最终编码落盘一步**执行双重标识（严禁在平台任何模块出现去水印/剥离元数据代码）：

1. **显式标识（Explicit Label）**：
   - 图片：右下角绘制清晰半透明白字黑描边 `"人工智能生成合成"` 或 `"AI生成"`，文字像素高度 $\ge 0.05 \times \min(\text{width}, \text{height})$（`1080×1920` 竖屏下字高 $\ge 54\text{px}$）；
   - 视频：从第 `0` 帧起在右下角持续显示上述文字 $\ge 2.0\text{s}$（并提供“微短剧全片常驻角标”导出开关以适配广电总局第 16 号令第 34 条）。
2. **隐式元数据标识（Implicit Metadata，GB 45438-2025 附录 E）**：
   - PNG 写入 `tEXt`/`iTXt` 块（关键字 `AIGC`）、JPEG/WebP 写入 `XMP`、MP4 写入 `udta`/`uuid` XMP 盒子，**确保每个文件仅含唯一一份 `AIGC` JSON 字符串**：
     ```json
     {
       "AIGC": {
         "Label": "1",
         "ContentProducer": "<27位服务提供者编码>",
         "ProduceID": "ADT-20261127-000123",
         "ReservedCode1": "ed25519:<detached_digest_sig>",
         "ContentPropagator": "<27位服务提供者编码>",
         "PropagateID": "ADT-20261127-000123",
         "ReservedCode2": "adt:stage:courtyard-grandpa-kid:1"
       }
     }
     ```
3. **C2PA 内容凭证（可选增强，出海与多素材溯源）**：使用 `c2pa-rs` / `c2pa-python` 将所有输入卡的 `id`、`sha256` 与 `license.spdx` 写入 `c2pa.ingredient` 列表。

---

## 8. 智能体交互协议（Agent Protocol：MCP / Skill / OpenAPI）

为使外部 AI 短剧编导智能体（如 `zenstory-ai/drama-skills`、`Toonflow` AI 助手、`ViMax`、Claude Code、Antigravity、Cursor）以及平台内部流水线智能体能够零歧义地检索、摆位、校验与导出模板，定义三层智能体标准接口：

### 8.1 静态技能包协议（`SKILL.md` + `references/catalog.csv`）
任何套装或免费基础包均可一键导出为符合通用 Agent Skills 规范的目录：
```text
adt-drama-templates-skill/
├── SKILL.md                     # YAML frontmatter (name, description) + 槽位拼装规则 + 锁定词用法 + 预检约束说明
├── references/
│   ├── catalog.csv              # 轻量索引：short_code,id,type,age_band,gender,body_type,title_zh,lock_phrase_zh,tier,spdx
│   ├── shot_rules_cheatsheet.md # adt-shot-rules@0.2 景别/机位/竖屏 9:16 构图速查表（中景=MWS 警示）
│   └── platform_map_summary.md  # 各视频模型运镜触发词与白模参考句式指南
└── scripts/
    └── compile_shot.mjs         # 零依赖调用 @adt/core 校验 stage.json 并输出多平台提示词
```
- **与 `drama-skills` 对接约定**：角色卡与服装卡的 `short_code` + `lock_phrase_zh` 可直接嵌入智能体剧本状态文档的 `LOCK-<CHAR>` 连戏锁段落；多镜头连续动作支持生成 `GROUP-*` 合生组标记。

### 8.2 Model Context Protocol（MCP Server：`@adt/mcp-server`）
`@adt/mcp-server` 支持两种运行模式：**Local Offline 模式**（读取本地开源 `packs/free-v1` 目录，零网络依赖）与 **Cloud API 模式**（配置 `ADT_API_KEY` 访问全量库）。暴露以下标准 Tools 与 Resources：

| MCP Tool 名称 | 输入参数（JSON Schema 摘要） | 返回结构与行为契约 |
|---|---|---|
| `adt_search_assets` | `{ type?, age_band?, gender?, body_type?, species?, style?, query?, tier?, limit=20 }` | **免费不扣额**。返回匹配资产摘要数组 + 分面命中计数 `facets`，自动过滤未过审资产 |
| `adt_get_asset` | `{ id_or_code: string }` | **免费不扣额**。返回完整三段式信封（含 `lock_phrase`、骨骼名、相机预设、许可详情与带水印预览图 URL） |
| `adt_preflight_check` | `{ recipe_or_stage: object }` | 本地或服务端运行第 6 节推导，返回 `{ ok: boolean, errors: [], warnings: [], license_resolved: {}, tier_resolved: "" }` |
| `adt_compile_stage` | `{ stage: StageInput, platforms: ["general","kling","seedance","vidu","wan"] }` | 调用 `@adt/core` 几何引擎计算 `camera.derived`（景别/角度/焦段/运镜），并返回编译后的中英与各平台提示词字典 + 81 帧 `RealEstate10K` 轨迹文本 |
| `adt_export_bundle` | `{ target_id: string, format: "charx" \| "comfyui" \| "skill" \| "otio" \| "stage_controls" \| "platform_kling" \| "platform_seedance" }` | **计量接口（Pro/API Key）**。校验权限后生成签名下载链接与 `adt-manifest.json` |

**智能体写 `stage.json` 的安全边界**：
- 智能体**允许读写**：`scene`、`style`、`subject_slot`、`actors[].{slot,body,character,outfit,pose,motion,transform}`、`props[]`、`camera.{fps,frames,keyframes}`、`camera.override`（必须填写 `reason`）。
- 智能体**禁止手写**：`camera.derived`、`license_resolved`、`provenance.gb45438`。任何智能体提交的 `stage.json` 必须经 `adt_compile_stage` 重新计算填充上述只读计算块。

### 8.3 HTTP OpenAPI v1 契约（供 B 端 SaaS、Toonflow 插件与远程智能体调用）
- **认证**：C 端会话采用 `Authorization: Bearer <JWT>`；B 端与智能体采用 `X-API-Key: adt_live_...`。
- **配额响应头**：所有请求返回 `X-Quota-Remaining`、`X-RateLimit-Limit`、`X-ADT-Protocol-Version: 0.2`。检索与编译预览免费（限流 `60 req/min`）；获取无水印原文件与打包导出按次扣减配额。
- **统一错误载荷**：遵循 **RFC 9457 (`application/problem+json`)**，如未成年预检拦截返回：
  ```json
  {
    "type": "https://adt.zhongshengxiang.cn/problems/preflight-failed",
    "title": "Minor Safety Preflight Violation",
    "status": 422,
    "detail": "Actor slot A (age_band=child) cannot be combined with conflict motion adt:motion:slap-01:1.",
    "rule_code": "PF_ERR_MINOR_CONFLICT_ACTION"
  }
  ```
- **核心端点清单**：
  - `GET /v1/assets`（多维分面检索 + 中文同义词 + 全文检索，`F-01..F-03`）
  - `POST /v1/search/semantic`（基于 Chinese-CLIP `pgvector` 的以文搜图 / 以图搜图，`F-04`）
  - `GET /v1/assets/{id}` / `GET /v1/assets/{id}/related`（详情与同人物其他姿势/同姿势其他年龄推荐，`F-10..F-13`）
  - `GET /v1/assets/{id}/files/{role}`（计量；校验权限后返回 OSS 短效预签名 URL，`F-12, F-62`）
  - `POST /v1/recipes` / `POST /v1/recipes/preflight`（创建保存配方、自定义打包与安全预检，`F-20..F-24, F-40`）
  - `POST /v1/stages/compile`（服务端几何判定 + 注入最新月度 `platform_map` 编译提示词，`F-27, F-28`）
  - `POST /v1/exports`（计量；生成 `comfyui | charx | skill | otio | controls_zip | platform_kling | platform_seedance | platform_vidu` 导出包，`F-29, F-32, F-41..F-43`）
  - `POST /v1/decompose`（Pro 专属计量：上传单张参考图异步拆解为私有分层/骨架/深度/镜头参数组件）
  - `GET /v1/packs` / `GET /v1/packs/{sku}` / `POST /v1/orders`（套装商品浏览与下单支付，`F-61, F-63`）
  - `GET /v1/certificates/{cert_id}`（公开零登录 Ed25519 授权证书在线验真，`F-64`）
  - `GET /v1/licenses/{spdx}`（标准许可条款说明，`F-11`）
  - `POST /v1/complaints`（侵权投诉提交与 48h 响应下架工单，`F-54`）
  - `GET /v1/usage`（API Key 用量与账单明细，`F-65`）

---

## 9. 导出包清单、套装商品、授权证书与法律协议契约

### 9.1 导出包根目录清单（`adt-manifest.json`）
任何导出 ZIP/CHARX 包根目录必须包含 `adt-manifest.json`，以保证所有交付物可校验、可由清单确定性重建：
```json
{
  "adt_version": "0.2",
  "bundle_format": "comfyui_pack",
  "produce_id": "ADT-20261127-000123",
  "created_at": "2026-11-27T23:00:00+08:00",
  "ingredients": [
    { "id": "adt:character:xiaoman:1", "sha256": "...", "spdx": "CC0-1.0" },
    { "id": "adt:pose:sit-chair-01:1", "sha256": "...", "spdx": "CC0-1.0" }
  ],
  "license_resolved": {
    "commercial": "allowed",
    "redistribute": false,
    "modification": "allowed",
    "credit": "optional",
    "credit_text": null,
    "conditions": []
  },
  "files": [
    { "path": "workflow.json", "sha256": "...", "bytes": 18420 },
    { "path": "controls/depth_16bit.png", "sha256": "...", "bytes": 312044, "gb45438_verified": true }
  ]
}
```

### 9.2 主题套装商品（`Pack`）与 Ed25519 授权证书（`LicenseCertificate`）
```json
{
  "adt_version": "0.2",
  "type": "pack",
  "sku": "PK-GUFENG-FAMILY-01",
  "title": { "zh": "古风宫廷全家福", "en": "Classical Palace Family Pack" },
  "assets": ["adt:character:xiaoman:1", "adt:pose:sit-chair-01:1", "adt:scene:courtyard:1"],
  "formats": ["png", "depth_16bit", "openpose_json", "comfyui_workflow", "charx", "skill", "otio"],
  "license_tiers_cny": { "personal": 49, "commercial": 199, "enterprise": 999 },
  "hit_rate_benchmark": { "seedance_2_5_whitebox": 0.88, "wan_fun_camera": 0.84, "text_only_avg": 0.46 },
  "license_resolved": {}
}
```
```json
{
  "certificate_id": "LC-20261127-000045",
  "order_id": "ord_01JDP8...",
  "buyer_uid": "usr_89210",
  "buyer_display": "杭州某短剧文化传媒有限公司",
  "tier": "commercial",
  "sku": "PK-GUFENG-FAMILY-01",
  "assets_merkle_root": "sha256:7d865e959b2466918c9863afca942d0fb89d7c9ac0c99bafc3749504ded97730",
  "asset_ids": ["adt:character:xiaoman:1", "adt:pose:sit-chair-01:1", "adt:scene:courtyard:1"],
  "issued_at": "2026-11-27T23:10:00+08:00",
  "verify_url": "https://adt.zhongshengxiang.cn/v1/certificates/LC-20261127-000045",
  "signature": "ed25519:9f3a8c..."
}
```

### 9.3 上线前必备用户侧法务协议契约（共 7 份，由法务终审定稿）
1. **《用户服务协议》**：明确各模板按对应许可卡授权；严禁将未成年人角色模板用于不良内容、严禁用于真人未授权换脸/拟声。
2. **《隐私政策》**：明确上传拆解图片默认私有、30 天未引用自动销毁、不提取不留存人脸生物识别特征、未成年人信息保护规则。
3. **《AI 生成合成内容合规说明》**：声明平台所售模板含 AI 辅助生成制作要素并已依法添加 GB 45438-2025 显隐式标识，买方不得恶意删除、篡改或隐匿标识；平台不向公众提供在线内容生成服务。
4. **《数字模板分级授权协议（EULA）》**：界定个人版 / 商用版 / 企业版权利边界、禁止转售原始模板资产包、CC BY 来源署名义务及电子授权证书法律效力。
5. **《开发者模板 API 服务协议》**：界定计量单价、并发限流、SLA、API Key 保管义务及禁止抓取镜像建库条款。
6. **《创作者投稿与分成协议》（P4 启用）**：投稿人原创与权利担保、非独占授权、侵权赔付及结算比例。
7. **《侵权投诉与通知—删除指引》**：公开投诉渠道、权利证明材料清单与 **48 小时内核查下架**响应承诺。
