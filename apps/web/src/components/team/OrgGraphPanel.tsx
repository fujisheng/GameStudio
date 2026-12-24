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
import { StudioSelect } from "../ui/StudioSelect";
import "../../styles/v3/pages.css";

interface OrgGraphPanelProps {
  projectId: string;
  canManageOrg?: boolean;
  onChanged?: () => void;
}

const BOT_STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  human: {
    label: "人类",
    cls: "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)] border-[var(--gs-border)]",
  },
  idle: {
    label: "待命",
    cls: "bg-[var(--gs-success-soft)] text-[var(--gs-success)] border-[var(--gs-success)]",
  },
  running: {
    label: "回合中",
    cls: "bg-[var(--gs-accent-soft)] text-[var(--gs-accent)] border-[var(--gs-accent)]",
  },
  paused: {
    label: "已暂停",
    cls: "bg-[var(--gs-warning-soft)] text-[var(--gs-warning)] border-[var(--gs-warning)]",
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
    const parentOptions = [
      { value: "__none__", label: "无（顶层 / Owner）" },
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
      <div key={node.memberId} className="space-y-2">
        <div
          data-testid={`org-graph-node-${node.memberId}`}
          style={{ marginLeft: `${Math.min(level, 3) * 12}px` }}
          className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-2"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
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
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="truncate text-xs font-semibold text-[var(--gs-text)]">
                    {node.displayName}
                  </span>
                  <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${status.cls}`}>
                    {status.label}
                  </span>
                  {node.readScopeTier && (
                    <span className="shrink-0 rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--gs-text-muted)]">
                      {formatReadScopeLabel(node.readScopeTier, true)}
                    </span>
                  )}
                  {node.autonomy && (
                    <span className="shrink-0 rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--gs-text-muted)]">
                      {formatAutonomyLabel(node.autonomy)}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-[var(--gs-text-muted)]">
                  {node.title || formatOrgRoleLabel(node.orgRole)} · 层级 L{node.depth}
                  {node.pausedReason ? ` · ${node.pausedReason}` : ""}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {isBot && canManageOrg && (
                <button
                  type="button"
                  data-testid={`org-graph-pause-${node.memberId}`}
                  disabled={busyId === node.memberId}
                  onClick={() => void handleTogglePause(node)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-1 text-[10px] text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] disabled:opacity-50"
                >
                  <StudioIcon name={node.botStatus === "paused" ? "play" : "pause"} size="xs" />
                  <span>{node.botStatus === "paused" ? "恢复" : "暂停"}</span>
                </button>
              )}
              <button
                type="button"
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
                className="rounded-md border border-[var(--gs-border)] px-2 py-1 text-[10px] text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
              >
                档案/回合
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--gs-text-muted)]">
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

  const rootIds = graph?.roots ?? [];
  const remainingNodes = (graph?.nodes ?? []).filter((n) => !visited.has(n.memberId));

  return (
    <div
      data-testid="org-graph-panel"
      className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-4 space-y-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--gs-text)]">
            <StudioIcon name="git-branch" size="sm" />
            <span>汇报关系与组织上限</span>
          </div>
          <div
            role="group"
            aria-label="组织图缩放控制"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-0.5 text-[10.5px]"
          >
            <button
              type="button"
              data-testid="org-graph-zoom-out"
              aria-label="缩小组织图"
              onClick={() =>
                setZoom((z) => Math.max(0.5, Math.round((z - 0.15) * 100) / 100))
              }
              className="gs-icon-btn inline-flex h-6 w-6 items-center justify-center rounded text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)]"
            >
              <StudioIcon name="zoom-out" size="xs" />
            </button>
            <button
              type="button"
              data-testid="org-graph-zoom-reset"
              aria-label="重置组织图缩放"
              onClick={() => setZoom(1)}
              className="min-w-[40px] rounded px-1 font-mono text-[10px] tabular-nums text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)]"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              data-testid="org-graph-zoom-in"
              aria-label="放大组织图"
              onClick={() =>
                setZoom((z) => Math.min(1.75, Math.round((z + 0.15) * 100) / 100))
              }
              className="gs-icon-btn inline-flex h-6 w-6 items-center justify-center rounded text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)]"
            >
              <StudioIcon name="zoom-in" size="xs" />
            </button>
          </div>
        </div>
        {graph && (
          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="rounded border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 py-0.5 text-[var(--gs-text-secondary)] tabular-nums">
              层级 {graph.limits.currentDepth}/
              {graph.limits.maxOrgDepth != null && Number.isFinite(graph.limits.maxOrgDepth)
                ? graph.limits.maxOrgDepth
                : "不限"}
            </span>
            {canManageOrg && (
              <div className="w-[92px] shrink-0">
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
            <span className="rounded border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 py-0.5 text-[var(--gs-text-secondary)] tabular-nums">
              Bot {graph.limits.currentBots}/
              {graph.limits.maxBots != null && Number.isFinite(graph.limits.maxBots)
                ? graph.limits.maxBots
                : "不限"}
            </span>
            <span
              className={`rounded border px-2 py-0.5 font-medium ${
                graph.multiBotEnabled
                  ? "border-[var(--gs-success)] bg-[var(--gs-success-soft)] text-[var(--gs-success)]"
                  : "border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text-muted)]"
              }`}
            >
              {graph.multiBotEnabled ? "多 Bot 已启用" : "单 Bot 模式"}
            </span>
          </div>
        )}
      </div>

      {error && (
        <div
          data-testid="org-graph-error"
          className="rounded-lg border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] px-2.5 py-2 text-[11px] text-[var(--gs-danger)]"
        >
          {error}
        </div>
      )}

      {!graph ? (
        <div className="py-4 text-center text-[11px] text-[var(--gs-text-muted)]">加载组织图中…</div>
      ) : graph.nodes.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--gs-border)] py-4 text-center text-[11px] text-[var(--gs-text-muted)]">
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
            className="space-y-2"
          >
            {rootIds.map((rid) => renderBranch(rid, 0))}
            {remainingNodes.map((n) => renderBranch(n.memberId, 0))}
          </div>
        </div>
      )}
    </div>
  );
}
