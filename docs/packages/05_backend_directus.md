---
title: 子包规范 05 · Directus 12 业务后端与扩展层
package: "@adt/directus-ext"
repo: adt-platform
license: Proprietary (Host Directus: MSCL-1.0)
---

# `directus/`（业务后端、数据模型与自定义扩展）规范说明

## 1. 定位与目录结构
`directus/` 承载平台全部关系型元数据、用户鉴权、RBAC 权限、订单计费、API 网关及异步任务编排。所有数据表结构通过 `directus schema snapshot` 导出为 YAML 纳入 Git 管理，杜绝手工改库漂移。

```text
directus/
├── snapshot/
│   └── schema.yaml                      # Directus 12 完整集合、字段、关系与权限快照
├── migrations/
│   ├── 001_enable_pgvector_zhparser.sql # 启用 vector / zhparser 扩展与 HNSW / GIN 索引
│   └── 002_synonym_dict.sql             # 中文年龄/角色同义词全文检索配置
└── extensions/
    ├── hooks/
    │   ├── adt-schema-preflight/        # 入库与更新前置拦截器（调用 @adt/schema 与 @adt/core）
    │   └── adt-asset-lifecycle/         # 资产过审自动刷缓存、私有拆解件 30 天过期清理定时任务
    ├── endpoints/
    │   ├── v1-gateway/                  # 对外统一 /v1/* OpenAPI 网关（检索/语义搜/编译/预检/导出/拆解）
    │   ├── billing-and-pay/             # 微信支付 v3 / 支付宝签名验签回调、订单状态机
    │   └── certificates/                # Ed25519 授权证书签发与公开零登录验真端点
    └── ws-relay/                        # 手机陀螺仪扫码遥控房间信令转发模块
```

---

## 2. 核心 PostgreSQL 数据表模型（Collections）

| 表名（Collection） | 主键示例 | 关键字段与索引设计 |
|---|---|---|
| `adt_assets` | `adt:pose:sit-chair-01:1` | `short_code` (UNIQUE), `type`, `version`, `tier` (`free/pro/pack`), `qc_status` (`pending/pass/rejected`), `age_band`, `gender`, `body_type`, `species`, `skeleton_family`, `content_rating`, `minor_safe` (BOOL), `commercial_level`, `envelope_json` (JSONB 完整协议信封), `search_tsv` (TSVECTOR), `clip_vec` (`halfvec(768)` HNSW 索引), `owner_user_id` (NULL 表示公共库，非空表示用户私有拆解件) |
| `adt_asset_files` | `uuid` | `asset_id` (FK), `role` (`clay/depth/normal/openpose/lineart/high_glb/web_proxy_glb/mp4/wav`), `view`, `bucket_type` (`private_raw` vs `public_preview`), `s3_key`, `width`, `height`, `bytes`, `sha256` |
| `adt_license_registry` | `uuid` | `source_name`, `source_url`, `spdx`, `license_snapshot_s3`, `commercial_allowed`, `conditions_json`, `verified_by`, `verified_at`（所有第三方来源入库前必须先在此表建档） |
| `adt_qc_tasks` | `uuid` | `asset_id` (FK), `auto_check_json`（手指数、头身比、AIGC 隐式标识核验结果）, `status`, `reject_reason`（枚举）, `reviewer_id`, `reviewed_at` |
| `adt_packs` | `PK-GUFENG-FAMILY-01` | `title`, `theme_style`, `asset_ids` (JSONB 数组), `price_personal`, `price_commercial`, `price_enterprise`, `prebuilt_zip_s3_key`, `hit_rate_json`, `license_resolved_json`, `status` |
| `adt_recipes` | `adt:recipe:...` | `user_id`, `short_code`, `slots_json`, `prompt_compiled_json`, `tier_resolved`, `license_resolved_json`, `preflight_json`, `custom_pack_sku` |
| `adt_projects` | `uuid` | `user_id`, `team_id`, `folder_name`, `title`, `canvas_graph_json` (LeaferJS 画布文档), `stages_json` (各镜头框 Stage 数组), `updated_at` |
| `adt_favorites` | `uuid` | `user_id`, `folder_id`, `asset_id` (FK), `created_at`（支撑收藏夹与项目文件夹 `F-05`） |
| `adt_orders` | `ord_01J...` | `user_id`, `order_type` (`pack / custom_recipe / pro_sub / api_topup`), `sku`, `license_tier` (`personal/commercial/enterprise`), `amount_cents`, `pay_channel` (`wechat/alipay`), `status` (`pending/paid/refunded`), `paid_at` |
| `adt_certificates` | `LC-20261127-000045` | `order_id` (UNIQUE FK), `buyer_display`, `buyer_uid`, `tier`, `sku`, `assets_merkle_root`, `asset_ids`, `issued_at`, `ed25519_sig`, `revoked` (BOOL) |
| `adt_api_keys` | `uuid` | `user_id`, `key_prefix` (`adt_live_8F2k`), `key_sha256`（**严禁明文存库**，创建时仅展示一次）, `env` (`live/test`), `plan`, `rpm_limit`, `monthly_quota`, `quota_used`, `status` |
| `adt_audit_exports` | `produce_id` | `ADT-YYYYMMDD-XXXXXX`（对应国标 `ProduceID`）, `user_id`, `api_key_id`, `target_ids`, `format`, `license_resolved_json`, `client_ip`, `created_at` |
| `adt_complaints` | `cmp_01J...` | `reporter_contact`, `target_asset_id`, `evidence_urls` (JSONB), `reason`, `status` (`open/under_review/upheld_takedown/dismissed`), `sla_deadline_at` (`created_at + 48h`), `resolved_by` |

