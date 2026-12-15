---
status: canonical
version: 1.0
---

# GameStudio 自建外网中转服务器（Self-Hosted Relay）架构与部署 Runbook

> **执行边界声明**：本工单已完成 Relay 服务端、桌面出站隧道、手机端配对接入与本地三角色全链路验证，**未执行任何线上服务器部署**。待制作人拍板具体目标服务器与域名后，可按本 Runbook 一键落地部署。

## 1. 架构拓扑与安全边界

```text
家庭/工作室电脑 (GameStudio Server, 127.0.0.1:3900)
        │  主动出站 WSS 持久隧道 (wss://<RELAY_DOMAIN>/relay/tunnel)
        │  鉴权：RELAY_SHARED_SECRET (timingSafeEqual) + nodeId 注册
        ▼
制作人自有服务器 (@gamestudio/relay + Caddy/Nginx TLS 终结)
        │  公网 HTTPS/WSS 入口 (https://<RELAY_DOMAIN>/r/<nodeId>/*)
        │  边缘鉴权：X-Relay-Token / ?relayToken= + IP 限流 + 鉴权失败锁定
        ▼
外网手机 APP / 移动端浏览器
        │  二次鉴权：复用 GameStudio 账号口令 -> Bearer / ?sessionToken=
        └─ 透明支持 REST API、/ws/client 实时推送、/knowledge/raw 图片直链
```

### 零第三方穿透与安全设计要点
- **零第三方依赖**：全程不依赖 frp / ngrok / Tailscale / Cloudflare Tunnel，仅依赖制作人自有服务器运行 `@gamestudio/relay`（轻量 Node.js 22 服务，无 SQLite/Sharp 等重型依赖）。
- **外网强制 TLS/WSS**：`@gamestudio/protocol` 的 `validateRelayUrl` 在前后端双重校验——所有公网域名与公网 IP 强制 `https://` / `wss://`（禁止明文 `http://`）；服务端 `RELAY_REQUIRE_TLS=true` 对非 TLS/非 `X-Forwarded-Proto: https` 流量返回 `426 Upgrade Required`。
- **双层鉴权**：
  1. **中转边缘层**：每个桌面节点自动生成 32 字节随机 `clientAccessToken`（支持一键轮换），手机端请求须携带 `X-Relay-Token`（API）或 `?relayToken=`（`<img>`/`<iframe src>`/`/ws/client`），中转剥离 `relayToken` 后转发；未授权扫描流量在中转边缘即被 `401` 拦截并触发失败锁定（`429`）。
  2. **桌面业务层**：保留完整 GameStudio 账号口令与会话鉴权；`/api/projects/:projectId/knowledge/raw` 完整透传 `X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox; default-src 'none'` 与 `?sessionToken=` 校验。
- **凭据零硬编码**：仓库中不包含任何真实服务器地址、域名或密钥；桌面端配置仅通过 5 分类设置中心「多端与远程」注入并落盘 SQLite `relay_config` 表。

## 2. 仓库内交付的部署模板与脚本

| 文件路径 | 用途 |
| :--- | :--- |
| `apps/relay/` | 自建中转服务端源码（`@gamestudio/relay`） |
| `deploy/relay/Dockerfile` | 仅打包 `@gamestudio/protocol` + `@gamestudio/relay` 的轻量 Node 22 Alpine 镜像 |
| `deploy/relay/docker-compose.relay.yml` | Relay + Caddy 自动签发 Let's Encrypt HTTPS/WSS 证书编排模板 |
| `deploy/relay/Caddyfile.template` | 参数化反向代理模板（支持 WebSocket 长连接与 `flush_interval -1` 流式转发） |
| `deploy/relay/.env.relay.example` | 环境变量模板（`.env.relay` 已加入 `.gitignore` 防止误提交） |
| `deploy/relay/gamestudio-relay.service.template` | 裸机 Linux `systemd` 服务单元模板 |
| `deploy/relay/deploy-relay.sh` | 参数化部署脚本（支持 `--mode docker\|systemd` 与 `--dry-run` 预演） |

