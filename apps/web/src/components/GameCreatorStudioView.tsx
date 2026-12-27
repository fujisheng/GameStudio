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
} from "react";
import { createPortal } from "react-dom";
import { StudioIcon } from "./icons";
import "../styles/v3/pages.css";
import "../styles/v3/settings-global-v2.css";
import type {
  Discussion,
  DiscussionAttachment,
  DiscussionMessage,
  TaskType,
} from "@gamestudio/protocol";
import {
  ApiError,
  api,
  discussionAttachmentUrl,
  projectLivePreviewUrl,
  type ArtifactRecord,
  type BlueprintDocKey,
  type BlueprintStage,
  type PlannedTaskItem,
  type ProjectBlueprint,
} from "../lib/api";
import {
  TASK_STATUS_LABELS,
  formatBytes,
  formatTimeShort,
  taskStatusBadgeClass,
} from "../lib/format";
import { formatBackShortcut } from "../lib/platform-shortcuts";
import { useStudio } from "../lib/store";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { ArtifactPreview } from "./ArtifactPreview";
import { InboxView } from "./InboxView";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import { MarkdownContent } from "./MarkdownContent";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { EmptyState } from "./ui/EmptyState";
import { FilterTrigger } from "./ui/FilterTrigger";
import { IconActionButton } from "./ui/IconActionButton";
import { useOverlayLayer, useTopLayerEscape } from "./ui/Sheet";
import { StatusDot } from "./ui/StatusDot";
import { StudioSelect } from "./ui/StudioSelect";
import { RightDockUtilityCluster } from "./right-dock";
import { PageHeader } from "./v3/pages/PageHeader";
import { Col2RestoreTrigger } from "./v3/shell/Col2DomainHost";

type StagePanelTab = "concept" | "specs" | "tasks" | "executing" | "preview";
type SpecSubTab = "tech" | "art" | "gameplay" | "qa";

const STAGE_STEPS: ReadonlyArray<{
  id: StagePanelTab;
  stepNum: number;
  title: string;
  subtitle: string;
}> = [
  { id: "concept", stepNum: 1, title: "调研与总方案", subtitle: "确认玩法方向" },
  { id: "specs", stepNum: 2, title: "专项细化", subtitle: "技术/美术/玩法/QA" },
  { id: "tasks", stepNum: 3, title: "任务表", subtitle: "审阅可执行清单" },
  { id: "executing", stepNum: 4, title: "AI 自动制作", subtitle: "支持中途改方案" },
  { id: "preview", stepNum: 5, title: "效果与试玩", subtitle: "验收并继续迭代" },
];

const SPEC_SUBTABS: ReadonlyArray<{
  key: SpecSubTab;
  label: string;
  field: "techDocMd" | "artDocMd" | "gameplayDocMd" | "qaDocMd";
}> = [
  { key: "tech", label: "技术方案", field: "techDocMd" },
  { key: "art", label: "美术与界面", field: "artDocMd" },
  { key: "gameplay", label: "玩法与数值", field: "gameplayDocMd" },
  { key: "qa", label: "QA 验收", field: "qaDocMd" },
];

const QUICK_CAPSULE_DEFS: ReadonlyArray<{
  id: string;
  label: string;
  categories: ReadonlyArray<string>;
}> = [
  { id: "cap-design", label: "调研策划", categories: ["design"] },
  { id: "cap-tech", label: "技术架构", categories: ["engineering"] },
  { id: "cap-art", label: "美术体验", categories: ["art"] },
  { id: "cap-balance", label: "数值配表", categories: ["config"] },
  { id: "cap-qa", label: "试玩查错", categories: ["qa"] },
];

const DISCIPLINE_LABELS: Readonly<Record<PlannedTaskItem["discipline"], string>> = {
  design: "策划设计",
  tech: "程序实现",
  art: "美术界面",
  config: "数值配表",
  qa: "QA 验收",
};

function mapBlueprintStageToTab(stage: BlueprintStage): StagePanelTab {
  switch (stage) {
    case "ideation":
    case "concept_review":
      return "concept";
    case "blueprints":
      return "specs";
    case "task_plan":
      return "tasks";
    case "executing":
      return "executing";
    case "review_done":
      return "preview";
  }
}

function friendlyTaskStatusText(status: string): string {
  switch (status) {
    case "in_progress":
      return "AI 正在全力制作";
    case "in_review":
      return "做好了，等你拍板";
    case "blocked":
      return "需要你拿主意";
    case "ready":
      return "已就绪，即将执行";
    case "queued":
      return "排队准备中";
    case "done":
      return "已完成";
    case "changes_requested":
      return "按你的意见返工中";
    default:
      return TASK_STATUS_LABELS[status as keyof typeof TASK_STATUS_LABELS] ?? status;
  }
}

