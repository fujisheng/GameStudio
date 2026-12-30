import { Suspense, lazy, useEffect, useState } from "react";
import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { useStudio } from "../../../lib/store";
import { StudioIcon } from "../../icons";
import { Skeleton } from "../../ui/Skeleton";
import { StudioSelect } from "../../ui/StudioSelect";
import { SettingsRow, SettingsSection, SettingsSwitch } from "../SettingsControls";
import { useStudioServerSettings } from "./useStudioServerSettings";

const BOT_DAILY_TOKEN_PRESETS = new Set(["0", "500000", "2000000", "5000000", "10000000"]);
const BOT_DAILY_USD_PRESETS = new Set(["0", "5", "20", "50"]);

const MemberTemplatesView = lazy(() =>
  import("../../team/MemberTemplatesView").then((m) => ({
    default: m.MemberTemplatesView,
  })),
);

export function TemplatesSettingsSection({
  highlightedAnchor,
  onNotice,
  onError,
  onAutoSaveChange,
}: SettingsSectionComponentProps) {
  const { studioSettings } = useStudio();
  const { canManage, commitServerSettingsPayload } = useStudioServerSettings({
    onAutoSaveChange,
    onNotice,
    onError,
  });
  const [membersAdvancedOpen, setMembersAdvancedOpen] = useState(false);
  const effectiveBotDailyTokens =
    studioSettings?.orgSettings?.guardrails?.defaultBotDailyTokens ?? 0;
  const effectiveBotDailyUsd =
    studioSettings?.orgSettings?.guardrails?.defaultBotDailyUsd ?? 0;
  const [customTokensMode, setCustomTokensMode] = useState(
    () => !BOT_DAILY_TOKEN_PRESETS.has(String(effectiveBotDailyTokens)),
  );
  const [customTokensDraft, setCustomTokensDraft] = useState(() =>
    String(effectiveBotDailyTokens),
  );
  const [customUsdMode, setCustomUsdMode] = useState(
    () => !BOT_DAILY_USD_PRESETS.has(String(effectiveBotDailyUsd)),
  );
  const [customUsdDraft, setCustomUsdDraft] = useState(() =>
    String(effectiveBotDailyUsd),
  );

  useEffect(() => {
    setCustomTokensDraft(String(effectiveBotDailyTokens));
    if (!BOT_DAILY_TOKEN_PRESETS.has(String(effectiveBotDailyTokens))) {
      setCustomTokensMode(true);
    }
  }, [effectiveBotDailyTokens]);

  useEffect(() => {
    setCustomUsdDraft(String(effectiveBotDailyUsd));
    if (!BOT_DAILY_USD_PRESETS.has(String(effectiveBotDailyUsd))) {
      setCustomUsdMode(true);
    }
  }, [effectiveBotDailyUsd]);

  const commitCustomBotTokens = () => {
    const num = Number(customTokensDraft);
    if (!Number.isFinite(num) || num < 0) return;
    const clamped = Math.min(50_000_000, Math.floor(num));
    setCustomTokensDraft(String(clamped));
    if (BOT_DAILY_TOKEN_PRESETS.has(String(clamped))) {
      setCustomTokensMode(false);
    }
    void commitServerSettingsPayload({
      orgSettings: {
        guardrails: { defaultBotDailyTokens: clamped },
      },
    });
  };

  const commitCustomBotUsd = () => {
    const num = Number(customUsdDraft);
    if (!Number.isFinite(num) || num < 0) return;
    const clamped = Math.min(10_000, num);
    setCustomUsdDraft(String(clamped));
    if (BOT_DAILY_USD_PRESETS.has(String(clamped))) {
      setCustomUsdMode(false);
    }
    void commitServerSettingsPayload({
      orgSettings: {
        guardrails: { defaultBotDailyUsd: clamped },
      },
    });
  };

  return (
    <div className="space-y-6">
      <SettingsSection
        id="settings-member-templates-section"
        testId="settings-member-templates-card"
        title="角色模板库"
        bare
        highlighted={highlightedAnchor === "settings-member-templates-section"}
      >
        <div
          data-testid="settings-member-templates-embed"
          className="gs-v3-settings-embed"
        >
          <Suspense
            fallback={
              <div className="gs-settings-list p-4">
                <Skeleton variant="rect" height={72} />
              </div>
            }
          >
            <MemberTemplatesView embedded />
          </Suspense>
        </div>
      </SettingsSection>

      <SettingsSection
        id="settings-members-templates-section"
        testId="settings-members-templates-card"
        title="新建项目默认配置"
        highlighted={highlightedAnchor === "settings-members-templates-section"}
      >
        <SettingsRow label="新建项目默认团队预设">
          <StudioSelect
            ariaLabel="新建项目默认团队预设"
            testId="settings-org-default-template"
            value={
              studioSettings?.orgSettings?.defaultNewProjectOrgTemplateSlug ??
              "starter-solo"
            }
            disabled={!canManage}
            onChange={(val) => {
              void commitServerSettingsPayload({
                orgSettings: {
                  defaultNewProjectOrgTemplateSlug: val,
                },
              });
            }}
            options={[
              {
                value: "starter-solo",
                label: "单人起步：我 + 默认总控机器人",
              },
              { value: "starter-blank", label: "空白项目：仅我自己" },
            ]}
            className="w-full sm:w-[240px]"
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="settings-members-memory-section"
        testId="settings-members-memory-card"
        title="人设记忆与日报"
        highlighted={highlightedAnchor === "settings-members-memory-section"}
      >
        <SettingsRow label="总控每日日报">
          <SettingsSwitch
            testId="settings-org-director-digest-toggle"
            ariaLabel="总控每日日报"
            checked={studioSettings?.orgSettings?.directorDailyDigestEnabled !== false}
            disabled={!canManage}
            onChange={(checked) => {
              void commitServerSettingsPayload({
                orgSettings: { directorDailyDigestEnabled: checked },
              });
            }}
          />
        </SettingsRow>
        <SettingsRow label="日报推送时间">
          <StudioSelect
            ariaLabel="日报推送小时"
            testId="settings-org-digest-hour"
            value={String(studioSettings?.orgSettings?.directorDailyDigestHour ?? 9)}
            disabled={!canManage}
            onChange={(val) => {
              void commitServerSettingsPayload({
                orgSettings: { directorDailyDigestHour: Number(val) },
              });
            }}
            options={[
              { value: "8", label: "08:00" },
              { value: "9", label: "09:00" },
              { value: "10", label: "10:00" },
              { value: "18", label: "18:00" },
              { value: "21", label: "21:00" },
            ]}
            className="w-full sm:w-[140px]"
          />
        </SettingsRow>
        <SettingsRow label="记忆自动整理周期">
          <StudioSelect
            ariaLabel="记忆自动整理周期"
            testId="settings-org-compaction-days"
            value={String(studioSettings?.orgSettings?.memoryCompactionIntervalDays ?? 14)}
            disabled={!canManage}
            onChange={(val) => {
              void commitServerSettingsPayload({
                orgSettings: { memoryCompactionIntervalDays: Number(val) },
              });
            }}
            options={[
              { value: "7", label: "每 7 天" },
              { value: "14", label: "每 14 天" },
              { value: "30", label: "每 30 天" },
            ]}
            className="w-full sm:w-[140px]"
          />
        </SettingsRow>
        <SettingsRow label="导出人设档案镜像 (.gamestudio/members/)">
          <SettingsSwitch
            testId="settings-org-memory-mirror-toggle"
            ariaLabel="导出人设档案镜像"
            checked={Boolean(studioSettings?.orgSettings?.exportMemoryMirrorToWorkspace)}
            disabled={!canManage}
            onChange={(checked) => {
              void commitServerSettingsPayload({
                orgSettings: { exportMemoryMirrorToWorkspace: checked },
              });
            }}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="settings-members-guardrails-section"
        testId="settings-members-guardrails-card"
        title="协作规模与安全护栏"
        highlighted={highlightedAnchor === "settings-members-guardrails-section"}
      >
        <SettingsRow label="单项目机器人上限">
          <StudioSelect
            ariaLabel="单项目 Bot 数量上限"
            testId="settings-org-max-bots"
            value={String(studioSettings?.orgSettings?.maxBots ?? 8)}
            disabled={!canManage}
            onChange={(val) => {
              void commitServerSettingsPayload({
                orgSettings: { maxBots: Number(val) },
              });
            }}
            options={[
              { value: "1", label: "1 个" },
              { value: "4", label: "4 个" },
              { value: "8", label: "8 个（默认）" },
              { value: "12", label: "12 个" },
              { value: "16", label: "16 个" },
            ]}
            className="w-full sm:w-[160px]"
          />
        </SettingsRow>
        <SettingsRow label="组织汇报最大层级">
          <StudioSelect
            ariaLabel="组织汇报最大深度"
            testId="settings-org-max-depth"
            value={String(studioSettings?.orgSettings?.maxOrgDepth ?? 2)}
            disabled={!canManage}
            onChange={(val) => {
              void commitServerSettingsPayload({
                orgSettings: { maxOrgDepth: Number(val) },
              });
            }}
            options={[
              { value: "1", label: "1 层" },
              { value: "2", label: "2 层（默认）" },
              { value: "3", label: "3 层" },
              { value: "4", label: "4 层" },
            ]}
            className="w-full sm:w-[160px]"
          />
        </SettingsRow>
        <SettingsRow
          label="单机器人每日 Token 上限"
          hint="仅拦截后台自动回合，绝不拦停人类主动对话（缓存命中按 10% 折算）"
        >
          <div className="flex flex-wrap items-center justify-end gap-2">
            <StudioSelect
              ariaLabel="单 Bot 每日 Token 上限"
              testId="settings-org-bot-daily-tokens"
              value={customTokensMode ? "custom" : String(effectiveBotDailyTokens)}
              disabled={!canManage}
              onChange={(val) => {
                if (val === "custom") {
                  setCustomTokensMode(true);
                  setCustomTokensDraft(String(effectiveBotDailyTokens));
                  return;
                }
                setCustomTokensMode(false);
                void commitServerSettingsPayload({
                  orgSettings: {
                    guardrails: { defaultBotDailyTokens: Number(val) },
                  },
                });
              }}
              options={[
                { value: "0", label: "不限制（默认）" },
                { value: "500000", label: "500,000" },
                { value: "2000000", label: "2,000,000" },
                { value: "5000000", label: "5,000,000" },
                { value: "10000000", label: "10,000,000" },
                { value: "custom", label: "自定义…" },
              ]}
              className="w-full sm:w-[160px]"
            />
            {customTokensMode ? (
              <input
                type="number"
                data-testid="settings-org-bot-daily-tokens-custom"
                aria-label="自定义单机器人每日 Token 上限"
                min={0}
                max={50_000_000}
                step={100000}
                disabled={!canManage}
                value={customTokensDraft}
                onChange={(e) => setCustomTokensDraft(e.target.value)}
                onBlur={commitCustomBotTokens}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitCustomBotTokens();
                  }
                }}
                className="gs-input h-8 w-28 rounded-[7px] px-2.5 text-right text-base sm:text-xs tabular-nums"
              />
            ) : null}
          </div>
        </SettingsRow>
        <SettingsRow label="单机器人每日预算 (USD)">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <StudioSelect
              ariaLabel="单 Bot 每日协调预算 USD"
              testId="settings-org-bot-daily-usd"
              value={customUsdMode ? "custom" : String(effectiveBotDailyUsd)}
              disabled={!canManage}
              onChange={(val) => {
                if (val === "custom") {
                  setCustomUsdMode(true);
                  setCustomUsdDraft(String(effectiveBotDailyUsd));
                  return;
                }
                setCustomUsdMode(false);
                void commitServerSettingsPayload({
                  orgSettings: {
                    guardrails: { defaultBotDailyUsd: Number(val) },
                  },
                });
              }}
              options={[
                { value: "0", label: "不限制（默认）" },
                { value: "5", label: "$5" },
                { value: "20", label: "$20" },
                { value: "50", label: "$50" },
                { value: "custom", label: "自定义…" },
              ]}
              className="w-full sm:w-[160px]"
            />
            {customUsdMode ? (
              <input
                type="number"
                data-testid="settings-org-bot-daily-usd-custom"
                aria-label="自定义单机器人每日预算 USD"
                min={0}
                max={10_000}
                step={0.5}
                disabled={!canManage}
                value={customUsdDraft}
                onChange={(e) => setCustomUsdDraft(e.target.value)}
                onBlur={commitCustomBotUsd}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitCustomBotUsd();
                  }
                }}
                className="gs-input h-8 w-24 rounded-[7px] px-2.5 text-right text-base sm:text-xs tabular-nums"
              />
            ) : null}
          </div>
        </SettingsRow>
        <SettingsRow label="项目级每日预算 (USD)">
          <StudioSelect
            ariaLabel="项目级每日协调预算 USD"
            testId="settings-org-project-daily-usd"
            value={String(
              studioSettings?.orgSettings?.guardrails?.projectDailyBudgetUsd ?? 0,
            )}
            disabled={!canManage}
            onChange={(val) => {
              void commitServerSettingsPayload({
                orgSettings: {
                  guardrails: { projectDailyBudgetUsd: Number(val) },
                },
              });
            }}
            options={[
              { value: "0", label: "不限制（默认）" },
              { value: "5", label: "$5" },
              { value: "15", label: "$15" },
              { value: "50", label: "$50" },
              { value: "100", label: "$100" },
            ]}
            className="w-full sm:w-[160px]"
          />
        </SettingsRow>

        <div className="px-4 py-2.5">
          <button
            type="button"
            data-testid="settings-members-advanced-toggle"
            aria-expanded={membersAdvancedOpen}
            onClick={() => setMembersAdvancedOpen((v) => !v)}
            className="inline-flex min-h-[28px] items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] hover:text-[var(--foreground,var(--gs-text))] transition"
          >
            <StudioIcon
              name={membersAdvancedOpen ? "chevron-down" : "chevron-right"}
              size="xs"
            />
            <span>{membersAdvancedOpen ? "收起高级协作护栏" : "展开高级协作护栏"}</span>
          </button>
        </div>

        {membersAdvancedOpen && (
          <div className="gs-settings-subgroup">
            <SettingsRow label="消息跳数上限">
              <StudioSelect
                ariaLabel="消息跳数上限"
                testId="settings-org-max-hop"
                value={String(studioSettings?.orgSettings?.guardrails?.maxHopCount ?? 4)}
                disabled={!canManage}
                onChange={(val) => {
                  void commitServerSettingsPayload({
                    orgSettings: { guardrails: { maxHopCount: Number(val) } },
                  });
                }}
                options={[
                  { value: "2", label: "2 跳" },
                  { value: "4", label: "4 跳（默认）" },
                  { value: "6", label: "6 跳" },
                  { value: "8", label: "8 跳" },
                  { value: "10", label: "10 跳" },
                ]}
                className="w-full sm:w-[140px]"
              />
            </SettingsRow>
            <SettingsRow label="单线程连续机器人往返上限">
              <StudioSelect
                ariaLabel="单线程连续 Bot 往返上限"
                testId="settings-org-max-roundtrip"
                value={String(
                  studioSettings?.orgSettings?.guardrails?.maxConsecutiveBotMessagesInThread ?? 6,
                )}
                disabled={!canManage}
                onChange={(val) => {
                  void commitServerSettingsPayload({
                    orgSettings: {
                      guardrails: { maxConsecutiveBotMessagesInThread: Number(val) },
                    },
                  });
                }}
                options={[
                  { value: "3", label: "3 条" },
                  { value: "6", label: "6 条（默认）" },
                  { value: "10", label: "10 条" },
                  { value: "15", label: "15 条" },
                ]}
                className="w-full sm:w-[140px]"
              />
            </SettingsRow>
            <SettingsRow label="每机器人每小时回合上限">
              <StudioSelect
                ariaLabel="每 Bot 每小时回合上限"
                testId="settings-org-turns-hour"
                value={String(
                  studioSettings?.orgSettings?.guardrails?.maxTurnsPerBotPerHour ?? 30,
                )}
                disabled={!canManage}
                onChange={(val) => {
                  void commitServerSettingsPayload({
                    orgSettings: {
                      guardrails: { maxTurnsPerBotPerHour: Number(val) },
                    },
                  });
                }}
                options={[
                  { value: "10", label: "10 回合" },
                  { value: "20", label: "20 回合" },
                  { value: "30", label: "30 回合（默认）" },
                  { value: "60", label: "60 回合" },
                  { value: "120", label: "120 回合" },
                ]}
                className="w-full sm:w-[140px]"
              />
            </SettingsRow>
            <SettingsRow label="每机器人每日回合上限">
              <StudioSelect
                ariaLabel="每 Bot 每日回合上限"
                testId="settings-org-turns-day"
                value={String(
                  studioSettings?.orgSettings?.guardrails?.maxTurnsPerBotPerDay ?? 300,
                )}
                disabled={!canManage}
                onChange={(val) => {
                  void commitServerSettingsPayload({
                    orgSettings: {
                      guardrails: { maxTurnsPerBotPerDay: Number(val) },
                    },
                  });
                }}
                options={[
                  { value: "50", label: "50 回合" },
                  { value: "100", label: "100 回合" },
                  { value: "300", label: "300 回合（默认）" },
                  { value: "500", label: "500 回合" },
                ]}
                className="w-full sm:w-[140px]"
              />
            </SettingsRow>
            <SettingsRow label="抑制纯客套回复">
              <SettingsSwitch
                testId="settings-org-suppress-ack"
                ariaLabel="抑制纯客套回复"
                checked={
                  studioSettings?.orgSettings?.guardrails?.suppressBotAckOnlyMessages !== false
                }
                disabled={!canManage}
                onChange={(checked) => {
                  void commitServerSettingsPayload({
                    orgSettings: {
                      guardrails: { suppressBotAckOnlyMessages: checked },
                    },
                  });
                }}
              />
            </SettingsRow>
            <SettingsRow label="默认允许 R2 只读代码摘要">
              <SettingsSwitch
                testId="settings-org-default-r2"
                ariaLabel="默认允许 R2 只读代码摘要"
                checked={Boolean(
                  studioSettings?.orgSettings?.guardrails?.defaultAllowR2CodeSummary,
                )}
                disabled={!canManage}
                onChange={(checked) => {
                  void commitServerSettingsPayload({
                    orgSettings: {
                      guardrails: { defaultAllowR2CodeSummary: checked },
                    },
                  });
                }}
              />
            </SettingsRow>
            <SettingsRow label="L1 独立工单自动建任务">
              <SettingsSwitch
                testId="settings-org-auto-item-l1-toggle"
                ariaLabel="L1 独立工单自动建任务"
                checked={Boolean(
                  studioSettings?.orgSettings?.autoCreateItemForL1Tickets,
                )}
                disabled={!canManage}
                onChange={(checked) => {
                  void commitServerSettingsPayload({
                    orgSettings: { autoCreateItemForL1Tickets: checked },
                  });
                }}
              />
            </SettingsRow>
          </div>
        )}
      </SettingsSection>
    </div>
  );
}
