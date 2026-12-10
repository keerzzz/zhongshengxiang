# 安全与合规政策（Security Policy）

> 目的：定义众生相项目的受支持版本、安全漏洞披露 SLA、核心架构安全边界（MCP 路径脱敏、D4 规格隔离、Web 本地 BYOK 策略）以及内容/肖像合规举报机制。 ｜ 最后更新日期：2026-12-04

## 1. 受支持版本（Supported Versions）

当前安全补丁与模型合规规则维护范围如下：

| 版本分支 | 支持状态 | 说明 |
|---|---|---|
| `0.1.x` | ✅ Supported | 当前活跃维护主线（`@zsx/spec`、`@zsx/lexicon`、`@zsx/compiler`、`@zsx/camera`、`apps/web`、`@zsx/mcp`） |
| `< 0.1.0` | ❌ Unsupported | 早期原型与预发布历史快照，不再接收安全回移补丁 |

## 2. 架构安全边界（Security Boundaries）

1. **MCP Server 宿主机路径与溯源零泄漏（`@zsx/mcp`）**：
   - `@zsx/mcp` 对所有工具报错、参数校验异常及运行日志执行强制路径脱敏（覆盖 `file:///` URI、Windows 正/反斜杠盘符路径、UNC 共享路径、Unix 系统一级/多级绝对路径、含空格用户目录以及运行时注册的 `ZSX_DATA_DIR` / `dataDir`，统一替换为 `<redacted-path>`）。
   - `search_elements` 与 `get_recipe` 响应在出站前强制剥离内部 `sources`、`examples`、`overrides` 等可能包含本地归档文档名的溯源字段。
   - 显式指定 `ZSX_DATA_DIR` 但文件缺失或损坏时立即失败报错，严禁静默降级掩盖配置异常。
2. **D4 规格层与提示词正文物理隔离（`@zsx/spec` & `@zsx/compiler`）**：
   - 所有 `layer === "spec"`（D4）字段强制 `prompt_injection_allowed = false`，仅映射为结构化 API `params`、路由条件或合规风控，严禁拼接进 `prompt` 正文。
   - 用户补充文本（`freeText`）若混入 `--ar`、`1080p`、`24fps`、`SPC.*` 等规格标记，由 `validateGuardrails` 确定性规则 `D4_SPEC_IN_FREETEXT_FORBIDDEN` 直接阻断（`blocked`）。
   - `rights_and_compliance` 针对 `nsfw`、未授权真人肖像或非商用资产用于商用场景执行 `COMPLIANCE_BLOCKED` 硬拦截。
3. **Web 本地存储与 BYOK（自带密钥）安全策略（`apps/web` & `apps/desktop`）**：
   - `apps/web` 采用纯本地浏览器持久化（IndexedDB / LocalStorage）保存分镜草稿，零遥测、零云端上传用户参考图或剧本；v0.1 Web 工作台仅输出编译后的提示词与 JSON 参数供用户复制，**不在浏览器明文持久化第三方模型付费 API Key**。
   - 规划于 v0.2+ 落地的 `apps/desktop`（Tauri 2）强制通过操作系统原生钥匙串（macOS Keychain / Windows Credential Locker / Linux Secret Service）托管用户 BYOK 密钥，严禁将密钥写入工程 JSON、环境变量快照或日志，且在 `compiled.blocked.length > 0` 时禁止发起任何付费 API 请求。

## 3. 漏洞与合规问题报告方式（Reporting a Vulnerability）

**请勿**在公开 GitHub Issue、Pull Request 或讨论区直接披露可被利用的安全漏洞（如路径穿越、XSS、命令注入、密钥泄漏）或涉及真人隐私的样本。

- **安全漏洞披露**：请通过 GitHub 仓库的 **Security Advisories（Private vulnerability reporting）** 私密通道提交复现步骤、受影响包名与修复建议。
- **肖像权 / 版权 / 不当内容移除请求**：如发现标准词库、示例或参考资产存在未授权肖像或版权争议，请附上对应元素/配方 ID（或文件路径）及权属证明提交报告。

## 4. 披露响应 SLA（Response Targets）

| 阶段 | 响应目标（SLA） | 处理动作 |
|---|---|---|
| **确认受理（Acknowledgement）** | **≤ 3 个工作日**（72 小时内） | 确认收到报告并分配严重度评级（Critical / High / Medium / Low） |
| **初步评估与分类（Triage）** | **≤ 5 个工作日** | 完成根因复现、影响面确认与修复排期同步 |
| **高危漏洞 / 侵权下架修复（Critical / Takedown）** | **≤ 7 个自然日** | 发布补丁版本或移除违规词条/素材，同步发布 GitHub Security Advisory |
| **中低危漏洞修复（Medium / Low）** | **≤ 30 个自然日** | 随下一个常规补丁版本发布并在 `CHANGELOG.md`（脱敏后）致谢报告者 |
