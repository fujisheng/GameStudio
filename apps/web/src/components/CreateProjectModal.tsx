import { useEffect, useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
import type {
  ProjectEngineType,
  ProjectWorkspaceMode,
  RepoKind,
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
import { StudioSelect } from "./ui/StudioSelect";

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

function slugifyName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || `game-${Date.now().toString(36).slice(-4)}`;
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
  } = useStudio();

  // Tab 1: 零门槛从想法创建
  const [ideaName, setIdeaName] = useState("");
  const [ideaText, setIdeaText] = useState("");
  const [genre, setGenre] = useState<StarterGameGenre>("tower_defense");
  const [artStyle, setArtStyle] = useState<string>("明快现代风");

  // Tab 2: 导入本地已有工程
  const [name, setName] = useState("");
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
  const [inspectError, setInspectError] = useState<string | null>(null);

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
      setGenre("tower_defense");
      setArtStyle("明快现代风");

      setName("");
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
      setInspection(null);
      setStructureAudit(null);
      setInspectError(null);
      setErrorMsg(null);
    }
    // 仅在弹窗打开时重置表单，避免后台 runners 轮询刷新清空用户输入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createProjectModalOpen]);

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

  const handleInspectPath = async () => {
    const trimmedPath = localPath.trim();
    if (!trimmedPath) {
      setInspectError("请先输入本地项目文件夹路径");
      return;
    }
    setInspecting(true);
    setInspectError(null);
    setInspection(null);
    setStructureAudit(null);
    try {
      const previewRes = await api.previewProjectStandardization({
        localPath: trimmedPath,
        projectName: name.trim() || undefined,
        mode: standardizationMode,
      });
      setInspection(previewRes.inspection);
      setStructureAudit(previewRes.audit);
      if (previewRes.inspection.exists && previewRes.inspection.isDirectory) {
        setRepoKind(previewRes.inspection.isGitRepo ? "git" : "folder");
        if (previewRes.inspection.detectedEngine !== "custom") {
          handleEnginePick(previewRes.inspection.detectedEngine);
        }
      } else if (runnerId) {
        // 若路径不在控制面本机而在远程 Runner，兜底走 Runner 探测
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
      setInspectError(err instanceof ApiError ? err.message : "路径探测与结构体检失败");
    } finally {
      setInspecting(false);
    }
  };

  const handleIdeaSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ideaText.trim()) {
      setErrorMsg("请描述一下你想做的游戏");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (!proMode) {
        const created = await api.createCraftProject({
          name: ideaName.trim() || undefined,
          idea: ideaText.trim(),
          engineType: "web",
          genre,
          artStyle,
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
        runnerId: runnerId && localPath.trim() ? runnerId : undefined,
        localPath: localPath.trim() || undefined,
        repoKind,
        projectLocks: locksRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        syncLocalSkills,
        standardizeOnImport,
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="新建游戏项目向导"
      data-testid="create-project-modal"
      data-motion-state={presence.phase}
      className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        data-motion-state={presence.phase}
        className="gs-surface-elevated gs-modal-panel w-full max-w-2xl max-h-[92vh] overflow-y-auto overscroll-contain gs-scroll-pane rounded-2xl border"
      >
        <div className="flex items-center justify-between border-b border-[var(--gs-border)] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)] text-[var(--gs-text-secondary)]">
              <StudioIcon name="folder-plus" size="lg" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold tracking-tight text-[var(--gs-text)]">
                开始新游戏或导入已有项目
              </h2>
              <p className="text-xs gs-text-muted mt-0.5">
                零基础可直接说出创意从零制作；开发者也可一键接入本机 Unity / Godot 文件夹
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
              <span>导入本地已有文件夹</span>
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
              <div className="font-semibold text-[var(--gs-text)]">视觉风格倾向</div>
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
                    : proMode
                      ? "开始调研并生成工作台"
                      : "创建游戏并进入总控对话"}
                </span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleImportSubmit} className="p-6 space-y-4 text-xs">
            <label className="block space-y-1.5">
              <span className="font-semibold text-[var(--gs-text)]">
                游戏项目名称 *
              </span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => {
                  const v = e.target.value;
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

            {/* 本机项目目录检测 */}
            <div className="gs-surface-subtle rounded-2xl border p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold inline-flex items-center gap-1.5 text-[var(--gs-text)]">
                  <StudioIcon name="folder-git" size="md" tone="secondary" />
                  <span>绑定本机游戏目录并自动扫描可用技能</span>
                </span>
                <label className="inline-flex items-center gap-1.5 text-[11px] gs-text-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncLocalSkills}
                    onChange={(e) => setSyncLocalSkills(e.target.checked)}
                    className="gs-checkbox"
                  />
                  <span>创建后自动导入本地技能</span>
                </label>
              </div>

              <div className="grid gap-2 sm:grid-cols-[150px_minmax(0,1fr)_auto]">
                <StudioSelect
                  ariaLabel="选择本机执行机"
                  value={runnerId}
                  onChange={(next) => setRunnerId(next)}
                  className="w-full"
                  options={[
                    { value: "", label: "不绑定 Runner" },
                    ...runners.map((r) => ({
                      value: r.id,
                      label: `${r.name}（${r.status === "online" ? "在线" : "离线"}）`,
                    })),
                  ]}
                />

                <input
                  type="text"
                  value={localPath}
                  onChange={(e) => setLocalPath(e.target.value)}
                  placeholder="例如：/Volumes/FData/MyUnityGame"
                  className="gs-input rounded-xl border px-3 py-2 font-mono"
                />

                <button
                  type="button"
                  data-testid="import-preview-structure-btn"
                  onClick={() => void handleInspectPath()}
                  disabled={inspecting || !localPath.trim()}
                  className="gs-btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] px-3.5 py-2 font-semibold text-[var(--gs-text)] disabled:opacity-50"
                >
                  {inspecting ? (
                    <StudioIcon name="loader" size="sm" spin />
                  ) : (
                    <StudioIcon name="search-check" size="sm" />
                  )}
                  <span>检测路径与能力包</span>
                </button>
              </div>

              {inspectError && (
                <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs">
                  {inspectError}
                </div>
              )}

              {inspection && (
                <div
                  data-testid="import-structure-preview"
                  className="gs-card rounded-xl border p-3 space-y-2.5"
                >
                  {!inspection.exists || !inspection.isDirectory ? (
                    <div className="gs-status-text-danger">
                      目录不存在或不是有效文件夹：{inspection.localPath}
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-2 gs-status-text-success">
                        <StudioIcon name="check-circle" size="md" />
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
                                <StudioIcon name="shield-check" size="xs" tone="accent" />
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
                          {inspection.discoveredSkills.slice(0, 8).map((sk) => (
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

              {/* 导入规范化策略 */}
              <div className="pt-2 border-t border-[var(--gs-border)] space-y-2">
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--gs-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="import-standardize-checkbox"
                    checked={standardizeOnImport}
                    onChange={(e) => setStandardizeOnImport(e.target.checked)}
                    className="gs-checkbox"
                  />
                  <span>导入时自动按 GameStudio 标准规范化结构（绝不动源码与资产）</span>
                </label>

                {standardizeOnImport && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      data-testid="import-mode-non_destructive"
                      onClick={() => setStandardizationMode("non_destructive")}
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
                        零移动原文件，补齐三账本/结构清单并用规则隔离过程文档出 Wiki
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
                        将散落文档归位至 docs/四域目录并补齐 Frontmatter，全程备份可撤销
                      </div>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* 高级工程设置默认折叠，不对零基础造成负担 */}
            <div className="gs-surface-subtle rounded-2xl border px-4 py-2.5">
              <button
                type="button"
                onClick={() => setShowAdvancedImport((v) => !v)}
                className="flex w-full items-center justify-between text-xs font-medium gs-text-muted hover:text-[var(--gs-text)]"
              >
                <span>高级工程参数（已按识别结果自动配置）</span>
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
                      <span className="text-[11px] gs-text-muted">短标识（slug）</span>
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
                      <span className="text-[11px] gs-text-muted">调度优先级</span>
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
                      <span className="text-[11px] gs-text-muted">工作区隔离</span>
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

                  <label className="block space-y-1">
                    <span className="text-[11px] gs-text-muted">
                      默认防冲突资源锁（逗号分隔）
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
  );
}
