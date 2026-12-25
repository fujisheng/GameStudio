import { Suspense, lazy, useMemo, useState } from "react";
import {
  isBotMemberKind,
  type Archetype,
  type AvatarToneId,
  type MemberTemplate,
  type V3AvatarPresetId,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  AVATAR_TONE_META,
  V3_BOT_AVATAR_PRESETS,
  getV3AvatarPreset,
  resolveAvatarTone,
} from "../../lib/v3/avatar-presets";
import {
  formatBehaviorProfileLabel,
  formatReadScopeLabel,
  formatTemplateCategoryLabel,
  TASK_TYPE_OPTIONS,
} from "../../lib/org-labels";
import {
  buildSelectedModelSelectOptions,
  isBindingStaleInPool,
} from "../../lib/model-pool-ui";
import { useOptionalStudio } from "../../lib/store";
import { MemberAvatar } from "../MemberAvatar";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";

const AvatarPickerModal = lazy(() =>
  import("../v3/avatar/AvatarPickerModal").then((m) => ({
    default: m.AvatarPickerModal,
  })),
);

interface MemberTemplateEditorModalProps {
  template: MemberTemplate | null;
  archetypes: Archetype[];
  onClose: () => void;
  onSaved: () => void;
}

function autoSlugFromName(name: string): string {
  const ascii = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  if (ascii.length >= 2) return ascii;
  const hash = Math.abs(
    Array.from(name.trim()).reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7),
  )
    .toString(36)
    .slice(0, 6);
  return `tpl-${hash || "bot"}`;
}

const CATEGORY_OPTIONS = [
  { value: "coordination", label: "总控协调" },
  { value: "design", label: "游戏策划" },
  { value: "narrative", label: "叙事文案" },
  { value: "art", label: "美术视觉" },
  { value: "ui", label: "界面交互" },
  { value: "audio", label: "音频音效" },
  { value: "engineering", label: "程序开发" },
  { value: "qa", label: "测试品控" },
  { value: "ops", label: "运维发布" },
  { value: "research", label: "市场调研" },
  { value: "general", label: "通用" },
];

const BEHAVIOR_OPTIONS = [
  { value: "specialist", label: "专业执行" },
  { value: "coordinator", label: "总控协调" },
  { value: "reviewer", label: "评审审查" },
  { value: "contributor", label: "协同贡献" },
  { value: "observer", label: "观察记录" },
];

const AUTONOMY_OPTIONS = [
  { value: "read_only", label: "只读观察" },
  { value: "confirm_every_step", label: "每步均确认" },
  { value: "key_decisions", label: "关键决策确认" },
  { value: "full_auto", label: "全自动执行" },
];

const READ_SCOPE_OPTIONS = [
  { value: "R0", label: "仅公开任务与对话（R0）" },
  { value: "R1", label: "包含项目文档与规范（R1）" },
  { value: "R2", label: "全仓库代码只读（R2）" },
];

const EFFORT_OPTIONS = [
  { value: "", label: "默认" },
  { value: "low", label: "轻量（low）" },
  { value: "medium", label: "均衡（medium）" },
  { value: "high", label: "深度（high）" },
];

