import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  deriveExecutionPhaseFromLegacy,
  isPreparingPhase,
  parseFidelityMandate,
  type CapabilityRunResult,
  type ExecutionTelemetry,
  type ProjectEngineType,
  type SchedulingErrorCategory,
  type Skill,
  type WorkspaceModeV2,
} from "@gamestudio/protocol";
import { ExecutionTelemetryStrip } from "./execution/ExecutionTelemetryStrip";
import { CapabilityCuiPalette } from "./CapabilityCuiPalette";
import { ChatTurnMinimapOutline } from "./chat/ChatTurnMinimapOutline";
import {
  ChatSenderHeaderLine,
  ChatStreamAvatar,
  resolveCurrentUserChatIdentity,
  resolveOtherHumanOrBotIdentity,
} from "./chat/ChatSenderIdentity";
import { ComposerAttachmentBar } from "./chat/ComposerAttachmentBar";
import { useOptionalStudio } from "../lib/store";
import {
  fromWorkerBlocks,
  useChatOutlineScrollSpy,
} from "../lib/chat-outline";
import { UnifiedChatComposer } from "./chat/UnifiedChatComposer";
import {
  type ComposerModelSelectorProps,
} from "./composer/ComposerModelSelector";
import { ComposerPendingLinksBar } from "./composer/ComposerPendingLinksBar";
import { FidelityMandateView } from "./FidelityMandateView";
import { StudioIcon } from "./icons";
import { MarkdownContent } from "./MarkdownContent";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import {
  ChatInlineQuoteComposer,
  ChatQuoteSelectionToolbar,
  ComposerPendingQuotesBar,
  copyTextSafely,
  MessageQuoteList,
  QuoteContextMenu,
  QuoteSourceBadge,
  useChatQuoteHighlights,
  useQuoteContextMenu,
  type QuoteContextMenuItem,
} from "./quotes";
import { ChatScrollToBottomButton } from "./ui/ChatScrollToBottomButton";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import {
  COMPOSER_MAX_LINK_ATTACHMENTS,
  composeMessageTextWithLinks,
  type PendingLinkAttachment,
} from "../lib/composer-controls";
import type { MediaLightboxItem } from "../lib/media-viewer";
import {
  DISPATCH_IMAGE_ACCEPT,
  useComposerImages,
} from "../lib/use-composer-images";
import {
  appendPendingChatQuote,
  buildQuotedTargetIndex,
  buildWorkerEntryQuote,
  extractChatSelectionQuote,
  getQuotedTargetSummary,
  isEditableEventTarget,
  shouldIgnoreCardSelectClick,
} from "../lib/chat-quotes-ui";
import {
  dispatchAttachmentUrl,
  hasSendableChatQuoteContent,
  type ChatQuote,
  type WorkerJobStatus,
  type WorkerLiveActivity,
  type WorkerLogEntry,
  type WorkerStreamEntry,
} from "../lib/api";
import { useScrollFeather } from "../lib/use-scroll-feather";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import {
  normalizeWorkerProseMarkdown,
  splitPlainProseParagraphs,
} from "../lib/worker-prose";
import {
  computeWorkerSessionMetrics,
  describeToolCall,
  extractThinkingPreview,
  formatLiveActivityHeadline,
  groupWorkerStreamBlocks,
  isReopenableWorkerStatus,
  isTerminalWorkerJobStatus,
  parsePlanChecklistStats,
  sliceExpandedProcessEntries,
  type DescribedToolCall,
} from "../lib/worker-stream-presenter";
import type { WorkerSendMode } from "../lib/use-worker-live-session";

export interface WorkerLiveChatSessionGroup {
  projectId?: string | null;
  ticketId?: string | null;
  taskTitle: string;
  roleLabel: string;
  jobStatus: WorkerJobStatus | string;
  ticketStatus?: string | null;
  entries: WorkerStreamEntry[];
  rawLogs: WorkerLogEntry[];
  loading: boolean;
  liveActivity: WorkerLiveActivity | null;
  telemetry?: ExecutionTelemetry | null;
  recoveryState?: string | null;
  retainedReason?: string | null;
  lastError?: string | null;
  errorCategory?: SchedulingErrorCategory | null;
  workspaceMode?: WorkspaceModeV2 | string | null;
  startedAt?: number | null;
  updatedAt?: number | null;
  finishedAt?: number | null;
  onRecovered?: () => void;
  showRawLogs?: boolean;
  onToggleRawLogs?: (next: boolean) => void;
  onRefresh?: () => void;
  runtimeMetaLabel?: string | null;
  elapsedLabel?: string | null;
  selectedRoundLabel?: string | null;
  onClearRoundFilter?: () => void;
  jobErrorBanner?: string | null;
}

export interface WorkerLiveChatComposerGroup {
  canSendMessage: boolean;
  cannotSendReason: string | null;
  sendMode?: WorkerSendMode;
  showComposer: boolean;
  draftText: string;
  onDraftChange: (value: string) => void;
  interruptMode?: boolean;
  onInterruptModeChange?: (next: boolean) => void;
  sending: boolean;
  onSend: () => void;
  onStop?: () => void;
  sendShortcut?: "enter" | "mod_enter";
  pendingQuotes?: ChatQuote[];
  onPendingQuotesChange?: (next: ChatQuote[]) => void;
  skills?: ReadonlyArray<Skill>;
  projectEngine?: ProjectEngineType | null;
  onRunCapabilityResult?: (result: CapabilityRunResult) => void;
  modelSwitcher?: ComposerModelSelectorProps | null;
  onSendWithQuotes?: (params: {
    text: string;
    quotes: ChatQuote[];
    attachmentIds?: string[];
    preserveComposerDraft?: boolean;
  }) => Promise<void> | void;
}

export interface WorkerLiveChatSlotsGroup {
  fallbackEmptySummary?: string | null;
}

export interface WorkerLiveChatUiGroup {
  compact?: boolean;
  embedded?: boolean;
  hideHeaderContext?: boolean;
  variant?: "canvas" | "drawer";
  onExpandFocused?: () => void;
  onOpenInCanvas?: () => void;
}

export interface WorkerLiveChatPanelGroupedProps {
  session: WorkerLiveChatSessionGroup;
  composer: WorkerLiveChatComposerGroup;
  slots?: WorkerLiveChatSlotsGroup;
  ui?: WorkerLiveChatUiGroup;
}

export interface WorkerLiveChatPanelLegacyFlatProps {
  projectId?: string | null;
  ticketId?: string | null;
  taskTitle: string;
  roleLabel: string;
  jobStatus: WorkerJobStatus | string;
  ticketStatus?: string | null;
  entries: WorkerStreamEntry[];
  rawLogs: WorkerLogEntry[];
  loading: boolean;
  showRawLogs?: boolean;
  onToggleRawLogs?: (next: boolean) => void;
  onRefresh?: () => void;
  liveActivity: WorkerLiveActivity | null;
  telemetry?: ExecutionTelemetry | null;
  recoveryState?: string | null;
  retainedReason?: string | null;
  lastError?: string | null;
  errorCategory?: SchedulingErrorCategory | null;
  workspaceMode?: WorkspaceModeV2 | string | null;
  startedAt?: number | null;
  updatedAt?: number | null;
  finishedAt?: number | null;
  onRecovered?: () => void;
  canSendMessage: boolean;
  cannotSendReason: string | null;
  sendMode?: WorkerSendMode;
  showComposer: boolean;
  draftText: string;
  onDraftChange: (value: string) => void;
  interruptMode?: boolean;
  onInterruptModeChange?: (next: boolean) => void;
  sending: boolean;
  onSend: () => void;
  onStop?: () => void;
  fallbackEmptySummary?: string | null;
  compact?: boolean;
  embedded?: boolean;
  hideHeaderContext?: boolean;
  variant?: "canvas" | "drawer";
  runtimeMetaLabel?: string | null;
  elapsedLabel?: string | null;
  selectedRoundLabel?: string | null;
  onClearRoundFilter?: () => void;
  jobErrorBanner?: string | null;
  onExpandFocused?: () => void;
  onOpenInCanvas?: () => void;
  sendShortcut?: "enter" | "mod_enter";
  pendingQuotes?: ChatQuote[];
  onPendingQuotesChange?: (next: ChatQuote[]) => void;
  skills?: ReadonlyArray<Skill>;
  projectEngine?: ProjectEngineType | null;
  onRunCapabilityResult?: (result: CapabilityRunResult) => void;
  modelSwitcher?: ComposerModelSelectorProps | null;
  onSendWithQuotes?: (params: {
    text: string;
    quotes: ChatQuote[];
    attachmentIds?: string[];
    preserveComposerDraft?: boolean;
  }) => Promise<void> | void;
}

export type WorkerLiveChatPanelProps =
  | WorkerLiveChatPanelGroupedProps
  | WorkerLiveChatPanelLegacyFlatProps;

function isGroupedWorkerLiveChatProps(
  props: WorkerLiveChatPanelProps,
): props is WorkerLiveChatPanelGroupedProps {
  return "session" in props && "composer" in props;
}

export function normalizeWorkerLiveChatPanelProps(
  props: WorkerLiveChatPanelProps,
): Required<WorkerLiveChatPanelGroupedProps> {
  if (isGroupedWorkerLiveChatProps(props)) {
    return {
      session: props.session,
      composer: props.composer,
      slots: props.slots ?? {},
      ui: props.ui ?? {},
    };
  }
  return {
    session: {
      projectId: props.projectId,
      ticketId: props.ticketId,
      taskTitle: props.taskTitle,
      roleLabel: props.roleLabel,
      jobStatus: props.jobStatus,
      ticketStatus: props.ticketStatus,
      entries: props.entries,
      rawLogs: props.rawLogs,
      loading: props.loading,
      liveActivity: props.liveActivity,
      telemetry: props.telemetry,
      recoveryState: props.recoveryState,
      retainedReason: props.retainedReason,
      lastError: props.lastError,
      errorCategory: props.errorCategory,
      workspaceMode: props.workspaceMode,
      startedAt: props.startedAt,
      updatedAt: props.updatedAt,
      finishedAt: props.finishedAt,
      onRecovered: props.onRecovered,
      showRawLogs: props.showRawLogs,
      onToggleRawLogs: props.onToggleRawLogs,
      onRefresh: props.onRefresh,
      runtimeMetaLabel: props.runtimeMetaLabel,
      elapsedLabel: props.elapsedLabel,
      selectedRoundLabel: props.selectedRoundLabel,
      onClearRoundFilter: props.onClearRoundFilter,
      jobErrorBanner: props.jobErrorBanner,
    },
    composer: {
      canSendMessage: props.canSendMessage,
      cannotSendReason: props.cannotSendReason,
      sendMode: props.sendMode,
      showComposer: props.showComposer,
      draftText: props.draftText,
      onDraftChange: props.onDraftChange,
      interruptMode: props.interruptMode,
      onInterruptModeChange: props.onInterruptModeChange,
      sending: props.sending,
      onSend: props.onSend,
      onStop: props.onStop,
      sendShortcut: props.sendShortcut,
      pendingQuotes: props.pendingQuotes,
      onPendingQuotesChange: props.onPendingQuotesChange,
      skills: props.skills,
      projectEngine: props.projectEngine,
      onRunCapabilityResult: props.onRunCapabilityResult,
      modelSwitcher: props.modelSwitcher,
      onSendWithQuotes: props.onSendWithQuotes,
    },
    slots: {
      fallbackEmptySummary: props.fallbackEmptySummary,
    },
    ui: {
      compact: props.compact,
      embedded: props.embedded,
      hideHeaderContext: props.hideHeaderContext,
      variant: props.variant,
      onExpandFocused: props.onExpandFocused,
      onOpenInCanvas: props.onOpenInCanvas,
    },
  };
}

