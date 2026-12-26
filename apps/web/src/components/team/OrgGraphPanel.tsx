import { useCallback, useEffect, useState } from "react";
import type { OrgGraphNode, OrgGraphResponse } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  buildMemberDisplayMap,
  resolveMemberDisplay,
} from "../../lib/member-display";
import { useOptionalRightDockActions } from "../../lib/right-dock";
import { useStudio } from "../../lib/store";
import {
  formatAutonomyLabel,
  formatOrgRoleLabel,
  formatReadScopeLabel,
} from "../../lib/org-labels";
import { MemberAvatar } from "../MemberAvatar";
import { StudioIcon } from "../icons";
import { IconActionButton } from "../ui/IconActionButton";
import { StatusDot, type StatusDotTone } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";
import "../../styles/v3/pages.css";
import "../../styles/v3/preview-team-v2.css";

interface OrgGraphPanelProps {
  projectId: string;
  canManageOrg?: boolean;
  onChanged?: () => void;
}

const BOT_STATUS_STYLE: Record<
  string,
  { label: string; dotTone: StatusDotTone; textCls: string }
> = {
  human: {
    label: "人类",
    dotTone: "neutral",
    textCls: "text-[var(--muted-foreground,var(--gs-text-muted))]",
  },
  idle: {
    label: "待命",
    dotTone: "success",
    textCls: "text-[var(--muted-foreground,var(--gs-text-muted))]",
  },
  running: {
    label: "回合中",
    dotTone: "accent",
    textCls: "text-[var(--brand,var(--gs-accent))]",
  },
  paused: {
    label: "已暂停",
    dotTone: "warning",
    textCls: "text-[var(--warning,var(--gs-warning))]",
  },
};

