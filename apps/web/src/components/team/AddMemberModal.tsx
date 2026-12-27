import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_V3_BOT_AVATAR_PRESET_ID,
  DEFAULT_V3_HUMAN_AVATAR_PRESET_ID,
  isBotMemberKind,
  type AvatarToneId,
  type MemberTemplate,
  type OrgTemplate,
  type ProjectOrgMember,
  type StudioDirectoryMember,
  type V3AvatarPresetId,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  V3_BOT_AVATAR_PRESETS,
  V3_HUMAN_AVATAR_PRESETS,
} from "../../lib/v3/avatar-presets";
import {
  formatBehaviorProfileLabel,
  formatTemplateCategoryLabel,
  formatTemplateSourceLabel,
  formatReadScopeLabel,
} from "../../lib/org-labels";
import { useOptionalStudio } from "../../lib/store";
import { MemberAvatar } from "../MemberAvatar";
import { StudioIcon } from "../icons";
import { Button, IconButton } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { FilterTrigger } from "../ui/FilterTrigger";
import { QuietTabs } from "../ui/QuietTabs";
import { StudioSelect } from "../ui/StudioSelect";
import { InlineMenu } from "../v3/pages/PageHeader";
const LazyAvatarPickerModal = lazy(() =>
  import("../v3/avatar/AvatarPickerModal").then((mod) => ({
    default: mod.AvatarPickerModal,
  })),
);
import { PresetAvatar } from "../v3/avatar/PresetAvatar";

export interface AddMemberModalProps {
  open: boolean;
  projectId: string;
  projectName?: string;
  existingMembers?: ProjectOrgMember[];
  initialTab?: "template" | "blank" | "reuse";
  onClose: () => void;
  onAdded?: (member?: ProjectOrgMember) => void;
}

const BEHAVIOR_OPTIONS = [
  { value: "specialist", label: "专业执行（擅长交付具体任务）" },
  { value: "coordinator", label: "总控协调（拆解任务与统筹成员）" },
  { value: "reviewer", label: "评审审查（检查质量与风险）" },
  { value: "contributor", label: "协同贡献（参与讨论与协助）" },
  { value: "observer", label: "观察记录（只读跟踪与总结）" },
];

const READ_SCOPE_OPTIONS = [
  { value: "R0", label: "仅公开任务与对话（R0）" },
  { value: "R1", label: "包含项目文档与规范（R1）" },
  { value: "R2", label: "全仓库代码只读（R2）" },
];

const CATEGORY_FILTERS = [
  { id: "all", label: "全部" },
  { id: "bot", label: "机器人" },
  { id: "human", label: "人类" },
  { id: "coordination", label: "总控" },
  { id: "design", label: "策划" },
  { id: "art", label: "美术" },
  { id: "engineering", label: "程序" },
  { id: "qa", label: "测试" },
];

