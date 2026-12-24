import { useEffect, useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
import type {
  ProjectEngineType,
  ProjectWorkspaceMode,
  RepoKind,
  OrgTemplate,
} from "@gamestudio/protocol";
import {
  ApiError,
  api,
  type ProjectStructureAudit,
  type RunnerPathInspection,
  type StandardizationMode,
  type StarterGameGenre,
} from "../lib/api";
import { ENGINE_TYPE_LABELS } from "../lib/format";
import { MOTION_DURATIONS, useAnimatedPresence } from "../lib/motion";
import { useStudio } from "../lib/store";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { StudioSelect } from "./ui/StudioSelect";
import { WorkspaceDirectoryPicker } from "./WorkspaceDirectoryPicker";
import { UI_HELP_COPY } from "../lib/ui-help-copy";

const LAST_NEW_PROJECT_PARENT_DIR_KEY = "gamestudio_last_new_project_parent_dir";

const GENRE_CARDS: ReadonlyArray<{
  id: StarterGameGenre;
  label: string;
  desc: string;
}> = [
  { id: "tower_defense", label: "🏰 策略塔防", desc: "放塔阻击波次怪物" },
  { id: "roguelike", label: "⚔️ 肉鸽割草", desc: "走位自动射击升级" },
  { id: "card", label: "🃏 卡牌对战", desc: "回合出牌与战术博弈" },
  { id: "puzzle", label: "🧩 休闲消除", desc: "连消与解压高分" },
  { id: "adventure", label: "🗺️ 剧情冒险", desc: "分支选择与多结局" },
  { id: "custom", label: "✨ 创意沙盒", desc: "自由探索交互原型" },
];

const ART_STYLE_OPTIONS = [
  "明快现代风",
  "像素复古",
  "手绘水彩",
  "赛博霓虹",
] as const;

const ENGINE_OPTIONS: ReadonlyArray<{
  value: ProjectEngineType;
  label: string;
  defaultLocks: string;
  hint: string;
}> = [
  {
    value: "unity",
    label: "Unity",
    defaultLocks: "unity-editor, excel-config, git-sync",
    hint: "带 Unity 编辑器串行锁与配置表锁",
  },
  {
    value: "unreal",
    label: "Unreal",
    defaultLocks: "unreal-editor, git-sync",
    hint: "带 UE 编辑器与 Git 锁",
  },
  {
    value: "godot",
    label: "Godot",
    defaultLocks: "godot-editor, git-sync",
    hint: "轻量 Godot 研发配置",
  },
  {
    value: "web",
    label: "Web / 小游戏",
    defaultLocks: "git-sync",
    hint: "H5 / 小游戏并行项目",
  },
  {
    value: "custom",
    label: "通用工程",
    defaultLocks: "",
    hint: "自定义目录与工具链",
  },
];

const NEW_PROJECT_ENGINE_OPTIONS: ReadonlyArray<{
  value: ProjectEngineType;
  label: string;
}> = [
  { value: "web", label: "Web / H5 原型" },
  { value: "unity", label: "Unity" },
  { value: "godot", label: "Godot" },
  { value: "unreal", label: "Unreal" },
  { value: "custom", label: "通用工程" },
];

function slugifyName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || `game-${Date.now().toString(36).slice(-4)}`;
}