export function OrgGraphPanel({
  projectId,
  canManageOrg = false,
  onChanged,
}: OrgGraphPanelProps) {
  const rightDockActions = useOptionalRightDockActions();
  const studio = useStudio();
  const { orgMembersVersionByProject, orgTurnsVersionByProject } = studio;
  const membersVer = orgMembersVersionByProject?.[projectId] ?? 0;
  const turnsVer = orgTurnsVersionByProject?.[projectId] ?? 0;

  const [graph, setGraph] = useState<OrgGraphResponse | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);

  const loadGraph = useCallback(async () => {
    try {
      const res = await api.getProjectOrgGraph(projectId);
      setGraph(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载组织关系图失败");
    }
  }, [projectId]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph, membersVer, turnsVer]);

  const handleReportingChange = async (memberId: string, nextParent: string) => {
    setBusyId(memberId);
    setError(null);
    try {
      await api.updateMemberReporting(projectId, memberId, nextParent === "__none__" ? null : nextParent);
      await loadGraph();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新汇报关系失败");
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePause = async (node: OrgGraphNode) => {
    const nextPaused = node.botStatus !== "paused";
    setBusyId(node.memberId);
    setError(null);
    try {
      await api.setBotMemberPaused(
        projectId,
        node.memberId,
        nextPaused,
        nextPaused ? "管理员手动暂停" : null,
      );
      await loadGraph();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换 Bot 状态失败");
    } finally {
      setBusyId(null);
    }
  };

  const handleMaxDepthChange = async (val: string) => {
    const nextDepth = Number(val);
    if (!Number.isFinite(nextDepth) || nextDepth < 1 || nextDepth > 4) return;
    setError(null);
    try {
      await api.updateProjectOrgSettings(projectId, { maxOrgDepth: nextDepth });
      await loadGraph();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新组织层级上限失败");
    }
  };

  const nodeMap = new Map<string, OrgGraphNode>();
  for (const node of graph?.nodes ?? []) {
    nodeMap.set(node.memberId, node);
  }
  const graphMemberMap = buildMemberDisplayMap(
    [...(graph?.nodes ?? []), ...(studio.members ?? [])],
    {
      currentMemberId: studio.currentMemberId ?? null,
      currentUserId: studio.user?.id ?? null,
      currentUser: studio.user ?? null,
    },
  );

  const visited = new Set<string>();
  const renderBranch = (nodeId: string, level: number) => {
    const node = nodeMap.get(nodeId);
    if (!node || visited.has(nodeId)) return null;
    visited.add(nodeId);
    const status = BOT_STATUS_STYLE[node.botStatus] ?? BOT_STATUS_STYLE.idle!;
    const isBot = node.kind === "bot" || node.kind === "agent";
    const isTopLevel = !node.reportsToMemberId;
    const displayTitle = node.title || formatOrgRoleLabel(node.orgRole);
    const hasOwnerInTitle = /\bowner\b|拥有者/i.test(displayTitle);
    const roleLevelLabel = isTopLevel
      ? node.orgRole === "owner" && !hasOwnerInTitle
        ? "顶层 · Owner"
        : node.orgRole === "director" && !displayTitle.includes("主管")
          ? "顶层 · 主管"
          : "顶层"
      : `层级 L${level + 1}`;
    const parentOptions = [
      { value: "__none__", label: "无直属上级" },
      ...(graph?.nodes ?? [])
        .filter((other) => other.memberId !== node.memberId)
        .map((other) => {
          const resolved = resolveMemberDisplay(other.memberId, graphMemberMap, {
            preferredName: other.displayName,
            kind: other.kind,
            currentMemberId: studio.currentMemberId ?? null,
          });
          return {
            value: other.memberId,
            label: `${resolved.displayName}（${formatOrgRoleLabel(other.orgRole)}）`,
            avatar: {
              isBot: resolved.isBot,
              initial: resolved.initial,
              avatarId: resolved.avatarId,
              avatarUrl: resolved.avatarUrl,
            },
          };
        }),
    ];
    if (
      node.reportsToMemberId &&
      node.reportsToMemberId !== node.memberId &&
      !parentOptions.some((o) => o.value === node.reportsToMemberId)
    ) {
      const missingParent = resolveMemberDisplay(node.reportsToMemberId, graphMemberMap, {
        fallbackLabel: "未知上级",
        currentMemberId: studio.currentMemberId ?? null,
      });
      parentOptions.push({
        value: node.reportsToMemberId,
        label: missingParent.displayName,
        avatar: {
          isBot: missingParent.isBot,
          initial: missingParent.initial,
          avatarId: missingParent.avatarId,
          avatarUrl: missingParent.avatarUrl,
        },
      });
    }

    return (
      <div key={node.memberId}>
        <div
          data-testid={`org-graph-node-${node.memberId}`}
          style={{ paddingLeft: `${level > 0 ? Math.min(level, 3) * 24 + 8 : 8}px` }}
          className="relative space-y-2 rounded-lg border-b border-[var(--border,var(--gs-border))] pr-2 py-3 transition-colors last:border-b-0 hover:bg-[var(--surface-hover,var(--gs-surface-hover))]/40"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {level > 0 ? (
                <svg
                  aria-hidden="true"
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  fill="none"
                  className="shrink-0 text-[var(--border-strong,var(--gs-border-strong))]"
                >
                  <path
                    d="M2 1v7a2 2 0 0 0 2 2h9"
                    stroke="currentColor"
                    strokeWidth="1.25"
                    strokeLinecap="round"
                  />
                </svg>
              ) : null}
              <MemberAvatar
                kind={node.kind}
                avatar={node.avatar}
                displayName={node.displayName}
                size="md"
                status={
                  !isBot
                    ? null
                    : node.botStatus === "paused"
                      ? "paused"
                      : node.botStatus === "running"
                        ? "running"
                        : "idle"
                }
              />
              <div className="min-w-0">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="truncate text-[13px] font-semibold leading-[18px] text-[var(--foreground,var(--gs-text))]">
                    {node.displayName}
                  </span>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium ${status.textCls}`}
                  >
                    <StatusDot
                      tone={status.dotTone}
                      size={6}
                      pulse={node.botStatus === "running"}
                    />
                    <span>{status.label}</span>
                  </span>
                </div>
                <div className="text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {displayTitle} · {roleLevelLabel}
                  {node.readScopeTier
                    ? ` · ${formatReadScopeLabel(node.readScopeTier, true)}`
                    : ""}
                  {node.autonomy
                    ? ` · ${formatAutonomyLabel(node.autonomy)}`
                    : ""}
                  {node.pausedReason ? ` · ${node.pausedReason}` : ""}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {isBot && canManageOrg && (
                <IconActionButton
                  icon={node.botStatus === "paused" ? "play" : "pause"}
                  label={node.botStatus === "paused" ? "恢复" : "暂停"}
                  tooltip={
                    node.botStatus === "paused" ? "恢复此 Bot" : "暂停此 Bot"
                  }
                  size="md"
                  testId={`org-graph-pause-${node.memberId}`}
                  disabled={busyId === node.memberId}
                  onClick={() => void handleTogglePause(node)}
                />
              )}
              <IconActionButton
                icon="history"
                label="查看档案与回合"
                tooltip="档案 / 回合"
                size="md"
                testId={`org-graph-profile-${node.memberId}`}
                onClick={() =>
                  rightDockActions?.openRightDockPane({
                    kind: "member_profile",
                    payload: {
                      projectId,
                      memberId: node.memberId,
                      initialTab: "turns",
                    },
                  })
                }
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
              <span>任务 {node.activeWorkItemsCount} · 工单 {node.activeTicketsCount}</span>
              {isBot && (
                <span>
                  今日回合 {node.todayTurns}
                  {node.dailyTurnsLimit != null && Number.isFinite(node.dailyTurnsLimit)
                    ? `/${node.dailyTurnsLimit}`
                    : ""}{" "}
                  · Tokens {node.todayTokens}
                  {node.dailyTokensLimit != null && Number.isFinite(node.dailyTokensLimit)
                    ? `/${node.dailyTokensLimit}`
                    : ""}{" "}
                  · ${node.todayCostUsd.toFixed(4)}
                  {node.dailyUsdLimit != null && Number.isFinite(node.dailyUsdLimit)
                    ? `/$${node.dailyUsdLimit}`
                    : ""}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 w-full sm:w-auto sm:min-w-[180px]">
              <span className="shrink-0">汇报给：</span>
              <div className="flex-1 min-w-0 sm:w-[156px] sm:flex-none">
                <StudioSelect
                  ariaLabel={`${node.displayName} 汇报上级`}
                  testId={`org-graph-reporting-${node.memberId}`}
                  size="sm"
                  preserveUnknownValue={false}
                  disabled={!canManageOrg || node.orgRole === "owner" || busyId === node.memberId}
                  value={node.reportsToMemberId ?? "__none__"}
                  onChange={(val) => void handleReportingChange(node.memberId, val)}
                  options={parentOptions}
                />
              </div>
            </div>
          </div>
        </div>
        {node.childrenIds.map((childId) => renderBranch(childId, level + 1))}
      </div>
    );
  };

  const hasHierarchy = Boolean(
    graph?.nodes.some(
      (n) => Boolean(n.reportsToMemberId && nodeMap.has(n.reportsToMemberId)),
    ),
  );
  const roleSortRank = (role: string, kind: string) => {
    if (role === "owner") return 0;
    if (role === "director") return 1;
    if (kind === "bot" || kind === "agent") return 2;
    return 3;
  };
  const rootIds = [...(graph?.roots ?? [])].sort((a, b) => {
    const na = nodeMap.get(a);
    const nb = nodeMap.get(b);
    if (!na || !nb) return 0;
    return roleSortRank(na.orgRole, na.kind) - roleSortRank(nb.orgRole, nb.kind);
  });
  const remainingNodes = (graph?.nodes ?? [])
    .filter((n) => !visited.has(n.memberId))
    .sort((a, b) => roleSortRank(a.orgRole, a.kind) - roleSortRank(b.orgRole, b.kind));

  return (
    <div
      data-testid="org-graph-panel"
      className="space-y-3 text-[12px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border,var(--gs-border))] pb-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">
            <StudioIcon name="git-branch" size="sm" />
            <span>汇报关系与组织上限</span>
          </div>
          {!hasHierarchy && graph && graph.nodes.length > 0 ? (
            <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
              当前为扁平协作（未配置下级汇报）
            </span>
          ) : null}
          {hasHierarchy ? (
            <div
              role="group"
              aria-label="组织图缩放控制"
              className="inline-flex items-center gap-0.5 text-[11px]"
            >
              <IconActionButton
                icon="zoom-out"
                label="缩小组织图"
                size="sm"
                testId="org-graph-zoom-out"
                onClick={() =>
                  setZoom((z) => Math.max(0.5, Math.round((z - 0.15) * 100) / 100))
                }
              />
              <button
                type="button"
                data-testid="org-graph-zoom-reset"
                aria-label="重置组织图缩放"
                onClick={() => setZoom(1)}
                className="inline-flex h-[24px] min-w-[40px] items-center justify-center rounded-[6px] border-0 bg-transparent px-1 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                {Math.round(zoom * 100)}%
              </button>
              <IconActionButton
                icon="zoom-in"
                label="放大组织图"
                size="sm"
                testId="org-graph-zoom-in"
                onClick={() =>
                  setZoom((z) => Math.min(1.75, Math.round((z + 0.15) * 100) / 100))
                }
              />
            </div>
          ) : null}
        </div>
        {graph && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            <span className="inline-flex items-center gap-1.5">
              <span className="tabular-nums">
                层级 {graph.limits.currentDepth}/
                {graph.limits.maxOrgDepth != null && Number.isFinite(graph.limits.maxOrgDepth)
                  ? graph.limits.maxOrgDepth
                  : "不限"}
              </span>
              {canManageOrg && (
                <div className="w-auto min-w-[78px] shrink-0">
                  <StudioSelect
                    ariaLabel="项目最大组织深度"
                    testId="org-graph-max-depth-select"
                    size="sm"
                    value={String(graph.limits.maxOrgDepth)}
                    onChange={(val) => void handleMaxDepthChange(val)}
                    options={[
                      { value: "1", label: "上限 1 层" },
                      { value: "2", label: "上限 2 层" },
                      { value: "3", label: "上限 3 层" },
                      { value: "4", label: "上限 4 层" },
                    ]}
                  />
                </div>
              )}
            </span>
            <span className="tabular-nums">
              Bot {graph.limits.currentBots}/
              {graph.limits.maxBots != null && Number.isFinite(graph.limits.maxBots)
                ? graph.limits.maxBots
                : "不限"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <StatusDot
                tone={graph.multiBotEnabled ? "success" : "neutral"}
                size={6}
              />
              <span>{graph.multiBotEnabled ? "多 Bot 已启用" : "单 Bot 模式"}</span>
            </span>
          </div>
        )}
      </div>

      {error && (
        <div
          data-testid="org-graph-error"
          className="rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[11px] text-[var(--destructive,var(--gs-danger))]"
        >
          {error}
        </div>
      )}

      {!graph ? (
        <div className="py-4 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">加载组织图中…</div>
      ) : graph.nodes.length === 0 ? (
        <div className="py-6 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          暂无组织成员
        </div>
      ) : (
        <div
          data-testid="org-graph-zoom-canvas"
          className="max-w-full overflow-auto touch-pan-x touch-pan-y rounded-lg"
        >
          <div
            style={{
              transform: zoom === 1 ? undefined : `scale(${zoom})`,
              transformOrigin: "top left",
              width: zoom === 1 ? "100%" : `${Math.round(100 / zoom)}%`,
            }}
          >
            {rootIds.map((rid) => renderBranch(rid, 0))}
            {remainingNodes.map((n) => renderBranch(n.memberId, 0))}
          </div>
        </div>
      )}
    </div>
  );
}
