import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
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
  formatBytes,
  formatTimeShort,
} from "../lib/format";
import { useStudio } from "../lib/store";
import { useStudioCol2Store } from "../lib/v3/studio-col2-store";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import { MarkdownContent } from "./MarkdownContent";
import {
  fromDiscussionMessages,
  useChatOutlineScrollSpy,
} from "../lib/chat-outline";
import { ChatTurnMinimapOutline } from "./chat/ChatTurnMinimapOutline";
import { ComposerAttachmentBar } from "./chat/ComposerAttachmentBar";
import { UnifiedChatComposer } from "./chat/UnifiedChatComposer";
import { UnifiedChatHeader } from "./chat/UnifiedChatHeader";
import {
  UNIFIED_USER_BUBBLE_CLASS,
  UnifiedMessageStream,
} from "./chat/UnifiedMessageStream";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { EmptyState } from "./ui/EmptyState";
import { FilterTrigger } from "./ui/FilterTrigger";
import { IconActionButton } from "./ui/IconActionButton";
import { Menu, type MenuItem } from "./ui/Menu";
import { StatusDot } from "./ui/StatusDot";
import { StudioSelect } from "./ui/StudioSelect";
import "../styles/v3/settings-global-v2.css";

function DownwardModalPopover({
  open,
  anchorRef,
  onClose,
  width = 288,
  maxHeight = 260,
  ariaLabel,
  testId,
  children,
}: {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  width?: number;
  maxHeight?: number;
  ariaLabel: string;
  testId?: string;
  children: ReactNode;
}) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [style, setStyle] = useState<CSSProperties>({
    position: "fixed",
    left: 8,
    top: 80,
    width,
    maxHeight,
    zIndex: 90,
  });

  const syncPosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor || typeof window === "undefined") return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    const targetWidth = Math.min(width, Math.max(192, vw - 16));
    const left = Math.max(8, Math.min(rect.left, vw - targetWidth - 8));
    const spaceBelow = vh - rect.bottom - 14;
    const spaceAbove = rect.top - 14;

    if (spaceBelow >= 160 || spaceBelow >= spaceAbove) {
      setStyle({
        position: "fixed",
        left,
        top: Math.max(8, rect.bottom + 6),
        width: targetWidth,
        maxHeight: Math.max(140, Math.min(maxHeight, spaceBelow)),
        zIndex: 90,
        transformOrigin: "top left",
      });
    } else {
      setStyle({
        position: "fixed",
        left,
        bottom: Math.max(8, vh - rect.top + 6),
        width: targetWidth,
        maxHeight: Math.max(140, Math.min(maxHeight, spaceAbove)),
        zIndex: 90,
        transformOrigin: "bottom left",
      });
    }
  }, [anchorRef, maxHeight, width]);

  useLayoutEffect(() => {
    if (!open) return;
    syncPosition();
  }, [open, syncPosition]);

  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        popoverRef.current?.contains(target) ||
        anchorRef.current?.contains(target)
      ) {
        return;
      }
      onCloseRef.current();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    const handleReposition = () => syncPosition();

    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [anchorRef, open, syncPosition]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={ariaLabel}
      data-testid={testId}
      style={style}
      className="gs-ring-hairline-menu overflow-hidden rounded-[12px] bg-[var(--surface-raised,var(--gs-surface-elevated))] p-1.5 shadow-[var(--menu-shadow,var(--gs-shadow-floating))]"
    >
      {children}
    </div>,
    document.body,
  );
}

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
    sendShortcut,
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

  const [createCapPopoverOpen, setCreateCapPopoverOpen] = useState(false);
  const [createCapQuery, setCreateCapQuery] = useState("");
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [mobileOutlineOpen, setMobileOutlineOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const createCapTriggerRef = useRef<HTMLButtonElement | null>(null);
  const agentBtnRef = useRef<HTMLButtonElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const outlineTurnItems = useMemo(
    () => fromDiscussionMessages(detail?.messages ?? []),
    [detail?.messages],
  );
  const activeOutlineId = useChatOutlineScrollSpy({
    containerRef: scrollRef,
    items: outlineTurnItems,
    enabled: outlineTurnItems.length >= 2,
    pinnedId: highlightedMsgId,
  });
  const handleSelectOutlineTurn = useCallback((turnId: string) => {
    const container = scrollRef.current;
    if (!container) return;
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(turnId)
        : turnId.replace(/["\\]/g, "\\$&");
    const target = container.querySelector<HTMLElement>(
      `[data-outline-turn-id="${escaped}"]`,
    );
    target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    setHighlightedMsgId(turnId);
    if (highlightTimerRef.current !== null) {
      clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedMsgId((cur) => (cur === turnId ? null : cur));
    }, 1800);
  }, []);

  const filteredCreateSkills = useMemo(() => {
    const needle = createCapQuery.trim().toLowerCase();
    if (!needle) return skills;
    return skills.filter((sk) => sk.name.toLowerCase().includes(needle));
  }, [createCapQuery, skills]);

  const selectedCreateCapSummary = useMemo(() => {
    if (newCapIds.length === 0) return "";
    const names = newCapIds
      .map((id) => skills.find((s) => s.id === id)?.name)
      .filter((n): n is string => Boolean(n));
    return names.join("、");
  }, [newCapIds, skills]);

  const filteredDiscussions = useMemo(
    () =>
      selectedProjectId === "all"
        ? (discussions ?? [])
        : (discussions ?? []).filter(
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

  const { createDiscussionNonce } = useStudioCol2Store();
  const lastCreateNonceRef = useRef(createDiscussionNonce);
  useEffect(() => {
    if (createDiscussionNonce !== lastCreateNonceRef.current) {
      lastCreateNonceRef.current = createDiscussionNonce;
      handleOpenCreate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createDiscussionNonce]);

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

  const submitDiscussionMessage = async () => {
    if (
      !activeDiscussion ||
      (!composerText.trim() && pendingAttachments.length === 0) ||
      sending ||
      Boolean(activeDiscussion.activeRunId)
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
    <div
      data-testid="discussions-view"
      className="gs-v3-page-shell gs-discussions-container gs-p5-container"
    >
      <UnifiedChatHeader
        testId="discussions-page-header"
        title={activeDiscussion ? activeDiscussion.title : "方案讨论室"}
        breadcrumbParent={activeDiscussion ? "方案讨论室" : null}
        subtitle={
          activeDiscussion
            ? DISCUSSION_MODE_LABELS[activeDiscussion.mode]
            : null
        }
        actions={
          can("discuss") ? (
            <Button
              variant="primary"
              size="md"
              leadingIcon="plus"
              testId="new-discussion-button"
              onClick={handleOpenCreate}
            >
              新建讨论
            </Button>
          ) : undefined
        }
      />
      <div className="gs-v3-page-scroll space-y-4 p-4 sm:p-5 flex flex-col">

      {filteredDiscussions.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-12">
          <EmptyState
            icon="lightbulb"
            title="还没有进行中的方案讨论"
            description="探讨新玩法、调整数值机制，或让 AI 先读项目代码再给方案；定稿后一键转研发流水线。"
            primaryAction={
              can("discuss")
                ? {
                    label: "新建讨论",
                    icon: "plus",
                    onClick: handleOpenCreate,
                  }
                : undefined
            }
          />
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col gap-3">
          {/* 移动端紧凑讨论切换条（桌面端由 Col 2 统一承载，彻底消除嵌套侧栏） */}
          <div
            data-testid="discussions-mobile-picker"
            className="flex gap-1.5 overflow-x-auto pb-1 lg:hidden"
          >
            {filteredDiscussions.map((disc) => {
              const selected = activeId === disc.id;
              return (
                <button
                  key={disc.id}
                  type="button"
                  data-testid={`discussion-item-${disc.id}`}
                  onClick={() => setSelectedDiscussionId(disc.id)}
                  className={`inline-flex h-[32px] max-w-[220px] shrink-0 items-center gap-1.5 rounded-[8px] border-0 px-2.5 text-[12px] font-medium transition-colors ${
                    selected
                      ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                      : "bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]"
                  }`}
                >
                  {disc.activeRunId ? (
                    <StatusDot tone="success" size={5} pulse />
                  ) : null}
                  <span className="truncate">{disc.title}</span>
                </button>
              );
            })}
          </div>

          <div
            data-testid="discussions-workspace-layout"
            className="gs-p5-discussions-grid flex-1 min-h-0"
          >
            {/* 主栏：能力包切换条 + 流式 Markdown 对话 */}
            <div className="min-w-0 flex flex-1 flex-col rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] overflow-hidden min-h-[560px]">
            {loadingDetail && !detail ? (
              <div className="flex flex-1 items-center justify-center gap-2 py-16 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                <StudioIcon name="loader" size="md" spin />
                <span>加载讨论记录…</span>
              </div>
            ) : activeDiscussion && (
              <>
                <div className="gs-hairline-b flex items-center justify-between gap-2 bg-[var(--page-canvas,var(--gs-surface))] px-4 py-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    <span className="inline-flex items-center gap-1 font-medium text-[var(--foreground,var(--gs-text-secondary))]">
                      <StudioIcon
                        name={activeDiscussion.mode === "editable" ? "edit" : "eye"}
                        size="xs"
                        tone={activeDiscussion.mode === "editable" ? "warning" : "muted"}
                      />
                      {DISCUSSION_MODE_LABELS[activeDiscussion.mode]}
                    </span>
                    <span aria-hidden="true" className="opacity-45">·</span>
                    <span>{activeDiscussion.capabilityIds.length} 个能力包</span>
                    {activeDiscussion.externalSessionId && (
                      <>
                        <span aria-hidden="true" className="opacity-45">·</span>
                        <span className="font-mono">
                          会话 {activeDiscussion.externalSessionId.slice(0, 10)}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {outlineTurnItems.length >= 2 ? (
                      <IconActionButton
                        icon="chat-outline"
                        size="md"
                        label="会话大纲"
                        tooltip={false}
                        testId="chat-outline-mobile-trigger"
                        className="sm:hidden"
                        onClick={() => setMobileOutlineOpen(true)}
                      />
                    ) : null}
                    <button
                      ref={agentBtnRef}
                      type="button"
                      disabled={!canDiscuss}
                      onClick={() => setAgentMenuOpen((v) => !v)}
                      className="inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-[12px] font-medium text-[var(--muted-foreground)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:opacity-45"
                    >
                      <StudioIcon name="cpu" size="xs" />
                      <span>{activeDiscussion.preferredAgentId || "自动 CLI"}</span>
                      <StudioIcon name="chevron-down" size="xs" />
                    </button>
                    <Menu
                      open={agentMenuOpen}
                      anchorRef={agentBtnRef}
                      align="end"
                      ariaLabel="选择讨论 CLI"
                      items={[
                        {
                          id: "__auto__",
                          label: "自动匹配 CLI",
                          checked: !activeDiscussion.preferredAgentId,
                          onSelect: () => {
                            setAgentMenuOpen(false);
                            void handleAgentChange("");
                          },
                        },
                        ...availableAgents.map((a) => ({
                          id: a,
                          label: a,
                          checked: activeDiscussion.preferredAgentId === a,
                          onSelect: () => {
                            setAgentMenuOpen(false);
                            void handleAgentChange(a);
                          },
                        })) as MenuItem[],
                      ]}
                      onClose={() => setAgentMenuOpen(false)}
                    />
                  </div>
                </div>

                {/* 消息滚动区 */}
                <UnifiedMessageStream
                  variant="canvas"
                  scrollRef={scrollRef}
                  columnClassName="space-y-4"
                  overlays={
                    <ChatTurnMinimapOutline
                      items={outlineTurnItems}
                      activeId={activeOutlineId}
                      highlightedId={highlightedMsgId}
                      onSelectTurn={handleSelectOutlineTurn}
                      mobileOpen={mobileOutlineOpen}
                      onMobileOpenChange={setMobileOutlineOpen}
                      hideDefaultMobileTrigger
                    />
                  }
                >
                  {activeDiscussion.topicMd && (
                    <div className="rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3.5 py-3 text-xs">
                      <div className="mb-1.5 text-[11px] font-medium text-[var(--muted-foreground)]">
                        初始讨论主题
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
                    const rowBaseClass = isHuman
                      ? "flex flex-col items-end gap-1"
                      : isSystem
                        ? "rounded-[10px] bg-[var(--warning-soft,var(--gs-warning-soft))] px-3.5 py-2.5"
                        : "space-y-1.5";
                    const rowClassName =
                      highlightedMsgId === msg.id
                        ? `${rowBaseClass} gs-message-jump-highlight`
                        : rowBaseClass;
                    return (
                      <div
                        key={msg.id}
                        data-outline-turn-id={isHuman ? msg.id : undefined}
                        data-outline-role={isHuman ? "user" : undefined}
                        className={rowClassName}
                      >
                        <div className={isHuman ? `${UNIFIED_USER_BUBBLE_CLASS} max-w-[86%] sm:max-w-[78%]` : "min-w-0"}>
                          {!isHuman && (
                            <div className="mb-1 flex items-center gap-2 text-[11px]">
                              <span className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">
                                {msg.senderLabel}
                              </span>
                              <span className="text-[11px] text-[var(--muted-foreground)] tabular-nums">
                                {formatTimeShort(msg.createdAt)}
                              </span>
                            </div>
                          )}

                          {msg.toolEvents && msg.toolEvents.length > 0 && (
                            <div className="gs-ring-hairline mb-2 rounded-[8px] bg-[var(--surface,var(--gs-surface))]">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedTools((prev) => ({
                                    ...prev,
                                    [msg.id]: !toolsExpanded,
                                  }))
                                }
                                className="flex w-full items-center justify-between px-2.5 py-1.5 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                              >
                                <span className="inline-flex items-center gap-1.5">
                                  {toolsExpanded ? (
                                    <StudioIcon name="chevron-down" size="xs" />
                                  ) : (
                                    <StudioIcon name="chevron-right" size="xs" />
                                  )}
                                  <StudioIcon name="wrench" size="xs" />
                                  <span>
                                    查看工程调研过程（{msg.toolEvents.length} 步）
                                  </span>
                                </span>
                              </button>
                              {toolsExpanded && (
                                <div className="gs-hairline-t max-h-48 space-y-1 overflow-y-auto px-2.5 py-2 font-mono text-[11px] text-[var(--muted-foreground)]">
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
                        </div>
                        {isHuman && (
                          <span className="text-[11px] text-[var(--muted-foreground)] tabular-nums">
                            {formatTimeShort(msg.createdAt)}
                          </span>
                        )}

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
                                    className="inline-flex items-center gap-1 rounded-[7px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2 py-1 text-[11px] text-[var(--foreground,var(--gs-accent))] hover:bg-[var(--surface-hover)]"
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

                  {/* 流式实时输出气泡（停止钮已统一收口至 UnifiedChatComposer） */}
                  {(activeDiscussion.activeRunId || liveDeltas.length > 0) && (
                    <div
                      data-testid="discussion-live-stream"
                      className="space-y-2 py-1"
                    >
                      <div className="flex items-center gap-2 text-[12px] text-[var(--muted-foreground)]">
                        <StatusDot tone="accent" size={6} pulse />
                        <span className="font-medium text-[var(--foreground)]">
                          AI 正在结合能力包调研与起草方案…
                        </span>
                      </div>
                      {streamingTools.length > 0 && (
                        <div className="font-mono text-[11px] text-[var(--muted-foreground)]">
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
                </UnifiedMessageStream>

                <UnifiedChatComposer
                  variant="canvas"
                  testIdPrefix="discussion"
                  value={composerText}
                  onChange={setComposerText}
                  placeholder={
                    activeDiscussion.activeRunId
                      ? "等待当前回复输出完成…"
                      : "输入讨论问题，支持粘贴截图或挂载能力包…"
                  }
                  action={{
                    sending,
                    disabled: !canDiscuss || uploading,
                    isGenerating: Boolean(activeDiscussion.activeRunId),
                    canSendWhileGenerating: false,
                    canSubmit:
                      canDiscuss &&
                      !activeDiscussion.activeRunId &&
                      Boolean(composerText.trim() || pendingAttachments.length > 0),
                    sendShortcut: sendShortcut ?? "enter",
                  }}
                  onSend={() => void submitDiscussionMessage()}
                  onStop={
                    activeDiscussion.activeRunId
                      ? () => void handleCancelGeneration()
                      : undefined
                  }
                  onPaste={handlePaste}
                  inputNode={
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
                  }
                  slots={{
                    aboveShell:
                      feedback || errorMsg ? (
                        <div className="mb-1.5 space-y-1">
                          {feedback && (
                            <div className="text-[11px] gs-status-text-success">{feedback}</div>
                          )}
                          {errorMsg && (
                            <div className="text-[11px] gs-status-text-danger">{errorMsg}</div>
                          )}
                        </div>
                      ) : null,
                    attachments: {
                      enabled: true,
                      accept: "image+file",
                      allowLinks: false,
                      imageCount: pendingAttachments.length,
                      maxImages: 12,
                      onPickFiles: () => fileInputRef.current?.click(),
                      pendingNode: (
                        <ComposerAttachmentBar
                          files={pendingAttachments.map((att) => ({
                            id: att.id,
                            name: att.name,
                            isImage: att.isImage,
                            previewUrl: att.isImage
                              ? discussionAttachmentUrl(activeDiscussion.id, att.id)
                              : undefined,
                            sizeBytes: att.sizeBytes,
                            status: "ready" as const,
                          }))}
                          onRemoveFile={(id) =>
                            setPendingAttachments((prev) =>
                              prev.filter((x) => x.id !== id),
                            )
                          }
                          testIdPrefix="discussion"
                        />
                      ),
                    },
                    commands: {
                      label: "挂载能力包",
                      hasSelection: activeDiscussion.capabilityIds.length > 0,
                      selectedCount: activeDiscussion.capabilityIds.length,
                      onToggle: () => undefined,
                      multiSelect: {
                        title: `挂载能力包（${activeDiscussion.capabilityIds.length}）`,
                        emptyLabel: "暂无可用能力包",
                        searchable: true,
                        searchPlaceholder: "搜索能力包…",
                        selectedIds: activeDiscussion.capabilityIds,
                        options: skills.map((sk) => ({
                          id: sk.id,
                          label: sk.name,
                          disabled: !canDiscuss,
                        })),
                        onToggle: (id) => void handleToggleCapability(id),
                        subviewTestId: "discussion-capabilities-popover",
                      },
                    },
                    modeOption: {
                      kind: "toggle",
                      label: "允许直接改文件",
                      description: "关闭时仅只读调研并输出方案",
                      icon: "edit",
                      active: activeDiscussion.mode === "editable",
                      activeChipLabel: "可改文件",
                      resetLabel: "切回只读方案模式",
                      tone: "warning",
                      disabled: !canDiscuss,
                      chipTestId: "discussion-mode-chip",
                      onChange: (next) =>
                        void handleModeChange(next ? "editable" : "readonly_plan"),
                    },
                  }}
                />
              </>
            )}
          </div>

          {/* 右栏：方案结论草稿 + 一键转化落地 */}
          {activeDiscussion && (
            <div className="space-y-3">
              <div className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--foreground,var(--gs-text))]">
                    方案定稿草稿
                  </span>
                  {canDiscuss && (
                    <Button
                      variant="ghost"
                      size="sm"
                      leadingIcon="save"
                      disabled={!summaryDraft.trim() && !activeDiscussion.summaryMd}
                      loading={savingSummary}
                      onClick={() => void handleSaveSummary()}
                    >
                      {savingSummary ? "保存中" : "保存"}
                    </Button>
                  )}
                </div>
                <textarea
                  rows={8}
                  disabled={!canDiscuss}
                  value={summaryDraft}
                  onChange={(e) => setSummaryDraft(e.target.value)}
                  placeholder="整理最终拍板的方案结论；转工作流或任务时会自动带入（留空则取 AI 最新方案）。"
                  className="gs-input gs-p5-no-resize w-full rounded-[8px] px-3 py-2 text-[12px] leading-relaxed text-[var(--foreground,var(--gs-text))]"
                />
              </div>

              {/* 一键转化操作区 */}
              <div className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-3.5 space-y-2 text-xs">
                <div className="font-semibold text-[var(--foreground,var(--gs-text))] flex items-center gap-1.5">
                  <StudioIcon name="rocket" size="sm" className="text-[var(--muted-foreground,var(--gs-accent))]" />
                  <span>一键落地转化</span>
                </div>

                {canTaskManage && (
                  <>
                    <Button
                      variant="primary"
                      size="md"
                      fullWidth
                      leadingIcon="play"
                      testId="promote-workflow-button"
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
                    >
                      按工作流启动
                    </Button>

                    <Button
                      variant="ghost"
                      size="md"
                      fullWidth
                      leadingIcon="check-circle"
                      testId="promote-task-button"
                      onClick={() => {
                        setPromoteTaskTitle(activeDiscussion.title);
                        setPromoteTaskProjectId(
                          activeDiscussion.projectId ?? projects[0]?.id ?? "",
                        );
                        setPromoteTaskOpen(true);
                      }}
                    >
                      转为研发任务
                    </Button>
                  </>
                )}

                {canCapManage && (
                  <Button
                    variant="ghost"
                    size="md"
                    fullWidth
                    leadingIcon="bookmark-plus"
                    onClick={() => {
                      setSaveCapName(activeDiscussion.title);
                      setSaveCapSlug(
                        `cap-${Date.now().toString(36).slice(-5)}`,
                      );
                      setSaveCapOpen(true);
                    }}
                  >
                    沉淀为能力包
                  </Button>
                )}

                {(activeDiscussion.promotedTaskId ||
                  activeDiscussion.promotedWorkflowRunId) && (
                  <div className="pt-2 gs-hairline-t space-y-1 text-[11px]">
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
                <div className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-3.5 space-y-2 text-xs">
                  <div className="font-semibold text-[var(--foreground,var(--gs-text))]">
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
                        className="flex items-center justify-between rounded-[7px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 py-1.5 text-[11px] text-[var(--foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover)]"
                      >
                        <span className="truncate">{att.name}</span>
                        <span className="text-[11px] gs-text-muted shrink-0 ml-2">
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
        </div>
      )}

      {/* 新建方案讨论弹窗 */}
      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建方案讨论室"
        size="md"
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button
              type="submit"
              form="discussion-create-form"
              variant="primary"
              size="lg"
            >
              进入讨论室
            </Button>
          </>
        }
      >
        <form id="discussion-create-form" onSubmit={handleCreate} className="space-y-3.5 text-xs">
            <label className="block space-y-1">
              <span className="text-[11px] gs-text-muted">讨论主题 *</span>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="例如：评估冰霜减速塔的叠加逻辑与性能开销"
                className="gs-input w-full rounded-[7px] px-3 py-2 text-[var(--foreground,var(--gs-text))]"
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

            <div className="space-y-1.5">
              <div className="text-[11px] gs-text-muted">
                初始挂载能力包（讨论过程中随时可切换）
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <FilterTrigger
                  ref={createCapTriggerRef}
                  icon="sparkles"
                  label="选择能力包"
                  activeCount={newCapIds.length}
                  open={createCapPopoverOpen}
                  testId="discussion-create-capabilities-trigger"
                  onClear={() => setNewCapIds([])}
                  onClick={() => {
                    setCreateCapQuery("");
                    setCreateCapPopoverOpen((v) => !v);
                  }}
                />
                {selectedCreateCapSummary ? (
                  <span
                    data-testid="discussion-create-capabilities-summary"
                    className="min-w-0 flex-1 truncate text-[11px] gs-text-muted"
                  >
                    {selectedCreateCapSummary}
                  </span>
                ) : null}
              </div>
              <DownwardModalPopover
                open={createCapPopoverOpen}
                anchorRef={createCapTriggerRef}
                onClose={() => setCreateCapPopoverOpen(false)}
                width={288}
                maxHeight={260}
                ariaLabel="选择初始挂载能力包"
                testId="discussion-create-capabilities-popover"
              >
                <div className="space-y-1.5 p-1">
                  {skills.length >= 6 ? (
                    <input
                      type="text"
                      value={createCapQuery}
                      onChange={(e) => setCreateCapQuery(e.target.value)}
                      placeholder="搜索能力包…"
                      aria-label="搜索能力包"
                      className="gs-ring-hairline h-7 w-full rounded-[6px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
                    />
                  ) : null}
                  <div className="max-h-[200px] space-y-0.5 overflow-y-auto gs-scroll-pane">
                    {filteredCreateSkills.length === 0 ? (
                      <div className="px-2 py-3 text-center text-[12px] text-[var(--muted-foreground)]">
                        {skills.length === 0 ? "暂无可用能力包" : "未匹配到能力包"}
                      </div>
                    ) : (
                      filteredCreateSkills.map((sk) => {
                        const active = newCapIds.includes(sk.id);
                        return (
                          <button
                            key={sk.id}
                            type="button"
                            data-testid={`discussion-create-cap-option-${sk.id}`}
                            onClick={() =>
                              setNewCapIds((prev) =>
                                active
                                  ? prev.filter((id) => id !== sk.id)
                                  : [...prev, sk.id],
                              )
                            }
                            className={`flex w-full items-center gap-2 rounded-[8px] border-0 px-2.5 py-1.5 text-left text-[12px] transition ${
                              active
                                ? "bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--foreground)]"
                                : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                            }`}
                          >
                            <input
                              type="checkbox"
                              readOnly
                              tabIndex={-1}
                              checked={active}
                              className="gs-checkbox pointer-events-none"
                            />
                            <span className="min-w-0 truncate font-medium">
                              {sk.name}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </DownwardModalPopover>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] gs-text-muted">
                初始背景/想法（可选）
              </span>
              <textarea
                rows={3}
                value={newTopicMd}
                onChange={(e) => setNewTopicMd(e.target.value)}
                className="gs-input w-full rounded-[7px] px-3 py-2 text-[var(--foreground,var(--gs-text))]"
              />
            </label>
        </form>
      </Dialog>

      {/* 转为单任务弹窗 */}
      <Dialog
        open={Boolean(promoteTaskOpen && activeDiscussion)}
        onClose={() => setPromoteTaskOpen(false)}
        title="转为看板正式研发任务"
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => setPromoteTaskOpen(false)}>
              取消
            </Button>
            <Button
              type="submit"
              form="discussion-promote-task-form"
              variant="primary"
              size="lg"
            >
              确认派发到看板
            </Button>
          </>
        }
      >
        <form id="discussion-promote-task-form" onSubmit={handlePromoteTask} className="space-y-3 text-xs">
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
                className="gs-input w-full rounded-[7px] px-3 py-2 text-[var(--foreground,var(--gs-text))]"
              />
            </label>
        </form>
      </Dialog>

      {/* 沉淀为能力包弹窗 */}
      <Dialog
        open={Boolean(saveCapOpen && activeDiscussion)}
        onClose={() => setSaveCapOpen(false)}
        title="将方案结论沉淀为能力包"
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => setSaveCapOpen(false)}>
              取消
            </Button>
            <Button
              type="submit"
              form="discussion-save-cap-form"
              variant="primary"
              size="lg"
            >
              保存进能力包库
            </Button>
          </>
        }
      >
        <form id="discussion-save-cap-form" onSubmit={handleSaveCapability} className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="text-[11px] gs-text-muted">能力包名称 *</span>
              <input
                type="text"
                required
                value={saveCapName}
                onChange={(e) => setSaveCapName(e.target.value)}
                className="gs-input w-full rounded-[7px] px-3 py-2 text-[var(--foreground,var(--gs-text))]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] gs-text-muted">slug *</span>
              <input
                type="text"
                required
                value={saveCapSlug}
                onChange={(e) => setSaveCapSlug(e.target.value)}
                className="gs-input w-full rounded-[7px] px-3 py-2 font-mono text-[var(--foreground,var(--gs-text))]"
              />
            </label>
        </form>
      </Dialog>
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
    </div>
  );
}
