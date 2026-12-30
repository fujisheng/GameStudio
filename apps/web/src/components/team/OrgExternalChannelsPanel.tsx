import { useCallback, useEffect, useState } from "react";
import type {
  ExternalChannelBinding,
  ExternalChannelDirection,
  ExternalChannelKind,
  OrgBridgeTokenSummary,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { StudioIcon } from "../icons";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { IconActionButton } from "../ui/IconActionButton";
import { StatusDot } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";
import { InlineMenu } from "../v3/pages/PageHeader";
import "../../styles/v3/preview-team-v2.css";

interface OrgExternalChannelsPanelProps {
  projectId?: string;
  embeddedInSettings?: boolean;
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

const CHANNEL_KIND_SHORT_LABELS: Record<string, string> = {
  generic_webhook: "通用 Webhook",
  slack: "Slack Webhook",
  feishu: "飞书 Webhook",
  telegram: "Telegram Bot",
  orca_bridge: "Orca Bridge",
  custom: "自定义适配器",
};

const CHANNEL_STATUS_META: Record<string, { label: string; tone: "success" | "danger" | "neutral"; textCls: string }> = {
  ready: { label: "已就绪", tone: "success", textCls: "text-[var(--foreground,var(--gs-text-secondary))]" },
  error: { label: "异常", tone: "danger", textCls: "text-[var(--destructive,var(--gs-danger))]" },
  unconfigured: { label: "未配置", tone: "neutral", textCls: "text-[var(--muted-foreground,var(--gs-text-muted))]" },
  disabled: { label: "已禁用", tone: "neutral", textCls: "text-[var(--muted-foreground,var(--gs-text-muted))]" },
};

export function OrgExternalChannelsPanel({
  projectId,
  embeddedInSettings = false,
}: OrgExternalChannelsPanelProps) {
  const [bindings, setBindings] = useState<ExternalChannelBinding[]>([]);
  const [tokens, setTokens] = useState<OrgBridgeTokenSummary[]>([]);
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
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
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
    }).catch(() => undefined);
  };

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
      setChannelModalOpen(false);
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
      setTokenModalOpen(false);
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
    <div className="space-y-5" data-testid="org-external-channels-panel">
      {/* External Channel List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text))]">
              {embeddedInSettings ? "渠道绑定" : "外部渠道绑定（Webhook / IM / Orca）"}
            </h3>
            <p className="mt-0.5 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
              密钥加密存储，入站消息默认标记为不可信外部数据。
            </p>
          </div>
          <Button
            variant="primary"
            size="md"
            leadingIcon="plus"
            testId="channel-open-create-btn"
            onClick={() => setChannelModalOpen(true)}
          >
            添加绑定
          </Button>
        </div>

        <Dialog
          open={channelModalOpen}
          onClose={() => setChannelModalOpen(false)}
          title="添加外部渠道绑定"
          size="md"
        >
          <div className="space-y-3 text-xs">
            <div className="grid gap-2 sm:grid-cols-2">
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
            </div>
            <StudioSelect
              ariaLabel="收发方向"
              size="sm"
              value={direction}
              onChange={(v) => setDirection(v as ExternalChannelDirection)}
              options={DIRECTION_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            />
            <input
              type="url"
              data-testid="channel-url-input"
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://... 接收地址（可选）"
              className="gs-v2-input w-full"
            />
            <input
              type="password"
              data-testid="channel-secret-input"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder="HMAC 签名密钥（仅写入）"
              className="gs-v2-input w-full"
            />
            {channelKind === "telegram" && (
              <input
                type="text"
                value={chatId}
                onChange={(e) => setChatId(e.target.value)}
                placeholder="Telegram chat_id"
                className="gs-v2-input w-full"
              />
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" size="lg" onClick={() => setChannelModalOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                size="lg"
                testId="channel-create-btn"
                disabled={!name.trim()}
                onClick={() => void handleCreateChannel()}
              >
                保存绑定
              </Button>
            </div>
          </div>
        </Dialog>

        {error && (
          <div className="rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[12px] text-[var(--destructive,var(--gs-danger))]">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
            {notice}
          </div>
        )}

        {bindings.length === 0 ? (
          <div className="py-5 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            暂无外部渠道绑定
          </div>
        ) : (
          <div className="divide-y divide-[var(--border,var(--gs-border))] border-y border-[var(--border,var(--gs-border))]">
            {bindings.map((b) => {
              const stMeta = CHANNEL_STATUS_META[b.status] ?? {
                label: b.status,
                tone: "neutral" as const,
                textCls: "text-[var(--muted-foreground,var(--gs-text-muted))]",
              };
              const inboundPath = `/api/org/webhooks/inbound/${b.id}`;
              return (
                <div
                  key={b.id}
                  data-testid={`channel-row-${b.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-[12px]"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-[var(--foreground,var(--gs-text-strong))]">{b.name}</span>
                      <span aria-hidden="true" className="opacity-45 text-[11px]">·</span>
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${stMeta.textCls}`}
                      >
                        <StatusDot tone={stMeta.tone} size={6} />
                        <span>{stMeta.label}</span>
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      <span>{CHANNEL_KIND_SHORT_LABELS[b.channelKind] ?? b.channelKind}</span>
                      {b.hasSecret && (
                        <>
                          <span aria-hidden="true" className="opacity-45">·</span>
                          <span className="font-mono">密钥 {b.secretHint ?? "••••"}</span>
                        </>
                      )}
                      <span aria-hidden="true" className="opacity-45">·</span>
                      <span className="truncate font-mono">{inboundPath}</span>
                      <button
                        type="button"
                        aria-label={`复制 ${b.name} 入站路径`}
                        onClick={() => handleCopy(`in:${b.id}`, inboundPath)}
                        className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                      >
                        <StudioIcon name={copiedKey === `in:${b.id}` ? "check" : "copy"} size="xs" />
                      </button>
                      {b.lastError ? (
                        <span className="text-[var(--destructive,var(--gs-danger))]">· 错误：{b.lastError}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <IconActionButton
                      icon="play"
                      label="测试渠道推送"
                      tooltip="测试推送"
                      testId={`channel-test-${b.id}`}
                      onClick={() => void handleTest(b)}
                    />
                    <InlineMenu
                      align="end"
                      trigger={(tp) => (
                        <IconActionButton {...tp} icon="more-horizontal" label="更多渠道操作" />
                      )}
                      items={[
                        {
                          id: "toggle",
                          label: b.enabled ? "禁用" : "启用",
                          onSelect: () => void handleToggle(b),
                        },
                        {
                          id: "delete",
                          label: "删除绑定",
                          tone: "danger" as const,
                          icon: "trash",
                          dividerBefore: true,
                          onSelect: () => void handleDelete(b),
                        },
                      ]}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bridge Tokens & CLI Help */}
      <div className="space-y-3 border-t border-[var(--border,var(--gs-border))] pt-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text))]">桥接令牌</h3>
            <p className="mt-0.5 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
              供外部 Agent / Orca Bot 使用的受限作用域令牌（gsb_*），仅存储哈希。
            </p>
          </div>
          <Button
            variant="ghost"
            size="md"
            leadingIcon="key"
            testId="bridge-token-open-create-btn"
            onClick={() => setTokenModalOpen(true)}
          >
            生成令牌
          </Button>
        </div>

        <Dialog
          open={tokenModalOpen}
          onClose={() => setTokenModalOpen(false)}
          title="生成桥接令牌"
          size="sm"
        >
          <div className="space-y-3 text-xs">
            <input
              type="text"
              data-testid="bridge-token-name-input"
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder="令牌用途名称，例如 Orca Bot"
              className="gs-v2-input w-full"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="lg" onClick={() => setTokenModalOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                size="lg"
                testId="bridge-token-create-btn"
                disabled={!tokenName.trim()}
                onClick={() => void handleCreateToken()}
              >
                生成
              </Button>
            </div>
          </div>
        </Dialog>

        {createdToken && (
          <div
            data-testid="bridge-token-created-banner"
            className="space-y-1 rounded-lg bg-[var(--warning-soft,var(--gs-warning-soft))] px-3 py-2 text-[12px] text-[var(--foreground,var(--gs-text))]"
          >
            <div className="font-medium">请立即复制（仅此一次显示）：</div>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate font-mono text-[11px]">{createdToken}</code>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void navigator.clipboard?.writeText(createdToken).catch(() => undefined)}
              >
                复制
              </Button>
            </div>
          </div>
        )}

        {tokens.length > 0 && (
          <div className="divide-y divide-[var(--border,var(--gs-border))] border-y border-[var(--border,var(--gs-border))]">
            {tokens.map((t) => (
              <div
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-[12px]"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-[var(--foreground,var(--gs-text-strong))]">{t.name}</span>
                    <span aria-hidden="true" className="opacity-45 text-[11px]">·</span>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                      <StatusDot tone={t.enabled ? "success" : "neutral"} size={6} />
                      <span>{t.enabled ? "有效" : "已吊销"}</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    <span>{t.tokenPrefix}</span>
                    <span aria-hidden="true" className="opacity-45">·</span>
                    <span>{t.scopes.join(", ")}</span>
                  </div>
                </div>
                {t.enabled && (
                  <button
                    type="button"
                    data-testid={`bridge-token-revoke-${t.id}`}
                    onClick={() => void handleRevokeToken(t.id)}
                    className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--destructive,var(--gs-danger))] transition-colors hover:bg-[var(--destructive-soft,var(--gs-danger-soft))]"
                  >
                    <StudioIcon name="trash" size="xs" />
                    <span>吊销</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="relative rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] p-3 pr-10">
          <button
            type="button"
            aria-label="复制 CLI 配置命令"
            onClick={() =>
              handleCopy(
                "cli-snippet",
                [
                  `npm run gs-org -- config set --token gsb_... ${projectId ? `--project ${projectId}` : ""}`.trim(),
                  `npm run gs-org -- send --to @director --type question --subject "Sync" --body "Status?"`,
                  `node scripts/gs-orca-bridge.mjs poll ${projectId ? `--project ${projectId}` : "--project <id>"}`,
                ].join("\n"),
              )
            }
            className="absolute right-2 top-2 inline-flex h-[24px] w-[24px] items-center justify-center rounded-[6px] border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
          >
            <StudioIcon name={copiedKey === "cli-snippet" ? "check" : "copy"} size="xs" />
          </button>
          <div className="space-y-1 gs-scroll-chain-x font-mono text-[11px] leading-5 text-[var(--muted-foreground,var(--gs-text-secondary))]">
            <div className="text-[var(--muted-foreground,var(--gs-text-muted))]"># 配置 gs org CLI（也支持 STUDIO_BRIDGE_TOKEN 环境变量）</div>
            <div className="whitespace-nowrap">npm run gs-org -- config set --token gsb_... {projectId ? `--project ${projectId}` : ""}</div>
            <div className="whitespace-nowrap">npm run gs-org -- send --to @director --type question --subject &quot;Sync&quot; --body &quot;Status?&quot;</div>
            <div className="whitespace-nowrap">node scripts/gs-orca-bridge.mjs poll {projectId ? `--project ${projectId}` : "--project <id>"}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
