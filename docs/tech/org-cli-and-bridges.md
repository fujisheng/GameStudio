---
status: canonical
version: 1.0
---

# GameStudio `gs org` CLI、外部渠道 Webhook 与 Orca 双向桥接

本文档说明多成员组织 Phase 3（Migration `043`）新增的 CLI、可选 `gsorg` MCP 工具面、外部渠道适配器与 Orca 双向桥接契约。

## 1. `gs org` CLI（CLI-First，JSON 输出）

位于 `@gamestudio/studio-mcp`（bin：`gs` / `studio-cli`，仓库快捷脚本 `npm run gs-org -- ...`）。

### 配置与鉴权

支持环境变量或本地配置文件 `~/.gamestudio/cli.json`（权限 `0600`）：

- `STUDIO_SERVER_URL`（默认 `http://127.0.0.1:3900`）
- `STUDIO_BRIDGE_TOKEN`（推荐：在设置中心或 `gs org bridge tokens create` 签发的 `gsb_*` 作用域令牌）或 `STUDIO_TOKEN`
- `STUDIO_PROJECT_ID`（默认项目 ID，可被 `--project` 覆盖）

```bash
npm run gs-org -- config set --server http://127.0.0.1:3900 --token gsb_xxx --project <projectId>
npm run gs-org -- bridge whoami
```

### 常用子命令

- 成员与跨项目目录：`gs org members list | studio | attach --member <id> | detach --member <id>`
- 消息与协作：`gs org send --to @director --type question|handoff|status --subject "..." --body "..." [--body-file path] [--item id]`、`gs org reply`、`gs org inbox [--include-read] [--ack id]`
- Work Items：`gs org items list|add`、`gs org item show|set|comment|claim|done`
- 人设档案（仅人设，不含项目内容）：`gs org persona show|facts|update --member <id>`
- 模板：`gs org templates list|show|export`
- 自动化与等待：`gs org automations list|create|pause|resume|trigger|delete`
- 外部渠道绑定：`gs org channels list|create|test|delete`
- 桥接：`gs org bridge whoami|send|poll|ack|tokens list|tokens create|tokens revoke`

## 2. 可选 `gsorg` MCP 工具模式

默认 `studio-mcp` 保持既有 13 个 Legacy 任务工具不变；传入 `--org` 或设置 `STUDIO_MCP_ENABLE_ORG=1` 后，额外暴露 13 个 `org_*` 工具（`org_members`、`org_send`、`org_inbox`、`org_item_list`、`org_item_show`、`org_item_add`、`org_item_set`、`org_persona_show`、`org_templates_list`、`org_automations_list`、`org_channels_list`、`org_bridge_send`、`org_bridge_poll`）。

## 3. 外部渠道绑定与 Webhook 签名规范

支持适配器：`generic_webhook`、`slack`、`feishu`、`telegram`、`orca_bridge`、`custom`。

- **密钥存储**：数据库仅保存 AES-256-GCM 密文（密钥文件 `<dataDir>/.org-channel-key`，权限 `0600`）、SHA-256 哈希与脱敏提示（`••••1234`），所有 API 读请求绝不返回明文。
- **未配置保护**：缺少接收地址（或 Telegram 缺少 `chatId`）时自动保持 `status: "unconfigured"` 与 `enabled: false`，不发起任何伪造外部请求。
- **出站签名**：HTTP POST 携带 `X-GameStudio-Timestamp`、`X-GameStudio-Delivery`、`X-GameStudio-Event`、`X-GameStudio-Signature-256: sha256=<HMAC-SHA256(secret, timestamp + "." + rawBody)>`。Feishu 额外携带 `timestamp`/`sign`；Slack 使用 Block Kit；Telegram 使用 `sendMessage` 格式。
- **入站鉴权**：`POST /api/org/webhooks/inbound/:bindingId` 使用独立原始请求体解析插件校验 HMAC-SHA256 签名（恒定时间比较）、±5 分钟时间戳防重放、幂等键去重与项目归属校验。入站内容强制围栏标注 `untrustedExternal: true`，`@` 提及绝不授予任何权限。

## 4. Orca 双向桥接

- **HTTP 桥接端点**：`GET /api/org/bridge/whoami`、`POST /api/org/bridge/send`、`GET /api/org/bridge/poll`、`POST /api/org/bridge/ack`、`POST /api/org/bridge/orca-relay`。
- **令牌安全**：令牌为 `gsb_*`（数据库仅存 SHA-256 哈希与前缀，明文仅创建时返回一次）。桥接令牌不可签发/吊销令牌，严格受 `scopes` 与 `projectId` 边界约束，且绝不提升绑定用户的 RBAC 或项目 ACL。
- **脚本包装**：`node scripts/gs-orca-bridge.mjs <poll|send|relay-to-orca>`。若本机未安装 `orca` CLI，服务端与脚本均返回 `{ ok: false, code: "ORCA_CLI_UNAVAILABLE" }`，不影响其他桥接功能。

## 5. 特性开关与安全回滚

工作室开关 `org_cross_project_v1`（存储于 `studio_settings.org_settings_json.featureFlags`）控制跨项目成员附加、自动化执行、外部渠道收发与桥接端点。关闭后所有新建/执行/收发均安全停用，且不丢失任何历史数据，重新开启即可恢复。
