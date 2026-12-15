import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from "react";
import { StudioIcon } from "./icons";
import type {
  Discussion,
  DiscussionAttachment,
  DiscussionMessage,
  DiscussionMode,
} from "@gamestudio/protocol";
import {
  ApiError,
  api,
  discussionAttachmentUrl,
} from "../lib/api";
import {
  DISCUSSION_MODE_LABELS,
  DISCUSSION_STATUS_LABELS,
  formatBytes,
  formatTimeShort,
} from "../lib/format";
import { useStudio } from "../lib/store";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import { MarkdownContent } from "./MarkdownContent";
import { StudioSelect } from "./ui/StudioSelect";

export function DiscussionsView() {
  const {
    discussions,
    selectedDiscussionId,
    setSelectedDiscussionId,
    discussionDeltasById,
    discussionVersionById,
    clearDiscussionDeltas,
    projects,
    selectedProjectId,
    skills,
    runners,
    can,
    refreshDiscussions,
    refreshCatalog,
    refreshProjectDag,
    setLaunchWorkflowModalState,
    setSelectedProjectId,
    setActiveTab,
    openTaskInspector,
  } = useStudio();

  const [detail, setDetail] = useState<{
    discussion: Discussion;
    messages: DiscussionMessage[];
    attachments: DiscussionAttachment[];
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newProjectId, setNewProjectId] = useState<string>("");
  const [newTopicMd, setNewTopicMd] = useState("");
  const [newMode, setNewMode] = useState<DiscussionMode>("readonly_plan");
  const [newCapIds, setNewCapIds] = useState<string[]>([]);
  const [newAgentId, setNewAgentId] = useState("");

  const [composerText, setComposerText] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<
    DiscussionAttachment[]
  >([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);

  const [summaryDraft, setSummaryDraft] = useState("");
  const [savingSummary, setSavingSummary] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});

  const [promoteTaskOpen, setPromoteTaskOpen] = useState(false);
  const [promoteTaskTitle, setPromoteTaskTitle] = useState("");
  const [promoteTaskProjectId, setPromoteTaskProjectId] = useState("");
  const [saveCapOpen, setSaveCapOpen] = useState(false);
  const [saveCapName, setSaveCapName] = useState("");
  const [saveCapSlug, setSaveCapSlug] = useState("");

  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    items: MediaLightboxItem[];
    index: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredDiscussions = useMemo(
    () =>
      selectedProjectId === "all"
        ? discussions
        : discussions.filter(
            (d) => d.projectId === selectedProjectId || d.projectId === null,
          ),
    [discussions, selectedProjectId],
  );

  useEffect(() => {
    if (!selectedDiscussionId && filteredDiscussions[0]) {
      setSelectedDiscussionId(filteredDiscussions[0].id);
    }
  }, [filteredDiscussions, selectedDiscussionId, setSelectedDiscussionId]);

  const activeId =
    selectedDiscussionId &&
    filteredDiscussions.some((d) => d.id === selectedDiscussionId)
      ? selectedDiscussionId
      : (filteredDiscussions[0]?.id ?? null);

  const discVersion = activeId ? (discussionVersionById[activeId] ?? 0) : 0;

  const loadDetail = useCallback(
    async (id: string) => {
      setLoadingDetail(true);
      try {
        const res = await api.getDiscussion(id);
        setDetail(res);
        setSummaryDraft(res.discussion.summaryMd);
        if (!res.discussion.activeRunId) {
          clearDiscussionDeltas(id);
        }
      } catch (err) {
        setErrorMsg(
          err instanceof ApiError ? err.message : "加载方案讨论详情失败",
        );
      } finally {
        setLoadingDetail(false);
      }
    },
    [clearDiscussionDeltas],
  );

  useEffect(() => {
    if (!activeId) {
      setDetail(null);
      return;
    }
    void loadDetail(activeId);
  }, [activeId, discVersion, loadDetail]);

  const activeDiscussion = detail?.discussion ?? null;
  const liveDeltas = activeId ? (discussionDeltasById[activeId] ?? []) : [];
  const canDiscuss = can(
    "discuss",
    activeDiscussion?.projectId ?? undefined,
  );
  const canTaskManage = can("task_manage");
  const canCapManage = can("capability_manage");

  const availableAgents = useMemo(() => {
    const set = new Set<string>();
    for (const r of runners) {
      if (r.status === "online") {
        for (const a of r.installedAgents) set.add(a);
      }
    }
    for (const r of runners) {
      for (const a of r.installedAgents) set.add(a);
    }
    return Array.from(set);
  }, [runners]);

  const handleOpenCreate = () => {
    setNewTitle("");
    setNewProjectId(
      selectedProjectId !== "all" ? selectedProjectId : (projects[0]?.id ?? ""),
    );
    setNewTopicMd("");
    setNewMode("readonly_plan");
    setNewCapIds(skills[0] ? [skills[0].id] : []);
    setNewAgentId("");
    setErrorMsg(null);
    setCreateOpen(true);
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setErrorMsg(null);
    try {
      const res = await api.createDiscussion({
        title: newTitle.trim(),
        projectId: newProjectId || null,
        topicMd: newTopicMd.trim(),
        mode: newMode,
        capabilityIds: newCapIds,
        preferredAgentId: newAgentId.trim() || null,
      });
      await refreshDiscussions();
      setSelectedDiscussionId(res.discussion.id);
      setCreateOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "创建讨论失败");
    }
  };

  const handleToggleCapability = async (capId: string) => {
    if (!activeDiscussion || !canDiscuss) return;
    const next = activeDiscussion.capabilityIds.includes(capId)
      ? activeDiscussion.capabilityIds.filter((id) => id !== capId)
      : [...activeDiscussion.capabilityIds, capId];
    const res = await api.updateDiscussion(activeDiscussion.id, {
      capabilityIds: next,
    });
    setDetail((prev) =>
      prev ? { ...prev, discussion: res.discussion } : prev,
    );
  };

  const handleModeChange = async (mode: DiscussionMode) => {
    if (!activeDiscussion || !canDiscuss) return;
    const res = await api.updateDiscussion(activeDiscussion.id, { mode });
    setDetail((prev) =>
      prev ? { ...prev, discussion: res.discussion } : prev,
    );
  };

  const handleAgentChange = async (agentId: string) => {
    if (!activeDiscussion || !canDiscuss) return;
    const res = await api.updateDiscussion(activeDiscussion.id, {
      preferredAgentId: agentId || null,
    });
    setDetail((prev) =>
      prev ? { ...prev, discussion: res.discussion } : prev,
    );
  };

  const uploadFiles = async (files: File[]) => {
    if (!activeDiscussion || files.length === 0) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const uploaded: DiscussionAttachment[] = [];
      for (const f of files) {
        const att = await api.uploadDiscussionAttachment(
          activeDiscussion.id,
          f,
        );
        uploaded.push(att);
      }
      setPendingAttachments((prev) => [...prev, ...uploaded]);
      await loadDetail(activeDiscussion.id);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "上传附件失败");
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const files: File[] = [];
    for (const item of items) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void uploadFiles(files);
    }
  };

  const handleSendMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (
      !activeDiscussion ||
      (!composerText.trim() && pendingAttachments.length === 0) ||
      sending
    ) {
      return;
    }
    setSending(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await api.sendDiscussionMessage(activeDiscussion.id, {
        bodyMd: composerText.trim(),
        attachmentIds: pendingAttachments.map((a) => a.id),
      });
      setComposerText("");
      setPendingAttachments([]);
      if (res.warning) {
        setFeedback(res.warning);
      }
      await loadDetail(activeDiscussion.id);
      await refreshDiscussions();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "发送讨论消息失败");
    } finally {
      setSending(false);
    }
  };

  const handleCancelGeneration = async () => {
    if (!activeDiscussion) return;
    try {
      await api.cancelDiscussionRun(activeDiscussion.id);
      await loadDetail(activeDiscussion.id);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "停止失败");
    }
  };

  const handleSaveSummary = async () => {
    if (!activeDiscussion) return;
    setSavingSummary(true);
    try {
      const res = await api.updateDiscussion(activeDiscussion.id, {
        summaryMd: summaryDraft,
      });
      setDetail((prev) =>
        prev ? { ...prev, discussion: res.discussion } : prev,
      );
      setFeedback("方案结论草稿已保存");
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "保存失败");
    } finally {
      setSavingSummary(false);
    }
  };

  const handlePromoteTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDiscussion) return;
    setErrorMsg(null);
    try {
      const res = await api.promoteDiscussionToTask(activeDiscussion.id, {
        projectId: promoteTaskProjectId || activeDiscussion.projectId || undefined,
        title: promoteTaskTitle.trim() || activeDiscussion.title,
        requireFinalGate: true,
      });
      setPromoteTaskOpen(false);
      await Promise.all([
        loadDetail(activeDiscussion.id),
        refreshDiscussions(),
        refreshProjectDag(res.task.projectId),
      ]);
      setFeedback(`已转化为看板任务「${res.task.title}」`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "转化为任务失败");
    }
  };

  const handleSaveCapability = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDiscussion) return;
    setErrorMsg(null);
    try {
      const res = await api.saveDiscussionAsCapability(activeDiscussion.id, {
        name: saveCapName.trim(),
        slug: saveCapSlug.trim(),
        scope: activeDiscussion.projectId ? "project" : "studio",
        projectId: activeDiscussion.projectId,
      });
      setSaveCapOpen(false);
      await refreshCatalog();
      setFeedback(`已沉淀为能力包「${res.skill.name}」`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "保存能力包失败");
    }
  };

  const streamingAssistantText = useMemo(
    () =>
      liveDeltas
        .filter((d) => d.eventKind === "assistant_delta" && d.text)
        .map((d) => d.text)
        .join(""),
    [liveDeltas],
  );
  const streamingTools = useMemo(
    () =>
      liveDeltas.filter(
        (d) =>
          d.eventKind === "tool_use" ||
          d.eventKind === "tool_result" ||
          d.eventKind === "thinking_summary",
      ),
    [liveDeltas],
  );

  return (
    <div className="gs-discussions-container space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-[var(--gs-text)] flex items-center gap-2">
            <StudioIcon name="lightbulb" size="lg" tone="warning" />
            <span>方案讨论室</span>
          </h1>
          <p className="text-xs gs-text-muted">
            不用建任务表单，直接挂好能力包跟 AI 聊想法、看源码/截图定方案，满意后一键启动工作流
          </p>
        </div>
        {can("discuss") && (
          <button
            type="button"
            data-testid="new-discussion-button"
            onClick={handleOpenCreate}
            className="inline-flex items-center gap-1.5 rounded-xl gs-btn-primary px-3.5 py-2 text-xs font-semibold "
          >
            <StudioIcon name="plus" size="md" />
            <span>发起方案讨论</span>
          </button>
        )}
      </div>

      {filteredDiscussions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--gs-border)] bg-[var(--gs-surface)] p-10 text-center space-y-3">
          <StudioIcon name="lightbulb" size="2xl" tone="warning" className="mx-auto opacity-80" />
          <div className="text-sm font-semibold text-[var(--gs-text)]">
            还没有进行中的方案讨论
          </div>
          <p className="mx-auto max-w-md text-xs gs-text-muted">
            想探讨新玩法、调整数值机制、或者让 AI 先读一下项目代码再给重构方案？开一个讨论室就能直接聊，确认后再一键转研发流水线。
          </p>
          {can("discuss") && (
            <button
              type="button"
              onClick={handleOpenCreate}
              className="inline-flex items-center gap-1.5 rounded-xl gs-btn-primary px-4 py-2 text-xs font-semibold "
            >
              <StudioIcon name="plus" size="md" />
              <span>开第一个方案讨论</span>
            </button>
          )}
        </div>
      ) : (
        <div className="gs-discussions-grid">
          {/* 左栏：讨论列表 */}
          <div className="min-w-0 space-y-2 max-h-[340px] xl:max-h-[calc(100vh-11rem)] overflow-y-auto overflow-x-hidden pr-1">
            {filteredDiscussions.map((disc) => {
              const selected = activeId === disc.id;
              const projName = disc.projectId
                ? projects.find((p) => p.id === disc.projectId)?.name ?? "项目"
                : "跨项目脑暴";
              return (
                <button
                  key={disc.id}
                  type="button"
                  data-testid={`discussion-item-${disc.id}`}
                  title={disc.title}
                  onClick={() => setSelectedDiscussionId(disc.id)}
                  className={`w-full min-w-0 overflow-hidden rounded-xl border p-3 text-left transition space-y-1.5 ${
                    selected
                      ? "border-[var(--gs-accent)] bg-[var(--gs-surface)]"
                      : "border-[var(--gs-border)] bg-[var(--gs-surface)] hover:border-[var(--gs-border)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 text-[10px] min-w-0">
                    <span title={projName} className="min-w-0 truncate rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[var(--gs-text-secondary)]">
                      {projName}
                    </span>
                    <span
                      className={`shrink-0 inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${
                        disc.activeRunId
                          ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]"
                          : disc.status === "decided"
                            ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]"
                            : "bg-[var(--gs-surface-subtle)] gs-text-muted"
                      }`}
                    >
                      {disc.activeRunId && (
                        <span className="h-1.5 w-1.5 rounded-full gs-dot gs-dot-success gs-dot-breathe shrink-0" />
                      )}
                      {disc.activeRunId
                        ? "思考回复中"
                        : DISCUSSION_STATUS_LABELS[disc.status]}
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-[var(--gs-text)] line-clamp-2 break-words [overflow-wrap:anywhere]">
                    {disc.title}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px] gs-text-muted min-w-0">
                    <span className="truncate">{disc.capabilityIds.length} 个能力包</span>
                    <span className="shrink-0 tabular-nums">{formatTimeShort(disc.updatedAt)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* 中栏：能力包切换条 + 流式 Markdown 对话 */}
          <div className="min-w-0 flex flex-col rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] overflow-hidden min-h-[540px] max-h-[calc(100vh-11rem)]">
            {activeDiscussion && (
              <>
                <div className="border-b border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-[var(--gs-text)] truncate">
                        {activeDiscussion.title}
                      </h2>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[10px] gs-text-muted">
                        <span className="inline-flex items-center gap-1">
                          <StudioIcon name="eye" size="xs" tone="success" />
                          {DISCUSSION_MODE_LABELS[activeDiscussion.mode]}
                        </span>
                        {activeDiscussion.externalSessionId && (
                          <span className="font-mono gs-text-muted">
                            会话: {activeDiscussion.externalSessionId.slice(0, 10)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <StudioSelect
                        ariaLabel="讨论读写模式"
                        size="sm"
                        value={activeDiscussion.mode}
                        disabled={!canDiscuss}
                        onChange={(next) =>
                          void handleModeChange(next as DiscussionMode)
                        }
                        options={[
                          {
                            value: "readonly_plan",
                            label: "只读方案模式 (推荐)",
                          },
                          { value: "editable", label: "允许直接改文件" },
                        ]}
                      />
                      <StudioSelect
                        ariaLabel="讨论使用 CLI"
                        size="sm"
                        value={activeDiscussion.preferredAgentId ?? ""}
                        disabled={!canDiscuss}
                        onChange={(next) => void handleAgentChange(next)}
                        options={[
                          { value: "", label: "自动匹配 CLI" },
                          ...availableAgents.map((a) => ({ value: a, label: a })),
                        ]}
                      />
                    </div>
                  </div>

                  {/* 能力包组合实时切换胶囊 */}
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    <span className="inline-flex items-center gap-1 text-[10px] gs-text-muted mr-1">
                      <StudioIcon name="blocks" size="xs" className="text-[var(--gs-accent)]" />
                      挂载能力包:
                    </span>
                    {skills.map((sk) => {
                      const active = activeDiscussion.capabilityIds.includes(
                        sk.id,
                      );
                      return (
                        <button
                          key={sk.id}
                          type="button"
                          disabled={!canDiscuss}
                          onClick={() => void handleToggleCapability(sk.id)}
                          className={`rounded-full px-2 py-0.5 text-[10px] border transition ${
                            active
                              ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-accent)] font-medium"
                              : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] gs-text-muted hover:border-[var(--gs-border)]"
                          }`}
                        >
                          {sk.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 消息滚动区 */}
                <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-4 space-y-3">
                  {loadingDetail && !detail && (
                    <div className="text-xs gs-text-muted">加载讨论记录...</div>
                  )}

                  {activeDiscussion.topicMd && (
                    <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3 text-xs">
                      <div className="text-[10px] font-semibold uppercase tracking-wider gs-text-muted mb-1">
                        初始讨论主题 / 背景
                      </div>
                      <MarkdownContent
                        content={activeDiscussion.topicMd}
                        context={{
                          surface: "chat",
                          projectId: activeDiscussion.projectId,
                        }}
                      />
                    </div>
                  )}

                  {(detail?.messages ?? []).map((msg) => {
                    const isHuman = msg.senderKind === "human";
                    const isSystem = msg.senderKind === "system";
                    const toolsExpanded = Boolean(expandedTools[msg.id]);
                    return (
                      <div
                        key={msg.id}
                        className={`rounded-xl border p-3.5 ${
                          isHuman
                            ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] ml-6"
                            : isSystem
                              ? "border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)]"
                              : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] mr-3"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] mb-1.5">
                          <span className="font-semibold text-[var(--gs-text)]">
                            {msg.senderLabel}
                          </span>
                          <span className="text-[10px] gs-text-muted tabular-nums">
                            {formatTimeShort(msg.createdAt)}
                          </span>
                        </div>

                        {msg.toolEvents && msg.toolEvents.length > 0 && (
                          <div className="mb-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)]">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedTools((prev) => ({
                                  ...prev,
                                  [msg.id]: !toolsExpanded,
                                }))
                              }
                              className="flex w-full items-center justify-between px-2.5 py-1.5 text-[11px] gs-text-muted hover:text-[var(--gs-text)]"
                            >
                              <span className="inline-flex items-center gap-1.5">
                                {toolsExpanded ? (
                                  <StudioIcon name="chevron-down" size="xs" />
                                ) : (
                                  <StudioIcon name="chevron-right" size="xs" />
                                )}
                                <StudioIcon name="wrench" size="xs" className="text-[var(--gs-accent)]" />
                                <span>
                                  查看工程调研过程（{msg.toolEvents.length} 步）
                                </span>
                              </span>
                            </button>
                            {toolsExpanded && (
                              <div className="border-t border-[var(--gs-border)] px-2.5 py-2 space-y-1 text-[10px] font-mono gs-text-muted max-h-48 overflow-y-auto">
                                {msg.toolEvents.map((ev, idx) => (
                                  <div key={idx}>
                                    [{ev.eventKind}] {ev.toolName ?? ""}{" "}
                                    {ev.text ?? ""}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <MarkdownContent
                          content={msg.bodyMd}
                          context={{
                            surface: "chat",
                            projectId: activeDiscussion.projectId,
                          }}
                        />

                        {msg.attachmentIds.length > 0 && (() => {
                          const resolvedAtts = msg.attachmentIds
                            .map((attId) =>
                              detail?.attachments.find((a) => a.id === attId),
                            )
                            .filter((a): a is NonNullable<typeof a> => Boolean(a));
                          const imageGallery: MediaLightboxItem[] = resolvedAtts
                            .filter((a) => a.isImage)
                            .map((att) => ({
                              id: `disc-att:${att.id}`,
                              src: discussionAttachmentUrl(
                                activeDiscussion.id,
                                att.id,
                              ),
                              alt: att.name,
                              title: att.name,
                              sourcePath: att.name,
                              sourceLabel: "讨论附件",
                              mimeType: att.mimeType,
                              sizeBytes: att.sizeBytes,
                            }));
                          return (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {resolvedAtts.map((att) => {
                                const url = discussionAttachmentUrl(
                                  activeDiscussion.id,
                                  att.id,
                                );
                                if (att.isImage) {
                                  const imgIdx = imageGallery.findIndex(
                                    (g) => g.id === `disc-att:${att.id}`,
                                  );
                                  const item = imageGallery[imgIdx]!;
                                  return (
                                    <InlineMediaThumbnail
                                      key={att.id}
                                      item={item}
                                      variant="compact"
                                      className="max-w-[180px]"
                                      onOpen={() =>
                                        setLightboxState({
                                          items: imageGallery,
                                          index: Math.max(0, imgIdx),
                                        })
                                      }
                                    />
                                  );
                                }
                                return (
                                  <a
                                    key={att.id}
                                    href={url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 py-1 text-[11px] text-[var(--gs-accent)]"
                                  >
                                    <StudioIcon name="paperclip" size="xs" />
                                    {att.name}
                                  </a>
                                );
                              })}
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })}

                  {/* 流式实时输出气泡 */}
                  {(activeDiscussion.activeRunId || liveDeltas.length > 0) && (
                    <div
                      data-testid="discussion-live-stream"
                      className="rounded-xl border border-[var(--gs-accent)] bg-[var(--gs-surface-subtle)] p-3.5 mr-3 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11px] text-[var(--gs-accent)]">
                        <span className="font-semibold">
                          AI 正在结合能力包调研与起草方案...
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCancelGeneration()}
                          className="gs-btn-danger inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px]"
                        >
                          <StudioIcon name="stop-alert" size="xs" />
                          停止生成
                        </button>
                      </div>
                      {streamingTools.length > 0 && (
                        <div className="text-[10px] font-mono gs-text-muted">
                          最近动作：
                          {streamingTools[streamingTools.length - 1]?.toolName ||
                            streamingTools[streamingTools.length - 1]?.eventKind}
                        </div>
                      )}
                      {streamingAssistantText && (
                        <MarkdownContent
                          content={streamingAssistantText}
                          context={{
                            surface: "chat",
                            projectId: activeDiscussion.projectId,
                          }}
                        />
                      )}
                    </div>
                  )}
                </div>

                {/* 底部输入与传图栏 */}
                <form
                  onSubmit={handleSendMessage}
                  className="border-t border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3 space-y-2"
                >
                  {pendingAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {pendingAttachments.map((att) => (
                        <span
                          key={att.id}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 py-0.5 text-[11px] text-[var(--gs-text)]"
                        >
                          <StudioIcon name="paperclip" size="xs" className="text-[var(--gs-accent)]" />
                          <span>{att.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingAttachments((prev) =>
                                prev.filter((x) => x.id !== att.id),
                              )
                            }
                            className="gs-text-muted hover:gs-status-text-danger"
                          >
                            <StudioIcon name="close" size="xs" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  {feedback && (
                    <div className="text-[11px] gs-status-text-success">{feedback}</div>
                  )}
                  {errorMsg && (
                    <div className="text-[11px] gs-status-text-danger">{errorMsg}</div>
                  )}

                  <div className="flex items-end gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        const files = Array.from(e.target.files ?? []);
                        e.target.value = "";
                        void uploadFiles(files);
                      }}
                    />
                    <button
                      type="button"
                      disabled={!canDiscuss || uploading}
                      onClick={() => fileInputRef.current?.click()}
                      title="上传截图 / 设计稿 / 文档"
                      className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 text-[var(--gs-text-secondary)] hover:border-[var(--gs-accent)] hover:text-[var(--gs-accent)] disabled:opacity-40"
                    >
                      <StudioIcon name="file-up" size="md" />
                    </button>

                    <textarea
                      rows={2}
                      disabled={!canDiscuss || Boolean(activeDiscussion.activeRunId)}
                      value={composerText}
                      onChange={(e) => setComposerText(e.target.value)}
                      onPaste={handlePaste}
                      placeholder={
                        activeDiscussion.activeRunId
                          ? "等待当前回复输出完成..."
                          : "输入讨论问题，支持 Ctrl/Cmd+V 直接粘贴截图..."
                      }
                      className="flex-1 resize-none rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 py-2 text-xs text-[var(--gs-text)] placeholder:gs-text-muted focus:border-[var(--gs-accent)] focus:outline-none disabled:opacity-50"
                    />

                    <button
                      type="submit"
                      disabled={
                        !canDiscuss ||
                        sending ||
                        Boolean(activeDiscussion.activeRunId) ||
                        (!composerText.trim() && pendingAttachments.length === 0)
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl gs-btn-primary px-4 py-2.5 text-xs font-semibold disabled:opacity-40"
                    >
                      <StudioIcon name="send" size="sm" />
                      <span>发送</span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>

          {/* 右栏：方案结论草稿 + 一键转化落地 */}
          {activeDiscussion && (
            <div className="space-y-3">
              <div className="rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--gs-text)]">
                    方案定稿草稿 (Markdown)
                  </span>
                  {canDiscuss && (
                    <button
                      type="button"
                      disabled={savingSummary}
                      onClick={() => void handleSaveSummary()}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] px-2 py-1 text-[11px] text-[var(--gs-accent)] hover:border-[var(--gs-accent)]"
                    >
                      <StudioIcon name="save" size="xs" />
                      <span>{savingSummary ? "保存中" : "保存"}</span>
                    </button>
                  )}
                </div>
                <textarea
                  rows={8}
                  disabled={!canDiscuss}
                  value={summaryDraft}
                  onChange={(e) => setSummaryDraft(e.target.value)}
                  placeholder="整理或粘贴最终拍板的方案结论；一键转工作流或任务时会自动带入这里的内容（留空则默认取 AI 最新一条完整方案）。"
                  className="w-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[11px] text-[var(--gs-text)] placeholder:gs-text-muted focus:border-[var(--gs-accent)] focus:outline-none"
                />
              </div>

              {/* 一键转化操作区 */}
              <div className="rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3.5 space-y-2 text-xs">
                <div className="font-semibold text-[var(--gs-text)] flex items-center gap-1.5">
                  <StudioIcon name="rocket" size="sm" className="text-[var(--gs-accent)]" />
                  <span>一键落地转化</span>
                </div>

                {canTaskManage && (
                  <>
                    <button
                      type="button"
                      data-testid="promote-workflow-button"
                      onClick={() =>
                        setLaunchWorkflowModalState({
                          open: true,
                          projectId:
                            activeDiscussion.projectId ??
                            (selectedProjectId !== "all"
                              ? selectedProjectId
                              : undefined),
                          title: activeDiscussion.title,
                          goalMd: summaryDraft.trim() || undefined,
                          sourceDiscussionId: activeDiscussion.id,
                        })
                      }
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl gs-btn-primary px-3 py-2 font-semibold "
                    >
                      <StudioIcon name="play" size="sm" />
                      <span>按工作流流水线启动</span>
                    </button>

                    <button
                      type="button"
                      data-testid="promote-task-button"
                      onClick={() => {
                        setPromoteTaskTitle(activeDiscussion.title);
                        setPromoteTaskProjectId(
                          activeDiscussion.projectId ?? projects[0]?.id ?? "",
                        );
                        setPromoteTaskOpen(true);
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 font-medium text-[var(--gs-text)] hover:border-[var(--gs-accent)]"
                    >
                      <StudioIcon name="check-circle" size="sm" tone="success" />
                      <span>转为单个研发任务</span>
                    </button>
                  </>
                )}

                {canCapManage && (
                  <button
                    type="button"
                    onClick={() => {
                      setSaveCapName(activeDiscussion.title);
                      setSaveCapSlug(
                        `cap-${Date.now().toString(36).slice(-5)}`,
                      );
                      setSaveCapOpen(true);
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 font-medium text-[var(--gs-text-secondary)] hover:border-[var(--gs-accent)]"
                  >
                    <StudioIcon name="bookmark-plus" size="sm" className="text-[var(--gs-accent)]" />
                    <span>沉淀为能力包</span>
                  </button>
                )}

                {(activeDiscussion.promotedTaskId ||
                  activeDiscussion.promotedWorkflowRunId) && (
                  <div className="pt-1 border-t border-[var(--gs-border)] space-y-1 text-[11px]">
                    {activeDiscussion.promotedTaskId && (
                      <button
                        type="button"
                        onClick={() =>
                          openTaskInspector(activeDiscussion.promotedTaskId!)
                        }
                        className="text-[var(--gs-accent)] hover:underline block"
                      >
                        查看已转化任务 →
                      </button>
                    )}
                    {activeDiscussion.promotedWorkflowRunId && (
                      <button
                        type="button"
                        onClick={() => {
                          if (activeDiscussion.projectId) {
                            setSelectedProjectId(activeDiscussion.projectId);
                          }
                          setActiveTab("workflows");
                        }}
                        className="gs-status-text-success hover:underline block"
                      >
                        查看已启动流水线 →
                      </button>
                    )}
                  </div>
                )}
              </div>

              {(detail?.attachments ?? []).length > 0 && (
                <div className="rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3.5 space-y-2 text-xs">
                  <div className="font-semibold text-[var(--gs-text)]">
                    参考附件 ({detail!.attachments.length})
                  </div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {detail!.attachments.map((att) => (
                      <a
                        key={att.id}
                        href={discussionAttachmentUrl(
                          activeDiscussion.id,
                          att.id,
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--gs-text-secondary)] hover:border-[var(--gs-accent)]"
                      >
                        <span className="truncate">{att.name}</span>
                        <span className="text-[10px] gs-text-muted shrink-0 ml-2">
                          {formatBytes(att.sizeBytes)}
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 新建方案讨论弹窗 */}
      {createOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleCreate}
            className="gs-surface-elevated gs-modal-panel w-full max-w-lg rounded-2xl border p-5 space-y-3.5 text-xs"
          >
            <div className="flex items-center justify-between border-b border-[var(--gs-border)] pb-3">
              <div className="font-bold text-sm text-[var(--gs-text)]">
                新建方案讨论室
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1 gs-text-muted hover:bg-[var(--gs-surface-subtle)]"
              >
                <StudioIcon name="close" size="md" />
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] gs-text-muted">讨论主题 *</span>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="例如：评估冰霜减速塔的叠加逻辑与性能开销"
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)]"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <span className="text-[11px] gs-text-muted">关联项目</span>
                <StudioSelect
                  ariaLabel="关联项目"
                  value={newProjectId}
                  onChange={(next) => setNewProjectId(next)}
                  className="w-full"
                  options={[
                    { value: "", label: "跨项目 / 通用创意讨论" },
                    ...projects.map((p) => ({ value: p.id, label: p.name })),
                  ]}
                />
              </div>

              <div className="space-y-1">
                <span className="text-[11px] gs-text-muted">工作模式</span>
                <StudioSelect
                  ariaLabel="工作模式"
                  value={newMode}
                  onChange={(next) => setNewMode(next as DiscussionMode)}
                  className="w-full"
                  options={[
                    {
                      value: "readonly_plan",
                      label: "只读查代码出方案 (不改文件)",
                    },
                    { value: "editable", label: "允许直接修改本地文件" },
                  ]}
                />
              </div>
            </div>

            <div>
              <div className="text-[11px] gs-text-muted mb-1.5">
                初始挂载能力包（讨论过程中随时可切换）
              </div>
              <div className="flex flex-wrap gap-1.5">
                {skills.map((sk) => {
                  const active = newCapIds.includes(sk.id);
                  return (
                    <button
                      key={sk.id}
                      type="button"
                      onClick={() =>
                        setNewCapIds((prev) =>
                          active
                            ? prev.filter((id) => id !== sk.id)
                            : [...prev, sk.id],
                        )
                      }
                      className={`rounded-full px-2.5 py-0.5 text-[11px] border ${
                        active
                          ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-accent)]"
                          : "border-[var(--gs-border)] gs-text-muted"
                      }`}
                    >
                      {sk.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] gs-text-muted">
                初始背景/想法（可选）
              </span>
              <textarea
                rows={3}
                value={newTopicMd}
                onChange={(e) => setNewTopicMd(e.target.value)}
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)]"
              />
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--gs-border)]">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-[var(--gs-border)] px-4 py-2 text-[var(--gs-text-secondary)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg gs-btn-primary px-5 py-2 font-semibold "
              >
                进入讨论室
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 转为单任务弹窗 */}
      {promoteTaskOpen && activeDiscussion && (
        <div
          role="dialog"
          aria-modal="true"
          className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handlePromoteTask}
            className="gs-surface-elevated gs-modal-panel w-full max-w-md rounded-2xl border p-5 space-y-3 text-xs"
          >
            <div className="font-bold text-[var(--gs-text)]">转为看板正式研发任务</div>
            <div className="space-y-1">
              <span className="text-[11px] gs-text-muted">归属项目 *</span>
              <StudioSelect
                ariaLabel="归属项目"
                required
                value={promoteTaskProjectId}
                onChange={(next) => setPromoteTaskProjectId(next)}
                className="w-full"
                options={projects.map((p) => ({ value: p.id, label: p.name }))}
              />
            </div>
            <label className="block space-y-1">
              <span className="text-[11px] gs-text-muted">任务标题 *</span>
              <input
                type="text"
                required
                value={promoteTaskTitle}
                onChange={(e) => setPromoteTaskTitle(e.target.value)}
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPromoteTaskOpen(false)}
                className="rounded-lg border border-[var(--gs-border)] px-3 py-1.5 text-[var(--gs-text-secondary)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg gs-btn-primary px-4 py-1.5 font-semibold "
              >
                确认派发到看板
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 沉淀为能力包弹窗 */}
      {saveCapOpen && activeDiscussion && (
        <div
          role="dialog"
          aria-modal="true"
          className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveCapability}
            className="gs-surface-elevated gs-modal-panel w-full max-w-md rounded-2xl border p-5 space-y-3 text-xs"
          >
            <div className="font-bold text-[var(--gs-text)]">将方案结论沉淀为能力包</div>
            <label className="block space-y-1">
              <span className="text-[11px] gs-text-muted">能力包名称 *</span>
              <input
                type="text"
                required
                value={saveCapName}
                onChange={(e) => setSaveCapName(e.target.value)}
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] gs-text-muted">slug *</span>
              <input
                type="text"
                required
                value={saveCapSlug}
                onChange={(e) => setSaveCapSlug(e.target.value)}
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 font-mono text-[var(--gs-text)]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSaveCapOpen(false)}
                className="rounded-lg border border-[var(--gs-border)] px-3 py-1.5 text-[var(--gs-text-secondary)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg gs-btn-primary px-4 py-1.5 font-semibold "
              >
                保存进能力包库
              </button>
            </div>
          </form>
        </div>
      )}
      <MediaLightbox
        open={Boolean(lightboxState)}
        items={lightboxState?.items ?? []}
        index={lightboxState?.index ?? 0}
        onIndexChange={(next) =>
          setLightboxState((prev) => (prev ? { ...prev, index: next } : null))
        }
        onClose={() => setLightboxState(null)}
      />
    </div>
  );
}