export function GameCreatorStudioView() {
  const {
    projects,
    selectedProjectId,
    setSelectedProjectId,
    selectedDiscussionId,
    discussionDeltasById,
    discussionVersionById,
    clearDiscussionDeltas,
    skills,
    inbox,
    dagByProject,
    taskDetailsVersion,
    can,
    openCreateProjectModal,
    openTaskInspector,
    openTaskChat,
    refreshProjectDag,
    refreshWorkflows,
    refreshInbox,
    navigationBackTarget,
    goBackNavigation,
    setActiveTab,
    setProMode,
  } = useStudio();

  const activeProject = useMemo(() => {
    if (selectedProjectId !== "all") {
      const found = projects.find((p) => p.id === selectedProjectId);
      if (found) return found;
    }
    return projects[0] ?? null;
  }, [projects, selectedProjectId]);

  const [blueprint, setBlueprint] = useState<ProjectBlueprint | null>(null);
  const [stageTab, setStageTab] = useState<StagePanelTab>("concept");
  const [specSubTab, setSpecSubTab] = useState<SpecSubTab>("tech");
  const [loadingBlueprint, setLoadingBlueprint] = useState(false);

  const [discussionDetail, setDiscussionDetail] = useState<{
    discussion: Discussion;
    messages: DiscussionMessage[];
    attachments: DiscussionAttachment[];
  } | null>(null);

  const [hasLiveWebPreview, setHasLiveWebPreview] = useState(false);
  const [projectArtifacts, setProjectArtifacts] = useState<ArtifactRecord[]>([]);
  const [previewNonce, setPreviewNonce] = useState(1);
  const [fullscreenPreviewOpen, setFullscreenPreviewOpen] = useState(false);

  // 对话输入状态
  const [composerText, setComposerText] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<
    DiscussionAttachment[]
  >([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [skillsPopoverOpen, setSkillsPopoverOpen] = useState(false);
  const [skillSearch, setSkillSearch] = useState("");
  const skillsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const skillsPopoverRef = useRef<HTMLDivElement | null>(null);
  const [skillsPopoverStyle, setSkillsPopoverStyle] = useState<CSSProperties>({
    position: "fixed",
    left: 8,
    top: 8,
    width: 300,
    maxHeight: 340,
    zIndex: 90,
  });

  const closeSkillsPopover = useCallback(() => {
    setSkillsPopoverOpen(false);
    setSkillSearch("");
  }, []);

  const isSkillsPopoverTop = useOverlayLayer(skillsPopoverOpen, "popover");
  useTopLayerEscape(skillsPopoverOpen, isSkillsPopoverTop, closeSkillsPopover);

  const syncSkillsPopoverPosition = useCallback(() => {
    const anchor = skillsTriggerRef.current;
    if (!anchor || typeof window === "undefined") return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    const width = Math.min(300, Math.max(240, vw - 16));
    const maxHeight = 340;
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    if (spaceBelow >= 200 || spaceBelow >= spaceAbove) {
      setSkillsPopoverStyle({
        position: "fixed",
        left,
        top: Math.max(8, rect.bottom + 4),
        width,
        maxHeight: Math.max(160, Math.min(maxHeight, spaceBelow)),
        zIndex: 90,
      });
    } else {
      setSkillsPopoverStyle({
        position: "fixed",
        left,
        bottom: Math.max(8, vh - rect.top + 4),
        width,
        maxHeight: Math.max(160, Math.min(maxHeight, spaceAbove)),
        zIndex: 90,
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!skillsPopoverOpen) return;
    syncSkillsPopoverPosition();
    window.addEventListener("resize", syncSkillsPopoverPosition);
    window.addEventListener("scroll", syncSkillsPopoverPosition, true);
    return () => {
      window.removeEventListener("resize", syncSkillsPopoverPosition);
      window.removeEventListener("scroll", syncSkillsPopoverPosition, true);
    };
  }, [skillsPopoverOpen, syncSkillsPopoverPosition]);

  useEffect(() => {
    if (!skillsPopoverOpen) return;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (skillsTriggerRef.current?.contains(target)) return;
      if (skillsPopoverRef.current?.contains(target)) return;
      closeSkillsPopover();
    };
    window.addEventListener("mousedown", onMouseDown, true);
    return () => window.removeEventListener("mousedown", onMouseDown, true);
  }, [closeSkillsPopover, skillsPopoverOpen]);

  // 文档编辑态
  const [editingDocKey, setEditingDocKey] = useState<BlueprintDocKey | null>(
    null,
  );
  const [docDraft, setDocDraft] = useState("");

  // 任务表编辑态
  const [addingTaskOpen, setAddingTaskOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskDesc, setNewTaskDesc] = useState("");
  const [newTaskDiscipline, setNewTaskDiscipline] =
    useState<PlannedTaskItem["discipline"]>("tech");
  const [newTaskRequireGate, setNewTaskRequireGate] = useState(false);

  // 中途改方案弹窗
  const [reviseModalOpen, setReviseModalOpen] = useState(false);
  const [reviseTargetDoc, setReviseTargetDoc] =
    useState<BlueprintDocKey>("gameplay");
  const [reviseNote, setReviseNote] = useState("");
  const [reviseCreateTask, setReviseCreateTask] = useState(true);
  const [reviseNotifyMode, setReviseNotifyMode] = useState<
    "queue" | "interrupt" | "none"
  >("queue");

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    items: MediaLightboxItem[];
    index: number;
  } | null>(null);

  const lastProjectIdRef = useRef<string | null>(null);
  const lastStageRef = useRef<BlueprintStage | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadStudioState = useCallback(
    async (projectId: string, syncStageTab: boolean) => {
      setLoadingBlueprint(true);
      try {
        const [bpRes, artRes] = await Promise.all([
          api.getProjectBlueprint(projectId),
          api.listProjectArtifacts(projectId),
        ]);
        const bp = bpRes.blueprint;
        setBlueprint(bp);
        setHasLiveWebPreview(artRes.hasLiveWebPreview);
        setProjectArtifacts(artRes.artifacts);

        if (
          syncStageTab ||
          lastStageRef.current !== bp.stage
        ) {
          setStageTab(mapBlueprintStageToTab(bp.stage));
          lastStageRef.current = bp.stage;
        }

        const discId = bp.discussionId ?? selectedDiscussionId;
        if (discId) {
          const detail = await api.getDiscussion(discId);
          setDiscussionDetail(detail);
          if (!detail.discussion.activeRunId) {
            clearDiscussionDeltas(discId);
          }
        } else {
          setDiscussionDetail(null);
        }
      } catch (err) {
        setErrorMsg(
          err instanceof ApiError ? err.message : "加载游戏创作台失败",
        );
      } finally {
        setLoadingBlueprint(false);
      }
    },
    [clearDiscussionDeltas, selectedDiscussionId],
  );

  const activeDiscId = blueprint?.discussionId ?? selectedDiscussionId ?? null;
  const discVersion = activeDiscId
    ? (discussionVersionById[activeDiscId] ?? 0)
    : 0;

  useEffect(() => {
    if (!activeProject) {
      setBlueprint(null);
      setDiscussionDetail(null);
      return;
    }
    const projectChanged = lastProjectIdRef.current !== activeProject.id;
    lastProjectIdRef.current = activeProject.id;
    void loadStudioState(activeProject.id, projectChanged);
    void refreshProjectDag(activeProject.id).catch(() => undefined);
  }, [
    activeProject,
    discVersion,
    taskDetailsVersion,
    loadStudioState,
    refreshProjectDag,
  ]);

  useEffect(() => {
    if (discVersion > 0 && hasLiveWebPreview) {
      setPreviewNonce((n) => n + 1);
    }
  }, [discVersion, hasLiveWebPreview]);

  if (!activeProject) {
    return (
      <div
        data-testid="game-creator-studio"
        className="gs-v3-page-shell gs-p5-container w-full"
      >
        <PageHeader title="创作工作室" />
        <div className="gs-v3-page-scroll flex items-center justify-center p-6">
          <EmptyState
            icon="gamepad"
            title="还没有选中任何游戏项目"
            description="回到全部项目选择工程，或直接创建第一个游戏项目。"
            primaryAction={
              can("project_manage")
                ? {
                    label: "新建项目",
                    icon: "plus",
                    onClick: () => openCreateProjectModal("idea"),
                  }
                : undefined
            }
          />
        </div>
      </div>
    );
  }

  const activeDiscussion = discussionDetail?.discussion ?? null;
  const liveDeltas = activeDiscussion
    ? (discussionDeltasById[activeDiscussion.id] ?? [])
    : [];
  const isAiRunning = Boolean(
    activeDiscussion?.activeRunId || blueprint?.pendingAiAction,
  );
  const canDiscuss = can("discuss", activeProject.id);
  const canTaskManage = can("task_manage", activeProject.id);

  const projectDagTasks = useMemo(() => {
    const all = dagByProject[activeProject.id]?.tasks ?? [];
    if (blueprint?.activeWorkflowRunId) {
      const wfTasks = all.filter(
        (t) =>
          t.workflowRunId === blueprint.activeWorkflowRunId &&
          t.taskType !== "epic",
      );
      if (wfTasks.length > 0) return wfTasks;
    }
    return all.filter((t) => t.taskType !== "epic");
  }, [dagByProject, activeProject.id, blueprint?.activeWorkflowRunId]);

  const doneCount = projectDagTasks.filter((t) => t.status === "done").length;
  const pendingApprovalCount =
    inbox.gates.filter((g) => g.projectId === activeProject.id).length +
    inbox.blockers.filter((b) => b.projectId === activeProject.id).length;

  const handleToggleCapsule = async (categories: ReadonlyArray<string>) => {
    if (!activeDiscussion || !canDiscuss) return;
    const matching = skills.filter(
      (sk) =>
        categories.includes(sk.category ?? "general") &&
        (sk.scope === "studio" || sk.projectId === activeProject.id),
    );
    if (matching.length === 0) return;
    const matchIds = matching.map((s) => s.id);
    const allIncluded = matchIds.every((id) =>
      activeDiscussion.capabilityIds.includes(id),
    );
    const next = allIncluded
      ? activeDiscussion.capabilityIds.filter((id) => !matchIds.includes(id))
      : Array.from(new Set([...activeDiscussion.capabilityIds, ...matchIds]));
    try {
      await api.updateDiscussion(activeDiscussion.id, { capabilityIds: next });
      await loadStudioState(activeProject.id, false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "切换能力失败");
    }
  };

  const handleToggleSingleSkill = async (skillId: string) => {
    if (!activeDiscussion || !canDiscuss) return;
    const exists = activeDiscussion.capabilityIds.includes(skillId);
    const next = exists
      ? activeDiscussion.capabilityIds.filter((id) => id !== skillId)
      : [...activeDiscussion.capabilityIds, skillId];
    try {
      await api.updateDiscussion(activeDiscussion.id, { capabilityIds: next });
      await loadStudioState(activeProject.id, false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "切换能力失败");
    }
  };

  const handleToggleMode = async () => {
    if (!activeDiscussion || !canDiscuss) return;
    const nextMode =
      activeDiscussion.mode === "readonly_plan" ? "editable" : "readonly_plan";
    try {
      await api.updateDiscussion(activeDiscussion.id, { mode: nextMode });
      await loadStudioState(activeProject.id, false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "切换操作权限失败");
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || !activeDiscussion || !canDiscuss) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const uploaded: DiscussionAttachment[] = [];
      for (const file of Array.from(files)) {
        const att = await api.uploadDiscussionAttachment(
          activeDiscussion.id,
          file,
        );
        uploaded.push(att);
      }
      setPendingAttachments((prev) => [...prev, ...uploaded]);
      await loadStudioState(activeProject.id, false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "上传参考图/文件失败");
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.files;
    if (items && items.length > 0 && activeDiscussion) {
      e.preventDefault();
      void handleUploadFiles(items);
    }
  };

  const handleSendChat = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!activeDiscussion || !composerText.trim() || sending || !canDiscuss) {
      return;
    }
    setSending(true);
    setErrorMsg(null);
    setStatusBanner(null);
    try {
      const res = await api.sendDiscussionMessage(activeDiscussion.id, {
        bodyMd: composerText.trim(),
        attachmentIds: pendingAttachments.map((a) => a.id),
      });
      setComposerText("");
      setPendingAttachments([]);
      if (res.warning) {
        setStatusBanner(res.warning);
      }
      await loadStudioState(activeProject.id, false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "发送消息失败");
    } finally {
      setSending(false);
    }
  };

  const handleStopAi = async () => {
    if (!activeDiscussion) return;
    try {
      await api.cancelDiscussionRun(activeDiscussion.id);
      clearDiscussionDeltas(activeDiscussion.id);
      await loadStudioState(activeProject.id, false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "停止失败");
    }
  };

  const handleResearchConcept = async () => {
    setBusyAction("concept");
    setErrorMsg(null);
    setStatusBanner(null);
    try {
      const res = await api.researchBlueprintConcept(activeProject.id, {
        idea: blueprint?.ideaMd || activeProject.description,
      });
      setBlueprint(res.blueprint);
      setStageTab("concept");
      setStatusBanner(
        res.dispatched
          ? "已通知 AI 策划深入调研并撰写总概念方案..."
          : res.warning || "已整理好总概念方案初稿，可直接查阅编辑",
      );
      await loadStudioState(activeProject.id, false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "发起调研失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmConceptAndGenerateSpecs = async (
    target: "all" | SpecSubTab = "all",
  ) => {
    setBusyAction("specs");
    setErrorMsg(null);
    setStatusBanner(null);
    try {
      const res = await api.generateBlueprintSpecs(activeProject.id, { target });
      setBlueprint(res.blueprint);
      setStageTab("specs");
      setStatusBanner(
        res.dispatched
          ? "总方案已确认！AI 正在细化技术、美术、玩法与 QA 专项方案..."
          : res.warning || "已生成技术 / 美术 / 玩法 / QA 四份专项方案，请逐项查看确认",
      );
      await loadStudioState(activeProject.id, false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "细化专项方案失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmSpecsAndGenerateTasks = async () => {
    setBusyAction("tasks");
    setErrorMsg(null);
    setStatusBanner(null);
    try {
      const res = await api.generateBlueprintTasks(activeProject.id);
      setBlueprint(res.blueprint);
      setStageTab("tasks");
      setStatusBanner(
        res.dispatched
          ? "专项方案已确认！AI 正在把方案拆解成详细可执行任务表..."
          : res.warning || "已生成可执行任务表，你可以微调或补充细节后启动制作",
      );
      await loadStudioState(activeProject.id, false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "生成任务表失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleLaunchExecution = async () => {
    setBusyAction("launch");
    setErrorMsg(null);
    setStatusBanner(null);
    try {
      const res = await api.launchBlueprintExecution(activeProject.id);
      setBlueprint(res.blueprint);
      setStageTab("executing");
      setStatusBanner(
        `已正式交由 Agent 自动执行（共 ${res.stageTasks.length} 个任务）。途中随时可改方案。`,
      );
      await Promise.all([
        refreshProjectDag(activeProject.id),
        refreshWorkflows(),
        loadStudioState(activeProject.id, false),
      ]);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "启动自动执行失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveDocEdit = async () => {
    if (!editingDocKey) return;
    setBusyAction("save-doc");
    setErrorMsg(null);
    const patch: Record<string, string> = {};
    if (editingDocKey === "concept") patch.conceptDocMd = docDraft;
    if (editingDocKey === "tech") patch.techDocMd = docDraft;
    if (editingDocKey === "art") patch.artDocMd = docDraft;
    if (editingDocKey === "gameplay") patch.gameplayDocMd = docDraft;
    if (editingDocKey === "qa") patch.qaDocMd = docDraft;
    try {
      const res = await api.updateProjectBlueprint(activeProject.id, patch);
      setBlueprint(res.blueprint);
      setEditingDocKey(null);
      setStatusBanner("方案内容已保存");
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "保存方案失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateTasksList = async (nextTasks: PlannedTaskItem[]) => {
    setBusyAction("save-tasks");
    try {
      const res = await api.updateProjectBlueprint(activeProject.id, {
        plannedTasks: nextTasks,
      });
      setBlueprint(res.blueprint);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "更新任务表失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddCustomTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || !blueprint) return;
    const typeMap: Record<PlannedTaskItem["discipline"], TaskType> = {
      design: "design",
      tech: "code",
      art: "art",
      config: "config",
      qa: "qa",
    };
    const nextItem: PlannedTaskItem = {
      key: `custom-${Date.now().toString(36)}`,
      title: newTaskTitle.trim(),
      description: newTaskDesc.trim() || newTaskTitle.trim(),
      discipline: newTaskDiscipline,
      taskType: typeMap[newTaskDiscipline],
      capabilitySlugs: [],
      dependsOnKeys: [],
      acceptanceCriteria: "按创作者新增要求实现并验证可用。",
      requireGate: newTaskRequireGate,
    };
    await handleUpdateTasksList([...blueprint.plannedTasks, nextItem]);
    setNewTaskTitle("");
    setNewTaskDesc("");
    setNewTaskRequireGate(false);
    setAddingTaskOpen(false);
  };

  const handleSubmitMidFlightRevision = async (e: FormEvent) => {
    e.preventDefault();
    if (!reviseNote.trim()) return;
    setBusyAction("revise");
    setErrorMsg(null);
    try {
      const res = await api.reviseBlueprintMidFlight(activeProject.id, {
        targetDoc: reviseTargetDoc,
        note: reviseNote.trim(),
        createRevisionTask: reviseCreateTask,
        notifyActiveRuns: reviseNotifyMode,
      });
      setBlueprint(res.blueprint);
      setReviseNote("");
      setReviseModalOpen(false);
      setStatusBanner(
        res.createdTask
          ? `方案已更新并新增优先任务「${res.createdTask.title}」交由 Agent 立即落实`
          : "修改要求已同步更新到方案并通知当前执行中的 Agent",
      );
      await Promise.all([
        refreshProjectDag(activeProject.id),
        refreshInbox(),
        loadStudioState(activeProject.id, false),
      ]);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "提交修改要求失败");
    } finally {
      setBusyAction(null);
    }
  };

  const openEditorForDoc = (key: BlueprintDocKey, initialMd: string) => {
    setEditingDocKey(key);
    setDocDraft(initialMd);
  };

  const currentSpecMeta =
    SPEC_SUBTABS.find((t) => t.key === specSubTab) ?? SPEC_SUBTABS[0];
  const currentSpecContent = blueprint?.[currentSpecMeta.field] ?? "";

  return (
    <div
      data-testid="game-creator-studio"
      className="gs-v3-page-shell gs-creator-container w-full"
    >
      {/* 统一 48px 单层页头 */}
      <header
        data-v3-title-row="true"
        className="gs-v2-page-header h-[48px] shrink-0 flex items-center justify-between gap-2 px-4"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Col2RestoreTrigger slotMode="inline" className="hidden lg:inline-flex" />
          {navigationBackTarget ? (
            <IconActionButton
              icon="arrow-left"
              label={`返回 ${navigationBackTarget.label}`}
              shortcut={formatBackShortcut()}
              testId="topbar-back-button"
              onClick={() => goBackNavigation()}
            />
          ) : null}
          <h1 className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            创作工作室
          </h1>
          <StudioSelect
            ariaLabel="当前创作的游戏"
            size="sm"
            value={activeProject.id}
            onChange={(next) => setSelectedProjectId(next)}
            options={projects.map((p) => ({
              value: p.id,
              label: p.name,
            }))}
          />
          {activeDiscussion && (
            <>
              <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
              <button
                type="button"
                onClick={() => void handleToggleMode()}
                disabled={!canDiscuss}
                className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
              >
                {activeDiscussion.mode === "editable" && (
                  <StatusDot tone="warning" size={5} />
                )}
                <span>{activeDiscussion.mode === "editable" ? "可改文件" : "仅出方案"}</span>
              </button>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 text-[12px]">
          {canDiscuss && (
            <Button
              variant="ghost"
              size="md"
              leadingIcon="edit"
              testId="open-midflight-revise-button"
              onClick={() => {
                setReviseTargetDoc(
                  stageTab === "specs"
                    ? specSubTab
                    : stageTab === "concept"
                      ? "concept"
                      : "gameplay",
                );
                setReviseModalOpen(true);
              }}
            >
              中途改方案
            </Button>
          )}

          <Button
            variant="ghost"
            size="md"
            leadingIcon="eye"
            onClick={() => setStageTab("preview")}
          >
            看效果{pendingApprovalCount > 0 ? ` (${pendingApprovalCount})` : ""}
          </Button>
          <div className="hidden lg:inline-flex items-center">
            <RightDockUtilityCluster showDivider />
          </div>
        </div>
      </header>

      {/* 单行 5 阶段导览条（底部下划线贴齐分割线） */}
      <div
        data-testid="creator-stage-stepper"
        className="shrink-0 flex items-center gap-1 overflow-x-auto gs-hairline-b bg-[var(--page-canvas,var(--gs-surface))] px-4 pt-1"
      >
        {STAGE_STEPS.map((st, idx) => {
          const active = stageTab === st.id;
          const currentStageTab = blueprint
            ? mapBlueprintStageToTab(blueprint.stage)
            : "concept";
          const currentIdx = STAGE_STEPS.findIndex(
            (s) => s.id === currentStageTab,
          );
          const myIdx = STAGE_STEPS.findIndex((s) => s.id === st.id);
          const passed =
            myIdx < currentIdx ||
            (blueprint?.stage === "review_done" && st.id === "preview");
          return (
            <div key={st.id} className="flex shrink-0 items-center gap-1">
              {idx > 0 ? (
                <span aria-hidden="true" className="px-1 pb-1 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  ·
                </span>
              ) : null}
              <button
                type="button"
                data-testid={`stage-step-${st.id}`}
                onClick={() => setStageTab(st.id)}
                className={`inline-flex h-[32px] items-center gap-1.5 rounded-none border-b-2 px-1.5 text-[12px] transition ${
                  active
                    ? "border-[var(--brand,var(--gs-accent))] bg-transparent font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                    : "border-transparent bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground)]"
                }`}
              >
                <span className="inline-flex h-4 w-4 items-center justify-center font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-muted))]">
                  {passed && !active ? <StudioIcon name="check" size="xs" /> : st.stepNum}
                </span>
                <span>{st.title}</span>
              </button>
            </div>
          );
        })}
      </div>

      <div className="gs-v3-page-scroll gs-p5-container space-y-4 p-4 sm:p-5">

      {statusBanner && (
        <div className="gs-callout gs-callout-success rounded-xl px-4 py-2.5 text-xs gs-status-text-success font-medium">
          {statusBanner}
        </div>
      )}
      {errorMsg && (
        <div className="gs-callout gs-callout-danger rounded-xl px-4 py-2.5 text-xs">
          {errorMsg}
        </div>
      )}

      {/* 核心左右分栏：左聊想法 + 右边动态工作舞台 */}
      <div className="gs-p5-creator-grid">
        {/* 左栏：连续对话舱 */}
        <section className="gs-ring-hairline bg-[var(--surface,var(--gs-surface))] min-w-0 flex flex-col rounded-[12px] overflow-hidden min-h-[560px]">
          <div className="gs-hairline-b flex items-center justify-between px-4 py-3">
            <div>
              <h2 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">和 AI 聊玩法与修改细节</h2>
              <p className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                支持发参考图、对细节提意见，满意后再更新到方案
              </p>
            </div>
            {isAiRunning && (
              <Button
                variant="danger"
                size="sm"
                leadingIcon="stop-alert"
                onClick={() => void handleStopAi()}
              >
                停止生成
              </Button>
            )}
          </div>

          {/* 折叠后的本步能力可搜索浮层（不推挤下方消息流） */}
          {activeDiscussion && (() => {
            const availableSkills = skills.filter(
              (sk) => sk.scope === "studio" || sk.projectId === activeProject.id,
            );
            const sq = skillSearch.trim().toLowerCase();
            const filteredSkills = sq
              ? availableSkills.filter((sk) =>
                  `${sk.name} ${sk.slug} ${sk.category ?? ""} ${sk.description ?? ""}`
                    .toLowerCase()
                    .includes(sq),
                )
              : availableSkills;

            return (
              <div className="gs-hairline-b px-3 py-1.5 flex items-center justify-between gap-2">
                <FilterTrigger
                  ref={skillsTriggerRef}
                  label="本步能力"
                  activeCount={activeDiscussion.capabilityIds.length}
                  open={skillsPopoverOpen}
                  testId="creator-skills-filter-trigger"
                  onClick={() => setSkillsPopoverOpen((v) => !v)}
                />
                {skillsPopoverOpen && typeof document !== "undefined"
                  ? createPortal(
                      <div
                        ref={skillsPopoverRef}
                        role="dialog"
                        aria-label="配置本步能力"
                        data-testid="creator-skills-popover"
                        style={{
                          ...skillsPopoverStyle,
                          boxShadow:
                            "var(--gs-shadow-popover, var(--gs-shadow-floating))",
                        }}
                        className="flex flex-col rounded-[10px] border border-[var(--gs-border-strong)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-1.5 text-[12px] text-[var(--gs-text)]"
                      >
                        <div className="mb-1.5 flex h-[28px] shrink-0 items-center gap-1.5 rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2">
                          <StudioIcon name="search" size="xs" tone="muted" className="shrink-0" />
                          <input
                            type="text"
                            data-testid="creator-skills-search"
                            aria-label="搜索技能"
                            placeholder="搜索技能名称或分类…"
                            value={skillSearch}
                            onChange={(ev) => setSkillSearch(ev.target.value)}
                            className="min-w-0 flex-1 border-0 bg-transparent text-[12px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--muted-foreground,var(--gs-text-muted))]"
                          />
                          {skillSearch ? (
                            <button
                              type="button"
                              aria-label="清空搜索"
                              onClick={() => setSkillSearch("")}
                              className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
                            >
                              <StudioIcon name="close" size="xs" />
                            </button>
                          ) : null}
                        </div>
                        {!sq ? (
                          <>
                            <div className="px-2 py-1 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                              快捷能力组合
                            </div>
                            <div className="space-y-0.5 pb-1">
                              {QUICK_CAPSULE_DEFS.map((cap) => {
                                const matching = availableSkills.filter((sk) =>
                                  cap.categories.includes(sk.category ?? "general"),
                                );
                                const enabled =
                                  matching.length > 0 &&
                                  matching.some((s) =>
                                    activeDiscussion.capabilityIds.includes(s.id),
                                  );
                                const isDisabled = !canDiscuss || matching.length === 0;
                                return (
                                  <button
                                    key={cap.id}
                                    type="button"
                                    role="menuitemcheckbox"
                                    aria-checked={enabled}
                                    disabled={isDisabled}
                                    onClick={() => void handleToggleCapsule(cap.categories)}
                                    className="flex h-[28px] w-full items-center gap-2 rounded-[6px] border-0 bg-transparent px-2 text-left text-[12px] text-[var(--foreground,var(--gs-text))] transition-colors hover:enabled:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:cursor-not-allowed disabled:opacity-45"
                                  >
                                    <span className="inline-flex w-3.5 shrink-0 items-center justify-center">
                                      {enabled ? (
                                        <StudioIcon
                                          name="check"
                                          size="xs"
                                          className="text-[var(--brand,var(--gs-accent))]"
                                        />
                                      ) : null}
                                    </span>
                                    <span className="min-w-0 flex-1 truncate">{cap.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                            <div role="separator" className="mx-1 my-1 h-px bg-[var(--gs-border)]" />
                          </>
                        ) : null}
                        <div className="px-2 py-1 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                          全部技能 ({activeDiscussion.capabilityIds.length}/{availableSkills.length})
                        </div>
                        <div className="max-h-[210px] overflow-y-auto overscroll-contain">
                          {filteredSkills.length === 0 ? (
                            <div className="px-2 py-3 text-center text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              暂无匹配技能
                            </div>
                          ) : (
                            filteredSkills.map((sk) => {
                              const active = activeDiscussion.capabilityIds.includes(sk.id);
                              return (
                                <button
                                  key={sk.id}
                                  type="button"
                                  role="menuitemcheckbox"
                                  aria-checked={active}
                                  disabled={!canDiscuss}
                                  data-testid={`creator-skill-option-${sk.slug}`}
                                  onClick={() => void handleToggleSingleSkill(sk.id)}
                                  className="flex h-[28px] w-full items-center gap-2 rounded-[6px] border-0 bg-transparent px-2 text-left text-[12px] text-[var(--foreground,var(--gs-text))] transition-colors hover:enabled:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                  <span className="inline-flex w-3.5 shrink-0 items-center justify-center">
                                    {active ? (
                                      <StudioIcon
                                        name="check"
                                        size="xs"
                                        className="text-[var(--brand,var(--gs-accent))]"
                                      />
                                    ) : null}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate">{sk.name}</span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>,
                      document.body,
                    )
                  : null}
              </div>
            );
          })()}

          {/* 对话消息流 */}
          <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-4 space-y-3">
            {(discussionDetail?.messages ?? []).length === 0 && liveDeltas.length === 0 && (
              <EmptyState
                size="sm"
                icon="sparkles"
                title="描述你的游戏想法"
                description="说出核心玩法、画风或参考作品，也可以直接粘贴草图。"
                className="py-12"
              />
            )}
            {(discussionDetail?.messages ?? []).map((msg) => {
              const isHuman = msg.senderKind === "human";
              const isSystem = msg.senderKind === "system";
              const toolExpanded = Boolean(expandedTools[msg.id]);

              if (isSystem) {
                return (
                  <div
                    key={msg.id}
                    className="gs-callout gs-callout-warning rounded-xl px-3 py-2 text-xs gs-status-text-warning"
                  >
                    {msg.bodyMd}
                  </div>
                );
              }

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isHuman ? "items-end" : "items-start"}`}
                >
                  <div
                    className={`max-w-[94%] rounded-[10px] p-3 space-y-2 ${
                      isHuman
                        ? "bg-[var(--brand-soft,var(--gs-accent-soft))]"
                        : "bg-transparent px-0.5 py-1"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 text-[11px] gs-text-muted">
                      <span className="font-semibold">{msg.senderLabel}</span>
                      <span className="tabular-nums">
                        {formatTimeShort(msg.createdAt)}
                      </span>
                    </div>

                    {msg.toolEvents.length > 0 && (
                      <div className="gs-surface rounded-xl border text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTools((prev) => ({
                              ...prev,
                              [msg.id]: !prev[msg.id],
                            }))
                          }
                          className="flex w-full items-center justify-between px-2.5 py-1.5 gs-text-muted"
                        >
                          <span className="inline-flex items-center gap-1">
                            <StudioIcon name="wrench" size="xs" />
                            <span>AI 查阅与修改记录 ({msg.toolEvents.length})</span>
                          </span>
                          {toolExpanded ? (
                            <StudioIcon name="chevron-down" size="sm" />
                          ) : (
                            <StudioIcon name="chevron-right" size="sm" />
                          )}
                        </button>
                        {toolExpanded && (
                          <div className="border-t border-[var(--gs-border)] px-2.5 py-2 space-y-1 font-mono text-[11px]">
                            {msg.toolEvents.map((ev, idx) => (
                              <div key={`${msg.id}-t-${idx}`}>
                                [{ev.toolName ?? ev.eventKind}] {ev.text ?? ""}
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
                        projectId: activeProject.id,
                      }}
                    />

                    {msg.attachmentIds.length > 0 && activeDiscussion && (() => {
                      const imageGallery: MediaLightboxItem[] = msg.attachmentIds
                        .map((attId) =>
                          discussionDetail?.attachments.find((a) => a.id === attId),
                        )
                        .filter((att): att is NonNullable<typeof att> =>
                          Boolean(att?.isImage),
                        )
                        .map((att) => ({
                          id: `creator-att:${att.id}`,
                          src: discussionAttachmentUrl(activeDiscussion.id, att.id),
                          alt: att.name,
                          title: att.name,
                          sourcePath: att.name,
                          sourceLabel: "创作参考图",
                          mimeType: att.mimeType,
                          sizeBytes: att.sizeBytes,
                        }));

                      return (
                        <div className="flex flex-wrap gap-2">
                          {msg.attachmentIds.map((attId) => {
                            const att = discussionDetail?.attachments.find(
                              (a) => a.id === attId,
                            );
                            if (att?.isImage) {
                              const imgIdx = imageGallery.findIndex(
                                (g) => g.id === `creator-att:${att.id}`,
                              );
                              const item = imageGallery[imgIdx]!;
                              return (
                                <InlineMediaThumbnail
                                  key={attId}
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
                                key={attId}
                                href={discussionAttachmentUrl(
                                  activeDiscussion.id,
                                  attId,
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="gs-surface rounded-lg border px-2 py-1 text-[11px]"
                              >
                                {att?.name ?? attId}
                              </a>
                            );
                          })}
                        </div>
                      );
                    })()}

                    {!isHuman && msg.bodyMd.trim().length > 20 && (
                      <div className="flex flex-wrap gap-1 pt-1 gs-hairline-t">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={async () => {
                            await api.updateProjectBlueprint(activeProject.id, {
                              conceptDocMd: msg.bodyMd,
                            });
                            await loadStudioState(activeProject.id, false);
                            setStatusBanner("已把这条回复采纳为当前总概念方案");
                          }}
                        >
                          采纳进总方案
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setReviseNote(msg.bodyMd.slice(0, 400));
                            setReviseTargetDoc("gameplay");
                            setReviseModalOpen(true);
                          }}
                        >
                          作为修改意见执行
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {liveDeltas.length > 0 && (
              <div className="rounded-2xl border border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] p-3.5 space-y-2">
                <div className="flex items-center gap-2 text-xs text-[var(--gs-accent)] font-semibold">
                  <StudioIcon name="loader" size="sm" spin />
                  <span>AI 正在实时思考整理...</span>
                </div>
                <MarkdownContent
                  content={
                    liveDeltas
                      .filter((d) => d.eventKind === "assistant_delta" && d.text)
                      .map((d) => d.text)
                      .join("") || "（正在分析工程与构思方案...）"
                  }
                  context={{
                    surface: "chat",
                    projectId: activeProject.id,
                  }}
                />
              </div>
            )}
          </div>

          {/* 底部输入框（与右栏底栏水平对齐） */}
          <form
            onSubmit={handleSendChat}
            className="mt-auto gs-hairline-t px-3.5 py-3 space-y-2"
          >
            {pendingAttachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {pendingAttachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2 py-0.5 text-[11px] text-[var(--foreground,var(--gs-text-secondary))]"
                  >
                    <span>
                      {att.name} ({formatBytes(att.sizeBytes)})
                    </span>
                    <button
                      type="button"
                      aria-label={`移除附件 ${att.name}`}
                      onClick={() =>
                        setPendingAttachments((prev) =>
                          prev.filter((a) => a.id !== att.id),
                        )
                      }
                    >
                      <StudioIcon name="close" size="xs" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  void handleUploadFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <IconActionButton
                icon="paperclip"
                label="上传参考图片或草图"
                disabled={uploading || !canDiscuss}
                onClick={() => fileInputRef.current?.click()}
              />

              <textarea
                rows={2}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendChat();
                  }
                }}
                disabled={!canDiscuss}
                placeholder="补充想法、修改细节，或 Ctrl+V 粘贴参考图…"
                className="gs-input gs-p5-no-resize flex-1 rounded-[9px] px-3 py-2 text-[12px] leading-relaxed text-[var(--foreground,var(--gs-text))]"
              />

              <Button
                type="submit"
                variant="primary"
                size="md"
                leadingIcon="send"
                disabled={!composerText.trim() || sending || !canDiscuss}
              >
                发送
              </Button>
            </div>
          </form>
        </section>

        {/* 右栏：五阶段动态创作舞台 */}
        <section
          data-testid="creator-live-stage"
          className="gs-ring-hairline bg-[var(--surface,var(--gs-surface))] min-w-0 flex flex-col rounded-[12px] overflow-hidden min-h-[560px]"
        >
          {loadingBlueprint && !blueprint ? (
            <div className="flex flex-1 items-center justify-center py-24 text-[12px] gs-text-muted gap-2">
              <StudioIcon name="loader" size="md" spin />
              <span>正在载入创作蓝图...</span>
            </div>
          ) : (
            <>
              {/* 阶段 1：调研与总概念方案 */}
              {stageTab === "concept" && blueprint && (
                <div className="flex flex-1 min-h-0 flex-col">
                  <div className="flex flex-wrap items-center justify-between gap-2 gs-hairline-b px-5 py-3.5">
                    <div>
                      <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                        1. 游戏调研与总概念方案
                      </h2>
                      <p className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        先在左侧把玩法主线聊清楚；确认后进入技术 / 美术 / 玩法 / QA 细化。
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        variant="ghost"
                        size="md"
                        leadingIcon="wand"
                        disabled={busyAction !== null || !canDiscuss}
                        onClick={() => void handleResearchConcept()}
                      >
                        让 AI 重新调研
                      </Button>
                      {editingDocKey === "concept" ? (
                        <Button
                          variant="primary"
                          size="md"
                          leadingIcon="save"
                          onClick={() => void handleSaveDocEdit()}
                        >
                          保存
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="md"
                          leadingIcon="edit"
                          onClick={() =>
                            openEditorForDoc("concept", blueprint.conceptDocMd)
                          }
                        >
                          直接编辑
                        </Button>
                      )}
                    </div>
                  </div>

                  {editingDocKey === "concept" ? (
                    <div className="flex-1 p-4">
                      <textarea
                        rows={15}
                        value={docDraft}
                        onChange={(e) => setDocDraft(e.target.value)}
                        className="gs-input gs-p5-no-resize w-full rounded-[10px] p-3.5 font-mono text-xs leading-relaxed"
                      />
                    </div>
                  ) : (
                    <div className="gs-p5-scroll-fade flex-1 min-h-0 px-5 pt-4 pb-8 max-h-[460px] overflow-y-auto overflow-x-hidden">
                      {blueprint.conceptDocMd ? (
                        <MarkdownContent
                          content={blueprint.conceptDocMd}
                          context={{
                            surface: "chat",
                            projectId: activeProject.id,
                          }}
                        />
                      ) : (
                        <p className="text-xs gs-text-muted">
                          还没有生成总方案，点击上方「让 AI 重新调研」或在左侧描述玩法即可自动生成。
                        </p>
                      )}
                    </div>
                  )}

                  <div className="mt-auto flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 gs-hairline-t">
                    <span className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      下一步：细化技术、美术、玩法与 QA 专项文档
                    </span>
                    <Button
                      variant="primary"
                      size="md"
                      leadingIcon="check-circle"
                      trailingIcon="arrow-right"
                      testId="confirm-concept-button"
                      disabled={busyAction !== null || !canDiscuss}
                      onClick={() =>
                        void handleConfirmConceptAndGenerateSpecs("all")
                      }
                    >
                      {busyAction === "specs" ? "生成中…" : "确认细化"}
                    </Button>
                  </div>
                </div>
              )}

              {/* 阶段 2：专项细化方案 */}
              {stageTab === "specs" && blueprint && (
                <div className="flex flex-1 min-h-0 flex-col p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 gs-hairline-b pb-3">
                    <div>
                      <h2 className="text-[14px] font-semibold">
                        2. 专项设计方案细化
                      </h2>
                      <p className="text-xs gs-text-muted">
                        检查或微调各模块落地方式，确认无误后自动拆解可执行任务表。
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        variant="ghost"
                        size="md"
                        leadingIcon="wand"
                        disabled={busyAction !== null || !canDiscuss}
                        onClick={() =>
                          void handleConfirmConceptAndGenerateSpecs(specSubTab)
                        }
                      >
                        重写本专项
                      </Button>
                      {editingDocKey === specSubTab ? (
                        <Button
                          variant="primary"
                          size="md"
                          leadingIcon="save"
                          onClick={() => void handleSaveDocEdit()}
                        >
                          保存
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="md"
                          leadingIcon="edit"
                          onClick={() =>
                            openEditorForDoc(specSubTab, currentSpecContent)
                          }
                        >
                          编辑
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* 4 专项子切换 */}
                  <div className="flex flex-wrap gap-1">
                    {SPEC_SUBTABS.map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        data-testid={`spec-subtab-${tab.key}`}
                        onClick={() => {
                          setEditingDocKey(null);
                          setSpecSubTab(tab.key);
                        }}
                        className={`h-[28px] rounded-[6px] border-0 px-3 text-[12px] font-medium transition-colors ${
                          specSubTab === tab.key
                            ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                            : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {editingDocKey === specSubTab ? (
                    <textarea
                      rows={14}
                      value={docDraft}
                      onChange={(e) => setDocDraft(e.target.value)}
                      className="gs-surface-subtle w-full rounded-xl border p-3.5 font-mono text-xs leading-relaxed focus:border-[var(--gs-accent)] focus:outline-none"
                    />
                  ) : (
                    <div className="gs-surface-subtle rounded-2xl border p-4 max-h-[390px] overflow-y-auto overflow-x-hidden">
                      <MarkdownContent
                        content={
                          currentSpecContent ||
                          "暂无该专项内容，可点击「重写本专项」或先确认总方案。"
                        }
                        context={{
                          surface: "chat",
                          projectId: activeProject.id,
                        }}
                      />
                    </div>
                  )}

                  <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-3 gs-hairline-t">
                    <span className="text-xs gs-text-muted">
                      下一步：将 4 份专项方案拆解为可执行任务表
                    </span>
                    <Button
                      variant="primary"
                      size="md"
                      leadingIcon="check-circle"
                      trailingIcon="arrow-right"
                      testId="confirm-specs-button"
                      disabled={busyAction !== null || !canDiscuss}
                      onClick={() => void handleConfirmSpecsAndGenerateTasks()}
                    >
                      {busyAction === "tasks" ? "拆解中…" : "生成任务"}
                    </Button>
                  </div>
                </div>
              )}

              {/* 阶段 3：可编辑任务表 */}
              {stageTab === "tasks" && blueprint && (
                <div className="flex flex-1 min-h-0 flex-col p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 gs-hairline-b pb-3">
                    <div>
                      <h2 className="text-[14px] font-semibold">
                        3. 可执行任务表 ({blueprint.plannedTasks.length} 项)
                      </h2>
                      <p className="text-xs gs-text-muted">
                        启动后，Agent 会严格按照这里的顺序和具体要求逐项自动制作。你随时可以增删改。
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        variant="ghost"
                        size="md"
                        leadingIcon="wand"
                        disabled={busyAction !== null || !canDiscuss}
                        onClick={() => void handleConfirmSpecsAndGenerateTasks()}
                      >
                        让 AI 重新拆解
                      </Button>
                      <Button
                        variant="ghost"
                        size="md"
                        leadingIcon="plus"
                        onClick={() => setAddingTaskOpen((v) => !v)}
                      >
                        添加具体任务
                      </Button>
                    </div>
                  </div>

                  {addingTaskOpen && (
                    <form
                      onSubmit={handleAddCustomTask}
                      className="gs-surface-subtle rounded-2xl border p-3.5 space-y-2.5 text-xs"
                    >
                      <div className="grid gap-2 sm:grid-cols-[1fr_130px]">
                        <input
                          type="text"
                          required
                          value={newTaskTitle}
                          onChange={(e) => setNewTaskTitle(e.target.value)}
                          placeholder="例如：加上双倍攻击限时狂暴道具"
                          className="gs-surface rounded-xl border px-3 py-2"
                        />
                        <StudioSelect
                          ariaLabel="任务分工"
                          value={newTaskDiscipline}
                          onChange={(next) =>
                            setNewTaskDiscipline(
                              next as PlannedTaskItem["discipline"],
                            )
                          }
                          options={[
                            { value: "tech", label: "程序实现" },
                            { value: "art", label: "美术界面" },
                            { value: "design", label: "策划设计" },
                            { value: "config", label: "数值配表" },
                            { value: "qa", label: "QA 验收" },
                          ]}
                        />
                      </div>
                      <textarea
                        rows={2}
                        value={newTaskDesc}
                        onChange={(e) => setNewTaskDesc(e.target.value)}
                        placeholder="写具体要求：比如图标风格、数值规则或触发条件..."
                        className="gs-surface w-full rounded-xl border px-3 py-2"
                      />
                      <div className="flex items-center justify-between">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newTaskRequireGate}
                            onChange={(e) =>
                              setNewTaskRequireGate(e.target.checked)
                            }
                            className="gs-checkbox"
                          />
                          <span>完成后暂停等我查看效果拍板</span>
                        </label>
                        <button
                          type="submit"
                          className="rounded-xl gs-btn-primary px-3.5 py-1.5 font-semibold "
                        >
                          加入任务表
                        </button>
                      </div>
                    </form>
                  )}

                  <div
                    data-testid="blueprint-task-table"
                    className="space-y-2 max-h-[380px] overflow-y-auto pr-1"
                  >
                    {blueprint.plannedTasks.length === 0 ? (
                      <EmptyState
                        size="sm"
                        icon="layers"
                        title="暂无拆解任务"
                        description="请点击上方「让 AI 重新拆解」或手动添加具体任务。"
                      />
                    ) : blueprint.plannedTasks.map((item, idx) => (
                      <div
                        key={item.key}
                        className="gs-surface-subtle rounded-2xl border p-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              <span className="font-mono font-semibold tabular-nums text-[var(--foreground,var(--gs-text))]">
                                #{idx + 1}
                              </span>
                              <span className="opacity-45">·</span>
                              <span className="font-medium text-[var(--foreground,var(--gs-text-secondary))]">
                                {DISCIPLINE_LABELS[item.discipline]}
                              </span>
                              {item.dependsOnKeys.length > 0 && (
                                <>
                                  <span className="opacity-45">·</span>
                                  <span>
                                    接在 {item.dependsOnKeys.join(", ")} 之后
                                  </span>
                                </>
                              )}
                            </div>
                            <h3 className="text-sm font-bold">{item.title}</h3>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 text-[11px]">
                            <label className="inline-flex items-center gap-1 gs-text-muted cursor-pointer">
                              <input
                                type="checkbox"
                                checked={item.requireGate}
                                onChange={(e) => {
                                  const next = blueprint.plannedTasks.map((t) =>
                                    t.key === item.key
                                      ? { ...t, requireGate: e.target.checked }
                                      : t,
                                  );
                                  void handleUpdateTasksList(next);
                                }}
                                className="gs-checkbox"
                              />
                              <span>需我拍板</span>
                            </label>
                            <IconActionButton
                              icon="trash"
                              size="sm"
                              label={`删除任务 ${item.title}`}
                              onClick={() => {
                                const next = blueprint.plannedTasks.filter(
                                  (t) => t.key !== item.key,
                                );
                                void handleUpdateTasksList(next);
                              }}
                            />
                          </div>
                        </div>
                        <p className="text-xs gs-text-muted whitespace-pre-wrap">
                          {item.description}
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-3 gs-hairline-t">
                    <span className="text-xs gs-text-muted">
                      启动后可离开页面或随时在右上角提修改要求
                    </span>
                    <Button
                      variant="primary"
                      size="md"
                      leadingIcon="rocket"
                      loading={busyAction === "launch"}
                      testId="launch-blueprint-button"
                      disabled={
                        busyAction !== null ||
                        !canTaskManage ||
                        blueprint.plannedTasks.length === 0
                      }
                      onClick={() => void handleLaunchExecution()}
                    >
                      {busyAction === "launch" ? "启动中…" : "启动执行"}
                    </Button>
                  </div>
                </div>
              )}

              {/* 阶段 4：AI 自动制作执行追踪 */}
              {stageTab === "executing" && blueprint && (
                <div className="flex flex-1 min-h-0 flex-col p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 gs-hairline-b pb-3">
                    <div>
                      <h2 className="text-[14px] font-semibold">
                        4. AI 正在按任务表自动制作
                      </h2>
                      <p className="text-xs gs-text-muted">
                        已完成 {doneCount} / {projectDagTasks.length} 个任务 · 任何时候有新想法都能点击「中途改方案」插队生效
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="md"
                      onClick={() => {
                        setProMode(true);
                        setSelectedProjectId(activeProject.id);
                        setActiveTab("chat");
                      }}
                    >
                      切到专业看板 &amp; DAG →
                    </Button>
                  </div>

                  <div className="h-2.5 w-full overflow-hidden rounded-full gs-surface-subtle border">
                    <div
                      className="h-full bg-[var(--gs-accent)] text-[var(--gs-accent-fg)] transition-all"
                      style={{
                        width: `${
                          projectDagTasks.length > 0
                            ? Math.round(
                                (doneCount / projectDagTasks.length) * 100,
                              )
                            : 0
                        }%`,
                      }}
                    />
                  </div>

                  <div className="space-y-2.5 max-h-[340px] overflow-y-auto">
                    {projectDagTasks.length === 0 ? (
                      <div className="gs-surface-subtle rounded-2xl border border-dashed p-6 text-center text-xs gs-text-muted">
                        还没有启动制作任务。请先切到「③ 任务表」点击启动自动执行。
                      </div>
                    ) : (
                      projectDagTasks.map((t, idx) => (
                        <div
                          key={t.id}
                          className="gs-surface-subtle flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-bold gs-text-muted tabular-nums">
                                #{idx + 1}
                              </span>
                              <span className="font-bold truncate">
                                {t.title}
                              </span>
                            </div>
                            <div className="text-[11px] gs-text-muted">
                              {t.statusSummary || friendlyTaskStatusText(t.status)}
                              {t.progressPct > 0 ? ` · ${t.progressPct}%` : ""}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 text-xs">
                            <span
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]"
                              data-status-class={taskStatusBadgeClass(t.status)}
                            >
                              <StatusDot
                                tone={
                                  t.status === "blocked"
                                    ? "danger"
                                    : t.status === "done"
                                      ? "success"
                                      : t.status === "in_progress"
                                        ? "accent"
                                        : t.status === "in_review" ||
                                            t.status === "changes_requested"
                                          ? "warning"
                                          : "neutral"
                                }
                                pulse={t.status === "in_progress"}
                                size={5}
                              />
                              <span>{friendlyTaskStatusText(t.status)}</span>
                            </span>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openTaskInspector(t.id)}
                            >
                              详情
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openTaskChat(t.id)}
                            >
                              会话
                            </Button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  {blueprint.revisionHistory.length > 0 && (
                    <div className="gs-surface-subtle rounded-2xl border p-3.5 space-y-2">
                      <div className="text-xs font-bold">中途方案调整记录</div>
                      {blueprint.revisionHistory.slice(0, 4).map((rev) => (
                        <div
                          key={rev.id}
                          className="text-xs gs-text-muted flex items-center justify-between gap-2"
                        >
                          <span className="truncate">{rev.note}</span>
                          <span className="shrink-0 text-[11px] tabular-nums">
                            {formatTimeShort(rev.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 阶段 5：效果验收与实时试玩舞台 */}
              {stageTab === "preview" && (
                <div className="flex flex-1 min-h-0 flex-col p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 gs-hairline-b pb-3">
                    <div>
                      <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                        5. 效果查看与实时试玩
                      </h2>
                      <p className="text-xs gs-text-muted">
                        直接在这里试玩当前版本或验收截图。有任何不满意，点上方「中途改方案」立刻继续打磨。
                      </p>
                    </div>
                    {hasLiveWebPreview && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="md"
                          leadingIcon="refresh"
                          onClick={() => setPreviewNonce((n) => n + 1)}
                        >
                          刷新最新效果
                        </Button>
                        <Button
                          variant="primary"
                          size="md"
                          leadingIcon="maximize"
                          onClick={() => setFullscreenPreviewOpen(true)}
                        >
                          全屏试玩
                        </Button>
                      </div>
                    )}
                  </div>

                  {blueprint?.stage === "review_done" && (
                    <div className="gs-callout gs-callout-success rounded-2xl p-3.5 text-xs gs-status-text-success font-medium">
                      本轮全部任务已完成，可以直接下方试玩最新成果，或点击右上角继续微调下一轮实现。
                    </div>
                  )}

                  <InboxView projectIdOverride={activeProject.id} compact />

                  {hasLiveWebPreview && (
                    <div className="gs-keep-dark overflow-hidden rounded-2xl border">
                      <div className="flex items-center justify-between border-b border-[var(--gs-border)] bg-[var(--gs-surface)] px-4 py-2 text-xs text-[var(--gs-text-secondary)]">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <StudioIcon name="play" size="sm" tone="success" />
                          <span>{activeProject.name} · 实时可玩原型</span>
                        </span>
                        <span className="text-[11px] gs-text-muted">
                          沙箱隔离安全运行
                        </span>
                      </div>
                      <iframe
                        data-testid="live-game-preview-iframe"
                        title={`${activeProject.name} 实时可玩预览`}
                        src={projectLivePreviewUrl(
                          activeProject.id,
                          previewNonce,
                        )}
                        sandbox="allow-scripts"
                        className="h-[430px] w-full border-0 bg-[var(--gs-surface-subtle)]"
                      />
                    </div>
                  )}

                  {projectArtifacts.length > 0 && (
                    <div className="space-y-2.5">
                      <h3 className="text-xs font-bold uppercase tracking-wider gs-text-muted">
                        项目最新产出成果 ({projectArtifacts.length})
                      </h3>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {projectArtifacts.slice(0, 6).map((art) => (
                          <ArtifactPreview key={art.id} artifact={art} />
                        ))}
                      </div>
                    </div>
                  )}

                  {!hasLiveWebPreview &&
                    projectArtifacts.length === 0 &&
                    pendingApprovalCount === 0 && (
                      <div className="gs-surface-subtle rounded-2xl border border-dashed p-8 text-center space-y-2">
                        <StudioIcon name="gamepad" size="2xl" className="mx-auto text-[var(--gs-accent)]" />
                        <p className="text-sm font-semibold">
                          当前工程还没有生成可视化成果物
                        </p>
                        <p className="text-xs gs-text-muted">
                          当 Agent 完成制作并上传截图、战斗报告或可玩网页包后，都会立刻显示在这里。
                        </p>
                      </div>
                    )}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      </div>

      {/* 中途修改方案 / 提具体实现弹窗 */}
      <Dialog
        open={reviseModalOpen}
        onClose={() => setReviseModalOpen(false)}
        title="中途改方案 / 提具体实现要求"
        ariaLabel="中途修改方案"
        testId="midflight-revise-modal"
        size="md"
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => setReviseModalOpen(false)}>
              取消
            </Button>
            <Button
              type="submit"
              form="midflight-revise-form"
              variant="primary"
              size="lg"
              loading={busyAction === "revise"}
            >
              {busyAction === "revise" ? "提交中..." : "应用修改并同步执行"}
            </Button>
          </>
        }
      >
        <form
          id="midflight-revise-form"
          onSubmit={handleSubmitMidFlightRevision}
          className="space-y-3.5 text-xs"
        >
              <div className="space-y-1">
                <span className="font-semibold">要调整哪一块方案？</span>
                <StudioSelect
                  ariaLabel="要调整哪一块方案？"
                  value={reviseTargetDoc}
                  onChange={(next) =>
                    setReviseTargetDoc(next as BlueprintDocKey)
                  }
                  className="w-full"
                  options={[
                    { value: "gameplay", label: "玩法与数值规则" },
                    { value: "art", label: "美术风格与界面反馈" },
                    { value: "tech", label: "技术架构与具体实现细节" },
                    { value: "concept", label: "总概念方案范围" },
                    { value: "qa", label: "QA 测试验收要求" },
                  ]}
                />
              </div>

              <label className="block space-y-1">
                <span className="font-semibold">具体怎么改 / 新增什么表现？ *</span>
                <textarea
                  rows={4}
                  required
                  value={reviseNote}
                  onChange={(e) => setReviseNote(e.target.value)}
                  placeholder="例如：希望冰霜塔满 3 层时不要只减速，而是触发 1.5 秒冰封特效并在怪物头顶飘蓝字提示..."
                  className="gs-input w-full rounded-[7px] px-3 py-2.5 text-sm leading-relaxed focus:outline-none"
                />
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reviseCreateTask}
                  onChange={(e) => setReviseCreateTask(e.target.checked)}
                  className="gs-checkbox"
                />
                <span>
                  如果正在制作中或已完成，自动新增一条高优修正任务交由 Agent 实现
                </span>
              </label>

              <div className="space-y-1">
                <span className="font-semibold">正在执行中的 Agent 通知方式</span>
                <StudioSelect
                  ariaLabel="正在执行中的 Agent 通知方式"
                  value={reviseNotifyMode}
                  onChange={(next) =>
                    setReviseNotifyMode(
                      next as "queue" | "interrupt" | "none",
                    )
                  }
                  className="w-full"
                  options={[
                    {
                      value: "queue",
                      label: "温和提醒（当前步骤做完后按新方案调整）",
                    },
                    {
                      value: "interrupt",
                      label: "立即中断转向（马上改用新方案）",
                    },
                    { value: "none", label: "只记入新方案文档与修正任务" },
                  ]}
                />
              </div>
        </form>
      </Dialog>

      {/* 全屏试玩弹窗 */}
      {fullscreenPreviewOpen && hasLiveWebPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="全屏游戏试玩"
          className="fixed inset-0 z-50 flex flex-col bg-[var(--gs-terminal-bg)] p-4 gs-keep-dark"
        >
          <div className="flex items-center justify-between pb-3 text-[var(--gs-text)]">
            <span className="font-bold text-sm">
              {activeProject.name} · 全屏试玩预览
            </span>
            <Button
              variant="secondary"
              size="md"
              leadingIcon="close"
              onClick={() => setFullscreenPreviewOpen(false)}
            >
              退出全屏
            </Button>
          </div>
          <iframe
            title={`${activeProject.name} 全屏试玩`}
            src={projectLivePreviewUrl(activeProject.id, previewNonce)}
            sandbox="allow-scripts"
            className="flex-1 w-full rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)]"
          />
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
