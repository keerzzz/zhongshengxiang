## 变更摘要（Why & What）

- 关联任务 / Issue：`#`
- 变更类型：`feat` / `fix` / `docs` / `refactor` / `ci` / `chore`
- 核心动机与影响范围：

## 第一性检查与工程合规清单（对应 `AGENTS.md`）

请按实际改动勾选（不涉及项留空即可）：

- [ ] **Open Core 单向边界（`RSK-LIC-01`）**：`adt-open/` 无 Directus / GPL / AGPL / SSPL / BUSL / MSCL / NC 依赖，且未反向引用 `adt-platform/`
- [ ] **模型许可白名单（`RSK-LIC-02`）**：涉及 `workers/` 模型变更时已更新 `workers/model_lock.toml` 并通过 `check_model_lock.py`
- [ ] **未成年保护锁（`RSK-MIN-01`）**：`infant/child/teen` 卡与组合均满足 `general` + `minor_safe=true` + `violence=none`
- [ ] **几何与双端同构（`RSK-GEO-01`）**：`stage.camera.derived` 保持只读推导；TS 与 Python 共享黄金向量一致；法线导出维持 ScanNet `R(X)` 约定
- [ ] **国标标识与隐私（`RSK-AIGC-01` / `RSK-BIO-01`）**：涉及输出/拆解链路时未剥离标识且未持久化人脸特征向量
- [ ] **只卖模板不接在线生成（`RSK-BIZ-01`）**：未向终端用户暴露在线文生图/图生视频推理路由

## 验证工件（必填，附上本地实测结论）

- `pnpm --dir adt-open build && pnpm --dir adt-open typecheck && pnpm --dir adt-open test`:
- `pnpm --dir adt-open license:check`:
- `pytest`（`packages/schema/python/tests` & `packages/core/python/tests`）:
- `python3 adt-platform/scripts/check_model_lock.py`:
