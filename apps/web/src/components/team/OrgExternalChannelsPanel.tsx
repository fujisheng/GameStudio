import { useCallback, useEffect, useState } from "react";
import type {
  ExternalChannelBinding,
  ExternalChannelDirection,
  ExternalChannelKind,
  OrgBridgeTokenSummary,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";
import "../../styles/v3/preview-team-v2.css";

interface OrgExternalChannelsPanelProps {
  projectId?: string;
}

const CHANNEL_KIND_OPTIONS: ReadonlyArray<{ value: ExternalChannelKind; label: string }> = [
  { value: "generic_webhook", label: "通用 Webhook (HMAC)" },
  { value: "slack", label: "Slack Webhook" },
  { value: "feishu", label: "飞书机器人 Webhook" },
  { value: "telegram", label: "Telegram Bot API" },
  { value: "orca_bridge", label: "Orca Bridge" },
  { value: "custom", label: "自定义适配器" },
];

const DIRECTION_OPTIONS: ReadonlyArray<{ value: ExternalChannelDirection; label: string }> = [
  { value: "both", label: "双向 (入站+出站)" },
  { value: "outbound", label: "仅出站通知" },
  { value: "inbound", label: "仅入站接收" },
];

export function OrgExternalChannelsPanel({ projectId }: OrgExternalChannelsPanelProps) {
  const [bindings, setBindings] = useState<ExternalChannelBinding[]>([]);
  const [tokens, setTokens] = useState<OrgBridgeTokenSummary[]>([]);
  const [name, setName] = useState("");
  const [channelKind, setChannelKind] = useState<ExternalChannelKind>("generic_webhook");
  const [direction, setDirection] = useState<ExternalChannelDirection>("both");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [chatId, setChatId] = useState("");
  const [tokenName, setTokenName] = useState("");
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [cRes, tRes] = await Promise.all([
        api.listExternalChannels(projectId),
        api.listOrgBridgeTokens(projectId),
      ]);
      setBindings(Array.isArray(cRes?.bindings) ? cRes.bindings : []);
      setTokens(Array.isArray(tRes?.tokens) ? tRes.tokens : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载外部渠道与桥接配置失败");
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateChannel = async () => {
    if (!name.trim()) return;
    setError(null);
    setNotice(null);
    try {
      const res = await api.createExternalChannel({
        projectId: projectId ?? null,
        name: name.trim(),
        channelKind,
        direction,
        endpointUrl: endpointUrl.trim() || null,
        secret: secret.trim() || undefined,
        routingConfig: channelKind === "telegram" && chatId.trim() ? { chatId: chatId.trim() } : {},
        enabled: true,
      });
      setName("");
      setEndpointUrl("");
      setSecret("");
      setChatId("");
      setNotice(
        res.binding.status === "unconfigured"
          ? "渠道已保存，但缺少必要地址/凭证，当前为未配置禁用状态。"
          : `已添加渠道「${res.binding.name}」`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建渠道绑定失败");
    }
  };

  const handleTest = async (b: ExternalChannelBinding) => {
    setError(null);
    try {
      const res = await api.testExternalChannel(b.id);
      setNotice(
        res.delivery.status === "delivered"
          ? `测试推送成功 (${b.name})`
          : `测试未送达: ${res.delivery.errorMessage ?? res.delivery.status}`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "渠道测试失败");
    }
  };

  const handleToggle = async (b: ExternalChannelBinding) => {
    try {
      await api.updateExternalChannel(b.id, { enabled: !b.enabled });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换状态失败");
    }
  };

  const handleDelete = async (b: ExternalChannelBinding) => {
    try {
      await api.deleteExternalChannel(b.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    }
  };

  const handleCreateToken = async () => {
    if (!tokenName.trim()) return;
    setError(null);
    try {
      const res = await api.createOrgBridgeToken({
        name: tokenName.trim(),
        projectId: projectId ?? null,
        scopes: ["org:read", "org:message", "org:items", "org:bridge"],
      });
      setTokenName("");
      setCreatedToken(res.token);
      setNotice("桥接令牌已生成，明文仅展示这一次，请妥善保存。");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成令牌失败");
    }
  };

  const handleRevokeToken = async (tokenId: string) => {
    try {
      await api.revokeOrgBridgeToken(tokenId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "吊销令牌失败");
    }
  };

  return (
    <div className="space-y-4" data-testid="org-external-channels-panel">
      {/* External Channel Form */}
      <div className="gs-v2-surface-card gs-ring-hairline gs-squircle p-4 space-y-3">
        <div>
          <h3 className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text))]">外部渠道绑定（Webhook / IM / Orca）</h3>
          <p className="mt-0.5 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            密钥经 AES-256-GCM 加密存储且仅回显脱敏尾号；入站消息强制围栏标记为不可信外部数据。
          </p>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <input
            type="text"
            data-testid="channel-name-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="渠道名称"
            className="gs-v2-input"
          />
          <StudioSelect
            ariaLabel="渠道类型"
            testId="channel-kind-select"
            size="sm"
            value={channelKind}
            onChange={(v) => setChannelKind(v as ExternalChannelKind)}
            options={CHANNEL_KIND_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          />
          <StudioSelect
            ariaLabel="收发方向"
            size="sm"
            value={direction}
            onChange={(v) => setDirection(v as ExternalChannelDirection)}
            options={DIRECTION_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="url"
            data-testid="channel-url-input"
            value={endpointUrl}
            onChange={(e) => setEndpointUrl(e.target.value)}
            placeholder="https://... 接收地址（可选，留空保持未配置）"
            className="gs-v2-input min-w-[200px] flex-1"
          />
          <input
            type="password"
            data-testid="channel-secret-input"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder="HMAC 签名密钥（仅写入）"
            className="gs-v2-input w-48"
          />
          {channelKind === "telegram" && (
            <input
              type="text"
              value={chatId}
              onChange={(e) => setChatId(e.target.value)}
              placeholder="Telegram chat_id"
              className="gs-v2-input w-36"
            />
          )}
          <button
            type="button"
            data-testid="channel-create-btn"
            disabled={!name.trim()}
            onClick={() => void handleCreateChannel()}
            className="gs-v2-btn-pri h-[30px] px-3"
          >
            <StudioIcon name="plus" size="xs" />
            <span>添加绑定</span>
          </button>
        </div>

        {error && (
          <div className="gs-ring-hairline rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[12px] text-[var(--destructive,var(--gs-danger))]">
            {error}
          </div>
        )}
        {notice && (
          <div className="gs-v2-inset-row gs-ring-hairline px-3 py-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
            {notice}
          </div>
        )}

        {bindings.length === 0 ? (
          <div className="gs-v2-dashed-card py-5 text-center text-[12px]">
            暂无外部渠道绑定
          </div>
        ) : (
          <div className="space-y-2">
            {bindings.map((b) => (
              <div
                key={b.id}
                data-testid={`channel-row-${b.id}`}
                className="gs-v2-inset-row gs-ring-hairline flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px]"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-[var(--foreground,var(--gs-text))]">{b.name}</span>
                    <span className="gs-v2-chip font-mono">
                      {b.channelKind}
                    </span>
                    <span
                      className={`gs-v2-chip ${
                        b.status === "ready"
                          ? "gs-v2-chip-ok"
                          : b.status === "error"
                            ? "gs-v2-chip-bad"
                            : ""
                      }`}
                    >
                      {b.status}
                    </span>
                    {b.hasSecret && (
                      <span className="font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        secret {b.secretHint ?? "••••"}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    入站路径：/api/org/webhooks/inbound/{b.id}
                    {b.lastError ? ` · 错误：${b.lastError}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    data-testid={`channel-test-${b.id}`}
                    onClick={() => void handleTest(b)}
                    className="gs-v2-btn-ghost h-7 px-2 text-[11px]"
                  >
                    测试
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggle(b)}
                    className="gs-v2-btn-ghost h-7 px-2 text-[11px]"
                  >
                    {b.enabled ? "禁用" : "启用"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(b)}
                    className="gs-v2-btn-danger h-7 px-2 text-[11px]"
                  >
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bridge Tokens & CLI Help */}
      <div className="gs-v2-surface-card gs-ring-hairline gs-squircle p-4 space-y-3">
        <div>
          <h3 className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text))]">gs org CLI 与 Orca 双向桥接令牌</h3>
          <p className="mt-0.5 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            供外部 Agent / Orca Bot 使用的受限作用域令牌（gsb_*）；仅存储哈希，不提升原有权限。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            data-testid="bridge-token-name-input"
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="令牌用途名称，例如 Orca Bot"
            className="gs-v2-input min-w-[180px] flex-1"
          />
          <button
            type="button"
            data-testid="bridge-token-create-btn"
            disabled={!tokenName.trim()}
            onClick={() => void handleCreateToken()}
            className="gs-v2-btn-ghost h-[30px] px-3"
          >
            生成桥接令牌
          </button>
        </div>

        {createdToken && (
          <div
            data-testid="bridge-token-created-banner"
            className="gs-ring-hairline rounded-lg bg-[var(--warning-soft,var(--gs-warning-soft))] px-3 py-2 text-[12px] text-[var(--foreground,var(--gs-text))] space-y-1"
          >
            <div className="font-medium">请立即复制（仅此一次显示）：</div>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate font-mono text-[11px]">{createdToken}</code>
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(createdToken).catch(() => undefined)}
                className="gs-v2-btn-ghost h-6 px-2 text-[11px]"
              >
                复制
              </button>
            </div>
          </div>
        )}

        {tokens.length > 0 && (
          <div className="space-y-1.5">
            {tokens.map((t) => (
              <div
                key={t.id}
                className="gs-v2-inset-row gs-ring-hairline flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-[12px]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-[var(--foreground,var(--gs-text))]">{t.name}</span>
                  <span className="font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {t.tokenPrefix}
                  </span>
                  <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {t.enabled ? "有效" : "已吊销"} · {t.scopes.join(", ")}
                  </span>
                </div>
                {t.enabled && (
                  <button
                    type="button"
                    data-testid={`bridge-token-revoke-${t.id}`}
                    onClick={() => void handleRevokeToken(t.id)}
                    className="gs-v2-btn-danger h-6 px-2 text-[11px]"
                  >
                    吊销
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="gs-v2-code-panel gs-ring-hairline p-2.5 font-mono text-[11px] leading-4 space-y-1">
          <div># 配置 gs org CLI（也支持 STUDIO_BRIDGE_TOKEN 环境变量）</div>
          <div>npm run gs-org -- config set --token gsb_... {projectId ? `--project ${projectId}` : ""}</div>
          <div>npm run gs-org -- send --to @director --type question --subject &quot;Sync&quot; --body &quot;Status?&quot;</div>
          <div>node scripts/gs-orca-bridge.mjs poll {projectId ? `--project ${projectId}` : "--project <id>"}</div>
        </div>
      </div>
    </div>
  );
}
