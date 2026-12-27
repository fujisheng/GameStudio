import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { StudioIcon, type StudioIconName } from "./icons";
import type {
  GateType,
  TaskPriority,
  TaskType,
  WorkflowStageDef,
  WorkflowTemplate,
} from "@gamestudio/protocol";
import { ApiError, api } from "../lib/api";
import {
  TASK_TYPE_LABELS,
  WORKFLOW_RUN_STATUS_LABELS,
  formatTimeShort,
} from "../lib/format";
import { useStudio } from "../lib/store";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { EmptyState } from "./ui/EmptyState";
import { FilterTrigger } from "./ui/FilterTrigger";
import { IconActionButton } from "./ui/IconActionButton";
import { QuietTabs } from "./ui/QuietTabs";
import { useOverlayLayer, useTopLayerEscape } from "./ui/Sheet";
import { StatusDot } from "./ui/StatusDot";
import { StudioSelect } from "./ui/StudioSelect";
import { InlineMenu, PageHeader } from "./v3/pages/PageHeader";
import "../styles/v3/settings-global-v2.css";

export function LaunchWorkflowModal() {
  const {
    launchWorkflowModalState,
    setLaunchWorkflowModalState,
    projects,
    workflowTemplates,
    refreshWorkflows,
    refreshProjectDag,
    refreshDiscussions,
    setSelectedProjectId,
    setActiveTab,
  } = useStudio();

  const [projectId, setProjectId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [title, setTitle] = useState("");
  const [goalMd, setGoalMd] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("p1");
  const [launching, setLaunching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (launchWorkflowModalState.open) {
      const pid =
        launchWorkflowModalState.projectId &&
        launchWorkflowModalState.projectId !== "all"
          ? launchWorkflowModalState.projectId
          : (projects[0]?.id ?? "");
      setProjectId(pid);
      setTemplateId(
        launchWorkflowModalState.templateId ?? (workflowTemplates ?? [])[0]?.id ?? "",
      );
      setTitle(launchWorkflowModalState.title ?? "");
      setGoalMd(launchWorkflowModalState.goalMd ?? "");
      setPriority("p1");
      setErrorMsg(null);
    }
  }, [launchWorkflowModalState, projects, workflowTemplates]);

  const chosenTemplate = (workflowTemplates ?? []).find((t) => t.id === templateId);

  const handleLaunch = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId || !templateId || !title.trim()) {
      setErrorMsg("请选择项目、工作流模板并填写任务主题");
      return;
    }
    setLaunching(true);
    setErrorMsg(null);
    try {
      await api.startWorkflowRun({
        projectId,
        templateId,
        title: title.trim(),
        goalMd: goalMd.trim(),
        priority,
        sourceDiscussionId: launchWorkflowModalState.sourceDiscussionId ?? null,
      });
      await Promise.all([
        refreshWorkflows(),
        refreshProjectDag(projectId),
        launchWorkflowModalState.sourceDiscussionId
          ? refreshDiscussions()
          : Promise.resolve(),
      ]);
      setSelectedProjectId(projectId);
      setActiveTab("chat");
      setLaunchWorkflowModalState({ open: false });
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "启动工作流失败");
    } finally {
      setLaunching(false);
    }
  };

  return (
    <Dialog
      open={launchWorkflowModalState.open}
      onClose={() => setLaunchWorkflowModalState({ open: false })}
      title="启动游戏研发工作流"
      ariaLabel="启动工作流流水线"
      testId="launch-workflow-modal"
      size="lg"
      footer={
        <>
          <Button
            variant="ghost"
            size="lg"
            onClick={() => setLaunchWorkflowModalState({ open: false })}
          >
            取消
          </Button>
          <Button
            type="submit"
            form="launch-workflow-form"
            variant="primary"
            size="lg"
            leadingIcon="play"
            loading={launching}
            testId="workflow-launch-submit-btn"
          >
            {launching ? "实例化并派发中..." : "立即启动"}
          </Button>
        </>
      }
    >
      <form id="launch-workflow-form" onSubmit={handleLaunch} noValidate className="space-y-4 text-[12px]">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <span className="text-[11px] gs-text-muted">目标项目 *</span>
              <StudioSelect
                ariaLabel="目标项目"
                required
                value={projectId}
                onChange={(next) => setProjectId(next)}
                className="w-full"
                options={projects.map((p) => ({ value: p.id, label: p.name }))}
              />
            </div>
            <div className="space-y-1">
              <span className="text-[11px] gs-text-muted">优先级</span>
              <StudioSelect
                ariaLabel="优先级"
                value={priority}
                onChange={(next) => setPriority(next as TaskPriority)}
                className="w-full"
                options={[
                  { value: "p0", label: "P0 紧急" },
                  { value: "p1", label: "P1 高优" },
                  { value: "p2", label: "P2 常规" },
                ]}
              />
            </div>
          </div>

          <div className="block space-y-1">
            <span className="text-[11px] gs-text-muted">选择流水线模板 *</span>
            <StudioSelect
              ariaLabel="选择流水线模板"
              required
              value={templateId}
              onChange={(next) => setTemplateId(next)}
              className="w-full"
              options={(workflowTemplates ?? []).map((tpl) => ({
                value: tpl.id,
                label: `${tpl.name}（${tpl.stages.length} 个阶段）`,
              }))}
            />
          </div>

          {chosenTemplate && (
            <div className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-3 space-y-1.5">
              <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                {chosenTemplate.description}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1">
                {chosenTemplate.stages.map((st, idx) => (
                  <div key={st.key} className="inline-flex items-center gap-1.5">
                    {idx > 0 && <StudioIcon name="arrow-right" size="xs" className="gs-text-muted" />}
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--foreground,var(--gs-text))]">
                      <span>{st.name}</span>
                      {st.requireGate && (
                        <StatusDot tone="warning" size={5} label="需人工拍板" />
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-[11px] gs-text-muted">需求 / 特性标题 *</span>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：新增冰霜减速防御塔系统"
              className="gs-input w-full rounded-[7px] px-3 py-2 text-[var(--foreground,var(--gs-text))] focus:outline-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] gs-text-muted">
              目标与方案说明 (Markdown，会自动注入全部子阶段)
            </span>
            <textarea
              rows={5}
              value={goalMd}
              onChange={(e) => setGoalMd(e.target.value)}
              placeholder="描述你的目标、期望手感、数值或界面约束..."
              className="gs-input w-full rounded-[7px] px-3 py-2 text-[var(--foreground,var(--gs-text))] focus:outline-none"
            />
          </label>

          {errorMsg && (
            <div
              role="alert"
              data-testid="workflow-launch-validation-error"
              className="gs-callout gs-callout-danger rounded-[8px] px-3 py-2 gs-status-text-danger"
            >
              {errorMsg}
            </div>
          )}
      </form>
    </Dialog>
  );
}

interface StageMultiSelectItem {
  id: string;
  label: string;
  searchText?: string;
}

function StageMultiSelectPopover({
  label,
  icon,
  items,
  selectedIds,
  onToggle,
  onClear,
  disabled = false,
  searchPlaceholder,
  emptyLabel,
  ariaLabel,
  testId,
  popoverTestId,
}: {
  label: string;
  icon: StudioIconName;
  items: ReadonlyArray<StageMultiSelectItem>;
  selectedIds: ReadonlyArray<string>;
  onToggle: (id: string) => void;
  onClear: () => void;
  disabled?: boolean;
  searchPlaceholder: string;
  emptyLabel: string;
  ariaLabel: string;
  testId: string;
  popoverTestId: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [posStyle, setPosStyle] = useState<CSSProperties>({
    position: "fixed",
    left: 8,
    top: 8,
    width: 280,
    maxHeight: 280,
    zIndex: 90,
  });

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);

  const isTop = useOverlayLayer(open, "popover");
  useTopLayerEscape(open, isTop, close);

  const syncPosition = useCallback(() => {
    const anchor = triggerRef.current;
    if (!anchor || typeof window === "undefined") return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    const width = Math.min(280, Math.max(220, vw - 16));
    const maxHeight = 280;
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    if (spaceBelow >= 180 || spaceBelow >= spaceAbove) {
      setPosStyle({
        position: "fixed",
        left,
        top: Math.max(8, rect.bottom + 4),
        width,
        maxHeight: Math.max(140, Math.min(maxHeight, spaceBelow)),
        zIndex: 90,
      });
    } else {
      setPosStyle({
        position: "fixed",
        left,
        bottom: Math.max(8, vh - rect.top + 4),
        width,
        maxHeight: Math.max(140, Math.min(maxHeight, spaceAbove)),
        zIndex: 90,
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    syncPosition();
    window.addEventListener("resize", syncPosition);
    window.addEventListener("scroll", syncPosition, true);
    return () => {
      window.removeEventListener("resize", syncPosition);
      window.removeEventListener("scroll", syncPosition, true);
    };
  }, [open, syncPosition]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      close();
    };
    window.addEventListener("mousedown", onMouseDown, true);
    return () => window.removeEventListener("mousedown", onMouseDown, true);
  }, [close, open]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) =>
      `${item.label} ${item.searchText ?? ""}`.toLowerCase().includes(q),
    );
  }, [items, query]);

  const selectedPreview = useMemo(() => {
    if (selectedIds.length === 0) return "";
    const labelMap = new Map(items.map((it) => [it.id, it.label]));
    const names = selectedIds
      .map((id) => labelMap.get(id) ?? id)
      .filter(Boolean);
    if (names.length <= 2) return names.join("、");
    return `${names.slice(0, 2).join("、")} 等 ${names.length} 项`;
  }, [items, selectedIds]);

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <FilterTrigger
        ref={triggerRef}
        label={label}
        icon={icon}
        activeCount={selectedIds.length}
        open={open}
        disabled={disabled}
        testId={testId}
        onClear={selectedIds.length > 0 ? onClear : undefined}
        onClick={() => setOpen((v) => !v)}
      />
      {selectedPreview ? (
        <span
          title={selectedPreview}
          className="min-w-0 truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]"
        >
          {selectedPreview}
        </span>
      ) : null}
      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={popoverRef}
              role="dialog"
              aria-label={ariaLabel}
              data-testid={popoverTestId}
              style={{
                ...posStyle,
                boxShadow: "var(--gs-shadow-popover, var(--gs-shadow-floating))",
              }}
              onClick={(ev) => ev.stopPropagation()}
              className="flex flex-col rounded-[10px] border border-[var(--gs-border-strong)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-1.5 text-[12px] text-[var(--gs-text)]"
            >
              <div className="mb-1 flex h-[28px] shrink-0 items-center gap-1.5 rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2">
                <StudioIcon name="search" size="xs" tone="muted" className="shrink-0" />
                <input
                  type="text"
                  data-testid={`${testId}-search`}
                  aria-label={searchPlaceholder}
                  placeholder={searchPlaceholder}
                  value={query}
                  onChange={(ev) => setQuery(ev.target.value)}
                  className="min-w-0 flex-1 border-0 bg-transparent text-[12px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--muted-foreground,var(--gs-text-muted))]"
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setQuery("")}
                    className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
                  >
                    <StudioIcon name="close" size="xs" />
                  </button>
                ) : null}
              </div>
              <div className="mb-1 flex shrink-0 items-center justify-between px-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                <span className="tabular-nums">
                  已选 {selectedIds.length} / {items.length}
                </span>
                {selectedIds.length > 0 ? (
                  <button
                    type="button"
                    onClick={onClear}
                    className="border-0 bg-transparent px-1 py-0.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] hover:text-[var(--foreground,var(--gs-text))]"
                  >
                    清空
                  </button>
                ) : null}
              </div>
              <div className="max-h-[190px] overflow-y-auto overscroll-contain">
                {filteredItems.length === 0 ? (
                  <div className="px-2 py-3 text-center text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {emptyLabel}
                  </div>
                ) : (
                  filteredItems.map((item) => {
                    const active = selectedIds.includes(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={active}
                        data-testid={`${testId}-opt-${item.id}`}
                        onClick={() => onToggle(item.id)}
                        className="flex h-[30px] w-full items-center gap-2 rounded-[6px] border-0 bg-transparent px-2 text-left text-[12px] text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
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
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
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
}

function formatWorkflowStageShortRef(
  stage: WorkflowStageDef,
  index: number,
): string {
  const m = /^([0-9]+[a-zA-Z]?)(?:\s*[.、:：)\s]|$)/.exec(stage.name.trim());
  if (m?.[1]) return m[1];
  return String(index + 1);
}

export function WorkflowsView() {
  const {
    workflowTemplates,
    workflowRuns,
    skills,
    projects,
    selectedProjectId,
    can,
    refreshWorkflows,
    setLaunchWorkflowModalState,
    setSelectedProjectId,
    setActiveTab,
    openTaskInspector,
  } = useStudio();

  const [workflowTab, setWorkflowTab] = useState<"templates" | "runs">("templates");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTpl, setEditingTpl] = useState<WorkflowTemplate | null>(null);
  const [tplName, setTplName] = useState("");
  const [tplSlug, setTplSlug] = useState("");
  const [tplDesc, setTplDesc] = useState("");
  const [stages, setStages] = useState<WorkflowStageDef[]>([]);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canManage = can("capability_manage");
  const canRun = can("task_manage");

  const visibleRuns = (workflowRuns ?? []).filter(
    (r) => selectedProjectId === "all" || r.projectId === selectedProjectId,
  );

  const openNewTemplate = (cloneFrom?: WorkflowTemplate) => {
    setEditingTpl(cloneFrom && !cloneFrom.isBuiltin ? cloneFrom : null);
    setTplName(cloneFrom ? `${cloneFrom.name} (自定义)` : "");
    setTplSlug(
      cloneFrom
        ? `${cloneFrom.slug}-custom-${Date.now().toString(36).slice(-3)}`
        : "",
    );
    setTplDesc(cloneFrom?.description ?? "");
    setStages(
      cloneFrom
        ? cloneFrom.stages.map((s) => ({ ...s }))
        : [
            {
              key: "stage1",
              name: "1. 方案设计",
              descriptionTemplate: "结合现有工程制定清晰实施方案。",
              taskType: "design",
              capabilitySlugs: [],
              capabilityIds: skills[0] ? [skills[0].id] : [],
              dependsOn: [],
              preferredAgentId: null,
              requireGate: true,
              gateType: "design_approval",
              workspaceMode: "inherit",
            },
          ],
    );
    setErrorMsg(null);
    setEditorOpen(true);
  };

  const openEditTemplate = (tpl: WorkflowTemplate) => {
    setEditingTpl(tpl);
    setTplName(tpl.name);
    setTplSlug(tpl.slug);
    setTplDesc(tpl.description);
    setStages(tpl.stages.map((s) => ({ ...s })));
    setErrorMsg(null);
    setEditorOpen(true);
  };

  const addStage = () => {
    const idx = stages.length + 1;
    const prevKey = stages[stages.length - 1]?.key;
    setStages((prev) => [
      ...prev,
      {
        key: `stage_${idx}`,
        name: `${idx}. 新阶段`,
        descriptionTemplate: "",
        taskType: "code",
        capabilitySlugs: [],
        capabilityIds: [],
        dependsOn: prevKey ? [prevKey] : [],
        preferredAgentId: null,
        requireGate: false,
        gateType: "custom",
        workspaceMode: "inherit",
      },
    ]);
  };

  const updateStage = (idx: number, patch: Partial<WorkflowStageDef>) => {
    setStages((prev) =>
      prev.map((st, i) => (i === idx ? { ...st, ...patch } : st)),
    );
  };

  const toggleStageCap = (idx: number, capId: string) => {
    const target = stages[idx];
    if (!target) return;
    const has = target.capabilityIds.includes(capId);
    updateStage(idx, {
      capabilityIds: has
        ? target.capabilityIds.filter((id) => id !== capId)
        : [...target.capabilityIds, capId],
    });
  };

  const toggleStageDep = (idx: number, depKey: string) => {
    const target = stages[idx];
    if (!target) return;
    const has = target.dependsOn.includes(depKey);
    updateStage(idx, {
      dependsOn: has
        ? target.dependsOn.filter((k) => k !== depKey)
        : [...target.dependsOn, depKey],
    });
  };

  const handleSaveTemplate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setBanner(null);
    try {
      if (editingTpl) {
        await api.updateWorkflowTemplate(editingTpl.id, {
          name: tplName.trim(),
          slug: tplSlug.trim(),
          description: tplDesc.trim(),
          stages,
        });
        setBanner(`已更新工作流模板「${tplName.trim()}」`);
      } else {
        await api.createWorkflowTemplate({
          name: tplName.trim(),
          slug:
            tplSlug.trim() ||
            `wf-${Date.now().toString(36)}`,
          description: tplDesc.trim(),
          scope: "studio",
          stages,
        });
        setBanner(`已创建工作流模板「${tplName.trim()}」`);
      }
      await refreshWorkflows();
      setEditorOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "保存工作流模板失败");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTemplate = async (tpl: WorkflowTemplate) => {
    setErrorMsg(null);
    try {
      await api.deleteWorkflowTemplate(tpl.id);
      await refreshWorkflows();
      setBanner(`已删除模板「${tpl.name}」`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "删除模板失败");
    }
  };

  return (
    <div data-testid="workflows-view" className="gs-v3-page-shell">
      <PageHeader
        title="工作流编排"
        tabs={
          <QuietTabs<"templates" | "runs">
            variant="underline"
            height="header"
            ariaLabel="工作流视图"
            value={workflowTab}
            onChange={setWorkflowTab}
            className="[&_[data-active=true]>span:last-child]:h-[3px] [&_[data-active=true]>span:last-child]:bg-[var(--primary,var(--foreground))] [&_[data-active=true]_span.tabular-nums]:text-[var(--foreground)]"
            items={[
              { value: "templates", label: "模板", count: workflowTemplates.length },
              { value: "runs", label: "运行历史", count: visibleRuns.length },
            ]}
          />
        }
        actions={
          canManage ? (
            <Button
              variant="primary"
              size="md"
              leadingIcon="plus"
              testId="new-workflow-template-button"
              onClick={() => openNewTemplate()}
            >
              新建模板
            </Button>
          ) : undefined
        }
      />
      <div className="gs-v3-page-scroll gs-p5-container p-4 sm:p-6">
        <div className="mx-auto w-full max-w-[1120px] space-y-5">

      {banner && (
        <div className="gs-callout gs-callout-success rounded-[8px] px-3 py-2 text-[12px] gs-status-text-success">
          {banner}
        </div>
      )}
      {errorMsg && !editorOpen && (
        <div className="gs-callout gs-callout-danger rounded-[8px] px-3 py-2 text-[12px] gs-status-text-danger">
          {errorMsg}
        </div>
      )}

      {/* 工作流模板列表 */}
      {workflowTab === "templates" && (
      workflowTemplates.length === 0 ? (
        <EmptyState
          icon="git-branch"
          title="暂无工作流模板"
          description="创建自动化研发流程模板，串联策划、编码、美术与 QA 验收。"
          primaryAction={
            canManage
              ? {
                  label: "新建模板",
                  icon: "plus",
                  onClick: () => openNewTemplate(),
                }
              : undefined
          }
        />
      ) : (
      <div
        data-testid="workflows-template-grid"
        className="gs-p5-card-grid-2 !items-stretch"
        style={{ alignItems: "stretch" }}
      >
        {workflowTemplates.map((tpl) => (
          <div
            key={tpl.id}
            data-testid={`workflow-template-${tpl.slug}`}
            className="h-full rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-4 flex flex-col gap-3"
          >
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span title={tpl.name} className="min-w-0 truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text))]">
                      {tpl.name}
                    </span>
                    {tpl.isBuiltin && (
                      <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-muted))]">
                        内置推荐
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {tpl.description}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  {canManage && (
                    <InlineMenu
                      align="end"
                      trigger={(tp) => (
                        <IconActionButton
                          {...tp}
                          icon="more-horizontal"
                          label={`更多模板操作 ${tpl.name}`}
                        />
                      )}
                      items={[
                        {
                          id: "clone",
                          label: "复制另存",
                          icon: "copy",
                          onSelect: () => openNewTemplate(tpl),
                        },
                        ...(!tpl.isBuiltin
                          ? [
                              {
                                id: "edit",
                                label: "编辑模板",
                                icon: "edit" as const,
                                onSelect: () => openEditTemplate(tpl),
                              },
                              {
                                id: "delete",
                                label: "删除模板",
                                icon: "trash" as const,
                                tone: "danger" as const,
                                dividerBefore: true,
                                onSelect: () => void handleDeleteTemplate(tpl),
                              },
                            ]
                          : []),
                      ]}
                    />
                  )}
                </div>
              </div>

              {/* 阶段流程图（平铺细线分隔，去嵌套框） */}
              <div className="gs-hairline-t pt-1 divide-y divide-[var(--border,var(--gs-hairline))]">
                {tpl.stages.map((st) => {
                  const stageCaps =
                    st.capabilityIds.length > 0
                      ? st.capabilityIds.map(
                          (id) => skills.find((s) => s.id === id)?.name ?? id,
                        )
                      : st.capabilitySlugs;
                  const depEntries = st.dependsOn.map((depKey) => {
                    const depIdx = tpl.stages.findIndex((s) => s.key === depKey);
                    const depStage = depIdx >= 0 ? tpl.stages[depIdx] : undefined;
                    return {
                      shortRef: depStage
                        ? formatWorkflowStageShortRef(depStage, depIdx)
                        : depKey,
                      fullName: depStage?.name ?? depKey,
                    };
                  });
                  return (
                    <div
                      key={st.key}
                      className="flex flex-col gap-0.5 py-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1 flex items-baseline gap-2">
                          <span className="min-w-0 truncate font-medium text-[var(--foreground,var(--gs-text))]">
                            {st.name}
                          </span>
                          {depEntries.length > 0 ? (
                            <span
                              title={`前置依赖：${depEntries.map((d) => d.fullName).join("、")}`}
                              className="shrink-0 font-mono text-[11px] font-normal tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]"
                            >
                              ← {depEntries.map((d) => d.shortRef).join(", ")}
                            </span>
                          ) : null}
                        </div>
                        {st.requireGate && (
                          <span className="inline-flex shrink-0 items-center gap-1 pl-1 text-[11px] font-medium text-[var(--warning,var(--gs-warning))]">
                            <StatusDot tone="warning" size={5} />
                            <span>拍板点</span>
                          </span>
                        )}
                      </div>
                      {stageCaps.length > 0 && (
                        <div className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                          {stageCaps.join(" · ")}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-auto flex items-center justify-between gap-2 gs-hairline-t pt-2.5 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))] tabular-nums">
              <span>
                {tpl.stages.length} 阶段
                {tpl.stages.some((s) => s.requireGate)
                  ? ` · ${tpl.stages.filter((s) => s.requireGate).length} 拍板点`
                  : ""}
              </span>
              {canRun && (
                <Button
                  variant="ghost"
                  size="sm"
                  leadingIcon="play"
                  onClick={() =>
                    setLaunchWorkflowModalState({
                      open: true,
                      projectId:
                        selectedProjectId !== "all"
                          ? selectedProjectId
                          : undefined,
                      templateId: tpl.id,
                    })
                  }
                >
                  启动
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
      )
      )}

      {/* 流水线实例列表 */}
      {workflowTab === "runs" && (
      <div className="space-y-3">
        {visibleRuns.length === 0 ? (
          <EmptyState
            icon="git-branch"
            title="还没有启动过工作流"
            description="切换到「模板」选择一个流水线即可自动拆解 DAG 并派发执行。"
            primaryAction={{
              label: "查看模板",
              variant: "ghost",
              onClick: () => setWorkflowTab("templates"),
            }}
          />
        ) : (
          <div
            className="gs-p5-card-grid-2 !items-stretch"
            style={{ alignItems: "stretch" }}
          >
            {visibleRuns.map((run) => {
              const projName =
                projects.find((p) => p.id === run.projectId)?.name ??
                run.projectId;
              return (
                <div
                  key={run.id}
                  className="h-full rounded-[10px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-3.5 flex items-center justify-between gap-3 text-[12px]"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 text-[11px]">
                      <span
                        title={projName}
                        className="max-w-[160px] truncate text-[var(--muted-foreground,var(--gs-text-secondary))]"
                      >
                        {projName}
                      </span>
                      <span className="opacity-45">·</span>
                      <span
                        className={`inline-flex items-center gap-1.5 font-medium ${
                          run.status === "active"
                            ? "text-[var(--brand,var(--gs-accent))]"
                            : run.status === "completed"
                              ? "text-[var(--success,var(--gs-success))]"
                              : run.status === "failed"
                                ? "text-[var(--destructive,var(--gs-danger))]"
                                : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                        }`}
                      >
                        <StatusDot
                          tone={
                            run.status === "active"
                              ? "accent"
                              : run.status === "completed"
                                ? "success"
                                : run.status === "failed"
                                  ? "danger"
                                  : "neutral"
                          }
                          pulse={run.status === "active"}
                          size={5}
                        />
                        <span>{WORKFLOW_RUN_STATUS_LABELS[run.status]}</span>
                      </span>
                      <span className="opacity-45">·</span>
                      <span className="text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                        {formatTimeShort(run.createdAt)}
                      </span>
                    </div>
                    <div className="font-semibold text-[var(--foreground,var(--gs-text))] truncate">
                      {run.title}
                    </div>
                    <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] truncate">
                      模板：{run.templateName}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => openTaskInspector(run.epicTaskId)}
                    >
                      详情
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setSelectedProjectId(run.projectId);
                        setActiveTab("chat");
                      }}
                    >
                      打开项目
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}
        </div>

      {/* 可视化工作流编辑器弹窗 */}
      <Dialog
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingTpl ? `编辑模板 · ${editingTpl.name}` : "自定义游戏研发工作流"}
        size="lg"
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => setEditorOpen(false)}>
              取消
            </Button>
            <Button
              type="submit"
              form="workflow-template-editor-form"
              variant="primary"
              size="lg"
              loading={saving}
            >
              {saving ? "保存中..." : "保存工作流模板"}
            </Button>
          </>
        }
      >
        <form id="workflow-template-editor-form" onSubmit={handleSaveTemplate} className="space-y-4 text-[12px]">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] gs-text-muted">模板名称 *</span>
                  <input
                    type="text"
                    required
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    placeholder="例如：英雄制作与上线验收流"
                    className="gs-input w-full rounded-[7px] px-3 py-2 text-[var(--foreground,var(--gs-text))]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] gs-text-muted">短标识 (slug)</span>
                  <input
                    type="text"
                    required
                    value={tplSlug}
                    onChange={(e) => setTplSlug(e.target.value)}
                    className="gs-input w-full rounded-[7px] px-3 py-2 font-mono text-[var(--foreground,var(--gs-text))]"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] gs-text-muted">工作流说明</span>
                <input
                  type="text"
                  value={tplDesc}
                  onChange={(e) => setTplDesc(e.target.value)}
                  className="gs-input w-full rounded-[7px] px-3 py-2 text-[var(--foreground,var(--gs-text))]"
                />
              </label>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--foreground,var(--gs-text))]">
                    流水线阶段 ({stages.length})
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    leadingIcon="plus"
                    onClick={addStage}
                  >
                    加一个阶段
                  </Button>
                </div>

                {stages.map((st, idx) => (
                  <div
                    key={st.key}
                    className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="grid flex-1 gap-2 sm:grid-cols-3">
                        <input
                          type="text"
                          required
                          value={st.name}
                          onChange={(e) =>
                            updateStage(idx, { name: e.target.value })
                          }
                          placeholder="阶段名称"
                          className="gs-input rounded-[7px] px-2.5 py-1.5 text-[var(--foreground,var(--gs-text))]"
                        />
                        <input
                          type="text"
                          required
                          value={st.key}
                          onChange={(e) =>
                            updateStage(idx, { key: e.target.value })
                          }
                          placeholder="stage_key"
                          className="gs-input rounded-[7px] px-2.5 py-1.5 font-mono text-[var(--foreground,var(--gs-text))]"
                        />
                        <StudioSelect
                          ariaLabel="阶段任务类型"
                          size="sm"
                          value={st.taskType}
                          onChange={(next) =>
                            updateStage(idx, {
                              taskType: next as TaskType,
                            })
                          }
                          className="w-full"
                          options={(Object.keys(TASK_TYPE_LABELS) as TaskType[])
                            .filter((t) => t !== "epic")
                            .map((t) => ({
                              value: t,
                              label: TASK_TYPE_LABELS[t],
                            }))}
                        />
                      </div>
                      {stages.length > 1 && (
                        <IconActionButton
                          icon="trash"
                          size="sm"
                          tone="danger"
                          label={`删除阶段 ${st.name}`}
                          onClick={() =>
                            setStages((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                        />
                      )}
                    </div>

                    <input
                      type="text"
                      value={st.descriptionTemplate}
                      onChange={(e) =>
                        updateStage(idx, {
                          descriptionTemplate: e.target.value,
                        })
                      }
                      placeholder="该阶段任务执行目标说明..."
                      className="gs-input w-full rounded-[7px] px-2.5 py-1.5 text-[var(--foreground,var(--gs-text))]"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <StageMultiSelectPopover
                          label="能力包"
                          icon="blocks"
                          items={skills.map((sk) => ({
                            id: sk.id,
                            label: sk.name,
                            searchText: `${sk.name} ${sk.slug} ${sk.description ?? ""}`,
                          }))}
                          selectedIds={st.capabilityIds}
                          onToggle={(capId) => toggleStageCap(idx, capId)}
                          onClear={() => updateStage(idx, { capabilityIds: [] })}
                          searchPlaceholder="搜索能力包名称或 slug…"
                          emptyLabel="暂无匹配能力包"
                          ariaLabel="选择阶段能力包"
                          testId={`workflow-stage-caps-trigger-${idx}`}
                          popoverTestId={`workflow-stage-caps-popover-${idx}`}
                        />
                        <StageMultiSelectPopover
                          label="前置依赖"
                          icon="git-branch"
                          items={stages
                            .filter((_, i) => i !== idx)
                            .map((other) => ({
                              id: other.key,
                              label: other.name,
                              searchText: `${other.name} ${other.key}`,
                            }))}
                          selectedIds={st.dependsOn}
                          onToggle={(depKey) => toggleStageDep(idx, depKey)}
                          onClear={() => updateStage(idx, { dependsOn: [] })}
                          disabled={stages.length <= 1}
                          searchPlaceholder="搜索前置阶段…"
                          emptyLabel="暂无其他阶段"
                          ariaLabel="选择前置依赖阶段"
                          testId={`workflow-stage-deps-trigger-${idx}`}
                          popoverTestId={`workflow-stage-deps-popover-${idx}`}
                        />
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={st.requireGate}
                            onChange={(e) =>
                              updateStage(idx, {
                                requireGate: e.target.checked,
                              })
                            }
                            className="gs-checkbox"
                          />
                          <span>完成后人工拍板</span>
                        </label>
                        {st.requireGate && (
                          <StudioSelect
                            ariaLabel="拍板闸门类型"
                            size="sm"
                            value={st.gateType ?? "custom"}
                            onChange={(next) =>
                              updateStage(idx, {
                                gateType: next as GateType,
                              })
                            }
                            options={[
                              { value: "design_approval", label: "方案审批" },
                              { value: "art_style_review", label: "美术审阅" },
                              { value: "interactive_review", label: "交互审阅" },
                              { value: "playable_qa_review", label: "QA验收" },
                              { value: "custom", label: "通用验收" },
                            ]}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {errorMsg && (
                <div className="gs-callout gs-callout-danger rounded-[8px] px-3 py-2 gs-status-text-danger">
                  {errorMsg}
                </div>
              )}
        </form>
      </Dialog>
      </div>
    </div>
  );
}