function readSavedParentDir(): string {
  try {
    return window.localStorage.getItem(LAST_NEW_PROJECT_PARENT_DIR_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

function writeSavedParentDir(dirPath: string): void {
  const trimmed = dirPath.trim();
  if (!trimmed) return;
  try {
    window.localStorage.setItem(LAST_NEW_PROJECT_PARENT_DIR_KEY, trimmed);
  } catch {
    // ignore storage errors
  }
}

export function CreateProjectModal() {
  const {
    createProjectModalOpen,
    setCreateProjectModalOpen,
    createProjectModalTab,
    setCreateProjectModalTab,
    runners,
    refreshAll,
    openGameStudio,
    openProjectChat,
    setSelectedProjectId,
    setActiveTab,
    proMode,
    studioSettings,
  } = useStudio();

  // Tab 1: 新建项目（支持选择目标存放目录）
  const [ideaName, setIdeaName] = useState("");
  const [ideaText, setIdeaText] = useState("");
  const [ideaEngineType, setIdeaEngineType] =
    useState<ProjectEngineType>("web");
  const [genre, setGenre] = useState<StarterGameGenre>("tower_defense");
  const [artStyle, setArtStyle] = useState<string>("明快现代风");
  const [ideaParentDir, setIdeaParentDir] = useState("");
  const [orgTemplates, setOrgTemplates] = useState<OrgTemplate[]>([]);
  const [orgTemplateSlug, setOrgTemplateSlug] = useState("starter-solo");

  // Tab 2: 导入本地已有工程（先选工作区目录）
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [engineType, setEngineType] = useState<ProjectEngineType>("unity");
  const [priority, setPriority] = useState(80);
  const [wsMode, setWsMode] = useState<ProjectWorkspaceMode>("shared_locked");
  const [runnerId, setRunnerId] = useState("");
  const [localPath, setLocalPath] = useState("");
  const [repoKind, setRepoKind] = useState<RepoKind>("git");
  const [locksRaw, setLocksRaw] = useState(
    "unity-editor, excel-config, git-sync",
  );
  const [syncLocalSkills, setSyncLocalSkills] = useState(true);
  const [standardizeOnImport, setStandardizeOnImport] = useState(true);
  const [standardizationMode, setStandardizationMode] =
    useState<StandardizationMode>("non_destructive");
  const [showAdvancedImport, setShowAdvancedImport] = useState(false);

  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<RunnerPathInspection | null>(
    null,
  );
  const [structureAudit, setStructureAudit] =
    useState<ProjectStructureAudit | null>(null);
  const [duplicateProjects, setDuplicateProjects] = useState<
    Array<{ id: string; name: string; slug: string }>
  >([]);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const [pickerMode, setPickerMode] = useState<
    "select_existing" | "select_parent" | null
  >(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const presence = useAnimatedPresence(
    createProjectModalOpen,
    MOTION_DURATIONS.fast,
  );

  useEffect(() => {
    if (createProjectModalOpen) {
      setIdeaName("");
      setIdeaText("");
      setIdeaEngineType("web");
      setGenre("tower_defense");
      setArtStyle("明快现代风");
      const savedParent = readSavedParentDir();
      setIdeaParentDir(savedParent);

      setName("");
      setNameEdited(false);
      setSlug("");
      setSlugEdited(false);
      setDescription("");
      setEngineType("unity");
      setPriority(80);
      setWsMode("shared_locked");
      const online = runners.find((r) => r.status === "online") ?? runners[0];
      setRunnerId(online?.id ?? "");
      setLocalPath("");
      setRepoKind("git");
      setLocksRaw("unity-editor, excel-config, git-sync");
      setSyncLocalSkills(true);
      setStandardizeOnImport(true);
      setStandardizationMode("non_destructive");
      setShowAdvancedImport(false);
      setOrgTemplateSlug(
        studioSettings?.orgSettings?.defaultNewProjectOrgTemplateSlug ||
          "starter-solo",
      );
      void api
        .listOrgTemplates()
        .then((res) => setOrgTemplates(res.templates ?? []))
        .catch(() => undefined);
      setInspection(null);
      setStructureAudit(null);
      setDuplicateProjects([]);
      setInspectError(null);
      setPickerMode(null);
      setErrorMsg(null);

      if (typeof api.browseWorkspaceDirectories === "function") {
        void api
          .browseWorkspaceDirectories()
          .then((res) => {
            if (!savedParent && res?.defaultNewProjectParentDir) {
              setIdeaParentDir(res.defaultNewProjectParentDir);
            }
          })
          .catch(() => {
            // 忽略初始默认目录读取失败（离线/Mock 场景不报错）
          });
      }
    }
    // 仅在弹窗打开时重置表单，避免后台 runners 轮询刷新清空用户输入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createProjectModalOpen]);

  useEffect(() => {
    if (!createProjectModalOpen || pickerMode !== null) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setCreateProjectModalOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [createProjectModalOpen, pickerMode, setCreateProjectModalOpen]);

  if (!presence.mounted) {
    return null;
  }

  const handleEnginePick = (eng: ProjectEngineType) => {
    setEngineType(eng);
    const meta = ENGINE_OPTIONS.find((o) => o.value === eng);
    if (meta) {
      setLocksRaw(meta.defaultLocks);
    }
  };

  const handleInspectPath = async (explicitPath?: string) => {
    const trimmedPath = (explicitPath ?? localPath).trim();
    if (!trimmedPath) {
      setInspectError("请先选择或输入本地项目文件夹路径");
      return;
    }
    setInspecting(true);
    setInspectError(null);
    setInspection(null);
    setStructureAudit(null);
    setDuplicateProjects([]);
    try {
      const previewRes = await api.previewProjectStandardization({
        localPath: trimmedPath,
        projectName: name.trim() || undefined,
        mode: standardizationMode,
      });
      setInspection(previewRes.inspection);
      setStructureAudit(previewRes.audit);
      setDuplicateProjects(previewRes.existingProjects ?? []);
      if (previewRes.inspection.exists && previewRes.inspection.isDirectory) {
        setRepoKind(previewRes.inspection.isGitRepo ? "git" : "folder");
        if (previewRes.inspection.detectedEngine !== "custom") {
          handleEnginePick(previewRes.inspection.detectedEngine);
        }
      } else if (runnerId) {
        const res = await api.inspectRunnerPath(runnerId, trimmedPath, true);
        setInspection(res.inspection);
        if (res.inspection.exists && res.inspection.isDirectory) {
          setRepoKind(res.inspection.isGitRepo ? "git" : "folder");
          if (res.inspection.detectedEngine !== "custom") {
            handleEnginePick(res.inspection.detectedEngine);
          }
        }
      }
    } catch (err) {
      if (runnerId) {
        try {
          const res = await api.inspectRunnerPath(runnerId, trimmedPath, true);
          setInspection(res.inspection);
          if (res.inspection.exists && res.inspection.isDirectory) {
            setRepoKind(res.inspection.isGitRepo ? "git" : "folder");
            if (res.inspection.detectedEngine !== "custom") {
              handleEnginePick(res.inspection.detectedEngine);
            }
          }
          return;
        } catch {
          // fall through to primary error
        }
      }
      setInspectError(
        err instanceof ApiError ? err.message : "路径探测与结构体检失败",
      );
    } finally {
      setInspecting(false);
    }
  };

  const handlePickedExistingWorkspace = (pickedPath: string) => {
    setPickerMode(null);
    setLocalPath(pickedPath);
    setErrorMsg(null);
    const folderBase = pickedPath.split(/[\\/]/).filter(Boolean).pop() ?? "";
    if (!nameEdited && folderBase) {
      setName(folderBase);
      if (!slugEdited) {
        setSlug(slugifyName(folderBase));
      }
    }
    void handleInspectPath(pickedPath);
  };

  const handlePickedParentDir = (pickedPath: string) => {
    setPickerMode(null);
    setIdeaParentDir(pickedPath);
    writeSavedParentDir(pickedPath);
    setErrorMsg(null);
  };

  const handleIdeaSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ideaText.trim()) {
      setErrorMsg("请描述一下你想做的游戏");
      return;
    }
    const cleanParentDir = ideaParentDir.trim() || undefined;
    if (cleanParentDir) {
      writeSavedParentDir(cleanParentDir);
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (!proMode || ideaEngineType !== "web") {
        const created = await api.createCraftProject({
          name: ideaName.trim() || undefined,
          idea: ideaText.trim(),
          engineType: ideaEngineType,
          ...(ideaEngineType === "web" ? { genre, artStyle } : {}),
          ...(cleanParentDir ? { parentDir: cleanParentDir } : {}),
          orgTemplateSlug,
          autoStart: true,
        });
        await refreshAll();
        setCreateProjectModalOpen(false);
        openProjectChat(created.project.id);
      } else {
        const res = await api.createProjectFromIdea({
          name: ideaName.trim() || undefined,
          idea: ideaText.trim(),
          genre,
          artStyle,
          orgTemplateSlug,
          ...(cleanParentDir ? { parentDir: cleanParentDir } : {}),
        });
        await refreshAll();
        setCreateProjectModalOpen(false);
        openGameStudio(res.project.id, res.discussion.id);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "创建游戏失败");
    } finally {
      setSubmitting(false);
    }
  };

  const handleImportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedLocalPath = localPath.trim();
    if (!trimmedLocalPath) {
      setErrorMsg("请先选择或输入已有项目的工作区文件夹");
      return;
    }
    if (inspection && (!inspection.exists || !inspection.isDirectory)) {
      setErrorMsg(`所选工作区目录不可用：${inspection.localPath}`);
      return;
    }
    const finalName = name.trim();
    const finalSlug = (slug.trim() || slugifyName(finalName)).toLowerCase();
    if (!finalName) {
      setErrorMsg("请输入项目名称");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await api.quickSetupProject({
        name: finalName,
        slug: finalSlug,
        description: description.trim(),
        engineType,
        priority,
        defaultWorkspaceMode: wsMode,
        runnerId: runnerId && trimmedLocalPath ? runnerId : undefined,
        localPath: trimmedLocalPath,
        repoKind,
        projectLocks: locksRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        syncLocalSkills,
        standardizeOnImport,
        orgTemplateSlug,
        standardizationMode: standardizeOnImport
          ? standardizationMode
          : "audit_only",
      });
      await refreshAll();
      setCreateProjectModalOpen(false);
      if (proMode) {
        setSelectedProjectId(res.project.id);
        setActiveTab("board");
      } else {
        openProjectChat(res.project.id);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "导入项目失败");
    } finally {
      setSubmitting(false);
    }
  };

  const previewFolderSlug = slugifyName(ideaName || "my-game");

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="新建游戏项目向导"
        data-testid="create-project-modal"
        data-motion-state={presence.phase}
        className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-end lg:items-center justify-center p-0 lg:p-4"
      >
        <div
          data-motion-state={presence.phase}
          data-presentation="sheet"
          className="gs-surface-elevated gs-modal-panel w-full lg:max-w-2xl max-h-[92dvh] overflow-y-auto overscroll-contain gs-scroll-pane rounded-t-2xl lg:rounded-xl border pb-[calc(env(safe-area-inset-bottom,0px)+4px)] lg:pb-0"
        >
          <div aria-hidden="true" className="gs-v3-mobile-sheet-handle mt-2.5 lg:hidden" />
          <div className="flex items-center justify-between border-b border-[var(--gs-border)] px-4 sm:px-6 py-3.5 sm:py-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)] text-[var(--gs-text-secondary)]">
                <StudioIcon name="folder-plus" size="lg" />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold tracking-tight text-[var(--gs-text)]">
                  新建项目或接入已有工作区
                </h2>
                <p className="text-xs gs-text-muted mt-0.5">
                  自选项目存放目录，固化文档归{" "}
                  <code className="font-mono">docs/</code> 与{" "}
                  <code className="font-mono">AGENTS.md</code>
                  ，中间产物与配置隔离保存在{" "}
                  <code className="font-mono">.gamestudio/</code>。
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="关闭新建项目向导"
              onClick={() => setCreateProjectModalOpen(false)}
              className="gs-icon-btn gs-nav-item rounded-lg p-1.5 gs-text-muted"
            >
              <StudioIcon name="close" size="md" />
            </button>
          </div>

          {/* 双通道切换 Tabs */}
          <div className="px-6 pt-4">
            <div className="gs-segmented grid grid-cols-2 gap-1 rounded-xl p-1 text-xs font-medium">
              <button
                type="button"
                data-testid="create-project-tab-idea"
                onClick={() => {
                  setErrorMsg(null);
                  setCreateProjectModalTab("idea");
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 transition ${
                  createProjectModalTab === "idea"
                    ? "gs-segmented-item-active"
                    : "gs-text-muted hover:text-[var(--gs-text)]"
                }`}
              >
                <StudioIcon name="sparkles" size="sm" />
                <span>从零对话开启新游戏</span>
              </button>
              <button
                type="button"
                data-testid="create-project-tab-import"
                onClick={() => {
                  setErrorMsg(null);
                  setCreateProjectModalTab("import");
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 transition ${
                  createProjectModalTab === "import"
                    ? "gs-segmented-item-active"
                    : "gs-text-muted hover:text-[var(--gs-text)]"
                }`}
              >
                <StudioIcon name="folder-open" size="sm" />
                <span>添加已有项目（选工作区）</span>
              </button>
            </div>
          </div>

          {createProjectModalTab === "idea" ? (
            <form onSubmit={handleIdeaSubmit} className="p-6 space-y-4 text-xs">
              <label className="block space-y-1.5">
                <span className="font-semibold text-[var(--gs-text)]">
                  游戏名称（可选，不填也能自动起名）
                </span>
                <input
                  type="text"
                  value={ideaName}
                  onChange={(e) => setIdeaName(e.target.value)}
                  placeholder="例如：星际防御战 / 小猫炼金铺"
                  className="gs-input w-full rounded-xl border px-3.5 py-2.5 text-sm"
                />
              </label>

              {/* 新建项目存放目录选择 */}
              <div className="gs-surface-subtle rounded-2xl border p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold inline-flex items-center gap-1.5 text-[var(--gs-text)]">
                    <StudioIcon name="folder-open" size="sm" tone="secondary" />
                    <span>项目存放目录</span>
                  </span>
                  <span className="text-[11px] gs-text-muted">
                    将在所选目录下新建独立项目文件夹
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    data-testid="idea-parent-dir-input"
                    value={ideaParentDir}
                    onChange={(e) => setIdeaParentDir(e.target.value)}
                    placeholder="默认放在工作台 games 目录，也可点击右侧选择目录"
                    className="gs-input min-w-0 flex-1 rounded-xl border px-3 py-2 font-mono text-xs"
                  />
                  <button
                    type="button"
                    data-testid="idea-browse-dir-btn"
                    onClick={() => setPickerMode("select_parent")}
                    className="gs-btn-ghost inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] px-3.5 py-2 font-semibold text-[var(--gs-text)]"
                  >
                    <StudioIcon name="folder-open" size="sm" />
                    <span>选择目录</span>
                  </button>
                </div>
                {ideaParentDir.trim() && (
                  <div className="text-[11px] gs-text-muted truncate">
                    预计生成工作区：
                    <code className="ml-1 font-mono text-[var(--gs-text-secondary)]">
                      {ideaParentDir.trim().replace(/[\\/]+$/, "")}/
                      {previewFolderSlug}
                    </code>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-[var(--gs-text)]">
                  初始团队预设（默认 Solo，可按需扩展）
                </div>
                <StudioSelect
                  ariaLabel="初始团队预设"
                  testId="create-project-org-template-select"
                  size="sm"
                  value={orgTemplateSlug}
                  onChange={setOrgTemplateSlug}
                  options={
                    orgTemplates.length > 0
                      ? orgTemplates.map((ot) => ({
                          value: ot.slug,
                          label:
                            ot.slug === "starter-solo"
                              ? `${ot.name}（默认）`
                              : ot.name,
                        }))
                      : [
                          {
                            value: "starter-solo",
                            label: "单人模式：Owner + 1 总控 Bot（默认）",
                          },
                          { value: "starter-blank", label: "空白模式：仅 Owner" },
                        ]
                  }
                />
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-[var(--gs-text)]">
                  目标引擎类型
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {NEW_PROJECT_ENGINE_OPTIONS.map((opt) => {
                    const active = ideaEngineType === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setIdeaEngineType(opt.value)}
                        className={`rounded-xl border px-3 py-1.5 text-xs transition ${
                          active
                            ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] font-semibold text-[var(--gs-text)]"
                            : "gs-surface-subtle gs-text-secondary hover:border-[var(--gs-border-strong)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="block space-y-1.5">
                <span className="font-semibold text-[var(--gs-text)]">
                  说说你想做什么样的游戏 *
                </span>
                <textarea
                  rows={3}
                  required
                  value={ideaText}
                  onChange={(e) => setIdeaText(e.target.value)}
                  placeholder="用大白话描述玩法、角色、关卡或你喜欢的参考游戏就行..."
                  className="gs-input w-full rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed"
                />
              </label>

              {ideaEngineType === "web" && (
                <>
                  <div className="space-y-2">
                    <div className="font-semibold text-[var(--gs-text)]">
                      选一个最接近的玩法原型（创建后直接可试玩）
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {GENRE_CARDS.map((g) => {
                        const active = genre === g.id;
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => setGenre(g.id)}
                            className={`gs-card-interactive rounded-xl border p-2.5 text-left transition ${
                              active
                                ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)]"
                                : "gs-surface-subtle hover:border-[var(--gs-border-strong)]"
                            }`}
                          >
                            <div className="font-semibold text-xs text-[var(--gs-text)]">
                              {g.label}
                            </div>
                            <div className="text-[11px] gs-text-muted mt-0.5">
                              {g.desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="font-semibold text-[var(--gs-text)]">
                      视觉风格倾向
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {ART_STYLE_OPTIONS.map((style) => {
                        const active = artStyle === style;
                        return (
                          <button
                            key={style}
                            type="button"
                            onClick={() => setArtStyle(style)}
                            className={`rounded-full border px-3 py-1 transition ${
                              active
                                ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text)] font-semibold"
                                : "gs-surface-subtle gs-text-muted hover:text-[var(--gs-text)] hover:border-[var(--gs-border-strong)]"
                            }`}
                          >
                            {style}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {errorMsg && (
                <div className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2.5 text-xs">
                  {errorMsg}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateProjectModalOpen(false)}
                  className="gs-btn-ghost rounded-xl border px-4 py-2 font-medium"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-5 py-2 font-semibold disabled:opacity-50"
                >
                  <StudioIcon name="sparkles" size="md" />
                  <span>
                    {submitting
                      ? "生成中..."
                      : proMode && ideaEngineType === "web"
                        ? "开始调研并生成工作台"
                        : "创建游戏并进入总控对话"}
                  </span>
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleImportSubmit} className="p-6 space-y-4 text-xs">
              {/* 1. 先选择已有项目工作区 */}
              <div className="gs-surface-subtle rounded-2xl border p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold inline-flex items-center gap-1.5 text-[var(--gs-text)]">
                    <StudioIcon name="folder-git" size="md" tone="secondary" />
                    <span>1. 选择已有项目工作区目录 *</span>
                  </span>
                  <span className="text-[11px] gs-text-muted">
                    选定后自动识别引擎并体检
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    data-testid="import-local-path-input"
                    value={localPath}
                    onChange={(e) => setLocalPath(e.target.value)}
                    placeholder="例如：/Volumes/FData/MyUnityGame"
                    className="gs-input min-w-[200px] flex-1 rounded-xl border px-3 py-2 font-mono"
                  />

                  <button
                    type="button"
                    data-testid="import-browse-dir-btn"
                    onClick={() => setPickerMode("select_existing")}
                    className="gs-btn-primary inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold"
                  >
                    <StudioIcon name="folder-open" size="sm" />
                    <span>选择工作区</span>
                  </button>

                  <button
                    type="button"
                    data-testid="import-preview-structure-btn"
                    onClick={() => void handleInspectPath()}
                    disabled={inspecting || !localPath.trim()}
                    className="gs-btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] px-3 py-2 font-semibold text-[var(--gs-text)] disabled:opacity-50"
                  >
                    {inspecting ? (
                      <StudioIcon name="loader" size="sm" spin />
                    ) : (
                      <StudioIcon name="search-check" size="sm" />
                    )}
                    <span>检测目录</span>
                  </button>
                </div>

                {inspectError && (
                  <div
                    role="alert"
                    data-testid="import-path-error-state"
                    className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs space-y-1.5"
                  >
                    <div className="font-medium">{inspectError}</div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] gs-text-muted">
                      <span>请检查目录路径是否存在、具有读取权限，或点击「选择工作区」重新浏览。</span>
                      <button
                        type="button"
                        onClick={() => void handleInspectPath()}
                        className="gs-btn-ghost rounded-md border border-[var(--gs-border-strong)] px-2 py-0.5 text-[10.5px] font-medium"
                      >
                        重试探测
                      </button>
                    </div>
                  </div>
                )}

                {duplicateProjects.length > 0 && (
                  <div
                    data-testid="import-duplicate-warning"
                    className="gs-callout gs-callout-warning rounded-xl px-3 py-2 text-xs flex items-start gap-2"
                  >
                    <StudioIcon
                      name="alert-triangle"
                      size="sm"
                      tone="warning"
                      className="mt-0.5 shrink-0"
                    />
                    <span>
                      工作台已接入该目录的关联项目（
                      <strong>
                        {duplicateProjects.map((p) => p.name).join("、")}
                      </strong>
                      ），再次导入会创建一条新的独立调度会话。
                    </span>
                  </div>
                )}

                {inspection && (
                  <div
                    data-testid="import-structure-preview"
                    className="gs-card rounded-xl border p-3 space-y-2.5"
                  >
                    {!inspection.exists || !inspection.isDirectory ? (
                      <div
                        role="alert"
                        data-testid="import-path-error-state"
                        className="gs-status-text-danger space-y-1"
                      >
                        <div>目录不存在或不是有效文件夹：{inspection.localPath}</div>
                        <div className="text-[11px] gs-text-muted">
                          请确认路径存在后重试，或点击「选择工作区」浏览本地目录。
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-2 text-[var(--gs-text-strong)]">
                          <StudioIcon
                            name="check-circle"
                            size="md"
                            tone="primary"
                          />
                          <span className="font-semibold">目录检测成功</span>
                          <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px]">
                            识别类型：{ENGINE_TYPE_LABELS[inspection.detectedEngine]}
                          </span>
                          <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px]">
                            {inspection.isGitRepo ? "Git 仓库" : "普通目录"}
                          </span>
                          {structureAudit && (
                            <span
                              className={`px-2 py-0.5 text-[11px] ${
                                structureAudit.grade === "standard"
                                  ? "gs-badge gs-badge-success"
                                  : structureAudit.grade === "needs_attention"
                                    ? "gs-badge gs-badge-warning"
                                    : "gs-badge gs-badge-danger"
                              }`}
                            >
                              结构合规 {structureAudit.complianceScore}/100
                            </span>
                          )}
                          {inspection.discoveredSkills.length > 0 && (
                            <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px]">
                              发现 {inspection.discoveredSkills.length} 个本地技能
                            </span>
                          )}
                        </div>

                        {structureAudit && (
                          <div className="space-y-2 pt-1 border-t border-[var(--gs-border)]">
                            <div className="text-[11px] gs-text-secondary leading-relaxed">
                              核心 Wiki 准入{" "}
                              <strong className="text-[var(--gs-text)] tabular-nums">
                                {structureAudit.docStats.coreWikiCount}
                              </strong>{" "}
                              份 · 自动
                              <strong className="text-[var(--gs-text)] tabular-nums">
                                隔离 {structureAudit.docStats.processQuarantineCount} 份
                              </strong>{" "}
                              过程/未规范文档至任务报告体系
                              {structureAudit.docStats.historicalCount > 0
                                ? ` · 历史规划 ${structureAudit.docStats.historicalCount} 份`
                                : ""}
                            </div>
                            {structureAudit.protectedZones.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                                <span className="inline-flex items-center gap-1 font-medium text-[var(--gs-text)]">
                                  <StudioIcon
                                    name="shield-check"
                                    size="xs"
                                    tone="muted"
                                  />
                                  <span>源码与资产只读保护：</span>
                                </span>
                                {structureAudit.protectedZones
                                  .filter((z) => z.kind !== "vcs")
                                  .slice(0, 6)
                                  .map((zone) => (
                                    <span
                                      key={zone.path}
                                      className="gs-badge gs-badge-neutral px-2 py-0.5 font-mono text-[10px]"
                                    >
                                      {zone.path}
                                    </span>
                                  ))}
                              </div>
                            )}
                          </div>
                        )}

                        {inspection.discoveredSkills.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {inspection.discoveredSkills
                              .slice(0, 8)
                              .map((sk) => (
                                <span
                                  key={sk.slug}
                                  className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10px]"
                                >
                                  {sk.name}
                                </span>
                              ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* 导入规范化策略（固化文档在 docs/，中间产物与配置隔离在 .gamestudio/） */}
                <div className="pt-2 border-t border-[var(--gs-border)] space-y-2">
                  <div className="inline-flex items-center gap-1.5">
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--gs-text)] cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="import-standardize-checkbox"
                        checked={standardizeOnImport}
                        onChange={(e) =>
                          setStandardizeOnImport(e.target.checked)
                        }
                        className="gs-checkbox"
                      />
                      <span>
                        初始化规范结构（固化文档在{" "}
                        <code className="font-mono">docs/</code>
                        ，中间产物与配置隔离在{" "}
                        <code className="font-mono">.gamestudio/</code>
                        ，不改源码与资产）
                      </span>
                    </label>
                    <StudioHelpTip
                      testId="create-project-structure-help"
                      title={UI_HELP_COPY.structureStrategy.title}
                      content={UI_HELP_COPY.structureStrategy.body}
                    />
                  </div>

                  {standardizeOnImport && (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        data-testid="import-mode-non_destructive"
                        onClick={() =>
                          setStandardizationMode("non_destructive")
                        }
                        className={`rounded-xl border p-2.5 text-left transition ${
                          standardizationMode === "non_destructive"
                            ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)]"
                            : "gs-surface hover:border-[var(--gs-border-strong)]"
                        }`}
                      >
                        <div className="font-semibold text-[11.5px] text-[var(--gs-text)]">
                          无损规范化（推荐）
                        </div>
                        <div className="text-[10.5px] gs-text-muted mt-0.5 leading-snug">
                          零移动原文件，三账本/Wiki 补齐于{" "}
                          <code className="font-mono">docs/</code>
                          ，配置与运行态隔离在{" "}
                          <code className="font-mono">.gamestudio/</code>
                        </div>
                      </button>
                      <button
                        type="button"
                        data-testid="import-mode-organize_docs"
                        onClick={() => setStandardizationMode("organize_docs")}
                        className={`rounded-xl border p-2.5 text-left transition ${
                          standardizationMode === "organize_docs"
                            ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)]"
                            : "gs-surface hover:border-[var(--gs-border-strong)]"
                        }`}
                      >
                        <div className="font-semibold text-[11.5px] text-[var(--gs-text)]">
                          标准目录整理（可一键回滚）
                        </div>
                        <div className="text-[10.5px] gs-text-muted mt-0.5 leading-snug">
                          将散落核心文档归位至{" "}
                          <code className="font-mono">docs/</code>{" "}
                          对应目录并补齐 Frontmatter，全程备份可撤销
                        </div>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* 2. 项目名称与简介 */}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="font-semibold text-[var(--gs-text)]">
                    2. 游戏项目名称 *
                  </span>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => {
                      const v = e.target.value;
                      setNameEdited(true);
                      setName(v);
                      if (!slugEdited) {
                        setSlug(slugifyName(v));
                      }
                    }}
                    placeholder="例如：FrostTD / 肉鸽卡牌"
                    className="gs-input w-full rounded-xl border px-3.5 py-2"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-[var(--gs-text)]">
                    一句话项目简介
                  </span>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="例如：3D 策略塔防游戏项目"
                    className="gs-input w-full rounded-xl border px-3.5 py-2"
                  />
                </label>
              </div>

              {/* 高级工程设置默认折叠，不对初次使用造成负担 */}
              <div className="gs-surface-subtle rounded-2xl border px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => setShowAdvancedImport((v) => !v)}
                  className="flex w-full items-center justify-between text-xs font-medium gs-text-muted hover:text-[var(--gs-text)]"
                >
                  <span>高级工程参数（引擎 / 隔离 / Runner，已自动预填）</span>
                  {showAdvancedImport ? (
                    <StudioIcon name="chevron-down" size="md" />
                  ) : (
                    <StudioIcon name="chevron-right" size="md" />
                  )}
                </button>

                {showAdvancedImport && (
                  <div className="mt-3 space-y-3 pt-3 border-t border-[var(--gs-border)]">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="space-y-1">
                        <span className="text-[11px] gs-text-muted">
                          短标识（slug）
                        </span>
                        <input
                          type="text"
                          required
                          value={slug}
                          onChange={(e) => {
                            setSlugEdited(true);
                            setSlug(e.target.value);
                          }}
                          placeholder="frost-td"
                          className="gs-input w-full rounded-lg border px-2.5 py-1.5 font-mono"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] gs-text-muted">
                          调度优先级
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={priority}
                          onChange={(e) =>
                            setPriority(Number(e.target.value) || 50)
                          }
                          className="gs-input w-full rounded-lg border px-2.5 py-1.5 tabular-nums"
                        />
                      </label>
                      <div className="space-y-1">
                        <span className="inline-flex items-center gap-1 text-[11px] gs-text-muted">
                          <span>工作区隔离</span>
                          <StudioHelpTip
                            testId="create-project-isolation-help"
                            title={UI_HELP_COPY.workspaceIsolation.title}
                            content={UI_HELP_COPY.workspaceIsolation.body}
                          />
                        </span>
                        <StudioSelect
                          ariaLabel="工作区隔离"
                          size="sm"
                          value={wsMode}
                          onChange={(next) =>
                            setWsMode(next as ProjectWorkspaceMode)
                          }
                          className="w-full"
                          options={[
                            { value: "shared_locked", label: "共享目录加锁" },
                            { value: "worktree", label: "Git Worktree 并行" },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                      {ENGINE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => handleEnginePick(opt.value)}
                          className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                            engineType === opt.value
                              ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] font-semibold text-[var(--gs-text)]"
                              : "gs-surface hover:border-[var(--gs-border-strong)]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2 items-end">
                      <div className="space-y-1">
                        <span className="text-[11px] gs-text-muted">
                          远程 Runner（仅跨机执行需要）
                        </span>
                        <StudioSelect
                          ariaLabel="选择本机执行机"
                          size="sm"
                          value={runnerId}
                          onChange={(next) => setRunnerId(next)}
                          className="w-full"
                          options={[
                            { value: "", label: "本机 ACP 直接运行（默认）" },
                            ...runners.map((r) => ({
                              value: r.id,
                              label: `${r.name}（${r.status === "online" ? "在线" : "离线"}）`,
                            })),
                          ]}
                        />
                      </div>
                      <label className="inline-flex items-center gap-1.5 text-[11px] gs-text-muted cursor-pointer pb-1.5">
                        <input
                          type="checkbox"
                          checked={syncLocalSkills}
                          onChange={(e) => setSyncLocalSkills(e.target.checked)}
                          className="gs-checkbox"
                        />
                        <span>创建后自动导入本地 .agents/skills</span>
                      </label>
                    </div>

                    <label className="block space-y-1">
                      <span className="inline-flex items-center gap-1 text-[11px] gs-text-muted">
                        <span>默认防冲突资源锁（逗号分隔）</span>
                        <StudioHelpTip
                          testId="create-project-lock-help"
                          title={UI_HELP_COPY.resourceLock.title}
                          content={UI_HELP_COPY.resourceLock.body}
                        />
                      </span>
                      <input
                        type="text"
                        value={locksRaw}
                        onChange={(e) => setLocksRaw(e.target.value)}
                        placeholder="unity-editor, excel-config, git-sync"
                        className="gs-input w-full rounded-lg border px-2.5 py-1.5 font-mono"
                      />
                    </label>
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2.5 text-xs">
                  {errorMsg}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateProjectModalOpen(false)}
                  className="gs-btn-ghost rounded-xl border px-4 py-2 font-medium"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-5 py-2 font-semibold disabled:opacity-50"
                >
                  <StudioIcon name="sparkles" size="md" />
                  <span>{submitting ? "导入中..." : "创建并进入项目"}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      <WorkspaceDirectoryPicker
        open={pickerMode !== null}
        mode={pickerMode ?? "select_existing"}
        initialPath={
          pickerMode === "select_parent"
            ? ideaParentDir.trim() || undefined
            : localPath.trim() || undefined
        }
        projectFolderSlugPreview={
          pickerMode === "select_parent" ? previewFolderSlug : undefined
        }
        onSelect={(pickedPath) => {
          if (pickerMode === "select_parent") {
            handlePickedParentDir(pickedPath);
          } else {
            handlePickedExistingWorkspace(pickedPath);
          }
        }}
        onClose={() => setPickerMode(null)}
      />
    </>
  );
}