---

## 3. 关键扩展逻辑与安全机制

### 3.1 入库与组合预检 Hook（`adt-schema-preflight`）
- 监听 `adt_assets.items.create/update`：
  1. 调用 `@adt/schema` 校验 `envelope_json`；
  2. 检查引用的 `license_registry_id` 是否已人工复核通过；
  3. 未成年资产若 `minor_safe !== true` 或 `content_rating !== "general"`，直接抛出 `ForbiddenError` 阻断事务；
  4. 只有当 `adt_qc_tasks` 审批为 `pass` 且 `auto_checks.aigc_metadata_ok === true` 时，才允许将 `adt_assets.qc_status` 置为 `"pass"` 对外可见。

### 3.2 API Key 原子计量与限流中间件（Valkey Lua）
- 免费接口（`GET /v1/assets`、`POST /v1/stages/compile`、`POST /v1/recipes/preflight`）：仅执行滑动窗口限流（免费版 `60 req/min`，Pro/企业 `600 req/min`），不扣配额。
- 计量接口（`GET /v1/assets/{id}/files/{role}`、`POST /v1/exports`、`POST /v1/decompose`）：通过单段 Valkey Lua 脚本原子检查 `quota_remaining >= cost` 并预扣减，下游生成预签名链接或投递 Worker 失败时自动执行补偿回滚；异步批量落库至 `adt_usage_logs`。

### 3.3 防盗链签名下载与 Ed25519 授权证书
- 私有桶 `adt-private-raw` 关闭一切公共读权限。当用户通过权限校验（`tier === "free"`，或当前用户有效 Pro 订阅期内且本月高清导出次数未超上限，或已购包含该资产的 `adt_orders`），端点生成有效期 `15 分钟`（单文件）或 `24 小时 / 限 5 次`（套装包，经网关计数代理后 302 跳转短效 OSS 签名 URL）的下载链接，并写入 `adt_audit_exports`。
- 订单支付回调验签成功后，使用服务端 KMS/环境变量保护的 Ed25519 私钥对 `{certificate_id, order_id, buyer_uid, tier, sku, assets_merkle_root, issued_at}` 规范化 JSON 签名，公钥内置在公开验真接口 `/v1/certificates/{id}` 与开源 `@adt/core` 中供合作方离线验真。

### 3.4 Directus Flows 异步任务派发
- 当后台触发批量渲染、或 Pro 用户调用 `POST /v1/decompose`、或用户请求生成复杂导出包（`POST /v1/exports`）时，端点在任务表写入 `queued` 记录并向 `Valkey` 指定队列推入带 HMAC 签名的任务消息；Python Worker 完成后回调内部受保护端点 `/internal/worker-callback` 更新状态并触发前端通知。
