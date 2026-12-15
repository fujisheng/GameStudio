import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StudioIcon } from "./icons";
import { api, type ArtifactRecord } from "../lib/api";
import {
  BLOCKER_CATEGORY_LABELS,
  GATE_TYPE_LABELS,
  formatTimeShort,
  priorityBadgeClass,
} from "../lib/format";
import { useStudio } from "../lib/store";
import { ArtifactPreview } from "./ArtifactPreview";

interface InboxViewProps {
  projectIdOverride?: string;
  compact?: boolean;
}

export function InboxView({ projectIdOverride, compact = false }: InboxViewProps) {
  const {
    inbox,
    selectedProjectId,
    producerMemberId,
    refreshInbox,
    refreshChats,
    openTaskChat,
    openTaskInspector,
  } = useStudio();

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

  const filteredBlockers = useMemo(
    () =>
      effectiveProjectFilter === "all"
        ? inbox.blockers
        : inbox.blockers.filter((b) => b.projectId === effectiveProjectFilter),
    [inbox.blockers, effectiveProjectFilter],
  );

  const filteredGates = useMemo(
    () =>
      effectiveProjectFilter === "all"
        ? inbox.gates
        : inbox.gates.filter((g) => g.projectId === effectiveProjectFilter),
    [inbox.gates, effectiveProjectFilter],
  );

  // 拉取闸门挂载产物的元信息
  useEffect(() => {
    const missingIds = new Set<string>();
    for (const gate of filteredGates) {
      for (const artId of gate.artifactIds) {
        if (!artifactsById[artId]) {
          missingIds.add(artId);
        }
      }
    }
    if (missingIds.size === 0) {
      return;
    }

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
          if (art) {
            next[art.id] = art;
          }
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [filteredGates, artifactsById]);

  // 严格校验 sandbox iframe 回传数据的 origin 与 contentWindow 归属
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== "null" &&
        event.origin !== window.location.origin
      ) {
        return;
      }
      if (!event.source) {
        return;
      }
      let matchedGateId: string | null = null;
      for (const entry of gateIframeMapRef.current.values()) {
        if (entry.el.contentWindow === event.source) {
          matchedGateId = entry.gateId;
          break;
        }
      }
      if (!matchedGateId) {
        return;
      }

      const data = event.data as unknown;
      if (!data || typeof data !== "object") {
        return;
      }
      const msg = data as {
        type?: unknown;
        gateId?: unknown;
        payload?: unknown;
      };
      if (msg.type !== "studio.gate.submit") {
        return;
      }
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
    return () => {
      window.removeEventListener("message", onMessage);
    };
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
    <div className="space-y-4">
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold tracking-tight">等你拍板确认</h2>
            <p className="text-xs gs-text-muted">
              需要拿主意 {filteredBlockers.length} 项 · 等你验收效果{" "}
              {filteredGates.length} 项
            </p>
          </div>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs"
        >
          {actionError}
        </div>
      )}

      {totalCount === 0 ? (
        <div className="gs-card rounded-3xl border border-dashed p-10 text-center">
          <StudioIcon name="check-circle" size="2xl" tone="success" className="mx-auto mb-2.5" />
          <p className="text-sm font-semibold">
            当前没有等待你拍板的内容
          </p>
          <p className="mt-1 text-xs gs-text-muted">
            当 AI 做完重要阶段并上传了效果图/试玩画面，或者遇到需要你做决定的问题时，会自动出现到这里。
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredBlockers.map((blocker) => {
            const busy = Boolean(busyIds[blocker.id]);
            return (
              <article
                key={blocker.id}
                data-testid={`blocker-card-${blocker.id}`}
                className="gs-editorial-card gs-editorial-card-danger rounded-2xl p-5 pl-6 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="gs-badge gs-badge-danger px-2.5 py-0.5">
                        <StudioIcon name="alert-triangle" size="xs" />
                        需要拍板 · {BLOCKER_CATEGORY_LABELS[blocker.category]}
                      </span>
                      <span
                        title={blocker.projectName}
                        className="gs-badge gs-badge-neutral gs-badge-clamp max-w-[180px] px-2 py-0.5 font-medium"
                      >
                        {blocker.projectName}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 text-[11px] font-medium ${priorityBadgeClass(
                          blocker.taskPriority,
                        )}`}
                      >
                        {blocker.taskPriority.toUpperCase()}
                      </span>
                    </div>
                    <h3 className="text-sm sm:text-[15px] font-semibold tracking-[-0.01em]">
                      {blocker.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => openTaskInspector(blocker.taskId)}
                      className="text-xs text-[var(--gs-accent)] hover:underline text-left"
                    >
                      任务：{blocker.taskTitle}
                    </button>
                  </div>
                  <span className="text-[11px] gs-text-muted tabular-nums">
                    {formatTimeShort(blocker.createdAt)}
                  </span>
                </div>

                {blocker.detailMd && (
                  <div className="gs-surface-subtle rounded-xl border p-3 text-xs whitespace-pre-wrap">
                    {blocker.detailMd}
                  </div>
                )}

                {blocker.suggestedOptions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {blocker.suggestedOptions.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() =>
                          setResolutionNotes((prev) => ({
                            ...prev,
                            [blocker.id]: opt,
                          }))
                        }
                        className="gs-btn-ghost rounded-lg border px-2.5 py-1 text-xs"
                      >
                        建议：{opt}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2">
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
                    placeholder="告诉 AI 你的决定..."
                    className="gs-input flex-1 rounded-xl border px-3 py-2 text-xs"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openTaskChat(blocker.taskId)}
                      className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium"
                    >
                      <StudioIcon name="message" size="sm" />
                      <span>进对话细聊</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleResolveBlocker(blocker.id)}
                      className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
                    >
                      <StudioIcon name="check-circle" size="sm" />
                      <span>标记解决</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}

          {filteredGates.map((gate) => {
            const busy = Boolean(busyIds[gate.id]);
            const capturedPayload = gatePayloads[gate.id];
            return (
              <article
                key={gate.id}
                data-testid={`gate-card-${gate.id}`}
                className="gs-editorial-card gs-editorial-card-warning rounded-2xl p-5 pl-6 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="gs-badge gs-badge-warning px-2.5 py-0.5">
                        <StudioIcon name="shield-alert" size="xs" />
                        等你确认 · {GATE_TYPE_LABELS[gate.gateType]}
                      </span>
                      <span
                        title={gate.projectName}
                        className="gs-badge gs-badge-neutral gs-badge-clamp max-w-[180px] px-2 py-0.5 font-medium"
                      >
                        {gate.projectName}
                      </span>
                      <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px]">
                        {gate.onApprove === "complete_task"
                          ? "满意即完成"
                          : "满意后继续下一步"}
                      </span>
                    </div>
                    <h3 className="text-sm sm:text-[15px] font-semibold tracking-[-0.01em]">
                      {gate.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => openTaskInspector(gate.taskId)}
                      className="text-xs text-[var(--gs-accent)] hover:underline text-left"
                    >
                      任务：{gate.taskTitle}
                    </button>
                  </div>
                  <span className="text-[11px] gs-text-muted tabular-nums">
                    {formatTimeShort(gate.createdAt)}
                  </span>
                </div>

                {gate.summaryMd && (
                  <p className="text-xs gs-text-muted whitespace-pre-wrap leading-relaxed">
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
                              className="gs-surface-subtle rounded-xl border p-3 text-xs gs-text-muted"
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
                  <div className="gs-callout gs-callout-info rounded-xl p-2.5 text-xs">
                    <span className="font-semibold">
                      已捕获沙箱交互回传数据：
                    </span>
                    <code className="ml-1 font-mono text-[11px] break-all">
                      {JSON.stringify(capturedPayload)}
                    </code>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2 pt-1">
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
                    placeholder="觉得哪里还不够好？写下你的修改意见..."
                    className="gs-input flex-1 rounded-xl border px-3 py-2 text-xs"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleDecideGate(gate.id, "changes_requested")
                      }
                      className="gs-callout gs-callout-danger inline-flex items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-medium disabled:opacity-50"
                    >
                      <StudioIcon name="retry" size="sm" />
                      <span>打回修改</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDecideGate(gate.id, "approved")}
                      className="gs-btn-primary inline-flex items-center gap-1 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
                    >
                      <StudioIcon name="check-circle" size="sm" />
                      <span>通过</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
