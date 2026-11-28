---
title: 子包规范 02 · @adt/core (adt-core)
package: "@adt/core / adt-core"
repo: adt-open
license: Apache-2.0
---

# `@adt/core`（`packages/core`）工程规范说明

## 1. 包定位与职责
`@adt/core` 是平台的**纯函数确定性业务引擎**（零 DOM、零网络、零框架绑定，仅依赖轻量三维向量矩阵数学与 `@adt/schema`）。无论是浏览器画布实时拖动相机、小程序拼装配方、MCP 智能体离线编译镜头，还是 Directus 服务端做 API 校验，调用的都是这同一个包。

## 2. 模块划分与目录结构
```text
packages/core/
├── src/
│   ├── math/
│   │   ├── mat4.ts                      # 轻量级右手系 View / Perspective 矩阵与 NDC 投影（不捆绑整个 three.js）
│   │   └── rdp.ts                       # Ramer-Douglas-Peucker 30fps 陀螺仪轨迹自动抽稀拟合关键帧算法
│   ├── shot-rules/
│   │   ├── landmarks.ts                 # VRM Humanoid / 非人声明点 / AABB 回退特征点提取
│   │   ├── shot-size.ts                 # 截取部位法 (ECU..FS) + 全身画高比法 (FS/LS/ELS) + 中景=MWS 映射
│   │   ├── framing-angle-lens.ts        # 单双人/过肩 OTS 判定、视线仰角 (-90°..+90°)、荷兰角、9:16 等效焦距
│   │   ├── camera-motion.ts             # 外参平移/旋转与内参变焦基元分解（推拉 vs 变焦、环绕、希区柯克、跟随）
│   │   └── index.ts                     # evaluateStage(stage) -> CameraDerived (adt-shot-rules@0.2)
│   ├── compiler/
│   │   ├── general-map.ts               # 开源内置通用中英影视词表（含中文五分法精确映射）
│   │   ├── platform-adapter.ts          # PlatformMap 插件接口（平台侧可注入商业月更词表 JSON）
│   │   └── prompt-compiler.ts           # compileStagePrompt() / compileRecipePrompt()（支持 override 与分段锁）
│   ├── compliance/
│   │   ├── license-lattice.ts           # resolveLicense(assets[]) 最严许可偏序推导
│   │   └── preflight.ts                 # runPreflight(target, assetsMap) 未成年安全与商用冲突检查
│   ├── trajectory/
│   │   ├── realestate10k.ts             # Y-up glTF 相机 -> OpenCV w2c 19列归一化内参文本（强制支持 4k+1 帧采样）
│   │   └── gltf-camera.ts               # 导出标准 glTF 2.0 KHR 相机动画 JSON
│   └── shortcode/
│       └── base32.ts                    # <类型前缀><6位 Crockford Base32> 生成与校验
├── test-vectors/                        # 跨 TS / Python 双端共用的 50 组输入输出黄金测试向量 JSON
├── python/                              # adt_core：供后端 Python Worker 使用的同构实现，跑同一套 test-vectors
└── package.json
```

## 3. 核心算法与边界处理规范

### 3.1 `evaluateStage`（`adt-shot-rules@0.2`）
- **输入**：`StageGeometrySnapshot`（包含 `gate`、相机关键帧序列、场景中所有角色的变换与局部特征点坐标）。
- **关键边界情况处理**：
  1. **坐姿/蹲姿/躺姿与儿童比例**：严禁使用角色站立身高常量除以相机距离来估算景别；必须使用当前姿势变换后的真实骨骼特征点（`top, eye, shoulder, chest, waist, knee, foot`）投影后的 `NDC.y` 与画框下沿 `-1.0` 的截断关系。
  2. **主体出画检测**：若 `subject_slot` 角色的 7 个特征点全部落在 `NDC ∈ [-1, 1]²` 之外或位于相机近裁剪面后方（`z_view >= -near`），返回 `shot_size = "OUT_OF_FRAME"` 并在预检中触发 `PF_WARN_SUBJECT_OUT_OF_FRAME`。
  3. **运镜与变焦解耦**：当相机位置不变仅 `focal_mm` 从 `28mm` 变为 `70mm` 时，必须输出 `zoom_in` 而**绝不能**输出 `push_in (dolly_in)`；反之机位沿视线前移而焦距不变时输出 `push_in`。
  4. **陀螺仪录制抽稀（`simplifyRecordedTrack`）**：输入 30fps 采样的 `{t, pos, quat, focal}[]` 原始序列，按位置容差 `0.03m`、角度容差 `1.5°` 执行多维 RDP 抽稀，自动输出 `≤ 8` 个带缓动类型的关键帧。

### 3.2 可插拔提示词编译器（`compileStagePrompt`）
- 开源引擎内置 `general@0.2` 词表；商业平台在初始化编译器时通过依赖注入传入 `platform_map@YYYY-MM` JSON 数据包：
  ```ts
  export interface PlatformVocabularyMap {
    version: string; // e.g. "2026-11"
    platforms: Record<string, {
      shotSizeMap: Record<ShotSizeEnum, { zh: string; en: string }>;
      angleMap: Record<CameraAngleEnum, { zh: string; en: string }>;
      moveMap: Record<MovePrimitiveEnum, { zh: string; en: string; apiParam?: Record<string, unknown> }>;
      maxMovesPerShot: number; // 例如 Seedance 2.5 约束单镜只写 1 个主运镜词
      whiteboxRefTemplate?: string; // 例如 Seedance 白模颜色对应句式模板
      templateOrder: ("camera" | "subject" | "scene" | "style")[];
    }>;
  }
  ```
- **分段锁保护（`prompt_locks`）**：当用户在提示词页手动微调并锁定了某一段（如锁定了 `subject` 描述），相机在 3D 画布继续调整机位重编译时，只更新未锁定的 `camera` 段，不覆盖用户手改文本。

### 3.3 `RealEstate10K` 轨迹转换坐标系翻转公式
Three.js / glTF 相机采用右手系（`+X` 右，`+Y` 上，看向 `-Z`），而 `CameraCtrl / Wan-Fun` 使用的 `RealEstate10K` 采用 OpenCV 相机系（`+X` 右，`+Y` 下，看向 `+Z`）且存储世界到相机的外参矩阵 $T_{\text{w2c}} = [R \mid t]$：
- 设 Three.js 相机世界矩阵为 $M_{\text{c2w}}$，转换矩阵 $F = \text{diag}(1, -1, -1, 1)$，则：
  $$T_{\text{w2c}} = F \cdot M_{\text{c2w}}^{-1}$$
- 归一化焦距：$f_x = \frac{f_{\text{mm}}}{w_{\text{effective\_mm}}}$，$f_y = \frac{f_{\text{mm}}}{h_{\text{effective\_mm}}}$，主点 $c_x = 0.5, c_y = 0.5$。
- 当 `target === "wan_fun"` 时，自动校验总帧数是否满足 $4k+1$（如 `49, 81, 121`），不满足时重采样对齐。

## 4. 测试验收标准
- 包含至少 **30 组竖屏 9:16 标准分镜测试向量**（覆盖 4 岁坐姿女童、75 岁驼背老人、双人过肩正反打、纯变焦 vs 纯推轨、希区柯克变焦、荷兰角仰拍），断言 TS 与 Python 输出完全一致，数值误差 `< 1e-5`。