export function MemberTemplateEditorModal({
  template,
  archetypes,
  onClose,
  onSaved,
}: MemberTemplateEditorModalProps) {
  const isEdit = Boolean(template);
  const initialPresetRaw =
    typeof template?.avatar?.presetId === "string"
      ? template.avatar.presetId
      : typeof template?.avatar?.avatarId === "string"
        ? template.avatar.avatarId
        : undefined;
  const initialPreset = getV3AvatarPreset(initialPresetRaw, "bot");
  const initialTone = resolveAvatarTone(
    initialPreset,
    typeof template?.avatar?.tone === "string" ? template.avatar.tone : undefined,
  );
  const initialTurnModelPrefs = (template?.turnModelPrefs ?? {}) as Record<string, unknown>;
  const initialDispatchPrefs = (template?.dispatchPrefs ?? {}) as Record<string, unknown>;
  const initialBudget = (template?.budget ?? {}) as Record<string, unknown>;

  // Section 1: Identity
  const [name, setName] = useState(template?.name ?? "");
  const [kind, setKind] = useState<"human" | "bot" | "any">(template?.kind ?? "bot");
  const [avatarId, setAvatarId] = useState<V3AvatarPresetId>(initialPreset.id);
  const [avatarTone, setAvatarTone] = useState<AvatarToneId>(initialTone);
  const [avatarModalOpen, setAvatarModalOpen] = useState(false);
  const [category, setCategory] = useState(template?.category ?? "general");
  const [defaultTitle, setDefaultTitle] = useState(template?.defaultTitle ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const [archetypeId, setArchetypeId] = useState(
    template?.archetypeId ?? archetypes[0]?.id ?? "specialist",
  );
  const [customSlug, setCustomSlug] = useState(template?.slug ?? "");
  const [showAdvancedSlug, setShowAdvancedSlug] = useState(false);

  // Section 2: Persona / SOUL
  const [behaviorProfile, setBehaviorProfile] = useState(template?.behaviorProfile ?? "specialist");
  const [charterMd, setCharterMd] = useState(template?.charterMd ?? "");
  const [neverRulesText, setNeverRulesText] = useState((template?.neverRules ?? []).join("\n"));

  // Section 3: Scheduling & Model Prefs
  const studioCtx = useOptionalStudio();
  const [providerId, setProviderId] = useState(
    typeof initialTurnModelPrefs.providerId === "string" ? initialTurnModelPrefs.providerId : "",
  );
  const [modelId, setModelId] = useState(
    typeof initialTurnModelPrefs.modelId === "string" ? initialTurnModelPrefs.modelId : "",
  );
  const [modelEffort, setModelEffort] = useState(
    typeof initialTurnModelPrefs.modelEffort === "string" ? initialTurnModelPrefs.modelEffort : "",
  );
  const [taskType, setTaskType] = useState(
    typeof initialDispatchPrefs.taskType === "string" ? initialDispatchPrefs.taskType : "",
  );
  const [readScopeTier, setReadScopeTier] = useState<"R0" | "R1" | "R2">(
    template?.readScope?.tier ?? "R1",
  );
  const [dailyTurnsLimit, setDailyTurnsLimit] = useState(
    typeof initialBudget.dailyTurnsLimit === "number" ? String(initialBudget.dailyTurnsLimit) : "",
  );
  const [dailyUsdLimit, setDailyUsdLimit] = useState(
    typeof initialBudget.dailyUsdLimit === "number" ? String(initialBudget.dailyUsdLimit) : "",
  );

  // Section 4: Autonomy & Collaboration
  const [autonomy, setAutonomy] = useState(template?.autonomy ?? "key_decisions");
  const [reportingHint, setReportingHint] = useState(template?.defaultReportingHint ?? "");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isBot = isBotMemberKind(kind === "any" ? "bot" : kind);
  const effectiveSlug = useMemo(
    () => (customSlug.trim() ? customSlug.trim() : autoSlugFromName(name)),
    [customSlug, name],
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("请填写角色模板名称");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const neverRules = neverRulesText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const turnModelPrefs: Record<string, unknown> = {};
      if (providerId.trim()) turnModelPrefs.providerId = providerId.trim();
      if (modelId.trim()) turnModelPrefs.modelId = modelId.trim();
      if (modelEffort.trim()) turnModelPrefs.modelEffort = modelEffort.trim();

      const dispatchPrefs: Record<string, unknown> = {};
      if (taskType.trim()) dispatchPrefs.taskType = taskType.trim();

      const budget: Record<string, unknown> = {};
      if (dailyTurnsLimit.trim()) budget.dailyTurnsLimit = Math.max(1, Number(dailyTurnsLimit));
      if (dailyUsdLimit.trim()) budget.dailyUsdLimit = Math.max(0.01, Number(dailyUsdLimit));

      const payload = {
        slug: effectiveSlug,
        name: name.trim(),
        description: description.trim(),
        category: category.trim() || "general",
        kind,
        archetypeId,
        defaultTitle: defaultTitle.trim(),
        avatar: isBot
          ? { presetId: avatarId, avatarId, tone: avatarTone, icon: "bot" }
          : { icon: "user" },
        behaviorProfile: behaviorProfile as MemberTemplate["behaviorProfile"],
        charterMd,
        neverRules,
        readScope: { tier: readScopeTier, allowedDocGlobs: template?.readScope?.allowedDocGlobs ?? [] },
        turnModelPrefs,
        dispatchPrefs,
        budget,
        autonomy: autonomy as MemberTemplate["autonomy"],
        defaultReportingHint: reportingHint.trim(),
      };
      if (template) {
        await api.updateMemberTemplate(template.id, payload);
      } else {
        await api.createMemberTemplate({ ...payload, scope: "studio" });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存模板失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      data-testid="member-template-editor-modal"
    >
      <div
        className="gs-sheet-backdrop gs-modal-scrim fixed inset-0"
        onClick={() => {
          if (!saving) onClose();
        }}
      />
      <div className="gs-surface-elevated relative z-10 flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--gs-border-strong)] sm:max-h-[88vh] sm:max-w-2xl sm:rounded-2xl">
        {/* Live Persona Preview Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--gs-hairline)] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <MemberAvatar
              kind={isBot ? "bot" : "human"}
              avatarId={isBot ? avatarId : undefined}
              avatarTone={isBot ? avatarTone : undefined}
              displayName={name || "新模板"}
              size="lg"
            />
            <div className="min-w-0">
              <h3 className="truncate text-[15px] font-semibold text-[var(--gs-text-strong)]">
                {name.trim() || (isEdit ? "编辑角色模板" : "新建角色模板")}
              </h3>
              <p className="truncate text-[11px] text-[var(--gs-text-muted)]">
                {defaultTitle.trim() || formatTemplateCategoryLabel(category)} ·{" "}
                {formatBehaviorProfileLabel(behaviorProfile)} ·{" "}
                {formatReadScopeLabel(readScopeTier, true)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="gs-icon-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)]"
          >
            <StudioIcon name="close" size="md" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 px-4 py-3.5 text-xs sm:px-5 sm:py-4">
            {/* 1. 基本资料 */}
            <section className="space-y-3 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3.5">
              <div className="text-[12.5px] font-semibold text-[var(--gs-text-strong)]">
                1. 基本资料
              </div>
              {isBot && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                      几何头像（12 款 Bot 预设）
                    </span>
                    <button
                      type="button"
                      data-testid="tpl-editor-open-avatar-modal"
                      onClick={() => setAvatarModalOpen(true)}
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border border-[var(--gs-border)] px-2 py-1 text-[10.5px] font-medium"
                    >
                      <StudioIcon name="sparkles" size="xs" />
                      <span>更多头像</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                    {V3_BOT_AVATAR_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`tpl-editor-avatar-${preset.id}`}
                        onClick={() => setAvatarId(preset.id)}
                        className={`flex flex-col items-center gap-1 rounded-lg border p-1.5 transition ${
                          avatarId === preset.id
                            ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)]"
                            : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] hover:bg-[var(--gs-surface-hover)]"
                        }`}
                      >
                        <MemberAvatar
                          kind="bot"
                          avatarId={preset.id}
                          avatarTone={avatarId === preset.id ? avatarTone : preset.defaultTone}
                          displayName={preset.name}
                          size="md"
                        />
                        <span className="text-[9.5px] text-[var(--gs-text-secondary)] truncate max-w-full">
                          {preset.name}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10.5px] text-[var(--gs-text-muted)] mr-1">色调</span>
                    {AVATAR_TONE_META.map((tone) => {
                      const selected = avatarTone === tone.id;
                      return (
                        <button
                          key={tone.id}
                          type="button"
                          data-testid={`tpl-editor-tone-${tone.id}`}
                          aria-pressed={selected}
                          onClick={() => setAvatarTone(tone.id)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] transition ${
                            selected
                              ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                              : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 rounded-full border border-[var(--gs-border)]"
                            style={{ backgroundColor: `var(--gs-avatar-${tone.id}-bg)` }}
                          />
                          <span>{tone.shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    名称 <span className="text-[var(--gs-status-danger)]">*</span>
                  </span>
                  <input
                    type="text"
                    data-testid="tpl-editor-name-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：关卡策划小雨"
                    className="gs-input w-full rounded-lg px-2.5 py-2 text-base sm:py-1.5 sm:text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    默认岗位头衔
                  </span>
                  <input
                    type="text"
                    value={defaultTitle}
                    onChange={(e) => setDefaultTitle(e.target.value)}
                    placeholder="例如：关卡与体验策划"
                    className="gs-input w-full rounded-lg px-2.5 py-2 text-base sm:py-1.5 sm:text-xs"
                  />
                </label>
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    成员类型
                  </span>
                  <StudioSelect
                    value={kind}
                    onChange={(v) => setKind(v as "human" | "bot" | "any")}
                    options={[
                      { value: "bot", label: "机器人" },
                      { value: "human", label: "人类席位" },
                      { value: "any", label: "通用" },
                    ]}
                    size="sm"
                  />
                </div>
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    职能分类
                  </span>
                  <StudioSelect
                    value={category}
                    onChange={setCategory}
                    options={CATEGORY_OPTIONS}
                    size="sm"
                  />
                </div>
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    一句话简介
                  </span>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="帮助团队一眼看懂这个角色擅长什么"
                    className="gs-input w-full rounded-lg px-2.5 py-2 text-base sm:py-1.5 sm:text-xs"
                  />
                </label>
              </div>
            </section>

            {/* 2. 人设与职责 */}
            <section className="space-y-3 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3.5">
              <div className="text-[12.5px] font-semibold text-[var(--gs-text-strong)]">
                2. 人设与职责（SOUL）
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    协作风格
                  </span>
                  <StudioSelect
                    value={behaviorProfile}
                    onChange={(v) => setBehaviorProfile(v as MemberTemplate["behaviorProfile"])}
                    options={BEHAVIOR_OPTIONS}
                    size="sm"
                  />
                </div>
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    基础原型
                  </span>
                  <StudioSelect
                    value={archetypeId}
                    onChange={setArchetypeId}
                    options={archetypes.map((a) => ({ value: a.id, label: a.name }))}
                    size="sm"
                  />
                </div>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                  职责说明与沟通风格
                </span>
                <textarea
                  rows={4}
                  data-testid="tpl-editor-charter-input"
                  value={charterMd}
                  onChange={(e) => setCharterMd(e.target.value)}
                  placeholder="定义它负责的任务范围、判断标准与表达风格…"
                  className="gs-input w-full rounded-lg px-3 py-2 text-base leading-relaxed sm:text-xs"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                  红线限制（每行一条，可选）
                </span>
                <textarea
                  rows={2}
                  value={neverRulesText}
                  onChange={(e) => setNeverRulesText(e.target.value)}
                  placeholder="例如：未经制作人确认不得更改核心数值"
                  className="gs-input w-full rounded-lg px-3 py-2 text-base sm:text-xs"
                />
              </label>
            </section>

            {/* 3. 调度与模型偏好 */}
            <section className="space-y-3 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3.5">
              <div className="text-[12.5px] font-semibold text-[var(--gs-text-strong)]">
                3. 调度与模型偏好
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(() => {
                  const pool = studioCtx?.studioSettings?.modelPool ?? null;
                  const schemaVer = studioCtx?.studioSettings?.dispatchSchemaVersion;
                  const isStale = isBindingStaleInPool(
                    pool,
                    schemaVer,
                    providerId,
                    modelId,
                  );
                  const options = buildSelectedModelSelectOptions({
                    providers: studioCtx?.runtimeStatus?.providers ?? [],
                    pool,
                    dispatchSchemaVersion: schemaVer,
                    emptyLabel: "跟随全局自动调度",
                  });
                  const currentKey =
                    !isStale && providerId.trim() && modelId.trim()
                      ? `${providerId.trim()}::${modelId.trim()}`
                      : "";
                  return (
                    <div className="space-y-1.5 sm:col-span-2">
                      <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                        默认专属模型（仅展示已选模型，留空随全局自动调度）
                      </span>
                      {isStale && (
                        <div className="gs-stale-binding-bar">
                          <span data-testid="template-model-stale-badge">
                            已移出我的模型
                          </span>
                          <button
                            type="button"
                            data-testid="template-model-reset-auto"
                            onClick={() => {
                              setProviderId("");
                              setModelId("");
                            }}
                            className="font-medium text-[var(--gs-accent-text)] underline-offset-2 hover:underline"
                          >
                            切回自动
                          </button>
                        </div>
                      )}
                      <StudioSelect
                        testId="template-model-select"
                        ariaLabel="默认专属模型"
                        value={currentKey}
                        options={options}
                        size="sm"
                        onChange={(val) => {
                          if (!val) {
                            setProviderId("");
                            setModelId("");
                            return;
                          }
                          const sep = val.indexOf("::");
                          if (sep <= 0) return;
                          setProviderId(val.slice(0, sep));
                          setModelId(val.slice(sep + 2));
                        }}
                      />
                    </div>
                  );
                })()}
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    推理强度
                  </span>
                  <StudioSelect
                    value={modelEffort}
                    onChange={setModelEffort}
                    options={EFFORT_OPTIONS}
                    size="sm"
                  />
                </div>
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    默认任务路由类型
                  </span>
                  <StudioSelect
                    value={taskType}
                    onChange={setTaskType}
                    options={TASK_TYPE_OPTIONS}
                    size="sm"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    默认资料阅读范围
                  </span>
                  <StudioSelect
                    value={readScopeTier}
                    onChange={(v) => setReadScopeTier(v as "R0" | "R1" | "R2")}
                    options={READ_SCOPE_OPTIONS}
                    size="sm"
                  />
                </div>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    每日回合上限（可选）
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={dailyTurnsLimit}
                    onChange={(e) => setDailyTurnsLimit(e.target.value)}
                    placeholder="随全局"
                    className="gs-input w-full rounded-lg px-2.5 py-2 text-base sm:py-1.5 sm:text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    每日预算上限（$，可选）
                  </span>
                  <input
                    type="number"
                    min={0.01}
                    step={0.1}
                    value={dailyUsdLimit}
                    onChange={(e) => setDailyUsdLimit(e.target.value)}
                    placeholder="随全局"
                    className="gs-input w-full rounded-lg px-2.5 py-2 text-base sm:py-1.5 sm:text-xs"
                  />
                </label>
              </div>
            </section>

            {/* 4. 权限与协作策略 */}
            <section className="space-y-3 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3.5">
              <div className="text-[12.5px] font-semibold text-[var(--gs-text-strong)]">
                4. 权限与协作策略
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    默认自治程度
                  </span>
                  <StudioSelect
                    value={autonomy}
                    onChange={(v) => setAutonomy(v as MemberTemplate["autonomy"])}
                    options={AUTONOMY_OPTIONS}
                    size="sm"
                  />
                </div>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                    默认汇报提示
                  </span>
                  <input
                    type="text"
                    value={reportingHint}
                    onChange={(e) => setReportingHint(e.target.value)}
                    placeholder="例如：向项目总控汇报"
                    className="gs-input w-full rounded-lg px-2.5 py-2 text-base sm:py-1.5 sm:text-xs"
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={() => setShowAdvancedSlug((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
              >
                <StudioIcon name={showAdvancedSlug ? "chevron-down" : "chevron-right"} size="xs" />
                <span>高级标识（自动生成，一般无需修改）</span>
              </button>
              {showAdvancedSlug && (
                <label className="block space-y-1">
                  <span className="text-[10.5px] text-[var(--gs-text-muted)]">
                    模板唯一标识（留空则根据名称自动生成：{effectiveSlug}）
                  </span>
                  <input
                    type="text"
                    value={customSlug}
                    onChange={(e) => setCustomSlug(e.target.value)}
                    placeholder={effectiveSlug}
                    className="gs-input w-full rounded-lg px-2.5 py-1.5 font-mono text-base sm:text-xs"
                  />
                </label>
              )}
            </section>

            {error && (
              <div className="rounded-lg border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] px-3 py-2 text-[var(--gs-danger)]">
                {error}
              </div>
            )}
          </div>

          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-4 py-3 sm:flex-row sm:justify-end sm:px-5">
            <button
              type="button"
              onClick={onClose}
              className="gs-btn-ghost min-h-[38px] rounded-lg border border-[var(--gs-border)] px-4 text-xs sm:min-h-[34px]"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="tpl-editor-save-btn"
              disabled={saving}
              className="gs-btn-primary min-h-[38px] rounded-lg px-4 text-xs font-semibold disabled:opacity-50 sm:min-h-[34px]"
            >
              {saving ? "保存中…" : "保存模板"}
            </button>
          </div>
        </form>
      </div>

      {avatarModalOpen && isBot && (
        <Suspense fallback={null}>
          <AvatarPickerModal
            open={avatarModalOpen}
            subjectKind="bot"
            subjectName={name || "新模板"}
            restrictToSubjectKind
            value={{ presetId: avatarId, tone: avatarTone }}
            onChange={({ presetId, tone }) => {
              setAvatarId(presetId);
              setAvatarTone(tone);
              setAvatarModalOpen(false);
            }}
            onClose={() => setAvatarModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
