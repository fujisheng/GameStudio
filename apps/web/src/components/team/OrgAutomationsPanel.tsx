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
import { StatusDot } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";
import "../../styles/v3/preview-team-v2.css";

interface OrgAutomationsPanelProps {
  projectId: string;
  projectName?: string;
  members: ProjectOrgMember[];
}

const TRIGGER_LABELS: Record<OrgAutomationTriggerKind, string> = {
  scheduled: "定时周期",
  event: "事件触发",
  once: "单次等待 (7天兜底)",
  watch_merge: "合入/CI 监视",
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
      <div className="space-y-3 rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))]/55 p-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text))]">新建自动化 / 事件等待</h3>
            {projectName ? (
              <span
                data-testid="org-automations-scope-badge"
                className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]"
              >
                · 项目级 · {projectName}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            {projectName
              ? "按所选项目生效 · 内置冷却、小时/日频控与幂等去重护栏，watch_merge 超过重试上限自动升级 Owner。"
              : "内置冷却、小时/日频控与幂等去重护栏，watch_merge 超过重试上限自动升级 Owner。"}
          </p>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <input
            type="text"
            data-testid="automation-name-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="规则名称"
            className="gs-v2-input"
          />
          <StudioSelect
            ariaLabel="归属成员"
            testId="automation-member-select"
            size="sm"
            preserveUnknownValue={false}
            value={memberId}
            onChange={setMemberId}
            options={buildMemberSelectOptions({
              members,
              studioMembers: studio?.members ?? [],
              selectedMemberId: memberId,
              ...currentCtx,
            })}
          />
          <StudioSelect
            ariaLabel="触发类型"
            testId="automation-trigger-select"
            size="sm"
            value={triggerKind}
            onChange={(v) => setTriggerKind(v as OrgAutomationTriggerKind)}
            options={Object.entries(TRIGGER_LABELS).map(([value, label]) => ({
              value,
              label,
            }))}
          />
          <StudioSelect
            ariaLabel="执行动作"
            testId="automation-action-select"
            size="sm"
            value={actionKind}
            onChange={(v) => setActionKind(v as OrgAutomationActionKind)}
            options={Object.entries(ACTION_LABELS).map(([value, label]) => ({
              value,
              label,
            }))}
          />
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
              className="gs-v2-input w-28"
            />
          )}
          {triggerKind === "event" && (
            <div className="w-44">
              <StudioSelect
                ariaLabel="监听事件"
                size="sm"
                value={eventType}
                onChange={(v) => setEventType(v as OrgAutomationEventName)}
                options={EVENT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              />
            </div>
          )}
          <input
            type="text"
            value={promptTemplate}
            onChange={(e) => setPromptTemplate(e.target.value)}
            placeholder="提醒/唤醒内容模板（可选）"
            className="gs-v2-input min-w-[180px] flex-1"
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
        <div className="divide-y divide-[var(--border,var(--gs-border))] border-t border-[var(--border,var(--gs-border))]">
          {automations.map((auto) => (
            <div
              key={auto.id}
              data-testid={`automation-row-${auto.id}`}
              className="space-y-2 py-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">{auto.name}</span>
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                        auto.status === "escalated" || auto.status === "failed"
                          ? "text-[var(--destructive,var(--gs-danger))]"
                          : auto.status === "active"
                            ? "text-[var(--foreground,var(--gs-text-secondary))]"
                            : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                      }`}
                    >
                      <StatusDot
                        tone={
                          auto.status === "escalated" || auto.status === "failed"
                            ? "danger"
                            : auto.status === "active"
                              ? "success"
                              : "neutral"
                        }
                        size={6}
                      />
                      <span>{auto.status}</span>
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                    {TRIGGER_LABELS[auto.triggerKind]} · {ACTION_LABELS[auto.actionKind]} · 成员：{resolveMemberDisplay(auto.memberId, memberMap, { fallbackLabel: "未知成员", currentMemberId: currentCtx.currentMemberId }).displayName} · 尝试 {auto.attempts}/{auto.maxAttempts} · 冷却 {auto.cooldownSeconds}s · 限流{" "}
                    {auto.maxRunsPerHour}/h · {auto.maxRunsPerDay}/d
                    {auto.lastStatus ? ` · 上次: ${auto.lastStatus}` : ""}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleToggle(auto)}
                  >
                    {auto.enabled ? "暂停" : "恢复"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleTrigger(auto)}
                  >
                    立即触发
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleShowRuns(auto)}
                  >
                    记录
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => void handleDelete(auto)}
                  >
                    删除
                  </Button>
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
          ))}
        </div>
      )}
    </div>
  );
}