export function AddMemberModal({
  open,
  projectId,
  projectName,
  existingMembers = [],
  initialTab = "template",
  onClose,
  onAdded,
}: AddMemberModalProps) {
  const studio = useOptionalStudio();
  const bumpOrgMembersVersion = studio?.bumpOrgMembersVersion;
  const orgFeatureFlags = studio?.orgFeatureFlags;
  const [activeTab, setActiveTab] = useState<"template" | "blank" | "reuse">(initialTab);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [templates, setTemplates] = useState<MemberTemplate[]>([]);
  const [orgTemplates, setOrgTemplates] = useState<OrgTemplate[]>([]);
  const [studioMembers, setStudioMembers] = useState<StudioDirectoryMember[]>([]);

  // Template picker state
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [selectedTpl, setSelectedTpl] = useState<MemberTemplate | null>(null);
  const [tplName, setTplName] = useState("");
  const [tplTitle, setTplTitle] = useState("");
  const [tplReportsTo, setTplReportsTo] = useState("");
  const [tplAvatarOverride, setTplAvatarOverride] = useState<{
    presetId: V3AvatarPresetId;
    tone: AvatarToneId;
  } | null>(null);
  const [tplAvatarModalOpen, setTplAvatarModalOpen] = useState(false);

  // Blank creation state
  const [blankKind, setBlankKind] = useState<"bot" | "human">("bot");
  const [blankName, setBlankName] = useState("");
  const [blankTitle, setBlankTitle] = useState("");
  const [blankAvatarId, setBlankAvatarId] = useState<V3AvatarPresetId>(DEFAULT_V3_BOT_AVATAR_PRESET_ID);
  const [blankAvatarTone, setBlankAvatarTone] = useState<AvatarToneId | null>(null);
  const [blankAvatarModalOpen, setBlankAvatarModalOpen] = useState(false);
  const [blankBehavior, setBlankBehavior] = useState("specialist");
  const [blankReportsTo, setBlankReportsTo] = useState("");
  const [blankCharter, setBlankCharter] = useState("");
  const [blankReadScope, setBlankReadScope] = useState<"R0" | "R1" | "R2">("R1");
  const [blankSaveAsTemplate, setBlankSaveAsTemplate] = useState(false);

  // Reuse existing studio member / org preset state
  const [attachMemberId, setAttachMemberId] = useState("");
  const [attachTitle, setAttachTitle] = useState("");
  const [selectedOrgTplSlug, setSelectedOrgTplSlug] = useState("");

  const loadData = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const [tplRes, orgTplRes, studioRes] = await Promise.all([
        api.listMemberTemplates({ projectId }).catch(() => ({ templates: [] as MemberTemplate[] })),
        api.listOrgTemplates({ projectId }).catch(() => ({ templates: [] as OrgTemplate[] })),
        orgFeatureFlags?.org_cross_project_v1 !== false
          ? api
              .listStudioMembers({ sharedOnly: true })
              .catch(() => ({ members: [] as StudioDirectoryMember[] }))
          : Promise.resolve({ members: [] as StudioDirectoryMember[] }),
      ]);
      setTemplates((tplRes.templates ?? []).filter((t) => !t.isArchived));
      setOrgTemplates((orgTplRes.templates ?? []).filter((t) => !t.isArchived));
      setStudioMembers(studioRes.members ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载模板失败");
    } finally {
      setLoading(false);
    }
  }, [projectId, orgFeatureFlags?.org_cross_project_v1]);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setSelectedTpl(null);
    setTplAvatarOverride(null);
    setError(null);
    setSearch("");
    setFilter("all");
    void loadData();
  }, [open, initialTab, loadData]);

  const existingMemberIds = useMemo(
    () => new Set(existingMembers.map((m) => m.memberId)),
    [existingMembers],
  );

  const reusableMembers = useMemo(
    () =>
      studioMembers.filter(
        (m) => m.isActive && m.studioShared && !existingMemberIds.has(m.memberId),
      ),
    [studioMembers, existingMemberIds],
  );

  useEffect(() => {
    if (!attachMemberId && reusableMembers[0]?.memberId) {
      setAttachMemberId(reusableMembers[0].memberId);
    }
  }, [attachMemberId, reusableMembers]);

  const defaultReportsToOptions = useMemo(() => {
    const opts = [{ value: "", label: "不指定（顶层汇报）" }];
    for (const m of existingMembers) {
      if (!m.enabled) continue;
      opts.push({
        value: m.memberId,
        label: `${m.displayName}${m.orgRole === "owner" ? "（拥有者）" : m.orgRole === "director" ? "（总控）" : ""}`,
      });
    }
    return opts;
  }, [existingMembers]);

  const defaultDirectorId = useMemo(
    () =>
      existingMembers.find((m) => m.enabled && m.orgRole === "director")?.memberId ??
      existingMembers.find((m) => m.enabled && m.orgRole === "owner")?.memberId ??
      "",
    [existingMembers],
  );

  useEffect(() => {
    if (!open) return;
    setTplReportsTo(defaultDirectorId);
    setBlankReportsTo(defaultDirectorId);
  }, [open, defaultDirectorId]);

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates.filter((tpl) => {
      if (filter === "bot" && tpl.kind !== "bot") return false;
      if (filter === "human" && tpl.kind !== "human") return false;
      if (
        filter !== "all" &&
        filter !== "bot" &&
        filter !== "human" &&
        tpl.category.toLowerCase() !== filter &&
        !(filter === "coordination" && tpl.behaviorProfile === "coordinator") &&
        !(filter === "qa" && tpl.behaviorProfile === "reviewer")
      ) {
        return false;
      }
      if (!q) return true;
      return (
        tpl.name.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        tpl.defaultTitle.toLowerCase().includes(q) ||
        formatTemplateCategoryLabel(tpl.category).toLowerCase().includes(q)
      );
    });
  }, [templates, filter, search]);

  const notifyAndClose = (member?: ProjectOrgMember) => {
    bumpOrgMembersVersion?.(projectId);
    onAdded?.(member);
    onClose();
  };

  const handleConfirmTemplate = async () => {
    if (!selectedTpl) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.instantiateProjectMember(projectId, {
        templateIdOrSlug: selectedTpl.id,
        displayName: tplName.trim() || selectedTpl.name,
        title: tplTitle.trim() || selectedTpl.defaultTitle || undefined,
        reportsToMemberId: tplReportsTo || null,
        ...(tplAvatarOverride
          ? {
              avatar: {
                ...(selectedTpl.avatar ?? {}),
                presetId: tplAvatarOverride.presetId,
                avatarId: tplAvatarOverride.presetId,
                tone: tplAvatarOverride.tone,
                icon: isBotMemberKind(selectedTpl.kind) ? "bot" : "user",
              },
            }
          : {}),
      });
      notifyAndClose(res.member);
    } catch (e) {
      setError(e instanceof Error ? e.message : "添加成员失败");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBlank = async () => {
    if (!blankName.trim()) {
      setError("请填写成员名称");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.createBlankProjectMember(projectId, {
        kind: blankKind,
        displayName: blankName.trim(),
        title: blankTitle.trim() || (blankKind === "bot" ? "机器人助手" : "协作者"),
        orgRole: blankKind === "bot" && blankBehavior === "coordinator" ? "director" : "member",
        reportsToMemberId: blankReportsTo || null,
        avatar: {
          presetId: blankAvatarId,
          avatarId: blankAvatarId,
          ...(blankAvatarTone ? { tone: blankAvatarTone } : {}),
          icon: blankKind === "bot" ? "bot" : "user",
        },
        ...(blankKind === "bot"
          ? {
              behaviorProfile: blankBehavior,
              charterMd: blankCharter.trim() || undefined,
              readScope: { tier: blankReadScope, allowedDocGlobs: [] },
            }
          : {}),
        saveAsTemplate: blankSaveAsTemplate,
      });
      setBlankName("");
      setBlankTitle("");
      setBlankCharter("");
      setBlankSaveAsTemplate(false);
      notifyAndClose(res.member);
    } catch (e) {
      setError(e instanceof Error ? e.message : "创建成员失败");
    } finally {
      setBusy(false);
    }
  };

  const handleAttachStudioMember = async () => {
    if (!attachMemberId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.attachStudioMemberToProject(projectId, {
        memberId: attachMemberId,
        orgRole: "member",
        title: attachTitle.trim(),
      });
      setAttachTitle("");
      notifyAndClose(res.member);
    } catch (e) {
      setError(e instanceof Error ? e.message : "复用成员失败");
    } finally {
      setBusy(false);
    }
  };

  const handleApplyOrgPreset = async () => {
    if (!selectedOrgTplSlug) return;
    setBusy(true);
    setError(null);
    try {
      await api.applyOrgTemplateToProject(projectId, selectedOrgTplSlug);
      notifyAndClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "应用团队预设失败");
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <>
      <Dialog
        open={open}
        onClose={() => {
          if (!busy) onClose();
        }}
        ariaLabel="添加机器人或成员"
        size="lg"
        testId="add-member-modal"
        hideCloseButton
        dismissOnScrim={!busy}
        dismissOnEscape={!busy && !blankAvatarModalOpen && !tplAvatarModalOpen}
        className="gs-modal-fixed-height"
        bodyClassName="flex min-h-0 flex-1 flex-col !overflow-hidden !p-0"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 gs-hairline-b px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              添加机器人 / 成员
            </h2>
            <p className="truncate text-xs text-[var(--muted-foreground,var(--gs-text-muted))]">
              {projectName ? `加入「${projectName}」` : "选择模板或从空白创建一个有名字与头像的新伙伴"}
              {existingMembers.length > 0 ? ` · 当前 ${existingMembers.length} 位成员` : ""}
            </p>
          </div>
          <IconButton
            icon="close"
            label="关闭"
            testId="add-member-modal-close"
            data-overlay-close="true"
            onClick={onClose}
          />
        </div>

        {/* Tabs */}
        <div className="shrink-0 overflow-x-auto gs-hairline-b px-4 sm:px-5">
          <QuietTabs<"template" | "blank" | "reuse">
            variant="underline"
            height="subbar"
            ariaLabel="添加成员方式"
            value={activeTab}
            onChange={(id) => {
              setActiveTab(id);
              setError(null);
            }}
            items={[
              { value: "template", label: "从模板选择", icon: "sparkles", testId: "add-member-tab-template" },
              { value: "blank", label: "从空白创建", icon: "plus", testId: "add-member-tab-blank" },
              { value: "reuse", label: "工作室已有 / 团队预设", icon: "users", testId: "add-member-tab-reuse" },
            ]}
          />
        </div>

        {error && (
          <div
            data-testid="add-member-error"
            className="mx-4 mt-3 shrink-0 rounded-[8px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-xs text-[var(--destructive,var(--gs-status-danger))] sm:mx-5"
          >
            {error}
          </div>
        )}

        {/* Body */}
        <div
          data-testid="add-member-modal-body"
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5 sm:py-4"
        >
          {activeTab === "template" && (
            <div className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  data-testid="add-member-template-search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索机器人角色或职能（如 策划 / 美术 / 测试）"
                  className="gs-input w-full rounded-[7px] px-3 py-2 text-base sm:flex-1 sm:py-1.5 sm:text-xs"
                />
                <div className="shrink-0">
                  <InlineMenu
                    align="end"
                    ariaLabel="按角色与职能筛选模板"
                    testId="add-member-category-filter-menu"
                    trigger={(tp) => (
                      <FilterTrigger
                        {...tp}
                        label={
                          filter === "all"
                            ? "全部分类"
                            : (CATEGORY_FILTERS.find((f) => f.id === filter)?.label ?? "全部分类")
                        }
                        active={filter !== "all"}
                        testId="add-member-category-filter"
                        onClear={filter !== "all" ? () => setFilter("all") : undefined}
                        clearAriaLabel="清空分类筛选"
                      />
                    )}
                    items={CATEGORY_FILTERS.map((f) => ({
                      id: f.id,
                      label: f.label,
                      checked: filter === f.id,
                      dividerBefore: f.id === "coordination",
                      testId: `add-member-category-option-${f.id}`,
                      onSelect: () => setFilter(f.id),
                    }))}
                  />
                </div>
              </div>

              {loading ? (
                <div className="py-10 text-center text-xs text-[var(--muted-foreground,var(--gs-text-muted))]">
                  正在加载模板库…
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {/* Blank shortcut card */}
                  <button
                    type="button"
                    data-testid="add-member-card-blank"
                    onClick={() => setActiveTab("blank")}
                    className="flex min-h-[84px] items-center gap-3 rounded-[8px] border border-dashed border-[var(--border,var(--gs-border-strong))] bg-transparent p-3 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  >
                    <span
                      data-avatar-shape="circle"
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface))] text-[var(--muted-foreground,var(--gs-text-secondary))]"
                    >
                      <StudioIcon name="plus" size="lg" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                        从空白创建
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        自由定制头像、名字、职责人设与权限
                      </div>
                    </div>
                  </button>

                  {filteredTemplates.map((tpl) => {
                    const isSelected = selectedTpl?.id === tpl.id;
                    const isBot = isBotMemberKind(tpl.kind);
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        data-testid={`add-member-template-card-${tpl.slug}`}
                        onClick={() => {
                          setSelectedTpl(tpl);
                          setTplName(tpl.name);
                          setTplTitle(tpl.defaultTitle || "");
                          setTplAvatarOverride(null);
                        }}
                        className={`flex min-h-[84px] items-start gap-3 rounded-[8px] border-0 p-3 text-left transition-colors ${
                          isSelected
                            ? "bg-[var(--surface-selected,var(--gs-accent-soft))] gs-ring-hairline"
                            : "bg-[var(--muted-fill,var(--gs-surface))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                        }`}
                      >
                        <MemberAvatar
                          kind={tpl.kind}
                          avatar={tpl.avatar}
                          displayName={tpl.name}
                          size="lg"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                              {tpl.name}
                            </span>
                            <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              {isBot ? "机器人" : "人类"} · {formatTemplateSourceLabel(tpl.source)}
                            </span>
                          </div>
                          <div className="line-clamp-2 text-[11px] leading-relaxed text-[var(--muted-foreground,var(--gs-text-secondary))]">
                            {tpl.description || tpl.defaultTitle || formatBehaviorProfileLabel(tpl.behaviorProfile)}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                            <span>{formatTemplateCategoryLabel(tpl.category)}</span>
                            <span>·</span>
                            <span>{formatReadScopeLabel(tpl.readScope?.tier, true)}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })}

                  {filteredTemplates.length === 0 && (
                    <div className="sm:col-span-2 py-6 text-center text-xs text-[var(--muted-foreground,var(--gs-text-muted))]">
                      没有匹配的模板，可以直接「从空白创建」。
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === "blank" && (
            <div className="space-y-4">
              {/* Type toggle */}
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: "bot", label: "机器人伙伴" },
                    { id: "human", label: "人类协作者" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`add-member-blank-kind-${item.id}`}
                    onClick={() => {
                      setBlankKind(item.id);
                      setBlankAvatarId(
                        item.id === "bot"
                          ? DEFAULT_V3_BOT_AVATAR_PRESET_ID
                          : DEFAULT_V3_HUMAN_AVATAR_PRESET_ID,
                      );
                      setBlankAvatarTone(null);
                    }}
                    className={`h-[32px] rounded-[7px] border-0 px-3.5 text-xs font-medium transition-colors ${
                      blankKind === item.id
                        ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                        : "bg-transparent text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* V3 24-preset avatar picker */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                    选择头像预设（12 款正圆形）
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    testId="add-member-open-avatar-modal"
                    onClick={() => setBlankAvatarModalOpen(true)}
                  >
                    底色与全部 24 款…
                  </Button>
                </div>
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                  {(blankKind === "bot" ? V3_BOT_AVATAR_PRESETS : V3_HUMAN_AVATAR_PRESETS).map((preset) => {
                    const active = blankAvatarId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`add-member-avatar-${preset.id}`}
                        onClick={() => {
                          setBlankAvatarId(preset.id);
                          setBlankAvatarTone(null);
                        }}
                        className={`flex flex-col items-center gap-1 rounded-[8px] border-0 p-2 transition-colors ${
                          active
                            ? "bg-[var(--surface-selected,var(--gs-surface-active))]"
                            : "bg-[var(--muted-fill,var(--gs-surface-elevated))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                        }`}
                      >
                        <PresetAvatar
                          presetId={preset.id}
                          tone={active ? (blankAvatarTone ?? preset.defaultTone) : preset.defaultTone}
                          kind={blankKind}
                          size={40}
                          active={active}
                          alt={preset.name}
                        />
                        <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                          {preset.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-xs font-medium text-[var(--gs-text-secondary)]">
                    显示名称 <span className="text-[var(--gs-status-danger)]">*</span>
                  </span>
                  <input
                    type="text"
                    data-testid="add-member-blank-name"
                    value={blankName}
                    onChange={(e) => setBlankName(e.target.value)}
                    placeholder={blankKind === "bot" ? "例如：数值策划小满" : "例如：小林"}
                    className="gs-input w-full rounded-lg px-3 py-2 text-base sm:py-1.5 sm:text-xs"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-medium text-[var(--gs-text-secondary)]">
                    岗位头衔
                  </span>
                  <input
                    type="text"
                    data-testid="add-member-blank-title"
                    value={blankTitle}
                    onChange={(e) => setBlankTitle(e.target.value)}
                    placeholder={blankKind === "bot" ? "例如：战斗与经济数值策划" : "例如：主美"}
                    className="gs-input w-full rounded-lg px-3 py-2 text-base sm:py-1.5 sm:text-xs"
                  />
                </label>

                {blankKind === "bot" && (
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-[var(--gs-text-secondary)]">
                      协作风格
                    </span>
                    <StudioSelect
                      value={blankBehavior}
                      onChange={setBlankBehavior}
                      options={BEHAVIOR_OPTIONS}
                      testId="add-member-blank-behavior"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <span className="text-xs font-medium text-[var(--gs-text-secondary)]">
                    汇报给
                  </span>
                  <StudioSelect
                    value={blankReportsTo}
                    onChange={setBlankReportsTo}
                    options={defaultReportsToOptions}
                    testId="add-member-blank-reports-to"
                  />
                </div>

                {blankKind === "bot" && (
                  <div className="space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-[var(--gs-text-secondary)]">
                      默认资料阅读范围
                    </span>
                    <StudioSelect
                      value={blankReadScope}
                      onChange={(v) => setBlankReadScope(v as "R0" | "R1" | "R2")}
                      options={READ_SCOPE_OPTIONS}
                      testId="add-member-blank-read-scope"
                    />
                  </div>
                )}
              </div>

              {blankKind === "bot" && (
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[var(--gs-text-secondary)]">
                    人设与职责简介（SOUL）
                  </span>
                  <textarea
                    rows={3}
                    data-testid="add-member-blank-charter"
                    value={blankCharter}
                    onChange={(e) => setBlankCharter(e.target.value)}
                    placeholder="用一两句话描述它负责什么、沟通风格、以及需要注意的边界…"
                    className="gs-input w-full rounded-lg px-3 py-2 text-base leading-relaxed sm:text-xs"
                  />
                </label>
              )}

              <label className="flex min-h-[36px] items-center gap-2 text-xs text-[var(--gs-text-secondary)]">
                <input
                  type="checkbox"
                  checked={blankSaveAsTemplate}
                  onChange={(e) => setBlankSaveAsTemplate(e.target.checked)}
                  className="h-4 w-4 rounded border-[var(--gs-border)]"
                />
                <span>同时保存到「机器人模板库」，方便其他项目复用</span>
              </label>
            </div>
          )}

          {activeTab === "reuse" && (
            <div className="space-y-4">
              <section className="space-y-2.5">
                <div>
                  <h3 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    复用工作室已有成员
                  </h3>
                  <p className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    将跨项目共享的机器人或人类成员直接拉入当前项目，保留其原有头像与人设。
                  </p>
                </div>
                {reusableMembers.length === 0 ? (
                  <div className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-3 text-xs text-[var(--muted-foreground,var(--gs-text-muted))]">
                    暂无其他可复用的共享成员。你可以在「工作室模板」中开启成员的跨项目共享，或直接从模板添加。
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_160px_auto] sm:items-end">
                    <div className="space-y-1">
                      <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">选择成员</span>
                      <StudioSelect
                        value={attachMemberId}
                        onChange={setAttachMemberId}
                        options={reusableMembers.map((m) => ({
                          value: m.memberId,
                          label: `${m.displayName}（${isBotMemberKind(m.kind) ? "机器人" : "人类"}）`,
                          avatar: {
                            isBot: isBotMemberKind(m.kind),
                            avatarId: typeof m.avatar?.avatarId === "string" ? m.avatar.avatarId : null,
                            avatarUrl: typeof m.avatar?.customUrl === "string" ? m.avatar.customUrl : null,
                          },
                        }))}
                        testId="team-attach-studio-member-select"
                      />
                    </div>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">本项目头衔</span>
                      <input
                        type="text"
                        value={attachTitle}
                        onChange={(e) => setAttachTitle(e.target.value)}
                        placeholder="可选"
                        className="gs-input w-full rounded-[7px] px-2.5 py-2 text-base sm:py-1.5 sm:text-xs"
                      />
                    </label>
                    <Button
                      variant="primary"
                      size="lg"
                      loading={busy}
                      disabled={!attachMemberId}
                      testId="team-attach-studio-member-btn"
                      onClick={() => void handleAttachStudioMember()}
                    >
                      加入项目
                    </Button>
                  </div>
                )}
              </section>

              <section className="space-y-2.5 gs-hairline-t pt-4">
                <div>
                  <h3 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    一键应用团队预设编制
                  </h3>
                  <p className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    按预设同时添加多个角色机器人并自动连好汇报关系。
                  </p>
                </div>
                {orgTemplates.length === 0 ? (
                  <div className="text-xs text-[var(--muted-foreground,var(--gs-text-muted))]">暂无团队预设模板。</div>
                ) : (
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <div className="flex-1 min-w-0">
                      <StudioSelect
                        value={selectedOrgTplSlug}
                        onChange={setSelectedOrgTplSlug}
                        placeholder="选择团队预设…"
                        options={orgTemplates.map((ot) => ({
                          value: ot.slug,
                          label: `${ot.name}（${ot.slots.length} 个席位）`,
                        }))}
                        testId="add-member-org-template-select"
                      />
                    </div>
                    <Button
                      variant="secondary"
                      size="lg"
                      loading={busy}
                      disabled={!selectedOrgTplSlug}
                      testId="add-member-apply-org-template-btn"
                      onClick={() => void handleApplyOrgPreset()}
                    >
                      应用预设
                    </Button>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        {/* Sticky footer pinned across all tabs */}
        <div
          data-testid="add-member-modal-footer"
          className="shrink-0 gs-hairline-t bg-[var(--surface,var(--gs-surface-subtle))] px-4 py-3 sm:px-5"
        >
          {activeTab === "template" && selectedTpl ? (
            <>
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
                <div className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-4">
                  <label className="space-y-0.5">
                    <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">昵称</span>
                    <input
                      type="text"
                      data-testid="add-member-tpl-name-input"
                      value={tplName}
                      onChange={(e) => setTplName(e.target.value)}
                      className="gs-input h-[32px] w-full rounded-[7px] !border-[var(--border,var(--gs-border))] !bg-[var(--muted-fill,var(--gs-composer))] px-2.5 text-base sm:text-xs"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">项目头衔</span>
                    <input
                      type="text"
                      data-testid="add-member-tpl-title-input"
                      value={tplTitle}
                      onChange={(e) => setTplTitle(e.target.value)}
                      placeholder="可选"
                      className="gs-input h-[32px] w-full rounded-[7px] !border-[var(--border,var(--gs-border))] !bg-[var(--muted-fill,var(--gs-composer))] px-2.5 text-base sm:text-xs"
                    />
                  </label>
                  <div className="space-y-0.5">
                    <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">初始头像</span>
                    <button
                      type="button"
                      data-testid="add-member-tpl-avatar-btn"
                      onClick={() => setTplAvatarModalOpen(true)}
                      className="flex h-[32px] w-full items-center gap-2 rounded-[7px] border border-[var(--border,var(--gs-border))] bg-[var(--muted-fill,var(--gs-composer))] px-2 text-left text-[11px] text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <MemberAvatar
                        kind={selectedTpl.kind}
                        avatar={tplAvatarOverride ? { presetId: tplAvatarOverride.presetId, tone: tplAvatarOverride.tone } : selectedTpl.avatar}
                        displayName={tplName || selectedTpl.name}
                        size="xs"
                      />
                      <span className="truncate">更换…</span>
                    </button>
                  </div>
                  <div className="space-y-0.5">
                    <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">汇报给</span>
                    <StudioSelect
                      value={tplReportsTo}
                      onChange={setTplReportsTo}
                      options={defaultReportsToOptions}
                      size="sm"
                      className="!h-[32px]"
                      testId="add-member-tpl-reports-to"
                    />
                  </div>
                </div>
                <Button
                  variant="primary"
                  size="lg"
                  loading={busy}
                  testId="add-member-confirm-template-btn"
                  className="!h-[32px]"
                  onClick={() => void handleConfirmTemplate()}
                >
                  {busy ? "添加中…" : "添加到项目"}
                </Button>
              </div>
              <div className="mt-2 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                提示：添加后将出现在左侧「成员」列表中，不自动加入任何群聊
              </div>
            </>
          ) : activeTab === "blank" ? (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
              <Button variant="ghost" size="lg" onClick={onClose}>
                取消
              </Button>
              <Button
                variant="primary"
                size="lg"
                loading={busy}
                disabled={!blankName.trim()}
                testId="add-member-blank-submit"
                onClick={() => void handleCreateBlank()}
              >
                {busy ? "创建中…" : "创建并加入项目"}
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <span className="truncate text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                {activeTab === "template"
                  ? "请选择上方模板卡片，或切换到「从空白创建」"
                  : "可直接在上方复用共享成员或一键应用团队预设"}
              </span>
              <Button variant="ghost" size="lg" onClick={onClose}>
                {activeTab === "template" ? "取消" : "关闭"}
              </Button>
            </div>
          )}
        </div>
      </Dialog>

      {blankAvatarModalOpen && (
        <Suspense fallback={null}>
          <LazyAvatarPickerModal
            open={blankAvatarModalOpen}
            subjectKind={blankKind}
            subjectName={blankName || (blankKind === "bot" ? "新机器人" : "新成员")}
            value={{ presetId: blankAvatarId, tone: blankAvatarTone }}
            onChange={(next) => {
              setBlankAvatarId(next.presetId);
              setBlankAvatarTone(next.tone);
              setBlankAvatarModalOpen(false);
            }}
            onClose={() => setBlankAvatarModalOpen(false)}
          />
        </Suspense>
      )}

      {tplAvatarModalOpen && selectedTpl && (
        <Suspense fallback={null}>
          <LazyAvatarPickerModal
            open={tplAvatarModalOpen}
            subjectKind={isBotMemberKind(selectedTpl.kind) ? "bot" : "human"}
            subjectName={tplName || selectedTpl.name}
            value={{
              presetId:
                tplAvatarOverride?.presetId ??
                (typeof selectedTpl.avatar?.presetId === "string"
                  ? selectedTpl.avatar.presetId
                  : typeof selectedTpl.avatar?.avatarId === "string"
                    ? selectedTpl.avatar.avatarId
                    : null),
              tone: tplAvatarOverride?.tone ?? null,
            }}
            onChange={(next) => {
              setTplAvatarOverride(next);
              setTplAvatarModalOpen(false);
            }}
            onClose={() => setTplAvatarModalOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
