import { useCallback, useEffect, useState } from "react";
import type { OrgMemberProposal, ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  buildMemberDisplayMap,
  resolveMemberDisplay,
} from "../../lib/member-display";
import { useOptionalStudio } from "../../lib/store";
import { Button } from "../ui/Button";
import { StatusDot, type StatusDotTone } from "../ui/StatusDot";
import "../../styles/v3/preview-team-v2.css";

interface OrgMemberProposalsCardProps {
  projectId: string;
  members?: ProjectOrgMember[];
  canManageOrg?: boolean;
  onDecided?: () => void;
}

const STATUS_META: Record<
  string,
  { label: string; dotTone: StatusDotTone; textCls: string }
> = {
  pending: {
    label: "待审批",
    dotTone: "warning",
    textCls: "text-[var(--warning,var(--gs-warning))]",
  },
  approved: {
    label: "已批准",
    dotTone: "success",
    textCls: "text-[var(--success,var(--gs-success))]",
  },
  rejected: {
    label: "已拒绝",
    dotTone: "danger",
    textCls: "text-[var(--destructive,var(--gs-danger))]",
  },
  canceled: {
    label: "已取消",
    dotTone: "neutral",
    textCls: "text-[var(--muted-foreground,var(--gs-text-muted))]",
  },
};

export function OrgMemberProposalsCard({
  projectId,
  members = [],
  canManageOrg = false,
  onDecided,
}: OrgMemberProposalsCardProps) {
  const studio = useOptionalStudio();
  const memberMap = buildMemberDisplayMap([...members, ...(studio?.members ?? [])], {
    currentMemberId: studio?.currentMemberId ?? null,
    currentUserId: studio?.user?.id ?? null,
    currentUser: studio?.user ?? null,
  });
  const [proposals, setProposals] = useState<OrgMemberProposal[]>([]);
  const [showDecided, setShowDecided] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.listOrgMemberProposals(projectId);
      setProposals(res.proposals ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载成员提议失败");
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDecide = async (proposalId: string, decision: "approved" | "rejected") => {
    setBusyId(proposalId);
    setError(null);
    try {
      await api.decideOrgMemberProposal(projectId, proposalId, { decision });
      await load();
      onDecided?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "审批成员提议失败");
    } finally {
      setBusyId(null);
    }
  };

  const pending = proposals.filter((p) => p.status === "pending");
  const decided = proposals.filter((p) => p.status !== "pending");

  const renderProposal = (p: OrgMemberProposal) => {
    const meta = STATUS_META[p.status] ?? STATUS_META.pending!;
    return (
      <div
        key={p.id}
        data-testid={`org-proposal-${p.id}`}
        className="space-y-1.5 py-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">{p.displayName}</span>
            <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {p.kind === "bot" ? "Bot" : "人类"} · {p.title || p.orgRole}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${meta.textCls}`}
            >
              <StatusDot tone={meta.dotTone} size={6} />
              <span>{meta.label}</span>
            </span>
          </div>
          {p.status === "pending" && canManageOrg && (
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                variant="primary"
                size="md"
                testId={`proposal-approve-${p.id}`}
                disabled={busyId === p.id}
                onClick={() => void handleDecide(p.id, "approved")}
              >
                批准创建
              </Button>
              <Button
                variant="ghost"
                size="md"
                testId={`proposal-reject-${p.id}`}
                disabled={busyId === p.id}
                onClick={() => void handleDecide(p.id, "rejected")}
              >
                拒绝
              </Button>
            </div>
          )}
        </div>
        {p.purposeMd && (
          <div className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))] break-words">{p.purposeMd}</div>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          <span>
            提议人：
            {resolveMemberDisplay(p.proposedByMemberId, memberMap, {
              preferredName: p.proposedByDisplayName,
              fallbackLabel: "成员",
              currentMemberId: studio?.currentMemberId ?? null,
            }).displayName}
          </span>
          {p.templateIdOrSlug && <span className="font-mono">模板：{p.templateIdOrSlug}</span>}
          {p.archetypeId && <span className="font-mono">原型：{p.archetypeId}</span>}
          {p.decisionNote && <span>批注：{p.decisionNote}</span>}
        </div>
      </div>
    );
  };

  return (
    <div
      data-testid="org-member-proposals-card"
      className="space-y-3 text-[12px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border,var(--gs-border))] pb-2.5">
        <div className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">
          成员组建提议审批（待处理 {pending.length}）
        </div>
        {!canManageOrg && (
          <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            需要 `manage_org` 权限方可审批
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[11px] text-[var(--destructive,var(--gs-danger))]">
          {error}
        </div>
      )}

      {pending.length === 0 ? (
        <div className="py-6 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          暂无待审批成员提议（Bot 只能提出提议，须人类审批后才会创建成员）
        </div>
      ) : (
        <div className="divide-y divide-[var(--border,var(--gs-border))]">{pending.map(renderProposal)}</div>
      )}

      {decided.length > 0 && (
        <div className="space-y-2 border-t border-[var(--border,var(--gs-border))] pt-2">
          <button
            type="button"
            onClick={() => setShowDecided((v) => !v)}
            className="border-0 bg-transparent p-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:text-[var(--foreground,var(--gs-text))]"
          >
            {showDecided ? "收起" : "展开"}历史记录（{decided.length}）
          </button>
          {showDecided && <div className="divide-y divide-[var(--border,var(--gs-border))]">{decided.map(renderProposal)}</div>}
        </div>
      )}
    </div>
  );
}
