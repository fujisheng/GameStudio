import { useCallback, useEffect, useState } from "react";
import type { OrgMemberProposal, ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  buildMemberDisplayMap,
  resolveMemberDisplay,
} from "../../lib/member-display";
import { useOptionalStudio } from "../../lib/store";
import { StudioIcon } from "../icons";
import { Button } from "../ui/Button";
import { StatusDot, type StatusDotTone } from "../ui/StatusDot";
import "../../styles/v3/preview-team-v2.css";

const ARCHETYPE_LABELS: Record<string, string> = {
  audio_specialist: "音效制作师",
  level_designer: "关卡策划",
  gameplay_engineer: "玩法程序",
  qa_reviewer: "QA 盲审",
  art_director: "美术指导",
  technical_artist: "技术美术",
};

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
    const nameHasBot = /\bbot\b|机器人/i.test(p.displayName);
    const kindLabel = p.kind === "bot" ? "机器人" : "人类";
    const metaRole = p.title || p.orgRole;
    return (
      <div
        key={p.id}
        data-testid={`org-proposal-${p.id}`}
        className="gs-v2-surface-card space-y-2.5 p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]">
              <StudioIcon name={p.kind === "bot" ? "bot" : "user"} size="sm" />
            </span>
            <div className="min-w-0 space-y-0.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="truncate text-[13px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                  {p.displayName}
                </span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium ${meta.textCls}`}
                >
                  <StatusDot tone={meta.dotTone} size={6} />
                  <span>{meta.label}</span>
                </span>
              </div>
              <div className="text-[11px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                {nameHasBot ? metaRole : `${kindLabel} · ${metaRole}`}
              </div>
            </div>
          </div>
          {p.status === "pending" && canManageOrg && (
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                variant="secondary"
                size="md"
                leadingIcon="check"
                testId={`proposal-approve-${p.id}`}
                disabled={busyId === p.id}
                onClick={() => void handleDecide(p.id, "approved")}
              >
                批准创建
              </Button>
              <Button
                variant="danger"
                size="md"
                leadingIcon="close"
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
          <div className="pl-11 text-[12px] leading-5 text-[var(--muted-foreground,var(--gs-text-secondary))] break-words">
            {p.purposeMd}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-11 text-[11px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          <span>
            提议人：
            {resolveMemberDisplay(p.proposedByMemberId, memberMap, {
              preferredName: p.proposedByDisplayName,
              fallbackLabel: "成员",
              currentMemberId: studio?.currentMemberId ?? null,
            }).displayName}
          </span>
          {p.templateIdOrSlug && (
            <>
              <span aria-hidden="true" className="opacity-45">·</span>
              <span className="font-mono">模板：{p.templateIdOrSlug}</span>
            </>
          )}
          {p.archetypeId && (
            <>
              <span aria-hidden="true" className="opacity-45">·</span>
              <span>原型：{ARCHETYPE_LABELS[p.archetypeId] ?? p.archetypeId}</span>
            </>
          )}
          {p.decisionNote && (
            <>
              <span aria-hidden="true" className="opacity-45">·</span>
              <span>批注：{p.decisionNote}</span>
            </>
          )}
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
        <div className="flex items-center gap-2">
          <div className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">
            成员组建提议审批
          </div>
          <span className="text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
            待处理 {pending.length}
          </span>
        </div>
        {!canManageOrg && (
          <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            需要组织管理权限方可审批
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[11px] text-[var(--destructive,var(--gs-danger))]">
          {error}
        </div>
      )}

      {pending.length === 0 ? (
        <div className="py-8 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          暂无待审批成员提议，机器人提议须由人类审批后才会创建成员
        </div>
      ) : (
        <div className="space-y-3">{pending.map(renderProposal)}</div>
      )}

      {decided.length > 0 && (
        <div className="space-y-3 border-t border-[var(--border,var(--gs-border))] pt-3">
          <button
            type="button"
            onClick={() => setShowDecided((v) => !v)}
            className="border-0 bg-transparent p-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:text-[var(--foreground,var(--gs-text))]"
          >
            {showDecided ? "收起" : "展开"}历史记录（{decided.length}）
          </button>
          {showDecided && <div className="space-y-2.5">{decided.map(renderProposal)}</div>}
        </div>
      )}
    </div>
  );
}
