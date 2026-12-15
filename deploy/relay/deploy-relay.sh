#!/usr/bin/env bash
set -euo pipefail

# GameStudio 自建外网中转服务器参数化部署脚本（支持 --dry-run 预演）
# 用法示例：
#   ./deploy/relay/deploy-relay.sh --mode docker --domain relay.your-domain.com --email you@your-domain.com --dry-run
#   ./deploy/relay/deploy-relay.sh --mode systemd --domain relay.your-domain.com --install-dir /opt/gamestudio-relay --dry-run

MODE="docker"
DOMAIN=""
UPDATES_DOMAIN=""
UPDATES_DIR="./updates-mirror"
EMAIL=""
PORT="3910"
INSTALL_DIR="/opt/gamestudio-relay"
SECRET=""
TLS_CERT=""
TLS_KEY=""
DRY_RUN="false"

usage() {
  cat <<'EOF'
Usage: deploy-relay.sh [options]
  --mode <docker|systemd>   部署方式（默认 docker）
  --domain <fqdn>           自有中转服务器域名（必填，强制 HTTPS/WSS）
  --updates-domain <fqdn>   可选：自有 HTTPS 更新镜像域名（如 updates.your-domain.com）
  --updates-dir <path>      可选：更新镜像静态文件宿主机目录（默认 ./updates-mirror）
  --email <email>           Let's Encrypt 证书通知邮箱（Docker+Caddy 模式可选）
  --port <port>             Relay 内部监听端口（默认 3910）
  --secret <secret>         RELAY_SHARED_SECRET（留空则自动通过 openssl 生成 64 位 hex）
  --install-dir <path>      systemd 模式安装路径（默认 /opt/gamestudio-relay）
  --tls-cert <path>         可选：直连 TLS 证书路径（不使用反向代理时传入）
  --tls-key <path>          可选：直连 TLS 私钥路径（不使用反向代理时传入）
  --dry-run                 仅打印将要生成的配置与命令，不改动宿主机
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode) MODE="${2:-}"; shift 2 ;;
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --updates-domain) UPDATES_DOMAIN="${2:-}"; shift 2 ;;
    --updates-dir) UPDATES_DIR="${2:-}"; shift 2 ;;
    --email) EMAIL="${2:-}"; shift 2 ;;
    --port) PORT="${2:-}"; shift 2 ;;
    --secret) SECRET="${2:-}"; shift 2 ;;
    --install-dir) INSTALL_DIR="${2:-}"; shift 2 ;;
    --tls-cert) TLS_CERT="${2:-}"; shift 2 ;;
    --tls-key) TLS_KEY="${2:-}"; shift 2 ;;
    --dry-run) DRY_RUN="true"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage; exit 1 ;;
  esac
done

if [[ -z "$DOMAIN" ]]; then
  echo "ERROR: --domain is required (no hardcoded server domains allowed)." >&2
  usage
  exit 1
fi

if [[ -z "$SECRET" ]]; then
  if command -v openssl >/dev/null 2>&1; then
    SECRET="$(openssl rand -hex 32)"
  else
    SECRET="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
  fi
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "$MODE" == "docker" ]]; then
  ENV_FILE="${SCRIPT_DIR}/.env.relay"
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[dry-run] Would write ${ENV_FILE} with RELAY_DOMAIN=${DOMAIN}, RELAY_PORT=${PORT}, UPDATES_DOMAIN=${UPDATES_DOMAIN:-<disabled>}, RELAY_SHARED_SECRET=<generated:${#SECRET}chars>"
    echo "[dry-run] Would run: docker compose -f ${SCRIPT_DIR}/docker-compose.relay.yml --env-file ${ENV_FILE} up -d --build"
    echo "[dry-run] Verify after deploy: curl -fsS https://${DOMAIN}/healthz"
    if [[ -n "$UPDATES_DOMAIN" ]]; then
      echo "[dry-run] Updates mirror enabled: https://${UPDATES_DOMAIN}/stable/mobile-manifest.json (root=${UPDATES_DIR})"
    fi
    exit 0
  fi

  mkdir -p "${UPDATES_DIR}"
  umask 077
  cat >"$ENV_FILE" <<EOF
RELAY_DOMAIN=${DOMAIN}
UPDATES_DOMAIN=${UPDATES_DOMAIN}
UPDATES_HOST_DIR=${UPDATES_DIR}
RELAY_TLS_EMAIL=${EMAIL}
RELAY_SHARED_SECRET=${SECRET}
RELAY_PORT=${PORT}
RELAY_ALLOWED_ORIGINS=
RELAY_RATE_LIMIT_MAX_REQUESTS=300
RELAY_AUTH_FAIL_MAX_ATTEMPTS=20
RELAY_PAIRING_RATE_LIMIT=10
EOF

  docker compose -f "${SCRIPT_DIR}/docker-compose.relay.yml" --env-file "$ENV_FILE" up -d --build
  echo "Relay deployed via Docker Compose."
  echo "Desktop Settings -> 多端与远程:"
  echo "  Relay URL:    https://${DOMAIN}"
  echo "  Shared Secret: ${SECRET}"
  echo "Health check:   curl -fsS https://${DOMAIN}/healthz"
  exit 0
fi

if [[ "$MODE" == "systemd" ]]; then
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[dry-run] Would write /etc/gamestudio-relay/relay.env for RELAY_PUBLIC_URL=https://${DOMAIN} on 127.0.0.1:${PORT}"
    echo "[dry-run] Would install /etc/systemd/system/gamestudio-relay.service (WorkingDirectory=${INSTALL_DIR})"
    echo "[dry-run] Would enable & restart gamestudio-relay.service"
    exit 0
  fi

  sudo mkdir -p /etc/gamestudio-relay
  sudo tee /etc/gamestudio-relay/relay.env >/dev/null <<EOF
RELAY_HOST=127.0.0.1
RELAY_PORT=${PORT}
RELAY_PUBLIC_URL=https://${DOMAIN}
RELAY_SHARED_SECRET=${SECRET}
RELAY_REQUIRE_TLS=true
RELAY_TLS_CERT=${TLS_CERT}
RELAY_TLS_KEY=${TLS_KEY}
RELAY_RATE_LIMIT_MAX_REQUESTS=300
RELAY_AUTH_FAIL_MAX_ATTEMPTS=20
RELAY_PAIRING_RATE_LIMIT=10
EOF
  sudo chmod 600 /etc/gamestudio-relay/relay.env

  sed "s|__INSTALL_DIR__|${INSTALL_DIR}|g" "${SCRIPT_DIR}/gamestudio-relay.service.template" \
    | sudo tee /etc/systemd/system/gamestudio-relay.service >/dev/null

  sudo systemctl daemon-reload
  sudo systemctl enable --now gamestudio-relay.service
  echo "Relay deployed via systemd. Configure Nginx/Caddy to terminate TLS for https://${DOMAIN} -> http://127.0.0.1:${PORT}."
  echo "Desktop Shared Secret: ${SECRET}"
  exit 0
fi

echo "ERROR: Unsupported --mode '${MODE}' (expected docker or systemd)." >&2
exit 1