## 3. 前置准备（目标服务器拍板后）

1. 一台具备公网 IP 的 Linux 服务器（建议 1C1G 以上，安装 Docker Engine + Compose 插件，或 Node.js >= 22 + Caddy/Nginx）。
2. 一个已解析 A/AAAA 记录指向该服务器公网 IP 的二级域名（例如 `relay.<your-domain>`）。
3. 防火墙放行入站 TCP `80`（Let's Encrypt ACME 校验）与 `443`（HTTPS/WSS）；无需对外暴露内部 `3910` 端口。

## 4. 部署方式 A：Docker Compose + Caddy 自动 HTTPS（推荐）

在目标服务器上拉取仓库后执行：

```bash
# 1. 预演检查（不改动宿主机）
./deploy/relay/deploy-relay.sh \
  --mode docker \
  --domain <RELAY_DOMAIN> \
  --email <YOUR_EMAIL> \
  --dry-run

# 2. 正式部署（自动生成 64 位随机 RELAY_SHARED_SECRET 并拉起 Relay + Caddy）
./deploy/relay/deploy-relay.sh \
  --mode docker \
  --domain <RELAY_DOMAIN> \
  --email <YOUR_EMAIL>
```

> 若需自定义已有密钥，可追加 `--secret <YOUR_64_HEX_SECRET>`；请妥善记录脚本回显的 `RELAY_SHARED_SECRET`，后续填入桌面端设置中心。

## 5. 部署方式 B：裸机 Linux systemd + Nginx/Caddy

```bash
# 在目标服务器 /opt/gamestudio-relay 安装依赖并构建协议与中转服务
cd /opt/gamestudio-relay
npm ci --workspace=@gamestudio/protocol --workspace=@gamestudio/relay --include-workspace-root=false
npx tsc -b packages/protocol apps/relay

# 预演检查
./deploy/relay/deploy-relay.sh \
  --mode systemd \
  --domain <RELAY_DOMAIN> \
  --install-dir /opt/gamestudio-relay \
  --dry-run

# 正式安装 systemd 服务（仅监听 127.0.0.1:3910）
./deploy/relay/deploy-relay.sh \
  --mode systemd \
  --domain <RELAY_DOMAIN> \
  --install-dir /opt/gamestudio-relay
```

若使用 Nginx 终结 TLS，反向代理关键指令：
```nginx
location / {
    proxy_pass http://127.0.0.1:3910;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 3600s;
    proxy_buffering off;
}
```

## 6. 线上验收与桌面 / 手机配对步骤

1. **中转健康检查**：
   ```bash
   curl -fsS https://<RELAY_DOMAIN>/healthz
   # 预期返回：{"status":"ok","version":"0.1.0","uptimeSec":...,"connectedNodes":0}
   ```
2. **桌面端配置（设置中心 → 多端与远程）**：
   - 勾选「启用外网中转出站隧道」
   - 填入中转服务器地址：`https://<RELAY_DOMAIN>`
   - 填入节点 ID（如 `mac-mini-home`）与显示名称
   - 填入 `RELAY_SHARED_SECRET`
   - 点击「保存并应用隧道配置」，等待右上角状态徽章变为 `已连接`（同时 `healthz` 中 `connectedNodes` 变为 `1`）
3. **手机端配对接入**：
   - 在桌面端点击「生成手机一次性配对码」（5 分钟有效、单次使用）或复制 `gsrelay://pair?...` 配对串
   - 打开手机 APP 登录页 → 展开「设置局域网直连或外网中转」→ 切换至「外网中转」
   - 填入 `https://<RELAY_DOMAIN>` 与一次性配对码点击「配对」（或直接粘贴配对串）
   - 输入 GameStudio 账号口令登录即可在外网流畅收发消息、接收实时推送与浏览 Wiki/图片
4. **安全轮换**：如手机遗失，可在桌面端「多端与远程」一键点击「轮换密钥」，旧中转访问密钥立即失效。
