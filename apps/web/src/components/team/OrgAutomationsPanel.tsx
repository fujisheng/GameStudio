import { useCallback, useEffect, useRef, useState } from "react";
import type {
  OrgAutomationActionKind,
  OrgAutomationEventName,
  OrgAutomationRun,
  OrgAutomationTriggerKind,
  OrgMemberAutomation,
  ProjectOrgMember,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  buildMemberDisplayMap,
  buildMemberSelectOptions,
  resolveMemberDisplay,
} from "../../lib/member-display";
import { useOptionalStudio } from "../../lib/store";
import { Button } from "../ui/Button";
import { IconActionButton } from "../ui/IconActionButton";
import { StatusDot } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";
import { InlineMenu } from "../v3/pages/PageHeader";
import "../../styles/v3/preview-team-v2.css";

interface OrgAutomationsPanelProps {
  projectId: string;
  projectName?: string;
  members: ProjectOrgMember[];
}

const TRIGGER_LABELS: Record<OrgAutomationTriggerKind, string> = {
  scheduled: "定时周期",
  event: "事件触发",
  once: "单次等待（7 天兜底）",
  watch_merge: "合入 / CI 监视",
};

const AUTOMATION_STATUS_META: Record<string, { label: string; tone: "success" | "danger" | "neutral"; textCls: string }> = {
  active: { label: "启用中", tone: "success", textCls: "text-[var(--foreground,var(--gs-text-secondary))]" },
  paused: { label: "已暂停", tone: "neutral", textCls: "text-[var(--muted-foreground,var(--gs-text-muted))]" },
  completed: { label: "已完成", tone: "neutral", textCls: "text-[var(--muted-foreground,var(--gs-text-muted))]" },
  escalated: { label: "已升级", tone: "danger", textCls: "text-[var(--destructive,var(--gs-danger))]" },
  failed: { label: "已失败", tone: "danger", textCls: "text-[var(--destructive,var(--gs-danger))]" },
};

const ACTION_LABELS: Record<OrgAutomationActionKind, string> = {
  wake_member: "唤醒成员",
  post_message: "发送提醒消息",
  checkback_item: "回查工作项",
  escalate_owner: "升级至 Owner",
};

const EVENT_OPTIONS: ReadonlyArray<{ value: OrgAutomationEventName; label: string }> = [
  { value: "work_item.needs_you", label: "工作项待拍板" },
  { value: "work_item.closed", label: "工作项结案" },
  { value: "ticket.completed", label: "工单完成" },
  { value: "ticket.failed", label: "工单失败" },
  { value: "ticket.merged", label: "工单已合入" },
  { value: "ticket.merge_blocked", label: "合入受阻" },
  { value: "decision.resolved", label: "决策已拍板" },
  { value: "ci.failed", label: "CI 失败" },
];

