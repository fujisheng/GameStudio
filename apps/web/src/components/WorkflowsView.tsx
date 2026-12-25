import { useEffect, useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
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
import { useBackOverlay } from "../lib/back-overlay-registry";
import { IconActionButton } from "./ui/IconActionButton";
import { QuietTabs } from "./ui/QuietTabs";
import { StudioSelect } from "./ui/StudioSelect";
import { InlineMenu, PageHeader } from "./v3/pages/PageHeader";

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

  useBackOverlay(
    launchWorkflowModalState.open,
    () => setLaunchWorkflowModalState({ open: false }),
    "launch-workflow-modal",
  );

  if (!launchWorkflowModalState.open) {
    return null;
  }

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
    <div
      role="dialog"
      aria-modal="true"
      aria-label="启动工作流流水线"
      data-testid="launch-workflow-modal"
      className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-end lg:items-center justify-center p-0 lg:p-4"
    >
      <div className="gs-surface-elevated gs-modal-panel w-full lg:max-w-xl max-h-[92dvh] overflow-y-auto gs-scroll-pane rounded-t-2xl lg:rounded-2xl border pb-[calc(env(safe-area-inset-bottom,0px)+4px)] lg:pb-0">
        <div aria-hidden="true" className="gs-v3-mobile-sheet-handle mt-2.5 lg:hidden" />
        <div className="flex items-center justify-between border-b border-[var(--gs-border)] px-5 py-4">
          <div className="flex items-center gap-2">
            <StudioIcon name="play" size="md" className="text-[var(--gs-accent)]" />
            <h2 className="text-sm font-bold text-[var(--gs-text)]">
              启动游戏研发工作流
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setLaunchWorkflowModalState({ open: false })}
            className="rounded-lg p-1.5 gs-text-muted hover:bg-[var(--gs-surface-subtle)]"
          >
            <StudioIcon name="close" size="md" />
          </button>
        </div>

        <form onSubmit={handleLaunch} noValidate className="p-5 space-y-4 text-xs">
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
            <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3 space-y-1.5">
              <div className="text-[11px] gs-text-muted">
                {chosenTemplate.description}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {chosenTemplate.stages.map((st, idx) => (
                  <div key={st.key} className="inline-flex items-center gap-1">
                    {idx > 0 && <StudioIcon name="arrow-right" size="xs" className="gs-text-muted" />}
                    <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 py-0.5 text-[11px] text-[var(--gs-text)]">
                      {st.name}
                      {st.requireGate && (
                        <StudioIcon name="shield-check" size="xs" tone="warning" />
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
              className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)] focus:border-[var(--gs-accent)] focus:outline-none"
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
              className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)] focus:border-[var(--gs-accent)] focus:outline-none"
            />
          </label>

          {errorMsg && (
            <div
              role="alert"
              data-testid="workflow-launch-validation-error"
              className="gs-callout gs-callout-danger rounded-lg px-3 py-2 gs-status-text-danger"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--gs-border)]">
            <button
              type="button"
              onClick={() => setLaunchWorkflowModalState({ open: false })}
              className="rounded-lg border border-[var(--gs-border)] px-4 py-2 text-[var(--gs-text-secondary)]"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="workflow-launch-submit-btn"
              disabled={launching}
              className="inline-flex items-center gap-1.5 rounded-lg gs-btn-primary px-5 py-2 font-semibold disabled:opacity-50"
            >
              <StudioIcon name="play" size="sm" />
              <span>{launching ? "实例化并派发中..." : "立即启动流水线"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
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
            items={[
              { value: "templates", label: "模板", count: workflowTemplates.length },
              { value: "runs", label: "运行历史", count: visibleRuns.length },
            ]}
          />
        }
        actions={
          canManage ? (
            <button
              type="button"
              data-testid="new-workflow-template-button"
              onClick={() => openNewTemplate()}
              className="inline-flex h-[28px] items-center gap-1 rounded-[7px] gs-btn-primary px-2.5 text-[12px] font-medium"
            >
              <StudioIcon name="plus" size="xs" />
              <span>新建模板</span>
            </button>
          ) : undefined
        }
      />
      <div className="gs-v3-page-scroll space-y-5 p-4 sm:p-6">

      {banner && (
        <div className="gs-callout gs-callout-success rounded-xl px-3 py-2 text-xs gs-status-text-success">
          {banner}
        </div>
      )}
      {errorMsg && !editorOpen && (
        <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs gs-status-text-danger">
          {errorMsg}
        </div>
      )}

      {/* 工作流模板列表 */}
      {workflowTab === "templates" && (
      <div className="grid gap-3 lg:grid-cols-2">
        {workflowTemplates.map((tpl) => (
          <div
            key={tpl.id}
            data-testid={`workflow-template-${tpl.slug}`}
            className="rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 flex flex-col justify-between space-y-3"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span title={tpl.name} className="min-w-0 truncate text-sm font-semibold text-[var(--gs-text)]">
                      {tpl.name}
                    </span>
                    {tpl.isBuiltin && (
                      <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[11px]">
                        内置推荐
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs gs-text-muted">
                    {tpl.description}
                  </p>
                </div>
              </div>

              {/* 阶段流程图 */}
              <div className="space-y-1.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3">
                {tpl.stages.map((st) => (
                  <div
                    key={st.key}
                    className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-[var(--gs-text)]">
                        {st.name}
                      </span>
                      {st.dependsOn.length > 0 && (
                        <span className="text-[11px] gs-text-muted">
                          ← 依赖 {st.dependsOn.join(", ")}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {(st.capabilityIds.length > 0
                        ? st.capabilityIds.map(
                            (id) =>
                              skills.find((s) => s.id === id)?.name ?? id,
                          )
                        : st.capabilitySlugs
                      ).map((label) => (
                        <span
                          key={label}
                          className="rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--gs-text-secondary)]"
                        >
                          {label}
                        </span>
                      ))}
                      {st.requireGate && (
                        <span className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[11px]">
                          <StudioIcon name="shield-check" size="xs" />
                          拍板点
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-1 border-t border-[var(--gs-hairline)] pt-2">
              {canRun && (
                <IconActionButton
                  icon="play"
                  label="启动工作流"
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
                />
              )}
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
        ))}
      </div>
      )}

      {/* 流水线实例列表 */}
      {workflowTab === "runs" && (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[var(--gs-text)] flex items-center gap-1.5">
            <StudioIcon name="git-branch" size="md" className="text-[var(--gs-accent)]" />
            <span>最近运行的流水线 ({visibleRuns.length})</span>
          </h2>
        </div>

        {visibleRuns.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--gs-border)] bg-[var(--gs-surface)] p-6 text-center text-xs gs-text-muted">
            还没有启动过工作流，点击上方任一模板的「一键启动」即可自动拆解 DAG 并派发执行。
          </div>
        ) : (
          <div className="grid gap-2.5 md:grid-cols-2">
            {visibleRuns.map((run) => {
              const projName =
                projects.find((p) => p.id === run.projectId)?.name ??
                run.projectId;
              return (
                <div
                  key={run.id}
                  className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span
                        title={projName}
                        className="gs-badge-clamp max-w-[160px] rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--gs-text-secondary)]"
                      >
                        {projName}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 text-[11px] ${
                          run.status === "active"
                            ? "gs-badge gs-badge-success"
                            : run.status === "failed"
                              ? "gs-badge gs-badge-danger"
                              : "gs-badge gs-badge-neutral"
                        }`}
                      >
                        {WORKFLOW_RUN_STATUS_LABELS[run.status]}
                      </span>
                      <span className="text-[11px] gs-text-muted">
                        {formatTimeShort(run.createdAt)}
                      </span>
                    </div>
                    <div className="font-semibold text-[var(--gs-text)] truncate">
                      {run.title}
                    </div>
                    <div className="text-[11px] gs-text-muted truncate">
                      模板：{run.templateName}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openTaskInspector(run.epicTaskId)}
                      className="rounded-lg border border-[var(--gs-border)] px-2.5 py-1.5 text-[11px] text-[var(--gs-text)] hover:border-[var(--gs-accent)]"
                    >
                      详情
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedProjectId(run.projectId);
                        setActiveTab("chat");
                      }}
                      className="rounded-lg bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--gs-accent)] hover:bg-[var(--gs-surface-hover)]"
                    >
                      打开项目
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}

      {/* 可视化工作流编辑器弹窗 */}
      {editorOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-end lg:items-center justify-center p-0 lg:p-4"
        >
          <div className="gs-surface-elevated gs-modal-panel w-full lg:max-w-3xl max-h-[92dvh] overflow-y-auto gs-scroll-pane rounded-t-2xl lg:rounded-2xl border pb-[calc(env(safe-area-inset-bottom,0px)+4px)] lg:pb-0">
            <div aria-hidden="true" className="gs-v3-mobile-sheet-handle mt-2.5 lg:hidden" />
            <div className="flex items-center justify-between border-b border-[var(--gs-border)] px-5 py-4">
              <h2 className="text-sm font-bold text-[var(--gs-text)]">
                {editingTpl ? `编辑模板 · ${editingTpl.name}` : "自定义游戏研发工作流"}
              </h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-lg p-1.5 gs-text-muted hover:bg-[var(--gs-surface-subtle)]"
              >
                <StudioIcon name="close" size="md" />
              </button>
            </div>

            <form onSubmit={handleSaveTemplate} className="p-5 space-y-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] gs-text-muted">模板名称 *</span>
                  <input
                    type="text"
                    required
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    placeholder="例如：英雄制作与上线验收流"
                    className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] gs-text-muted">短标识 (slug)</span>
                  <input
                    type="text"
                    required
                    value={tplSlug}
                    onChange={(e) => setTplSlug(e.target.value)}
                    className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 font-mono text-[var(--gs-text)]"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] gs-text-muted">工作流说明</span>
                <input
                  type="text"
                  value={tplDesc}
                  onChange={(e) => setTplDesc(e.target.value)}
                  className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)]"
                />
              </label>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--gs-text)]">
                    流水线阶段 ({stages.length})
                  </span>
                  <button
                    type="button"
                    onClick={addStage}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] px-2.5 py-1 text-[11px] text-[var(--gs-accent)]"
                  >
                    <StudioIcon name="plus" size="xs" />
                    <span>加一个阶段</span>
                  </button>
                </div>

                {stages.map((st, idx) => (
                  <div
                    key={st.key}
                    className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3.5 space-y-2.5"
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
                          className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-1.5 text-[var(--gs-text)]"
                        />
                        <input
                          type="text"
                          required
                          value={st.key}
                          onChange={(e) =>
                            updateStage(idx, { key: e.target.value })
                          }
                          placeholder="stage_key"
                          className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-1.5 font-mono text-[var(--gs-text)]"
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
                        <button
                          type="button"
                          onClick={() =>
                            setStages((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                          className="gs-btn-danger rounded-lg p-1.5"
                        >
                          <StudioIcon name="trash" size="sm" />
                        </button>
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
                      className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-1.5 text-[var(--gs-text)]"
                    />

                    <div>
                      <div className="text-[11px] gs-text-muted mb-1">
                        组合能力包（可多选，自动合成锁与规范）
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {skills.map((sk) => {
                          const active = st.capabilityIds.includes(sk.id);
                          return (
                            <button
                              key={sk.id}
                              type="button"
                              onClick={() => toggleStageCap(idx, sk.id)}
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

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] gs-text-muted">
                          前置依赖:
                        </span>
                        {stages
                          .filter((_, i) => i !== idx)
                          .map((other) => {
                            const dep = st.dependsOn.includes(other.key);
                            return (
                              <button
                                key={other.key}
                                type="button"
                                onClick={() => toggleStageDep(idx, other.key)}
                                className={`rounded px-2 py-0.5 text-[11px] border ${
                                  dep
                                    ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-accent)]"
                                    : "border-[var(--gs-border)] gs-text-muted"
                                }`}
                              >
                                {other.name}
                              </button>
                            );
                          })}
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--gs-text-secondary)] cursor-pointer">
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
                <div className="gs-callout gs-callout-danger rounded-lg px-3 py-2 gs-status-text-danger">
                  {errorMsg}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--gs-border)]">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="rounded-lg border border-[var(--gs-border)] px-4 py-2 text-[var(--gs-text-secondary)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg gs-btn-primary px-5 py-2 font-semibold "
                >
                  {saving ? "保存中..." : "保存工作流模板"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
