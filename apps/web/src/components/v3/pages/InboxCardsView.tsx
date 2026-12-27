import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ArtifactRecord } from "../../../lib/api";
import {
  BLOCKER_CATEGORY_LABELS,
  GATE_TYPE_LABELS,
  formatTimeShort,
} from "../../../lib/format";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useStudio } from "../../../lib/store";
import { ArtifactPreview } from "../../ArtifactPreview";
import { PriorityMicroText } from "../../board/WorkItemCard";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { EmptyState } from "../../ui/EmptyState";
import { StatusDot } from "../../ui/StatusDot";

export interface InboxCardsViewProps {
  projectIdOverride?: string;
  compact?: boolean;
  only?: "all" | "gates" | "blockers";
  hiddenIds?: ReadonlySet<string>;
}

/**
 * 阻塞与门禁验收卡片视图（供 InboxView 紧凑模式与 QuickTriageView 消息页签共享，
 * 拆出以避免 InboxView <-> QuickTriageView 循环引用）。
 */
export function InboxCardsView({
  projectIdOverride,
  compact = false,
  only = "all",
  hiddenIds,
}: InboxCardsViewProps) {
  const {
    inbox,
    selectedProjectId,
    producerMemberId,
    refreshInbox,
    refreshChats,
    openTaskChat,
    openTaskInspector,
  } = useStudio();
  const rightDock = useOptionalRightDockActions();

  const effectiveProjectFilter = projectIdOverride ?? selectedProjectId;

  const [artifactsById, setArtifactsById] = useState<
    Record<string, ArtifactRecord>
  >({});
  const [resolutionNotes, setResolutionNotes] = useState<
    Record<string, string>
  >({});
  const [gateComments, setGateComments] = useState<Record<string, string>>({});
  const [gatePayloads, setGatePayloads] = useState<
    Record<string, Record<string, unknown>>
  >({});
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const gateIframeMapRef = useRef<
    Map<string, { gateId: string; el: HTMLIFrameElement }>
  >(new Map());

  const registerGateIframe = useCallback(
    (
      gateId: string,
      artifactId: string,
      variant: "inline" | "modal",
      el: HTMLIFrameElement | null,
    ) => {
      const key = `${gateId}:${artifactId}:${variant}`;
      if (el) {
        gateIframeMapRef.current.set(key, { gateId, el });
      } else {
        gateIframeMapRef.current.delete(key);
      }
    },
    [],
  );

  const filteredBlockers = useMemo(() => {
    if (only === "gates") return [];
    const base =
      effectiveProjectFilter === "all"
        ? inbox.blockers
        : inbox.blockers.filter((b) => b.projectId === effectiveProjectFilter);
    return hiddenIds && hiddenIds.size > 0
      ? base.filter((b) => !hiddenIds.has(`blocker:${b.id}`))
      : base;
  }, [effectiveProjectFilter, hiddenIds, inbox.blockers, only]);

  const filteredGates = useMemo(() => {
    if (only === "blockers") return [];
    const base =
      effectiveProjectFilter === "all"
        ? inbox.gates
        : inbox.gates.filter((g) => g.projectId === effectiveProjectFilter);
    return hiddenIds && hiddenIds.size > 0
      ? base.filter((g) => !hiddenIds.has(`gate:${g.id}`))
      : base;
  }, [effectiveProjectFilter, hiddenIds, inbox.gates, only]);

  useEffect(() => {
    const missingIds = new Set<string>();
    for (const gate of filteredGates) {
      for (const artId of gate.artifactIds) {
        if (!artifactsById[artId]) {
          missingIds.add(artId);
        }
      }
    }
    if (missingIds.size === 0) return;

    let cancelled = false;
    void Promise.all(
      Array.from(missingIds).map(async (id) => {
        try {
          const res = await api.getArtifactMeta(id);
          return res.artifact;
        } catch {
          return null;
        }
      }),
    ).then((loaded) => {
      if (cancelled) return;
      setArtifactsById((prev) => {
        const next = { ...prev };
        for (const art of loaded) {
          if (art) next[art.id] = art;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [filteredGates, artifactsById]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== "null" &&
        event.origin !== window.location.origin
      ) {
        return;
      }
      if (!event.source) return;
      let matchedGateId: string | null = null;
      for (const entry of gateIframeMapRef.current.values()) {
        if (entry.el.contentWindow === event.source) {
          matchedGateId = entry.gateId;
          break;
        }
      }
      if (!matchedGateId) return;

      const data = event.data as unknown;
      if (!data || typeof data !== "object") return;
      const msg = data as {
        type?: unknown;
        gateId?: unknown;
        payload?: unknown;
      };
      if (msg.type !== "studio.gate.submit") return;
      if (
        !msg.payload ||
        typeof msg.payload !== "object" ||
        Array.isArray(msg.payload)
      ) {
        return;
      }
      if (
        typeof msg.gateId === "string" &&
        msg.gateId.trim() &&
        msg.gateId.trim() !== matchedGateId
      ) {
        return;
      }

      setGatePayloads((prev) => ({
        ...prev,
        [matchedGateId]: msg.payload as Record<string, unknown>,
      }));
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const handleResolveBlocker = async (blockerId: string) => {
    setBusyIds((prev) => ({ ...prev, [blockerId]: true }));
    setActionError(null);
    try {
      await api.resolveBlocker(blockerId, {
        resolutionNote: resolutionNotes[blockerId] ?? "",
        resolvedByMemberId: producerMemberId ?? undefined,
      });
      await Promise.all([refreshInbox(), refreshChats()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "提交决策失败");
    } finally {
      setBusyIds((prev) => ({ ...prev, [blockerId]: false }));
    }
  };

  const handleDecideGate = async (
    gateId: string,
    decision: "approved" | "changes_requested" | "rejected",
  ) => {
    setBusyIds((prev) => ({ ...prev, [gateId]: true }));
    setActionError(null);
    try {
      await api.decideGate(gateId, {
        decision,
        comment: gateComments[gateId]?.trim() || undefined,
        responsePayload: gatePayloads[gateId] ?? null,
      });
      await Promise.all([refreshInbox(), refreshChats()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "确认提交失败");
    } finally {
      setBusyIds((prev) => ({ ...prev, [gateId]: false }));
    }
  };

  const totalCount = filteredBlockers.length + filteredGates.length;
  if (compact && totalCount === 0) {
    return null;
  }

  return (
    <div className="space-y-3">
      {actionError && (
        <div role="alert" className="gs-v3-notice gs-v3-notice-danger">
          <span>{actionError}</span>
        </div>
      )}

      {totalCount === 0 ? (
        <EmptyState
          icon="check-circle"
          title="当前没有等待你拍板的内容"
          description="当 AI 完成阶段并上传效果图/试玩画面，或遇到阻塞需要决策时，会自动出现到这里。"
        />
      ) : (
        <div className="space-y-3">
          {filteredBlockers.map((blocker) => {
            const busy = Boolean(busyIds[blocker.id]);
            return (
              <Card
                key={blocker.id}
                data-testid={`blocker-card-${blocker.id}`}
                padding="md"
                className="space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--destructive,var(--gs-danger))]">
                        <StatusDot tone="danger" size={6} />
                        <span>需要拍板 · {BLOCKER_CATEGORY_LABELS[blocker.category]}</span>
                      </span>
                      <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                      <span>{blocker.projectName}</span>
                      <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                      <PriorityMicroText priority={blocker.taskPriority} />
                    </div>
                    <h3 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                      {blocker.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        if (rightDock) {
                          rightDock.openRightDockPane({
                            kind: "worker_session",
                            payload: { projectId: blocker.projectId, jobId: blocker.taskId },
                          });
                        } else {
                          openTaskInspector(blocker.taskId);
                        }
                      }}
                      className="text-left text-[12px] text-[var(--brand,var(--gs-accent))] hover:underline"
                    >
                      任务：{blocker.taskTitle}
                    </button>
                  </div>
                  <span className="gs-v3-tabular text-[11px] text-[var(--gs-text-muted)]">
                    {formatTimeShort(blocker.createdAt)}
                  </span>
                </div>

                {blocker.detailMd && (
                  <div className="gs-v3-card-subtle whitespace-pre-wrap p-3 text-[12px] text-[var(--gs-text-secondary)]">
                    {blocker.detailMd}
                  </div>
                )}

                {blocker.suggestedOptions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {blocker.suggestedOptions.map((opt) => (
                      <Button
                        key={opt}
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setResolutionNotes((prev) => ({
                            ...prev,
                            [blocker.id]: opt,
                          }))
                        }
                      >
                        建议：{opt}
                      </Button>
                    ))}
                  </div>
                )}

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    aria-label={`解决备注-${blocker.id}`}
                    value={resolutionNotes[blocker.id] ?? ""}
                    onChange={(e) =>
                      setResolutionNotes((prev) => ({
                        ...prev,
                        [blocker.id]: e.target.value,
                      }))
                    }
                    placeholder="告诉 AI 你的决定…"
                    className="gs-input gs-ring-hairline flex-1 rounded-lg border-0 px-3 py-1.5 text-[12px]"
                  />
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      leadingIcon="message"
                      onClick={() => {
                        if (rightDock) {
                          rightDock.openRightDockPane({
                            kind: "worker_session",
                            payload: { projectId: blocker.projectId, jobId: blocker.taskId },
                          });
                        } else {
                          openTaskChat(blocker.taskId);
                        }
                      }}
                    >
                      查看会话
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      leadingIcon="check-circle"
                      disabled={busy}
                      onClick={() => void handleResolveBlocker(blocker.id)}
                    >
                      标记解决
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}

          {filteredGates.map((gate) => {
            const busy = Boolean(busyIds[gate.id]);
            const capturedPayload = gatePayloads[gate.id];
            return (
              <Card
                key={gate.id}
                data-testid={`gate-card-${gate.id}`}
                padding="md"
                className="space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--warning,var(--gs-warning))]">
                        <StatusDot tone="warning" size={6} />
                        <span>等你确认 · {GATE_TYPE_LABELS[gate.gateType]}</span>
                      </span>
                      <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                      <span>{gate.projectName}</span>
                      <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                      <span>
                        {gate.onApprove === "complete_task"
                          ? "满意即完成"
                          : "满意后继续下一步"}
                      </span>
                    </div>
                    <h3 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                      {gate.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => openTaskInspector(gate.taskId)}
                      className="text-left text-[12px] text-[var(--brand,var(--gs-accent))] hover:underline"
                    >
                      任务：{gate.taskTitle}
                    </button>
                  </div>
                  <span className="gs-v3-tabular text-[11px] text-[var(--gs-text-muted)]">
                    {formatTimeShort(gate.createdAt)}
                  </span>
                </div>

                {gate.summaryMd && (
                  <p className="whitespace-pre-wrap text-[12px] leading-5 text-[var(--gs-text-secondary)]">
                    {gate.summaryMd}
                  </p>
                )}

                {gate.artifactIds.length > 0 && (() => {
                  const gateArtifacts = gate.artifactIds
                    .map((id) => artifactsById[id])
                    .filter((a): a is NonNullable<typeof a> => Boolean(a));
                  return (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {gate.artifactIds.map((artId) => {
                        const art = artifactsById[artId];
                        if (!art) {
                          return (
                            <div
                              key={artId}
                              className="gs-v3-card-subtle p-3 text-[12px] text-[var(--gs-text-muted)]"
                            >
                              正在加载预览内容 {artId}...
                            </div>
                          );
                        }
                        return (
                          <ArtifactPreview
                            key={artId}
                            artifact={art}
                            galleryArtifacts={gateArtifacts}
                            gateId={gate.id}
                            onRegisterIframe={registerGateIframe}
                          />
                        );
                      })}
                    </div>
                  );
                })()}

                {capturedPayload && (
                  <div className="gs-v3-notice gs-v3-notice-info">
                    <span className="font-semibold">已捕获沙箱交互回传数据：</span>
                    <code className="break-all font-mono text-[11px]">
                      {JSON.stringify(capturedPayload)}
                    </code>
                  </div>
                )}

                <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                  <input
                    type="text"
                    aria-label={`审批意见-${gate.id}`}
                    value={gateComments[gate.id] ?? ""}
                    onChange={(e) =>
                      setGateComments((prev) => ({
                        ...prev,
                        [gate.id]: e.target.value,
                      }))
                    }
                    placeholder="觉得哪里还不够好？写下你的修改意见…"
                    className="gs-input gs-ring-hairline flex-1 rounded-lg border-0 px-3 py-1.5 text-[12px]"
                  />
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      leadingIcon="retry"
                      disabled={busy}
                      onClick={() =>
                        void handleDecideGate(gate.id, "changes_requested")
                      }
                    >
                      打回修改
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      leadingIcon="check-circle"
                      disabled={busy}
                      onClick={() => void handleDecideGate(gate.id, "approved")}
                    >
                      通过
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