function formatEntryClock(ts?: number | string | null): string {
  if (!ts) return "";
  try {
    const d = typeof ts === "number" ? new Date(ts) : new Date(ts);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
}

function formatDeliveryLabel(status?: WorkerStreamEntry["deliveryStatus"]): {
  label: string;
  toneClass: string;
} | null {
  switch (status) {
    case "queued":
      return { label: "排队投递中…", toneClass: "gs-text-subtle" };
    case "delivered":
      return { label: "已送达", toneClass: "gs-text-muted" };
    case "read":
      return { label: "已读取", toneClass: "gs-text-secondary" };
    case "failed":
      return { label: "投递失败", toneClass: "gs-status-text-danger" };
    default:
      return null;
  }
}

function formatProgressSubjectLabel(subject: string): string {
  switch (subject) {
    case "plan":
      return "执行计划";
    case "question":
      return "请求确认";
    case "ready":
    case "report":
      return "阶段总结";
    case "failed":
    case "blocked":
      return "执行受阻";
    default:
      return "进度汇报";
  }
}

function normalizeFallbackEntries(
  entries: WorkerStreamEntry[],
  rawLogs: WorkerLogEntry[],
): WorkerStreamEntry[] {
  if (entries.length > 0) {
    return entries;
  }
  return rawLogs.map((log, idx) => {
    const roleRaw = (log.role ?? "").trim().toLowerCase();
    const role: WorkerStreamEntry["role"] =
      roleRaw === "user"
        ? "user"
        : roleRaw === "system"
          ? "system"
          : "assistant";
    const subject = log.subject ?? "message";
    const kind: WorkerStreamEntry["kind"] =
      role === "user"
        ? "user_prompt"
        : role === "system"
          ? "system_event"
          : roleRaw === "reasoning" || subject === "thought"
            ? "thinking"
            : subject === "tool_call" || subject === "tool_call_update"
              ? "tool_call"
              : subject === "progress" ||
                  subject === "report" ||
                  subject === "question" ||
                  subject === "plan"
                ? "progress_report"
                : "assistant_message";
    const ts =
      typeof log.createdAt === "number"
        ? log.createdAt
        : log.createdAt
          ? Date.parse(log.createdAt) || Date.now()
          : Date.now();
    return {
      id: log.id ?? `fallback-${idx}`,
      ticketId: "",
      assignmentId: null,
      seq: idx + 1,
      role,
      kind,
      subject,
      body: log.body,
      streaming: false,
      createdAt: ts,
      updatedAt: ts,
    };
  });
}

function BorderlessToolRow({
  entry,
  desc,
  expanded,
  onToggle,
  copiedId,
  onCopyOutput,
  isCanvas,
  emphasizeMode = "normal",
}: {
  entry: WorkerStreamEntry;
  desc: DescribedToolCall;
  expanded: boolean;
  onToggle: () => void;
  copiedId: string | null;
  onCopyOutput: (id: string, text: string) => void;
  isCanvas: boolean;
  emphasizeMode?: "normal" | "live" | "failed";
}) {
  const hasOutput = Boolean(desc.cleanedOutput);
  const statusTone =
    desc.status === "running" ? "gs-text-secondary" : "gs-text-muted";

  const accentClass =
    emphasizeMode === "failed"
      ? "bg-[var(--muted-fill,var(--gs-surface-subtle))]/70 px-2.5 py-0.5 rounded-md hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
      : emphasizeMode === "live" || desc.status === "running"
        ? "bg-[var(--muted-fill,var(--gs-surface-subtle))]/50 px-2.5 py-0.5 rounded-md"
        : "px-1.5 -mx-1.5 py-0.5 rounded-md hover:bg-[var(--gs-surface-subtle)]/70";

  return (
    <div
      data-testid={
        entry.toolCallId
          ? `worker-tool-call-${entry.toolCallId}`
          : `worker-tool-call-${entry.id}`
      }
      className={`transition ${accentClass} ${
        isCanvas ? "text-[12px]" : "text-[11px]"
      }`}
    >
      <button
        type="button"
        disabled={!hasOutput}
        onClick={() => hasOutput && onToggle()}
        className="flex w-full items-center justify-between gap-2 text-left disabled:cursor-default"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          {desc.status === "running" ? (
            <StudioIcon name="loader" size="xs" spin className="shrink-0" />
          ) : desc.status === "failed" ? (
            <StudioIcon
              name="alert-circle"
              size="xs"
              tone="muted"
              className="shrink-0"
            />
          ) : (
            <StudioIcon
              name={desc.icon}
              size="xs"
              tone="muted"
              className="shrink-0"
            />
          )}
          <span className="shrink-0 font-medium gs-text-muted">
            {desc.verb}
          </span>
          <span
            title={desc.fullTarget}
            className="font-mono text-[var(--gs-code-text)] truncate"
          >
            {desc.target}
          </span>
        </span>

        <span className="inline-flex items-center gap-1.5 shrink-0 text-[11px] tabular-nums">
          {desc.durationLabel && (
            <span className="gs-text-muted font-mono">{desc.durationLabel}</span>
          )}
          {(desc.status === "running" || desc.status === "failed") && (
            <span className={statusTone}>
              {desc.status === "running" ? "运行中" : "失败"}
            </span>
          )}
          {hasOutput && (
            <span
              className="gs-chevron inline-flex shrink-0"
              data-open={expanded ? "true" : "false"}
            >
              <StudioIcon name="chevron-right" size="xs" tone="muted" />
            </span>
          )}
        </span>
      </button>

      {expanded && desc.cleanedOutput && (
        <div
          className="gs-stream-reveal mt-1.5 space-y-1 pl-5"
          data-quote-target-id={entry.id}
          data-quote-target-kind="worker_tool"
          data-quote-source-label="工具执行输出"
          data-quote-title={desc.target}
        >
          <div className="flex items-center justify-between text-[11px] gs-text-muted">
            <span>输出摘要</span>
            <button
              type="button"
              onClick={() => onCopyOutput(entry.id, desc.cleanedOutput!)}
              className="inline-flex items-center gap-1 hover:text-[var(--gs-text)] transition"
            >
              <StudioIcon
                name={copiedId === entry.id ? "check" : "copy"}
                size="xs"
              />
              <span>{copiedId === entry.id ? "已复制" : "复制"}</span>
            </button>
          </div>
          <pre className="max-h-56 overflow-auto rounded-lg border border-[var(--gs-hairline)] bg-[var(--gs-surface)] p-2.5 font-mono text-[11px] leading-[1.55] text-[var(--gs-text-secondary)] whitespace-pre-wrap break-all">
            {desc.cleanedOutput}
          </pre>
        </div>
      )}
    </div>
  );
}

function BorderlessThinkingRow({
  entry,
  expanded,
  onToggle,
  isCanvas,
}: {
  entry: WorkerStreamEntry;
  expanded: boolean;
  onToggle: () => void;
  isCanvas: boolean;
}) {
  const preview = extractThinkingPreview(entry.body, entry.streaming);
  return (
    <div
      data-testid={`worker-thinking-${entry.id}`}
      className="px-1.5 -mx-1.5 py-0.5 rounded-md hover:bg-[var(--gs-surface-subtle)]/70 transition"
    >
      <button
        type="button"
        onClick={onToggle}
        className={`flex w-full items-center justify-between gap-2 text-left gs-text-muted hover:text-[var(--gs-text-secondary)] transition ${
          isCanvas ? "text-[12px]" : "text-[11px]"
        }`}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          {entry.streaming ? (
            <StudioIcon name="loader" size="xs" spin className="shrink-0" />
          ) : (
            <StudioIcon
              name="sparkles"
              size="xs"
              tone="muted"
              className="shrink-0 opacity-75"
            />
          )}
          <span className="font-medium shrink-0">
            {entry.streaming ? "思考中" : "思考"}
          </span>
          <span className="truncate opacity-85">· {preview}</span>
        </span>
        <span
          className="gs-chevron inline-flex shrink-0"
          data-open={expanded ? "true" : "false"}
        >
          <StudioIcon name="chevron-right" size="xs" />
        </span>
      </button>
      {expanded && (
        <div className="gs-stream-reveal gs-worker-plain-prose mt-1.5 pl-5 text-[12px] gs-text-muted break-words">
          {splitPlainProseParagraphs(entry.body).map((para, idx) => (
            <p key={idx} className="whitespace-pre-wrap">
              {para}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

export function WorkerLiveChatPanel(rawProps: WorkerLiveChatPanelProps) {
  const { session, composer, slots, ui } = normalizeWorkerLiveChatPanelProps(rawProps);
  const {
    projectId = null,
    ticketId = null,
    taskTitle,
    roleLabel,
    jobStatus,
    ticketStatus = null,
    entries,
    rawLogs,
    loading,
    liveActivity,
    telemetry = null,
    recoveryState = null,
    retainedReason = null,
    lastError = null,
    errorCategory = null,
    workspaceMode = null,
    startedAt = null,
    updatedAt = null,
    finishedAt = null,
    onRecovered,
    runtimeMetaLabel = null,
    elapsedLabel = null,
    selectedRoundLabel = null,
    onClearRoundFilter,
    jobErrorBanner = null,
  } = session;
  const {
    canSendMessage,
    cannotSendReason,
    sendMode: explicitSendMode,
    showComposer,
    draftText,
    onDraftChange,
    sending,
    onSend,
    onStop,
    sendShortcut = "enter",
    pendingQuotes: controlledPendingQuotes,
    onPendingQuotesChange,
    skills,
    projectEngine = null,
    onRunCapabilityResult,
    modelSwitcher = null,
    onSendWithQuotes,
  } = composer;
  const { fallbackEmptySummary } = slots;
  const {
    compact = false,
    embedded = false,
    hideHeaderContext = false,
    variant = "drawer",
    onExpandFocused,
    onOpenInCanvas,
  } = ui;
  const effectiveSendMode: WorkerSendMode = !canSendMessage
    ? "readonly"
    : explicitSendMode ??
      (isReopenableWorkerStatus(jobStatus) ? "reopen_session" : "live");
  const studio = useOptionalStudio();
  const currentUserIdentity = useMemo(
    () =>
      resolveCurrentUserChatIdentity({
        user: studio?.user ?? null,
        currentMemberId: studio?.currentMemberId ?? null,
        studioMembers: studio?.members ?? [],
      }),
    [studio?.currentMemberId, studio?.members, studio?.user],
  );
  const workerBotIdentity = useMemo(
    () =>
      resolveOtherHumanOrBotIdentity({
        kind: "bot",
        displayName: roleLabel || "执行代理",
        roleTitle: roleLabel ? "执行代理" : null,
        defaultAvatarId: "b02",
      }),
    [roleLabel],
  );
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const streamInnerRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const { scrollRef: featherScrollRef } = useScrollFeather(scrollRef, [
    entries.length,
    rawLogs.length,
    loading,
  ]);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [expandedItems, setExpandedItems] = useState<Record<string, boolean>>(
    {},
  );
  const [expandedEarlier, setExpandedEarlier] = useState<
    Record<string, boolean>
  >({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [justSentPulse, setJustSentPulse] = useState(false);
  const [uncontrolledQuotes, setUncontrolledQuotes] = useState<ChatQuote[]>([]);
  const [pendingLinks, setPendingLinks] = useState<PendingLinkAttachment[]>([]);
  const [cuiPaletteOpen, setCuiPaletteOpen] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    items: MediaLightboxItem[];
    index: number;
  } | null>(null);
  const [inlineQuoteTarget, setInlineQuoteTarget] = useState<ChatQuote | null>(
    null,
  );
  const [highlightedEntryId, setHighlightedEntryId] = useState<string | null>(
    null,
  );
  const sendPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const {
    selectedCardId,
    setSelectedCardId,
    clearSelection,
    contextMenu,
    openContextMenu,
    closeContextMenu,
  } = useQuoteContextMenu();

  const pendingQuotes = controlledPendingQuotes ?? uncontrolledQuotes;
  const setPendingQuotes = useCallback(
    (updater: ChatQuote[] | ((prev: ChatQuote[]) => ChatQuote[])) => {
      const next =
        typeof updater === "function" ? updater(pendingQuotes) : updater;
      if (onPendingQuotesChange) {
        onPendingQuotesChange(next);
      } else {
        setUncontrolledQuotes(next);
      }
    },
    [onPendingQuotesChange, pendingQuotes],
  );

  useEffect(() => {
    return () => {
      if (sendPulseTimerRef.current !== null) {
        clearTimeout(sendPulseTimerRef.current);
      }
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const isCanvas = variant === "canvas";

  const {
    imageInputRef,
    pendingAttachments,
    attachmentError,
    setAttachmentError,
    isDraggingImages,
    hasUploadingAttachments,
    hasFailedAttachments,
    readyAttachments,
    clearPendingAttachments,
    enqueueImageFiles,
    handleRemovePendingAttachment,
    handleRetryPendingAttachment,
    handleComposerPaste,
    handleComposerDragOver,
    handleComposerDragLeave,
    handleComposerDrop,
    maxImages,
  } = useComposerImages(projectId, {
    scopeKey: projectId ?? "",
  });

  useEffect(() => {
    setPendingLinks([]);
    setCuiPaletteOpen(false);
  }, [projectId]);

  const composedDraftText = useMemo(
    () => composeMessageTextWithLinks(draftText, pendingLinks),
    [draftText, pendingLinks],
  );
  const readyAttachmentIds = useMemo(
    () => readyAttachments.map((att) => att.id),
    [readyAttachments],
  );
  const canSubmitCurrentDraft =
    hasSendableChatQuoteContent(composedDraftText, pendingQuotes) ||
    readyAttachmentIds.length > 0;
  const hasSlashSkills = Boolean(skills && skills.length > 0);
  const shouldShowCuiPalette =
    canSendMessage &&
    hasSlashSkills &&
    (cuiPaletteOpen || /^\/[a-z0-9-]*$/i.test(draftText.trim()));

  const displayEntries = useMemo(
    () => normalizeFallbackEntries(entries, rawLogs),
    [entries, rawLogs],
  );

  const isTerminalJob = isTerminalWorkerJobStatus(jobStatus);

  const blocks = useMemo(
    () => groupWorkerStreamBlocks(displayEntries, { jobStatus }),
    [displayEntries, jobStatus],
  );

  const metrics = useMemo(
    () => computeWorkerSessionMetrics(displayEntries, liveActivity),
    [displayEntries, liveActivity],
  );

  const isRunning =
    jobStatus === "running" ||
    jobStatus === "starting" ||
    jobStatus === "queued" ||
    jobStatus === "ready_to_merge" ||
    jobStatus === "merging";

  const isMergingDisplay =
    jobStatus === "merging" ||
    jobStatus === "ready_to_merge" ||
    Boolean(
      liveActivity?.currentToolTitle &&
        (liveActivity.currentToolTitle.startsWith("合并") ||
          liveActivity.currentToolTitle.startsWith("L1 ")),
    );

  const liveHeadline = formatLiveActivityHeadline(liveActivity);

  const scrollToBottom = (behavior: ScrollBehavior = "auto") => {
    const el = scrollRef.current;
    if (!el) return;
    if (behavior === "smooth" && typeof el.scrollTo === "function") {
      el.scrollTo({ top: el.scrollHeight, behavior });
    } else {
      el.scrollTop = el.scrollHeight;
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          if (stickToBottomRef.current && scrollRef.current) {
            scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
          }
        });
      }
    }
    stickToBottomRef.current = true;
    setShowScrollToBottom(false);
  };

  const quotedTargetIndex = useMemo(
    () => buildQuotedTargetIndex(displayEntries, pendingQuotes),
    [displayEntries, pendingQuotes],
  );
  const draftSelectionQuotes = useMemo(
    () => pendingQuotes.filter((q) => q.scope === "selection"),
    [pendingQuotes],
  );
  const referencedSelectionQuotes = useMemo(() => {
    const out: ChatQuote[] = [];
    for (const e of displayEntries) {
      for (const q of e.quotes ?? []) {
        if (q.scope === "selection") out.push(q);
      }
    }
    return out;
  }, [displayEntries]);
  useChatQuoteHighlights(
    streamInnerRef,
    draftSelectionQuotes,
    referencedSelectionQuotes,
    `worker:${displayEntries.length}:${pendingQuotes.length}`,
  );

  const jumpToWorkerTarget = useCallback((targetId: string) => {
    const container = scrollRef.current;
    if (!container) return;
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(targetId)
        : targetId.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const target =
      (container.querySelector(
        `[data-quote-target-id="${escaped}"]`,
      ) as HTMLElement | null) ??
      (container.querySelector(
        `[data-outline-turn-id="${escaped}"]`,
      ) as HTMLElement | null);
    if (!target) return;
    stickToBottomRef.current = false;
    target.scrollIntoView?.({ behavior: "smooth", block: "center" });
    setHighlightedEntryId(targetId);
    if (highlightTimerRef.current !== null) {
      clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedEntryId((cur) => (cur === targetId ? null : cur));
    }, 1800);
  }, []);

  const handleStageQuote = useCallback(
    (quote: ChatQuote) => {
      if (!canSendMessage) return;
      setPendingQuotes((prev) => appendPendingChatQuote(prev, quote));
      inputRef.current?.focus();
    },
    [canSendMessage, setPendingQuotes],
  );

  const handleOpenInlineQuote = useCallback(
    (quote: ChatQuote) => {
      if (!canSendMessage) return;
      setInlineQuoteTarget(quote);
    },
    [canSendMessage],
  );

  const triggerSend = (override?: {
    text: string;
    quotes: ChatQuote[];
    attachmentIds?: string[];
    preserveComposerDraft?: boolean;
  }) => {
    if (!override && hasFailedAttachments) {
      setAttachmentError("存在上传失败的图片，请先点击重试或移除后再发送");
      return;
    }
    stickToBottomRef.current = true;
    setShowScrollToBottom(false);
    scrollToBottom("auto");
    setJustSentPulse(true);
    if (sendPulseTimerRef.current !== null) {
      clearTimeout(sendPulseTimerRef.current);
    }
    sendPulseTimerRef.current = setTimeout(() => {
      setJustSentPulse(false);
    }, 280);
    if (onSendWithQuotes) {
      const payload = override ?? {
        text: composedDraftText,
        quotes: pendingQuotes,
        ...(readyAttachmentIds.length > 0
          ? { attachmentIds: readyAttachmentIds }
          : {}),
      };
      const maybePromise = onSendWithQuotes(payload);
      if (!override?.preserveComposerDraft) {
        if (maybePromise && typeof maybePromise.then === "function") {
          void maybePromise
            .then(() => {
              setPendingLinks([]);
              clearPendingAttachments();
            })
            .catch(() => undefined);
        } else {
          setPendingLinks([]);
          clearPendingAttachments();
        }
      }
    } else {
      if (!override?.preserveComposerDraft && pendingLinks.length > 0) {
        onDraftChange(composedDraftText);
        setPendingLinks([]);
      }
      onSend();
    }
  };

  const handleSendInlineQuote = async (updatedQuote: ChatQuote) => {
    setInlineQuoteTarget(null);
    if (onSendWithQuotes) {
      triggerSend({
        text: "",
        quotes: [updatedQuote],
        preserveComposerDraft: true,
      });
      return;
    }
    handleStageQuote(updatedQuote);
  };

  const handleEntryContextMenu = useCallback(
    (
      e: ReactMouseEvent<HTMLElement>,
      entry: WorkerStreamEntry,
      copyText: string,
      options?: { isCard?: boolean },
    ) => {
      if (isEditableEventTarget(e.target)) return;
      e.preventDefault();
      e.stopPropagation();

      const sel = typeof window !== "undefined" ? window.getSelection() : null;
      const selQuote = canSendMessage
        ? extractChatSelectionQuote(
            streamInnerRef.current,
            sel,
            "worker_session",
          )
        : null;
      const selectedText =
        sel && !sel.isCollapsed ? sel.toString().trim() : "";

      if (selQuote && selQuote.targetId === entry.id) {
        openContextMenu(
          e.clientX,
          e.clientY,
          [
            {
              id: "quote",
              label: "引用选中内容",
              icon: "quote",
              onSelect: () => {
                try {
                  window.getSelection()?.removeAllRanges();
                } catch {
                  // ignore
                }
                handleStageQuote(selQuote);
              },
            },
            {
              id: "annotate",
              label: "划词批注",
              icon: "edit",
              onSelect: () => {
                try {
                  window.getSelection()?.removeAllRanges();
                } catch {
                  // ignore
                }
                handleOpenInlineQuote(selQuote);
              },
            },
            {
              id: "copy",
              label: "复制选中文本",
              icon: "copy",
              dividerBefore: true,
              onSelect: () => void copyTextSafely(selQuote.quoteText),
            },
          ],
          { headerLabel: selQuote.sourceLabel },
        );
        return;
      }

      const items: QuoteContextMenuItem[] = [];
      if (canSendMessage) {
        const entryQuote = buildWorkerEntryQuote(entry, {
          roleLabel,
          taskTitle,
        });
        items.push({
          id: "quote",
          label: options?.isCard ? "引用此内容" : "引用此消息",
          icon: "quote",
          onSelect: () => handleStageQuote(entryQuote),
        });
      }
      const copyTarget = selectedText || copyText;
      if (copyTarget) {
        items.push({
          id: "copy",
          label: selectedText ? "复制选中文本" : "复制内容",
          icon: "copy",
          dividerBefore: items.length > 0,
          onSelect: () => void copyTextSafely(copyTarget),
        });
      }
      openContextMenu(e.clientX, e.clientY, items, {
        cardId: entry.id,
        headerLabel: options?.isCard ? formatProgressSubjectLabel(entry.subject) : roleLabel,
      });
    },
    [
      canSendMessage,
      handleOpenInlineQuote,
      handleStageQuote,
      openContextMenu,
      roleLabel,
      taskTitle,
    ],
  );

  const lastEntryFingerprint = useMemo(() => {
    const last = displayEntries[displayEntries.length - 1];
    if (!last) return `empty:${liveHeadline ?? ""}`;
    return `${displayEntries.length}:${blocks.length}:${last.id}:${last.body.length}:${last.updatedAt}:${last.toolStatus ?? ""}:${last.deliveryStatus ?? ""}:${liveHeadline ?? ""}`;
  }, [blocks.length, displayEntries, liveHeadline]);

  useEffect(() => {
    if (stickToBottomRef.current) {
      scrollToBottom("auto");
    } else if (displayEntries.length > 0) {
      setShowScrollToBottom(true);
    }
  }, [lastEntryFingerprint, sending]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 48;
    stickToBottomRef.current = nearBottom;
    setShowScrollToBottom(!nearBottom);
  };

  const toggleExpanded = (id: string) => {
    setExpandedItems((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopyOutput = (id: string, text: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 1500);
  };

  const streamHeightClass = embedded
    ? "flex-1 min-h-0"
    : compact
      ? "max-h-[260px] min-h-[150px]"
      : "flex-1 min-h-0";

  const innerColumnClass = isCanvas
    ? "mx-auto w-full max-w-[760px] space-y-4"
    : "space-y-3";

  const lastBlock = blocks[blocks.length - 1];
  const lastBlockAlreadyLive = Boolean(
    lastBlock &&
      ((lastBlock.type === "assistant_message" && lastBlock.entry.streaming) ||
        (lastBlock.type === "process_run" && lastBlock.summary.isLive)),
  );

  const topStatusStripNode = useMemo(() => {
    const liveStoreTelemetry = ticketId
      ? (studio?.executionTelemetryByTicketId?.[ticketId] ?? null)
      : null;
    const effectiveTelemetry =
      liveStoreTelemetry && telemetry
        ? liveStoreTelemetry.updatedAt >= telemetry.updatedAt
          ? liveStoreTelemetry
          : telemetry
        : (liveStoreTelemetry ?? telemetry);
    const derivedPhase = deriveExecutionPhaseFromLegacy({
      telemetry: effectiveTelemetry,
      ticketStatus,
      jobStatus,
      recoveryState,
      retainedReason,
      lastError: lastError ?? jobErrorBanner,
      liveActivity,
      errorCategory,
    });
    const showTelemetryStrip =
      Boolean(ticketId) ||
      Boolean(effectiveTelemetry) ||
      isPreparingPhase(derivedPhase) ||
      derivedPhase === "waiting_auth_recovery" ||
      derivedPhase === "waiting_auto_retry";

    const extraParts: ReactNode[] = [];
    if (metrics.totalToolCalls > 0 || metrics.totalThoughts > 0) {
      extraParts.push(
        <span key="tools" className="shrink-0 whitespace-nowrap">
          {metrics.totalToolCalls > 0
            ? `${metrics.totalToolCalls} 步工具`
            : `${metrics.totalThoughts} 段思考`}
        </span>,
      );
    }
    if (metrics.planProgress) {
      extraParts.push(
        <span key="plan" className="shrink-0 whitespace-nowrap">
          进度 {metrics.planProgress.done}/{metrics.planProgress.total}
        </span>,
      );
    }
    if (metrics.failedToolCalls > 0) {
      extraParts.push(
        <span key="failed" className="gs-text-muted shrink-0 whitespace-nowrap">
          {metrics.failedToolCalls} 项失败
        </span>,
      );
    }

    if (showTelemetryStrip) {
      return (
        <div
          data-testid="worker-session-status-strip"
          className={`shrink-0 gs-hairline-b bg-[var(--page-canvas,var(--gs-bg))] ${
            isCanvas ? "px-3.5 sm:px-8 py-1.5" : "px-3.5 py-1.5"
          }`}
        >
          <div className={isCanvas ? "mx-auto w-full max-w-[760px]" : "w-full"}>
            <ExecutionTelemetryStrip
              variant="full"
              projectId={projectId}
              ticketId={ticketId}
              telemetry={effectiveTelemetry}
              ticketStatus={ticketStatus}
              jobStatus={jobStatus}
              recoveryState={recoveryState}
              retainedReason={retainedReason}
              lastError={lastError ?? jobErrorBanner}
              errorCategory={errorCategory}
              liveActivity={liveActivity}
              executorLabel={runtimeMetaLabel ? runtimeMetaLabel.split(" · ")[0] : null}
              modelLabel={runtimeMetaLabel?.includes(" · ") ? runtimeMetaLabel.split(" · ").slice(1).join(" · ") : null}
              workspaceMode={workspaceMode}
              startedAt={startedAt}
              updatedAt={updatedAt}
              finishedAt={finishedAt}
              extraMeta={extraParts.length > 0 ? extraParts : undefined}
              onRecovered={onRecovered}
            />
          </div>
        </div>
      );
    }

    const parts: ReactNode[] = [];
    if (runtimeMetaLabel) {
      parts.push(
        <span
          key="runtime"
          title={runtimeMetaLabel}
          className="truncate font-mono max-w-[200px]"
        >
          {runtimeMetaLabel}
        </span>,
      );
    }
    if (elapsedLabel) {
      parts.push(
        <span key="elapsed" className="hidden sm:inline shrink-0 whitespace-nowrap">
          已用 {elapsedLabel}
        </span>,
      );
    }
    parts.push(...extraParts);
    if (parts.length === 0) return null;
    return (
      <div
        data-testid="worker-session-status-strip"
        className={`shrink-0 gs-hairline-b bg-[var(--page-canvas,var(--gs-bg))] ${
          isCanvas ? "px-3.5 sm:px-8 py-1" : "px-3.5 py-1"
        }`}
      >
        <div
          className={`${
            isCanvas ? "mx-auto w-full max-w-[760px]" : "w-full"
          } flex min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap text-[11px] leading-[15px] text-[var(--muted-foreground)] tabular-nums`}
        >
          {parts}
        </div>
      </div>
    );
  }, [
    elapsedLabel,
    errorCategory,
    finishedAt,
    isCanvas,
    jobErrorBanner,
    jobStatus,
    lastError,
    liveActivity,
    metrics.failedToolCalls,
    metrics.planProgress,
    metrics.totalThoughts,
    metrics.totalToolCalls,
    onRecovered,
    projectId,
    recoveryState,
    retainedReason,
    runtimeMetaLabel,
    startedAt,
    studio?.executionTelemetryByTicketId,
    telemetry,
    ticketId,
    ticketStatus,
    updatedAt,
    workspaceMode,
  ]);

  const composerStatusHintNode = useMemo(() => {
    const parts: ReactNode[] = [];
    if (selectedRoundLabel) {
      parts.push(
        <button
          key="round"
          type="button"
          onClick={onClearRoundFilter}
          title="点击清除轮次过滤，查看全部轮次"
          className="inline-flex shrink-0 items-center gap-1 rounded-[6px] border-0 bg-[var(--muted-fill)] px-1.5 py-0 text-[11px] font-medium text-[var(--foreground)] transition hover:bg-[var(--surface-hover)] whitespace-nowrap"
        >
          <span>仅看 {selectedRoundLabel}</span>
          <StudioIcon name="close" size="xs" />
        </button>,
      );
    }
    if (!canSendMessage && cannotSendReason) {
      parts.push(
        <span
          key="readonly"
          data-testid="worker-composer-readonly-hint"
          className="truncate"
        >
          {cannotSendReason}
        </span>,
      );
    } else if (canSendMessage && effectiveSendMode === "reopen_session" && jobStatus !== "merge_blocked") {
      parts.push(
        <span
          key="reopen"
          data-testid="worker-composer-reopen-hint"
          className="truncate"
        >
          发送后自动唤醒续聊
        </span>,
      );
    }
    if (parts.length === 0) return null;
    return (
      <span
        data-testid="worker-session-meta-footer"
        className="flex min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap text-[11px] leading-[15px] text-[var(--muted-foreground)] tabular-nums"
      >
        {parts}
      </span>
    );
  }, [canSendMessage, cannotSendReason, effectiveSendMode, jobStatus, onClearRoundFilter, selectedRoundLabel]);

  const outlineTurnItems = useMemo(
    () =>
      isCanvas
        ? fromWorkerBlocks(blocks, { includeAssistantMilestones: true })
        : [],
    [blocks, isCanvas],
  );
  const activeOutlineId = useChatOutlineScrollSpy({
    containerRef: scrollRef,
    items: outlineTurnItems,
    enabled: isCanvas && outlineTurnItems.length >= 2,
    pinnedId: highlightedEntryId,
  });

  const roundFilterBanner = null;

  return (
    <div
      data-testid="worker-live-chat-panel"
      data-panel-variant={variant}
      data-send-mode={effectiveSendMode}
      className={
        isCanvas
          ? "flex flex-1 min-h-0 flex-col bg-[var(--gs-bg)]"
          : embedded
            ? "flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
            : `gs-card overflow-hidden rounded-2xl border flex flex-col ${
                compact ? "" : "flex-1 min-h-0"
              }`
      }
    >
      {/* 画布与嵌入式 RightDock/MobileSheet 模式保持顶部纯净（壳层 [↗] 独占展开入口，杜绝双头/三头） */}
      {!isCanvas && !embedded && (
        <div className="flex flex-wrap items-center justify-between gap-2 gap-y-1.5 min-w-0 border-b border-[var(--gs-hairline)] bg-[var(--gs-surface)] px-3.5 py-2 text-[11px]">
          <div className="flex items-center gap-2 min-w-[116px] max-w-full flex-1">
            <StudioIcon
              name="message"
              size="sm"
              tone="secondary"
              className="shrink-0"
            />
            <span
              title={
                hideHeaderContext
                  ? "Worker 实时输出"
                  : `Worker 实时输出 (${taskTitle})`
              }
              className="truncate font-semibold text-[var(--gs-text-strong)]"
            >
              {hideHeaderContext
                ? "Worker 实时输出"
                : `Worker 实时输出 (${taskTitle})`}
            </span>
            <StudioHelpTip
              title={UI_HELP_COPY.workerLiveSession.title}
              content={UI_HELP_COPY.workerLiveSession.body}
            />
            {!hideHeaderContext && liveActivity && isRunning && liveHeadline && (
              <span
                data-testid="worker-chat-live-phase"
                className="hidden sm:inline-flex overflow-hidden items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] shrink-0 max-w-[160px]"
              >
                <span className="h-1.5 w-1.5 rounded-full gs-dot gs-dot-success gs-dot-breathe shrink-0" />
                <span className="min-w-0 truncate">{liveHeadline}</span>
              </span>
            )}
          </div>

          {(compact && onExpandFocused) || onOpenInCanvas ? (
            <div className="flex items-center gap-2.5 shrink-0 gs-text-muted">
              {compact && onExpandFocused && (
                <button
                  type="button"
                  data-testid="worker-chat-expand-focused"
                  onClick={onExpandFocused}
                  className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] px-2 text-[11px] font-medium"
                >
                  聚焦对话
                </button>
              )}
              {onOpenInCanvas && (
                <button
                  type="button"
                  data-testid="worker-chat-open-canvas"
                  onClick={onOpenInCanvas}
                  title="在宽阔主画布中查看实时会话与步骤详情"
                  className="gs-btn-ghost inline-flex h-[24px] items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium text-[var(--foreground,var(--gs-text))]"
                >
                  <StudioIcon name="maximize" size="xs" />
                  <span>主画布展开</span>
                </button>
              )}
            </div>
          ) : null}
        </div>
      )}

      {topStatusStripNode}

      {/* 主对话流 */}
      <div className={`gs-message-stream-host relative flex flex-col ${compact && !embedded ? "" : "flex-1 min-h-0"}`}>
        <div
          ref={featherScrollRef}
            onScroll={handleScroll}
            onClick={(e) => {
              if (!shouldIgnoreCardSelectClick(e) && selectedCardId) {
                clearSelection();
              }
            }}
            data-testid="worker-chat-stream"
            className={`bg-[var(--page-canvas,var(--gs-bg))] gs-selectable gs-scroll-feather ${streamHeightClass} overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane ${
              isCanvas ? "px-3.5 sm:px-8 py-4 sm:py-6" : "px-3.5 py-3"
            }`}
          >
            <div ref={streamInnerRef} className={innerColumnClass}>
              {loading && displayEntries.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-10 text-[12px] gs-text-muted">
                  <StudioIcon name="loader" size="xs" spin />
                  <span>同步 Worker 实时会话流中…</span>
                </div>
              ) : displayEntries.length === 0 ? (
                <div className="py-8 text-center space-y-1.5">
                  <div className="text-[12px] font-medium text-[var(--gs-text-secondary)]">
                    {isMergingDisplay
                      ? "Worker 已完成开发，正在自动合入主干并执行门禁校验…"
                      : isRunning
                        ? "Worker 已就绪，正在等待首条输出…"
                        : "暂无实时对话记录"}
                  </div>
                  {fallbackEmptySummary && (
                    <p className="text-[12px] gs-text-muted leading-relaxed max-w-[520px] mx-auto">
                      {fallbackEmptySummary}
                    </p>
                  )}
                </div>
              ) : (
                blocks.map((block, blockIdx) => {
                  // 1) Initial task mandate (quiet inline editorial disclosure)
                  if (block.type === "origin_prompt") {
                    const entry = block.entry;
                    const expanded = Boolean(expandedItems[entry.id]);
                    const parsedOrigin = parseFidelityMandate(entry.body);
                    const firstLine = extractThinkingPreview(
                      parsedOrigin.producerVerbatim || entry.body,
                      false,
                    );
                    return (
                      <div
                        key={entry.id}
                        data-testid="worker-origin-prompt"
                        className="space-y-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => toggleExpanded(entry.id)}
                          aria-expanded={expanded}
                          className="gs-process-toggle gs-worker-disclosure group inline-flex max-w-full items-center gap-1.5 px-1.5 py-0.5 -mx-1.5 text-left text-[12px]"
                        >
                          <span className="truncate">
                            任务目标 · {firstLine}
                          </span>
                          <span
                            className="gs-chevron inline-flex shrink-0 opacity-75"
                            data-open={expanded ? "true" : "false"}
                          >
                            <StudioIcon name="chevron-right" size="xs" />
                          </span>
                        </button>
                        {expanded && (
                          <div
                            className={`gs-stream-reveal gs-worker-plain-prose gs-quote-card-selectable rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2 text-[13px] text-[var(--foreground,var(--gs-text-secondary))] break-words ${
                              selectedCardId === entry.id ? "gs-quote-card-selected" : ""
                            }`}
                            data-quote-target-id={entry.id}
                            data-quote-target-kind="worker_origin"
                            data-quote-source-label="任务目标"
                            data-card-selected={selectedCardId === entry.id ? "true" : "false"}
                            onContextMenu={(e) =>
                              handleEntryContextMenu(e, entry, entry.body, {
                                isCard: true,
                              })
                            }
                          >
                            <FidelityMandateView
                              rawText={entry.body}
                              variant="stream"
                            />
                          </div>
                        )}
                      </div>
                    );
                  }

                  // 2) Direct producer message bubble (right-aligned)
                  if (block.type === "user_message") {
                    const entry = block.entry;
                    const delivery = formatDeliveryLabel(entry.deliveryStatus);
                    const entryQuoteSummary = getQuotedTargetSummary(
                      quotedTargetIndex,
                      entry.id,
                    );
                    const entryQuoteStateClass =
                      entryQuoteSummary.state === "draft"
                        ? "gs-quoted-target-draft"
                        : entryQuoteSummary.state === "referenced"
                          ? "gs-quoted-target-referenced"
                          : "";
                    const isEntryHighlighted = highlightedEntryId === entry.id;
                    const parsedAttach =
                      entry.subject === "attach"
                        ? parseFidelityMandate(entry.body)
                        : null;
                    return (
                      <div
                        key={entry.id}
                        data-testid={`worker-user-msg-${entry.id}`}
                        data-outline-turn-id={entry.id}
                        data-outline-role="user"
                        data-quote-target-id={entry.id}
                        data-quote-target-kind="worker_user"
                        data-quote-source-label={`${currentUserIdentity.displayName}消息`}
                        data-quote-state={entryQuoteSummary.state}
                        onContextMenu={(e) =>
                          handleEntryContextMenu(e, entry, entry.body)
                        }
                        className={`group flex items-start justify-end gap-2.5 transition ${
                          isEntryHighlighted ? "gs-message-jump-highlight" : ""
                        } ${entryQuoteStateClass}`}
                      >
                        <div className="flex min-w-0 max-w-[calc(100%-46px)] sm:max-w-[78%] flex-col items-end gap-1">
                          <ChatSenderHeaderLine
                            align="right"
                            displayName={currentUserIdentity.displayName}
                            roleTitle={currentUserIdentity.roleTitle}
                            timestamp={formatEntryClock(entry.createdAt) || undefined}
                          />
                          <div
                            className={`gs-unified-user-bubble gs-user-bubble gs-selectable gs-worker-plain-prose break-words ${
                              isCanvas
                                ? "gs-chat-prose max-w-full rounded-[14px] rounded-br-[4px] px-3.5 py-2"
                                : "gs-chat-prose-compact max-w-full rounded-[14px] rounded-br-[4px] px-3.5 py-2"
                            }`}
                          >
                          {entry.quotes && entry.quotes.length > 0 && (
                            <MessageQuoteList
                              quotes={entry.quotes}
                              compact={!isCanvas}
                              onJumpToSource={(q) => jumpToWorkerTarget(q.targetId)}
                            />
                          )}
                          {entry.attachments && entry.attachments.length > 0 && (() => {
                            const galleryItems: MediaLightboxItem[] =
                              entry.attachments.map((att) => {
                                const imgSrc = dispatchAttachmentUrl(
                                  projectId || att.projectId || "",
                                  att.id,
                                );
                                return {
                                  id: `worker-att:${att.id}`,
                                  src: imgSrc,
                                  alt: att.name,
                                  title: att.name,
                                  sourcePath: att.name,
                                  sourceLabel: "Worker 会话附件",
                                  mimeType: att.mimeType,
                                  sizeBytes: att.sizeBytes,
                                };
                              });
                            return (
                              <div
                                data-testid="worker-message-attachments"
                                className={`flex flex-wrap gap-2 ${entry.body.trim() ? "mb-2" : ""}`}
                              >
                                {galleryItems.map((item, idx) => (
                                  <InlineMediaThumbnail
                                    key={item.id}
                                    item={item}
                                    variant="compact"
                                    className={
                                      galleryItems.length === 1
                                        ? "w-fit max-w-[260px]"
                                        : "max-w-[152px]"
                                    }
                                    onOpen={() =>
                                      setLightboxState({
                                        items: galleryItems,
                                        index: idx,
                                      })
                                    }
                                  />
                                ))}
                              </div>
                            );
                          })()}
                          {parsedAttach?.isStructured ? (
                            <FidelityMandateView
                              rawText={entry.body}
                              variant="stream"
                            />
                          ) : (
                            entry.body.trim() &&
                            splitPlainProseParagraphs(entry.body).map((para, idx) => (
                              <p key={idx} className="whitespace-pre-wrap">
                                {para}
                              </p>
                            ))
                          )}
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-1.5 px-1 text-[11px] tabular-nums">
                          <QuoteSourceBadge
                            targetId={entry.id}
                            summary={entryQuoteSummary}
                            onJumpToReference={() => {
                              if (entryQuoteSummary.state === "draft") {
                                inputRef.current?.focus();
                              } else if (
                                entryQuoteSummary.referencingMessageIds.length > 0
                              ) {
                                jumpToWorkerTarget(
                                  entryQuoteSummary.referencingMessageIds[
                                    entryQuoteSummary.referencingMessageIds.length - 1
                                  ]!,
                                );
                              }
                            }}
                          />
                          {delivery && (
                            <span
                              data-testid={`worker-msg-delivery-${entry.id}`}
                              className={delivery.toneClass}
                            >
                              {delivery.label}
                            </span>
                          )}
                        </div>
                        {inlineQuoteTarget?.targetId === entry.id && (
                          <div className="w-full">
                            <ChatInlineQuoteComposer
                              quote={inlineQuoteTarget}
                              sessionKind="worker"
                              submitting={sending}
                              onStageToComposer={(q) => {
                                handleStageQuote(q);
                                setInlineQuoteTarget(null);
                              }}
                              onSendImmediately={handleSendInlineQuote}
                              onCancel={() => setInlineQuoteTarget(null)}
                            />
                          </div>
                        )}
                        </div>
                        <div className="mt-0.5 shrink-0">
                          <ChatStreamAvatar identity={currentUserIdentity} />
                        </div>
                      </div>
                    );
                  }

                  // 3) Orca-style collapsible borderless process_run (merged thinking + tool calls)
                  if (block.type === "process_run") {
                    const expanded = Boolean(expandedItems[block.id]);

                    if (block.presentation === "single_tool") {
                      const entry = block.entries[0]!;
                      return (
                        <div
                          key={block.id}
                          data-testid={`worker-process-run-${block.id}`}
                          data-process-presentation={block.presentation}
                          data-expanded={expanded ? "true" : "false"}
                        >
                          <BorderlessToolRow
                            entry={entry}
                            desc={describeToolCall(entry, { jobStatus })}
                            expanded={Boolean(expandedItems[entry.id])}
                            onToggle={() => toggleExpanded(entry.id)}
                            copiedId={copiedId}
                            onCopyOutput={handleCopyOutput}
                            isCanvas={isCanvas}
                          />
                        </div>
                      );
                    }

                    if (block.presentation === "single_thinking") {
                      const entry = block.entries[0]!;
                      return (
                        <div
                          key={block.id}
                          data-testid={`worker-process-run-${block.id}`}
                          data-process-presentation={block.presentation}
                          data-expanded={expanded ? "true" : "false"}
                        >
                          <BorderlessThinkingRow
                            entry={entry}
                            expanded={Boolean(expandedItems[entry.id])}
                            onToggle={() => toggleExpanded(entry.id)}
                            isCanvas={isCanvas}
                          />
                        </div>
                      );
                    }

                    if (block.presentation === "live_only") {
                      return (
                        <div
                          key={block.id}
                          data-testid={`worker-process-run-${block.id}`}
                          data-process-presentation={block.presentation}
                          data-expanded="false"
                          className="space-y-1.5"
                        >
                          {block.failedEntries.map((entry) => (
                            <BorderlessToolRow
                              key={entry.id}
                              entry={entry}
                              desc={describeToolCall(entry, { jobStatus })}
                              expanded={Boolean(expandedItems[entry.id])}
                              onToggle={() => toggleExpanded(entry.id)}
                              copiedId={copiedId}
                              onCopyOutput={handleCopyOutput}
                              isCanvas={isCanvas}
                              emphasizeMode="failed"
                            />
                          ))}
                          {block.runningEntries.map((entry) => (
                            <BorderlessToolRow
                              key={entry.id}
                              entry={entry}
                              desc={describeToolCall(entry, { jobStatus })}
                              expanded={Boolean(expandedItems[entry.id])}
                              onToggle={() => toggleExpanded(entry.id)}
                              copiedId={copiedId}
                              onCopyOutput={handleCopyOutput}
                              isCanvas={isCanvas}
                              emphasizeMode="live"
                            />
                          ))}
                          {block.liveThinkingEntry && (
                            <BorderlessThinkingRow
                              entry={block.liveThinkingEntry}
                              expanded={Boolean(
                                expandedItems[block.liveThinkingEntry.id],
                              )}
                              onToggle={() =>
                                toggleExpanded(block.liveThinkingEntry!.id)
                              }
                              isCanvas={isCanvas}
                            />
                          )}
                        </div>
                      );
                    }

                    const visibleFailedCollapsed =
                      block.failedEntries.slice(-2);
                    const hiddenFailedCount =
                      block.failedEntries.length -
                      visibleFailedCollapsed.length;

                    const { visibleEntries, hiddenEarlierCount } = expanded
                      ? sliceExpandedProcessEntries(
                          block.entries,
                          Boolean(expandedEarlier[block.id]),
                        )
                      : { visibleEntries: [], hiddenEarlierCount: 0 };

                    return (
                      <div
                        key={block.id}
                        data-testid={`worker-process-run-${block.id}`}
                        data-process-presentation={block.presentation}
                        data-expanded={expanded ? "true" : "false"}
                        className="space-y-1.5"
                      >
                        <button
                          type="button"
                          data-testid={`worker-process-toggle-${block.id}`}
                          aria-expanded={expanded}
                          title={block.summary.detailLine || block.summary.headline}
                          onClick={() => toggleExpanded(block.id)}
                          className="gs-process-toggle gs-worker-disclosure group inline-flex max-w-full items-center gap-1.5 px-1.5 py-0.5 -mx-1.5 text-left text-[13px]"
                        >
                          {block.summary.isLive && !expanded ? (
                            <StudioIcon
                              name="loader"
                              size="xs"
                              spin
                              className="shrink-0 gs-text-muted"
                            />
                          ) : null}
                          <span className="truncate">
                            {block.summary.headline}
                          </span>
                          {block.summary.durationLabel && (
                            <span className="shrink-0 font-mono text-[12px] opacity-80 tabular-nums">
                              · {block.summary.durationLabel}
                            </span>
                          )}
                          {(expanded || block.summary.hasIssues) &&
                            block.summary.detailLine && (
                              <span className="truncate text-[12px] opacity-80">
                                · {block.summary.detailLine}
                              </span>
                            )}
                          <span
                            className="gs-chevron inline-flex shrink-0 opacity-75"
                            data-open={expanded ? "true" : "false"}
                          >
                            <StudioIcon name="chevron-right" size="xs" />
                          </span>
                        </button>

                        {expanded ? (
                          <div className="gs-timeline-rail gs-stream-reveal space-y-1 py-0.5">
                            {hiddenEarlierCount > 0 && (
                              <button
                                type="button"
                                data-testid={`worker-process-show-earlier-${block.id}`}
                                onClick={() =>
                                  setExpandedEarlier((prev) => ({
                                    ...prev,
                                    [block.id]: true,
                                  }))
                                }
                                className="gs-process-toggle inline-flex items-center gap-1.5 px-2 py-1 -mx-2 text-[12px] font-medium gs-text-muted hover:text-[var(--gs-text)]"
                              >
                                <StudioIcon name="arrow-up" size="xs" />
                                <span>展开更早的 {hiddenEarlierCount} 步</span>
                              </button>
                            )}
                            {visibleEntries.map((entry) =>
                              entry.kind === "thinking" ? (
                                <BorderlessThinkingRow
                                  key={entry.id}
                                  entry={entry}
                                  expanded={Boolean(expandedItems[entry.id])}
                                  onToggle={() => toggleExpanded(entry.id)}
                                  isCanvas={isCanvas}
                                />
                              ) : (
                                <BorderlessToolRow
                                  key={entry.id}
                                  entry={entry}
                                  desc={describeToolCall(entry, { jobStatus })}
                                  expanded={Boolean(expandedItems[entry.id])}
                                  onToggle={() => toggleExpanded(entry.id)}
                                  copiedId={copiedId}
                                  onCopyOutput={handleCopyOutput}
                                  isCanvas={isCanvas}
                                />
                              ),
                            )}
                          </div>
                        ) : (
                          (visibleFailedCollapsed.length > 0 ||
                            block.runningEntries.length > 0 ||
                            block.liveThinkingEntry) && (
                            <div className="ml-[7px] pl-3.5 space-y-1.5 py-0.5">
                              {hiddenFailedCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => toggleExpanded(block.id)}
                                  className="text-[11px] gs-text-muted hover:text-[var(--gs-text-secondary)] hover:underline"
                                >
                                  还有 {hiddenFailedCount} 项较早失败，点击展开查看
                                </button>
                              )}
                              {visibleFailedCollapsed.map((entry) => (
                                <BorderlessToolRow
                                  key={entry.id}
                                  entry={entry}
                                  desc={describeToolCall(entry, { jobStatus })}
                                  expanded={Boolean(expandedItems[entry.id])}
                                  onToggle={() => toggleExpanded(entry.id)}
                                  copiedId={copiedId}
                                  onCopyOutput={handleCopyOutput}
                                  isCanvas={isCanvas}
                                  emphasizeMode="failed"
                                />
                              ))}
                              {block.runningEntries.map((entry) => (
                                <BorderlessToolRow
                                  key={entry.id}
                                  entry={entry}
                                  desc={describeToolCall(entry, { jobStatus })}
                                  expanded={Boolean(expandedItems[entry.id])}
                                  onToggle={() => toggleExpanded(entry.id)}
                                  copiedId={copiedId}
                                  onCopyOutput={handleCopyOutput}
                                  isCanvas={isCanvas}
                                  emphasizeMode="live"
                                />
                              ))}
                              {block.liveThinkingEntry && (
                                <BorderlessThinkingRow
                                  entry={block.liveThinkingEntry}
                                  expanded={Boolean(
                                    expandedItems[block.liveThinkingEntry.id],
                                  )}
                                  onToggle={() =>
                                    toggleExpanded(block.liveThinkingEntry!.id)
                                  }
                                  isCanvas={isCanvas}
                                />
                              )}
                            </div>
                          )
                        )}
                      </div>
                    );
                  }

                  // 4) Progress / Plan / Attention / Failure reports
                  if (block.type === "progress_report") {
                    const entry = block.entry;
                    const entryQuoteSummary = getQuotedTargetSummary(
                      quotedTargetIndex,
                      entry.id,
                    );
                    const entryQuoteStateClass =
                      entryQuoteSummary.state === "draft"
                        ? "gs-quoted-target-draft"
                        : entryQuoteSummary.state === "referenced"
                          ? "gs-quoted-target-referenced"
                          : "";
                    const isEntryHighlighted = highlightedEntryId === entry.id;
                    const planStats =
                      entry.subject === "plan"
                        ? parsePlanChecklistStats(entry.body)
                        : null;
                    const isDangerReport =
                      entry.subject === "failed" || entry.subject === "blocked";
                    const isWarningReport = entry.subject === "question";
                    const containerClass = isDangerReport
                      ? "gs-callout gs-callout-danger rounded-xl px-4 py-3 space-y-1.5"
                      : isWarningReport
                        ? "gs-callout gs-callout-warning rounded-xl px-4 py-3 space-y-1.5"
                        : "rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))]/45 px-3.5 py-2 space-y-1.5";

                    return (
                      <div
                        key={entry.id}
                        data-testid={`worker-progress-${entry.id}`}
                        data-quote-target-id={entry.id}
                        data-quote-target-kind="worker_progress"
                        data-quote-source-label={formatProgressSubjectLabel(entry.subject)}
                        data-quote-state={entryQuoteSummary.state}
                        data-card-selected={selectedCardId === entry.id ? "true" : "false"}
                        onClick={(e) => {
                          if (shouldIgnoreCardSelectClick(e)) return;
                          setSelectedCardId(entry.id);
                        }}
                        onContextMenu={(e) =>
                          handleEntryContextMenu(e, entry, entry.body, {
                            isCard: true,
                          })
                        }
                        className={`group gs-quote-card-selectable transition ${containerClass} ${
                          isEntryHighlighted ? "gs-message-jump-highlight" : ""
                        } ${entryQuoteStateClass} ${
                          selectedCardId === entry.id ? "gs-quote-card-selected" : ""
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--gs-text-secondary)]">
                            <StudioIcon
                              name={
                                isDangerReport
                                  ? "alert-triangle"
                                  : isWarningReport
                                    ? "alert-circle"
                                    : entry.subject === "plan"
                                      ? "check-circle"
                                      : "layers"
                              }
                              size="xs"
                              tone={
                                isDangerReport
                                  ? "danger"
                                  : isWarningReport
                                    ? "warning"
                                    : "muted"
                              }
                            />
                            <span>{formatProgressSubjectLabel(entry.subject)}</span>
                            {planStats && (
                              <span className="text-[11px] font-mono tabular-nums gs-text-muted font-normal">
                                {planStats.done}/{planStats.total}
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <QuoteSourceBadge
                              targetId={entry.id}
                              summary={entryQuoteSummary}
                              onJumpToReference={() => {
                                if (entryQuoteSummary.state === "draft") {
                                  inputRef.current?.focus();
                                } else if (
                                  entryQuoteSummary.referencingMessageIds.length > 0
                                ) {
                                  jumpToWorkerTarget(
                                    entryQuoteSummary.referencingMessageIds[
                                      entryQuoteSummary.referencingMessageIds.length - 1
                                    ]!,
                                  );
                                }
                              }}
                            />
                            {formatEntryClock(entry.createdAt) && (
                              <span className="gs-text-muted tabular-nums text-[11px]">
                                {formatEntryClock(entry.createdAt)}
                              </span>
                            )}
                          </div>
                        </div>
                        <MarkdownContent
                          content={normalizeWorkerProseMarkdown(entry.body)}
                          context={{ surface: "chat", projectId }}
                          className="gs-chat-prose-compact gs-worker-prose"
                        />
                        {inlineQuoteTarget?.targetId === entry.id && (
                          <ChatInlineQuoteComposer
                            quote={inlineQuoteTarget}
                            sessionKind="worker"
                            submitting={sending}
                            onStageToComposer={(q) => {
                              handleStageQuote(q);
                              setInlineQuoteTarget(null);
                            }}
                            onSendImmediately={handleSendInlineQuote}
                            onCancel={() => setInlineQuoteTarget(null)}
                          />
                        )}
                      </div>
                    );
                  }

                  // 5) System lifecycle & cross-CLI collaboration milestone lines (borderless)
                  if (block.type === "system_event") {
                    const entry = block.entry;
                    const isSameCliHotSwitch =
                      entry.subject === "handoff" &&
                      /同\s*CLI|无损热切换/.test(entry.body);
                    const collabMeta: Record<
                      string,
                      {
                        icon:
                          | "git-branch"
                          | "users"
                          | "shield-check"
                          | "arrow-right";
                        label: string;
                      }
                    > = {
                      handoff: {
                        icon: "git-branch",
                        label: isSameCliHotSwitch ? "模型切换" : "跨 CLI 接力",
                      },
                      consult: { icon: "users", label: "只读会诊" },
                      review: { icon: "shield-check", label: "异构盲审" },
                      delegate: { icon: "arrow-right", label: "专业接棒" },
                    };
                    const matchedCollab = entry.subject
                      ? collabMeta[entry.subject]
                      : undefined;
                    if (matchedCollab && entry.subject) {
                      return (
                        <div
                          key={entry.id}
                          data-testid={`worker-${entry.subject}-event-${entry.id}`}
                          className="border-y border-[var(--gs-hairline)] py-2 text-[12px] flex items-center justify-between gap-2"
                        >
                          <span className="inline-flex items-center gap-2 min-w-0 text-[var(--gs-text-secondary)]">
                            <StudioIcon
                              name={matchedCollab.icon}
                              size="xs"
                              tone="muted"
                              className="shrink-0"
                            />
                            <span
                              title={matchedCollab.label}
                              className="font-semibold shrink-0"
                            >
                              {matchedCollab.label}
                            </span>
                            <span className="truncate gs-text-muted">
                              {entry.body}
                            </span>
                          </span>
                          {formatEntryClock(entry.createdAt) && (
                            <span className="text-[11px] gs-text-muted tabular-nums shrink-0">
                              {formatEntryClock(entry.createdAt)}
                            </span>
                          )}
                        </div>
                      );
                    }
                    const prevBlock = blockIdx > 0 ? blocks[blockIdx - 1] : null;
                    const isConsecutiveDuplicateSystemNote =
                      prevBlock?.type === "system_event" &&
                      !(prevBlock.entry.subject && collabMeta[prevBlock.entry.subject]) &&
                      prevBlock.entry.body.trim() === entry.body.trim();
                    if (isConsecutiveDuplicateSystemNote) {
                      return null;
                    }
                    return (
                      <div
                        key={entry.id}
                        className="mt-2 flex items-center justify-center gap-2 py-0.5 text-[11px] text-[var(--muted-foreground)]"
                      >
                        <span className="h-px flex-1 bg-[var(--gs-hairline)]" />
                        <span className="truncate max-w-[85%]">{entry.body}</span>
                        <span className="h-px flex-1 bg-[var(--gs-hairline)]" />
                      </div>
                    );
                  }

                  // 6) Assistant / Worker Markdown prose (clean borderless editorial flow matching reference)
                  const entry = block.entry;
                  const entryClock = formatEntryClock(entry.createdAt);
                  const entryQuoteSummary = getQuotedTargetSummary(
                    quotedTargetIndex,
                    entry.id,
                  );
                  const entryQuoteStateClass =
                    entryQuoteSummary.state === "draft"
                      ? "gs-quoted-target-draft"
                      : entryQuoteSummary.state === "referenced"
                        ? "gs-quoted-target-referenced"
                        : "";
                  const isEntryHighlighted = highlightedEntryId === entry.id;
                  return (
                    <div
                      key={entry.id}
                      data-testid={`worker-assistant-msg-${entry.id}`}
                      data-outline-turn-id={
                        !entry.streaming && entry.body.trim().length > 0
                          ? entry.id
                          : undefined
                      }
                      data-outline-role={
                        !entry.streaming && entry.body.trim().length > 0
                          ? "assistant"
                          : undefined
                      }
                      data-quote-target-id={entry.id}
                      data-quote-target-kind="worker_assistant"
                      data-quote-source-label={
                        roleLabel ? `${roleLabel} 回复` : "Worker 回复"
                      }
                      data-quote-state={entryQuoteSummary.state}
                      onContextMenu={(e) =>
                        handleEntryContextMenu(e, entry, entry.body)
                      }
                      title={
                        entryClock
                          ? `${roleLabel} Worker · ${entryClock}`
                          : undefined
                      }
                      className={`group flex items-start gap-2.5 transition ${
                        isEntryHighlighted ? "gs-message-jump-highlight" : ""
                      } ${entryQuoteStateClass}`}
                    >
                      <div className="mt-0.5 shrink-0">
                        <ChatStreamAvatar
                          identity={workerBotIdentity}
                          status={entry.streaming && !isTerminalJob ? "running" : "idle"}
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <ChatSenderHeaderLine
                          displayName={workerBotIdentity.displayName}
                          roleTitle={workerBotIdentity.roleTitle}
                          timestamp={entryClock || undefined}
                          extra={
                            entry.streaming && !isTerminalJob ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--gs-text-secondary)]">
                                <span className="h-1.5 w-1.5 rounded-full gs-dot gs-dot-success gs-dot-breathe" />
                                <span>实时输出中</span>
                              </span>
                            ) : null
                          }
                        />
                        <div>
                          <MarkdownContent
                            content={normalizeWorkerProseMarkdown(entry.body)}
                            context={{ surface: "chat", projectId }}
                            className={
                              isCanvas
                                ? "gs-worker-prose"
                                : "gs-chat-prose-compact gs-worker-prose"
                            }
                          />
                        </div>
                        <div className="flex items-center justify-end gap-1.5">
                          <QuoteSourceBadge
                            targetId={entry.id}
                            summary={entryQuoteSummary}
                            onJumpToReference={() => {
                              if (entryQuoteSummary.state === "draft") {
                                inputRef.current?.focus();
                              } else if (
                                entryQuoteSummary.referencingMessageIds.length > 0
                              ) {
                                jumpToWorkerTarget(
                                  entryQuoteSummary.referencingMessageIds[
                                    entryQuoteSummary.referencingMessageIds.length - 1
                                  ]!,
                                );
                              }
                            }}
                          />
                        </div>
                        {inlineQuoteTarget?.targetId === entry.id && (
                          <ChatInlineQuoteComposer
                            quote={inlineQuoteTarget}
                            sessionKind="worker"
                            submitting={sending}
                            onStageToComposer={(q) => {
                              handleStageQuote(q);
                              setInlineQuoteTarget(null);
                            }}
                            onSendImmediately={handleSendInlineQuote}
                            onCancel={() => setInlineQuoteTarget(null)}
                          />
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {/* 关键失败横幅（仅在工单处于 failed 且有错误原因时强调呈现） */}
              {jobErrorBanner && (
                <div
                  role="alert"
                  data-testid="worker-job-error-banner"
                  className="gs-callout gs-callout-danger rounded-xl px-4 py-3 text-[13px] leading-relaxed flex items-start gap-2.5"
                >
                  <StudioIcon
                    name="alert-triangle"
                    size="sm"
                    tone="danger"
                    className="mt-0.5 shrink-0"
                  />
                  <div className="min-w-0 whitespace-pre-wrap break-words">
                    {jobErrorBanner}
                  </div>
                </div>
              )}

              {/* 底部实时活跃行 */}
              {isRunning && !isTerminalJob && liveActivity && !lastBlockAlreadyLive && (
                <div
                  data-testid="worker-chat-live-indicator"
                  className="flex items-center gap-2 pt-1 text-[12px] gs-text-muted tabular-nums"
                >
                  <StudioIcon name="loader" size="xs" spin className="shrink-0" />
                  <span className="truncate">
                    {liveHeadline ?? "执行中"}
                    {metrics.planProgress
                      ? ` · ${metrics.planProgress.done}/${metrics.planProgress.total} 步`
                      : ""}
                  </span>
                </div>
              )}
            </div>
          </div>

        <ChatQuoteSelectionToolbar
          containerRef={streamInnerRef}
          sourceSession="worker_session"
          active={canSendMessage}
          suppressed={Boolean(contextMenu?.open)}
          onQuoteSelection={handleStageQuote}
          onAnnotateSelection={handleOpenInlineQuote}
        />

        <QuoteContextMenu
          open={Boolean(contextMenu?.open)}
          x={contextMenu?.x ?? 0}
          y={contextMenu?.y ?? 0}
          headerLabel={contextMenu?.headerLabel}
          items={contextMenu?.items ?? []}
          onClose={closeContextMenu}
        />

        {/* 向上阅读历史时的新消息回到底部圆形悬浮钮 */}
        <ChatScrollToBottomButton
          visible={showScrollToBottom}
          testId="worker-scroll-to-bottom"
          ariaLabel="回到底部"
          title="回到底部"
          onClick={() => scrollToBottom("smooth")}
        />

        <ChatTurnMinimapOutline
          enabled={isCanvas}
          items={outlineTurnItems}
          activeId={activeOutlineId}
          highlightedId={highlightedEntryId}
          onSelectTurn={jumpToWorkerTarget}
        />
      </div>

      {/* 直接向 Worker 发送双向消息输入框（全站唯一 UnifiedChatComposer） */}
      {showComposer && (
        <UnifiedChatComposer
          variant={isCanvas ? "canvas" : "drawer"}
          testIdPrefix="worker"
          wrapperTestId="worker-chat-composer"
          shellTestId="worker-chat-composer-shell"
          textareaTestId="drawer-steer-input"
          sendButtonTestId="drawer-steer-send"
          textareaRef={inputRef}
          value={draftText}
          onChange={onDraftChange}
          placeholder={
            canSendMessage
              ? jobStatus === "merge_blocked"
                ? "输入冲突解决指引，发送后将自动唤醒任务解决并重新合入…"
                : effectiveSendMode === "reopen_session"
                  ? jobStatus === "done" || jobStatus === "merged" || jobStatus === "completed"
                    ? "继续追问或追加改动，发送后将基于最新主干自动唤醒续聊…"
                    : "输入补充指令，发送后将自动唤醒该 Worker 会话继续执行…"
                  : hasSlashSkills
                    ? `给「${roleLabel}」发消息，或键入 / 调用能力…`
                    : `给「${roleLabel}」发消息，纠偏、提问或补充要求…`
              : cannotSendReason
                ? "当前会话为只读状态"
                : "该 Worker 会话已结束，当前为只读回看"
          }
          sendAriaLabel={`发送给 ${roleLabel}`}
          tone={isDraggingImages ? "drag-active" : "default"}
          action={{
            sending,
            disabled: !canSendMessage || sending,
            disabledReason: cannotSendReason,
            isGenerating: isRunning && !isTerminalJob,
            canSendWhileGenerating: canSendMessage,
            canSubmit: canSendMessage && !hasUploadingAttachments && canSubmitCurrentDraft,
            justSentPulse,
            sendShortcut,
          }}
          onSend={() => triggerSend()}
          onStop={onStop}
          onPaste={canSendMessage ? handleComposerPaste : undefined}
          onDragOver={canSendMessage ? handleComposerDragOver : undefined}
          onDragLeave={canSendMessage ? handleComposerDragLeave : undefined}
          onDrop={canSendMessage ? handleComposerDrop : undefined}
          inputNode={
            <input
              ref={imageInputRef}
              type="file"
              accept={DISPATCH_IMAGE_ACCEPT}
              multiple
              data-testid="worker-image-input"
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                enqueueImageFiles(files);
              }}
            />
          }
          slots={{
            aboveShell: roundFilterBanner,
            attachments: {
              enabled: true,
              allowLinks: true,
              imageCount: pendingAttachments.length,
              maxImages,
              linkCount: pendingLinks.length,
              maxLinks: COMPOSER_MAX_LINK_ATTACHMENTS,
              triggerTestId: "worker-attach-trigger-btn",
              menuTestId: "worker-attach-menu",
              imageItemTestId: "worker-attach-image-item",
              linkItemTestId: "worker-attach-link-item",
              linkFormTestId: "worker-link-form",
              onPickFiles: () => imageInputRef.current?.click(),
              onAddLink: (link) =>
                setPendingLinks((prev) =>
                  [...prev, link].slice(0, COMPOSER_MAX_LINK_ATTACHMENTS),
                ),
              pendingNode: (
                <>
                  <ComposerAttachmentBar
                    projectId={projectId}
                    images={pendingAttachments}
                    error={attachmentError}
                    onDismissError={() => setAttachmentError(null)}
                    onRemoveImage={handleRemovePendingAttachment}
                    onRetryImage={handleRetryPendingAttachment}
                    onPreview={(items, index) => setLightboxState({ items, index })}
                    testIdPrefix="worker"
                  />
                  <ComposerPendingLinksBar
                    testId="worker-pending-links"
                    links={pendingLinks}
                    onRemove={(linkId) =>
                      setPendingLinks((prev) =>
                        prev.filter((item) => item.id !== linkId),
                      )
                    }
                  />
                  <ComposerPendingQuotesBar
                    testId="worker-pending-quotes"
                    quotes={pendingQuotes}
                    onUpdateQuote={(quoteId, patch) =>
                      setPendingQuotes((prev) =>
                        prev.map((q) => (q.id === quoteId ? { ...q, ...patch } : q)),
                      )
                    }
                    onRemoveQuote={(quoteId) =>
                      setPendingQuotes((prev) => prev.filter((q) => q.id !== quoteId))
                    }
                    onClearAll={() => setPendingQuotes([])}
                    onLocateSource={(q) => jumpToWorkerTarget(q.targetId)}
                  />
                </>
              ),
            },
            commands: hasSlashSkills
              ? {
                  label: "能力指令",
                  open: cuiPaletteOpen,
                  menuItemTestId: "worker-slash-trigger-btn",
                  onToggle: () => setCuiPaletteOpen((prev) => !prev),
                  popoverNode:
                    shouldShowCuiPalette && skills ? (
                      <CapabilityCuiPalette
                        skills={skills}
                        query={draftText.trim().startsWith("/") ? draftText.trim() : ""}
                        projectId={projectId}
                        projectEngine={projectEngine}
                        onClose={() => setCuiPaletteOpen(false)}
                        onInsertPrompt={(text) => {
                          onDraftChange(text);
                          setCuiPaletteOpen(false);
                          inputRef.current?.focus();
                        }}
                        onRunResult={(result) => {
                          if (onRunCapabilityResult) {
                            onRunCapabilityResult(result);
                          } else {
                            onDraftChange(
                              draftText.trim()
                                ? `${draftText}\n${result.summary}`
                                : result.summary,
                            );
                          }
                          setCuiPaletteOpen(false);
                        }}
                      />
                    ) : null,
                }
              : undefined,
            modelSelector:
              modelSwitcher && modelSwitcher.canSwitch
                ? {
                    ...modelSwitcher,
                    compact: !isCanvas,
                  }
                : null,
            statusHint: composerStatusHintNode,
          }}
        />
      )}

      {!showComposer && composerStatusHintNode && (
        <div
          className={
            isCanvas
              ? "shrink-0 bg-[var(--gs-bg)] px-3.5 sm:px-8 pb-3 pt-1"
              : "shrink-0 bg-[var(--gs-bg)] px-3.5 pb-2 pt-1"
          }
        >
          <div className={isCanvas ? "mx-auto w-full max-w-[760px]" : ""}>
            {composerStatusHintNode}
          </div>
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