export function OrgAutomationsPanel({
  projectId,
  projectName,
  members,
}: OrgAutomationsPanelProps) {
  const studio = useOptionalStudio();
  const currentCtx = {
    currentMemberId: studio?.currentMemberId ?? null,
    currentUserId: studio?.user?.id ?? null,
    currentUser: studio?.user ?? null,
  };
  const memberMap = buildMemberDisplayMap([...members, ...(studio?.members ?? [])], currentCtx);
  const [automations, setAutomations] = useState<OrgMemberAutomation[]>([]);
  const [name, setName] = useState("");
  const [memberId, setMemberId] = useState(members[0]?.memberId ?? "");
  const [triggerKind, setTriggerKind] = useState<OrgAutomationTriggerKind>("once");
  const [actionKind, setActionKind] = useState<OrgAutomationActionKind>("post_message");
  const [intervalMinutes, setIntervalMinutes] = useState("60");
  const [eventType, setEventType] = useState<OrgAutomationEventName>("ticket.merge_blocked");
  const [promptTemplate, setPromptTemplate] = useState("");
  const [selectedRuns, setSelectedRuns] = useState<{
    automationId: string;
    runs: OrgAutomationRun[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    setSelectedRuns(null);
    setError(null);
    setNotice(null);
  }, [projectId]);

  useEffect(() => {
    if (members.length === 0) {
      if (memberId !== "") {
        setMemberId("");
      }
      return;
    }
    if (!memberId || !members.some((m) => m.memberId === memberId)) {
      setMemberId(members[0]!.memberId);
    }
  }, [memberId, members]);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const res = await api.listProjectAutomations(projectId);
      if (seq !== loadSeqRef.current) return;
      setAutomations(Array.isArray(res?.automations) ? res.automations : []);
      setError(null);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : "加载自动化规则失败");
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    if (!name.trim() || !memberId) return;
    setError(null);
    setNotice(null);
    try {
      await api.createProjectAutomation(projectId, {
        memberId,
        name: name.trim(),
        description: "",
        triggerKind,
        triggerConfig: {
          intervalMinutes:
            triggerKind === "scheduled" ? Math.max(1, Number(intervalMinutes) || 60) : undefined,
          eventTypes: triggerKind === "event" ? [eventType] : undefined,
          watchMergeMaxFixAttempts: 2,
        },
        precheck: { skipIfMemberPaused: true },
        actionKind,
        actionConfig: {
          promptTemplate: promptTemplate.trim() || undefined,
        },
        enabled: true,
        maxAttempts: 100,
        cooldownSeconds: 60,
        maxRunsPerHour: 12,
        maxRunsPerDay: 48,
      });
      setName("");
      setPromptTemplate("");
      setNotice("已创建自动化规则");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建自动化失败");
    }
  };

  const handleToggle = async (auto: OrgMemberAutomation) => {
    try {
      await api.updateProjectAutomation(projectId, auto.id, { enabled: !auto.enabled });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新状态失败");
    }
  };

  const handleTrigger = async (auto: OrgMemberAutomation) => {
    try {
      await api.triggerProjectAutomation(projectId, auto.id);
      setNotice(`已触发「${auto.name}」`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "触发失败");
    }
  };

  const handleDelete = async (auto: OrgMemberAutomation) => {
    try {
      await api.deleteProjectAutomation(projectId, auto.id);
      if (selectedRuns?.automationId === auto.id) setSelectedRuns(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    }
  };

  const handleShowRuns = async (auto: OrgMemberAutomation) => {
    const res = await api.listProjectAutomationRuns(projectId, auto.id, 20);
    setSelectedRuns({ automationId: auto.id, runs: res.runs });
  };

  return (
    <div className="space-y-4" data-testid="org-automations-panel">
      <div className="gs-v2-surface-card space-y-3.5 p-4">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">新建自动化 / 事件等待</h3>
            {projectName ? (
              <>
                <span aria-hidden="true" className="opacity-45 text-[11px]">·</span>
                <span
                  data-testid="org-automations-scope-badge"
                  className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]"
                >
                  项目级 · {projectName}
                </span>
              </>
            ) : null}
          </div>
          <p className="mt-0.5 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            内置冷却、小时与日频控以及幂等去重护栏；合入监视超过重试上限将自动升级给项目拥有者。
          </p>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <label className="space-y-1 min-w-0">
            <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
              规则名称 <span className="text-[var(--destructive,var(--gs-danger))]">*</span>
            </span>
            <input
              type="text"
              data-testid="automation-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：每日 M2 风险巡检"
              className="gs-v2-input h-[30px] w-full"
            />
          </label>
          <div className="space-y-1 min-w-0">
            <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
              归属成员
            </span>
            <StudioSelect
              ariaLabel="归属成员"
              testId="automation-member-select"
              size="sm"
              preserveUnknownValue={false}
              value={memberId}
              onChange={setMemberId}
              className="h-[30px] w-full"
              options={buildMemberSelectOptions({
                members,
                studioMembers: studio?.members ?? [],
                selectedMemberId: memberId,
                ...currentCtx,
              })}
            />
          </div>
          <div className="space-y-1 min-w-0">
            <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
              触发类型
            </span>
            <StudioSelect
              ariaLabel="触发类型"
              testId="automation-trigger-select"
              size="sm"
              value={triggerKind}
              onChange={(v) => setTriggerKind(v as OrgAutomationTriggerKind)}
              className="h-[30px] w-full"
              options={Object.entries(TRIGGER_LABELS).map(([value, label]) => ({
                value,
                label,
              }))}
            />
          </div>
          <div className="space-y-1 min-w-0">
            <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
              执行动作
            </span>
            <StudioSelect
              ariaLabel="执行动作"
              testId="automation-action-select"
              size="sm"
              value={actionKind}
              onChange={(v) => setActionKind(v as OrgAutomationActionKind)}
              className="h-[30px] w-full"
              options={Object.entries(ACTION_LABELS).map(([value, label]) => ({
                value,
                label,
              }))}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {triggerKind === "scheduled" && (
            <input
              type="number"
              min={1}
              max={43200}
              value={intervalMinutes}
              onChange={(e) => setIntervalMinutes(e.target.value)}
              placeholder="间隔分钟"
              className="gs-v2-input h-[30px] w-28"
            />
          )}
          {triggerKind === "event" && (
            <div className="w-44">
              <StudioSelect
                ariaLabel="监听事件"
                size="sm"
                value={eventType}
                onChange={(v) => setEventType(v as OrgAutomationEventName)}
                className="h-[30px] w-full"
                options={EVENT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              />
            </div>
          )}
          <input
            type="text"
            value={promptTemplate}
            onChange={(e) => setPromptTemplate(e.target.value)}
            placeholder="提醒或唤醒内容模板（可选）"
            className="gs-v2-input h-[30px] min-w-[200px] flex-1"
          />
          <Button
            variant="primary"
            size="md"
            leadingIcon="plus"
            testId="automation-create-btn"
            disabled={!name.trim() || !memberId}
            onClick={() => void handleCreate()}
          >
            创建规则
          </Button>
        </div>
      </div>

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

      {automations.length === 0 ? (
        <div className="py-8 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          暂无自动化规则
        </div>
      ) : (
        <div className="divide-y divide-[var(--border,var(--gs-border))] border-y border-[var(--border,var(--gs-border))]">
          {automations.map((auto) => {
            const stMeta = AUTOMATION_STATUS_META[auto.status] ?? {
              label: auto.status,
              tone: "neutral" as const,
              textCls: "text-[var(--muted-foreground,var(--gs-text-muted))]",
            };
            return (
              <div
                key={auto.id}
                data-testid={`automation-row-${auto.id}`}
                className="space-y-2 py-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">{auto.name}</span>
                      <span aria-hidden="true" className="opacity-45 text-[11px]">·</span>
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${stMeta.textCls}`}
                      >
                        <StatusDot tone={stMeta.tone} size={6} />
                        <span>{stMeta.label}</span>
                      </span>
                    </div>
                    <div className="text-[11px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                      {TRIGGER_LABELS[auto.triggerKind]} · {ACTION_LABELS[auto.actionKind]} · 成员：{resolveMemberDisplay(auto.memberId, memberMap, { fallbackLabel: "未知成员", currentMemberId: currentCtx.currentMemberId }).displayName}
                    </div>
                    <div className="text-[11px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                      尝试 {auto.attempts}/{auto.maxAttempts} · 冷却 {auto.cooldownSeconds} 秒 · 限流 {auto.maxRunsPerHour} 次/时、{auto.maxRunsPerDay} 次/日
                      {auto.lastStatus ? ` · 上次：${auto.lastStatus}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <IconActionButton
                      icon="play"
                      label="立即触发"
                      tooltip="立即触发"
                      testId={`automation-trigger-${auto.id}`}
                      onClick={() => void handleTrigger(auto)}
                    />
                    <InlineMenu
                      align="end"
                      ariaLabel={`管理自动化规则 ${auto.name}`}
                      testId={`automation-menu-${auto.id}`}
                      trigger={(tp) => (
                        <IconActionButton
                          {...tp}
                          icon="more-horizontal"
                          label={`更多规则操作 ${auto.name}`}
                          tooltip="更多操作"
                          testId={`automation-more-${auto.id}`}
                        />
                      )}
                      items={[
                        {
                          id: "toggle",
                          label: auto.enabled ? "暂停" : "恢复",
                          icon: auto.enabled ? "pause" : "play",
                          testId: `automation-toggle-${auto.id}`,
                          onSelect: () => void handleToggle(auto),
                        },
                        {
                          id: "runs",
                          label: "执行记录",
                          icon: "history",
                          testId: `automation-runs-${auto.id}`,
                          onSelect: () => void handleShowRuns(auto),
                        },
                        {
                          id: "delete",
                          label: "删除规则",
                          icon: "trash",
                          tone: "danger",
                          dividerBefore: true,
                          testId: `automation-delete-${auto.id}`,
                          onSelect: () => void handleDelete(auto),
                        },
                      ]}
                    />
                  </div>
                </div>

              {selectedRuns?.automationId === auto.id && (
                <div className="space-y-1 border-t border-[var(--border,var(--gs-border))] pt-2 text-[11px]">
                  {selectedRuns.runs.length === 0 ? (
                    <div className="text-[var(--muted-foreground,var(--gs-text-muted))]">暂无执行记录</div>
                  ) : (
                    selectedRuns.runs.map((r) => (
                      <div key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[var(--foreground,var(--gs-text-secondary))]">
                          [{r.status}] {r.summary}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                          {new Date(r.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
