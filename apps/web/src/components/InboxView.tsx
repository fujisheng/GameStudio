import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  MessageSquare,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { api, type ArtifactRecord } from "../lib/api";
import {
  BLOCKER_CATEGORY_LABELS,
  GATE_TYPE_LABELS,
  formatTimeShort,
  priorityBadgeClass,
} from "../lib/format";
import { useStudio } from "../lib/store";
import { ArtifactPreview } from "./ArtifactPreview";

export function InboxView() {
  const {
    inbox,
    selectedProjectId,
    producerMemberId,
    refreshInbox,
    refreshChats,
    openTaskChat,
    openTaskInspector,
  } = useStudio();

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
      selectedProjectId === "all"
        ? inbox.blockers
        : inbox.blockers.filter((b) => b.projectId === selectedProjectId),
    [inbox.blockers, selectedProjectId],
  );

  const filteredGates = useMemo(
    () =>
      selectedProjectId === "all"
        ? inbox.gates
        : inbox.gates.filter((g) => g.projectId === selectedProjectId),
    [inbox.gates, selectedProjectId],
  );

  // Fetch metadata for all artifactIds attached to pending gates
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

  // Listen for interactive HTML sandbox postMessage payloads (authenticated by origin & iframe source)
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
      setActionError(err instanceof Error ? err.message : "解决卡点失败");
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
      setActionError(err instanceof Error ? err.message : "闸门裁决失败");
    } finally {
      setBusyIds((prev) => ({ ...prev, [gateId]: false }));
    }
  };

  const totalCount = filteredBlockers.length + filteredGates.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base sm:text-lg font-semibold text-slate-100">
            全局收件箱
          </h2>
          <p className="text-xs text-slate-400">
            待解决卡点 {filteredBlockers.length} 项 · 待审批闸门{" "}
            {filteredGates.length} 项
          </p>
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          {actionError}
        </div>
      )}

      {totalCount === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400/70 mb-2" />
          <p className="text-sm font-medium text-slate-200">
            当前没有待处理的卡点或审批闸门
          </p>
          <p className="mt-1 text-xs text-slate-500">
            当 Agent 上报卡点或发起产物审批时，卡片会实时出现在此处。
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
                className="rounded-2xl border border-rose-500/30 bg-slate-900/80 p-4 space-y-3 shadow-lg"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 font-medium text-rose-300 border border-rose-500/30">
                        <AlertTriangle className="h-3 w-3" />
                        卡点 · {BLOCKER_CATEGORY_LABELS[blocker.category]}
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200 font-medium">
                        {blocker.projectName}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${priorityBadgeClass(
                          blocker.taskPriority,
                        )}`}
                      >
                        {blocker.taskPriority.toUpperCase()}
                      </span>
                    </div>
                    <h3 className="text-sm sm:text-base font-semibold text-slate-100">
                      {blocker.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => openTaskInspector(blocker.taskId)}
                      className="text-xs text-cyan-300 hover:underline text-left"
                    >
                      任务：{blocker.taskTitle}
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {formatTimeShort(blocker.createdAt)}
                  </span>
                </div>

                {blocker.detailMd && (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-300 whitespace-pre-wrap">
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
                        className="rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs text-slate-200 hover:border-cyan-500/50 hover:text-cyan-200"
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
                    placeholder="填写解决说明或决策指令..."
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openTaskChat(blocker.taskId)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span>进对话指挥</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleResolveBlocker(blocker.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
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
                className="rounded-2xl border border-amber-500/30 bg-slate-900/80 p-4 space-y-3 shadow-lg"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 font-medium text-amber-300 border border-amber-500/30">
                        <ShieldAlert className="h-3 w-3" />
                        闸门 · {GATE_TYPE_LABELS[gate.gateType]}
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200 font-medium">
                        {gate.projectName}
                      </span>
                      <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-slate-400">
                        {gate.onApprove === "complete_task"
                          ? "通过后结单"
                          : "通过后唤醒续作"}
                      </span>
                    </div>
                    <h3 className="text-sm sm:text-base font-semibold text-slate-100">
                      {gate.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => openTaskInspector(gate.taskId)}
                      className="text-xs text-cyan-300 hover:underline text-left"
                    >
                      任务：{gate.taskTitle}
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {formatTimeShort(gate.createdAt)}
                  </span>
                </div>

                {gate.summaryMd && (
                  <p className="text-xs text-slate-300 whitespace-pre-wrap">
                    {gate.summaryMd}
                  </p>
                )}

                {gate.artifactIds.length > 0 && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {gate.artifactIds.map((artId) => {
                      const art = artifactsById[artId];
                      if (!art) {
                        return (
                          <div
                            key={artId}
                            className="rounded-xl border border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-400"
                          >
                            正在加载产物 {artId}...
                          </div>
                        );
                      }
                      return (
                        <ArtifactPreview
                          key={artId}
                          artifact={art}
                          gateId={gate.id}
                          onRegisterIframe={registerGateIframe}
                        />
                      );
                    })}
                  </div>
                )}

                {capturedPayload && (
                  <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-2.5 text-xs text-cyan-200">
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
                    placeholder="填写审批意见或打回修改要求..."
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleDecideGate(gate.id, "changes_requested")
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>打回修改</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDecideGate(gate.id, "approved")}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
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
