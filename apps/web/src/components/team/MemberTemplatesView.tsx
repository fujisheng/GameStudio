import { useCallback, useEffect, useMemo, useState } from "react";
import {
  isBotMemberKind,
  type Archetype,
  type MemberTemplate,
  type OrgTemplate,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  formatBehaviorProfileLabel,
  formatReadScopeLabel,
  formatTemplateCategoryLabel,
  formatTemplateSourceLabel,
} from "../../lib/org-labels";
import { useOptionalStudio } from "../../lib/store";
import { MemberAvatar } from "../MemberAvatar";
import { StudioIcon } from "../icons";
import { FilterTrigger } from "../ui/FilterTrigger";
import { IconActionButton } from "../ui/IconActionButton";
import { QuietTabs } from "../ui/QuietTabs";
import { StudioSelect } from "../ui/StudioSelect";
import { InlineMenu, PageHeader } from "../v3/pages/PageHeader";
import { MemberTemplateEditorModal } from "./MemberTemplateEditorModal";
import { StudioMembersPanel } from "./StudioMembersPanel";

export function MemberTemplatesView({ embedded = false }: { embedded?: boolean } = {}) {
  const studio = useOptionalStudio();
  const projects = studio?.projects ?? [];
  const selectedProjectId = studio?.selectedProjectId ?? "all";
  const bumpOrgMembersVersion = studio?.bumpOrgMembersVersion;
  const [tab, setTab] = useState<"member" | "org" | "archetypes" | "studio-members">("member");
  const [templates, setTemplates] = useState<MemberTemplate[]>([]);
  const [orgTemplates, setOrgTemplates] = useState<OrgTemplate[]>([]);
  const [archetypes, setArchetypes] = useState<Archetype[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "bot" | "human">("all");
  const [editorTarget, setEditorTarget] = useState<{ open: boolean; template: MemberTemplate | null }>({
    open: false,
    template: null,
  });
  const [addTargetTpl, setAddTargetTpl] = useState<MemberTemplate | null>(null);
  const [targetProjectId, setTargetProjectId] = useState<string>("");
  const [customInstanceName, setCustomInstanceName] = useState("");
  const [addingBusy, setAddingBusy] = useState(false);
  const [importText, setImportText] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [mRes, oRes, aRes] = await Promise.all([
        api.listMemberTemplates({ includeArchived }),
        api.listOrgTemplates({ includeArchived }),
        api.listArchetypes(includeArchived),
      ]);
      setTemplates(mRes.templates);
      setOrgTemplates(oRes.templates);
      setArchetypes(aRes.archetypes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载模板库失败");
    }
  }, [includeArchived]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!targetProjectId) {
      const fallback =
        selectedProjectId && selectedProjectId !== "all"
          ? selectedProjectId
          : projects[0]?.id ?? "";
      if (fallback) setTargetProjectId(fallback);
    }
  }, [projects, selectedProjectId, targetProjectId]);

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates.filter((tpl) => {
      if (kindFilter === "bot" && tpl.kind !== "bot") return false;
      if (kindFilter === "human" && tpl.kind !== "human") return false;
      if (!q) return true;
      return (
        tpl.name.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        tpl.defaultTitle.toLowerCase().includes(q) ||
        formatTemplateCategoryLabel(tpl.category).toLowerCase().includes(q)
      );
    });
  }, [templates, kindFilter, search]);

  const handleExport = async (tpl: MemberTemplate) => {
    try {
      const bundle = await api.exportMemberTemplate(tpl.id);
      const json = JSON.stringify(bundle, null, 2);
      await navigator.clipboard?.writeText(json).catch(() => undefined);
      setNotice(`已导出并复制「${tpl.name}」模板配置`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "导出失败");
    }
  };

  const handleImport = async () => {
    try {
      const parsed = JSON.parse(importText);
      const res = await api.importMemberTemplate(parsed);
      setImportText("");
      setShowImport(false);
      setNotice(
        `已导入「${res.template.name}」（默认未信任状态）${res.warnings.length ? ` · 提示：${res.warnings.join("；")}` : ""}`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "导入失败，请检查 JSON 格式");
    }
  };

  const handleAddToProject = async () => {
    if (!addTargetTpl || !targetProjectId) return;
    setAddingBusy(true);
    setError(null);
    try {
      await api.instantiateProjectMember(targetProjectId, {
        templateIdOrSlug: addTargetTpl.id,
        displayName: customInstanceName.trim() || addTargetTpl.name,
      });
      bumpOrgMembersVersion?.(targetProjectId);
      const pName = projects.find((p) => p.id === targetProjectId)?.name ?? "目标项目";
      setNotice(`已将「${customInstanceName.trim() || addTargetTpl.name}」添加到「${pName}」`);
      setAddTargetTpl(null);
      setCustomInstanceName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加到项目失败");
    } finally {
      setAddingBusy(false);
    }
  };

  return (
    <div
      className={
        embedded
          ? "w-full min-w-0 space-y-4"
          : "gs-v3-page-shell w-full min-w-0"
      }
      data-testid="member-templates-view"
    >
      {/* Header */}
      {!embedded ? (
        <PageHeader
          title="角色模板库"
          subtitle="管理可复用角色模板与团队预设"
          actions={
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowImport((v) => !v)}
                className="gs-btn-ghost inline-flex h-[28px] items-center gap-1 rounded-[7px] px-2.5 text-[12px] font-medium"
              >
                <StudioIcon name="file-up" size="xs" />
                <span>导入</span>
              </button>
              <button
                type="button"
                data-testid="create-member-template-btn"
                onClick={() => setEditorTarget({ open: true, template: null })}
                className="gs-btn-primary inline-flex h-[28px] items-center gap-1 rounded-[7px] px-2.5 text-[12px] font-medium"
              >
                <StudioIcon name="plus" size="xs" />
                <span>新建模板</span>
              </button>
            </div>
          }
        />
      ) : (
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="gs-btn-ghost inline-flex h-[28px] items-center gap-1 rounded-[7px] px-2.5 text-[12px] font-medium"
          >
            <StudioIcon name="file-up" size="xs" />
            <span>导入</span>
          </button>
          <button
            type="button"
            data-testid="create-member-template-btn"
            onClick={() => setEditorTarget({ open: true, template: null })}
            className="gs-btn-primary inline-flex h-[28px] items-center gap-1 rounded-[7px] px-2.5 text-[12px] font-medium"
          >
            <StudioIcon name="plus" size="xs" />
            <span>新建模板</span>
          </button>
        </div>
      )}

      <div className={embedded ? "space-y-4" : "gs-v3-page-scroll mx-auto w-full max-w-5xl p-4 sm:p-6 space-y-4"}>

      {error && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] px-3 py-2 text-xs text-[var(--gs-danger)]">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="关闭提示">
            <StudioIcon name="close" size="xs" />
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-xs text-[var(--gs-text-secondary)]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="关闭提示">
            <StudioIcon name="close" size="xs" />
          </button>
        </div>
      )}

      {showImport && (
        <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-2.5">
          <div className="text-xs font-medium text-[var(--gs-text-strong)]">
            导入模板包
          </div>
          <textarea
            rows={5}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="粘贴导出的模板 JSON 内容…"
            className="gs-input w-full rounded-lg p-2.5 font-mono text-base sm:text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="gs-btn-ghost min-h-[34px] rounded-lg border border-[var(--gs-border)] px-3 text-xs"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleImport()}
              className="gs-btn-primary min-h-[34px] rounded-lg px-3 text-xs font-semibold"
            >
              确认导入
            </button>
          </div>
        </div>
      )}

      {/* Quiet Tabs + Single Search/Filter row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-hairline)]">
        <QuietTabs
          variant="underline"
          height="subbar"
          ariaLabel="模板库分类"
          value={tab}
          onChange={(v) => setTab(v as typeof tab)}
          items={
            embedded
              ? [
                  { value: "member", label: "角色模板", count: templates.length, testId: "templates-tab-member" },
                  { value: "org", label: "团队预设", count: orgTemplates.length, testId: "templates-tab-org" },
                  { value: "archetypes", label: "基础原型", count: archetypes.length, testId: "templates-tab-archetypes" },
                ]
              : [
                  { value: "member", label: "角色模板", count: templates.length, testId: "templates-tab-member" },
                  { value: "org", label: "团队预设", count: orgTemplates.length, testId: "templates-tab-org" },
                  { value: "archetypes", label: "基础原型", count: archetypes.length, testId: "templates-tab-archetypes" },
                  { value: "studio-members", label: "跨项目成员", testId: "templates-tab-studio-members" },
                ]
          }
        />

        {tab === "member" && (
          <div className="flex items-center gap-1.5 pb-1">
            <input
              type="text"
              data-testid="templates-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索模板…"
              className="gs-input h-7 w-44 rounded-lg px-2.5 text-[12px]"
            />
            <InlineMenu
              align="end"
              trigger={(tp) => (
                <FilterTrigger
                  {...tp}
                  label={
                    kindFilter === "all" && !includeArchived
                      ? "筛选"
                      : `${kindFilter === "bot" ? "机器人" : kindFilter === "human" ? "人类" : "全部"}${includeArchived ? " · 含归档" : ""}`
                  }
                  active={kindFilter !== "all" || includeArchived}
                  testId="templates-filter-trigger"
                />
              )}
              items={[
                { id: "all", label: kindFilter === "all" ? "✓ 全部类型" : "全部类型", onSelect: () => setKindFilter("all") },
                { id: "bot", label: kindFilter === "bot" ? "✓ 机器人" : "机器人", onSelect: () => setKindFilter("bot") },
                { id: "human", label: kindFilter === "human" ? "✓ 人类" : "人类", onSelect: () => setKindFilter("human") },
                { id: "archived", label: includeArchived ? "✓ 显示已归档" : "显示已归档", dividerBefore: true, onSelect: () => setIncludeArchived((v) => !v) },
              ]}
            />
          </div>
        )}
      </div>

      {tab === "member" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredTemplates.map((tpl) => {
              const isBot = isBotMemberKind(tpl.kind);
              return (
                <div
                  key={tpl.id}
                  data-testid={`template-card-${tpl.slug}`}
                  className="flex items-start justify-between gap-3 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <MemberAvatar
                      kind={tpl.kind}
                      avatar={tpl.avatar}
                      displayName={tpl.name}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="truncate text-[14px] font-semibold text-[var(--gs-text-strong)]">
                          {tpl.name}
                        </span>
                        <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[11px]">
                          {isBot ? "机器人" : "人类"}
                        </span>
                        {tpl.trust === "untrusted" && (
                          <span className="gs-badge gs-badge-warning shrink-0 px-1.5 py-0 text-[11px]">
                            未信任
                          </span>
                        )}
                        {tpl.isArchived && (
                          <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[11px]">
                            已归档
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--gs-text-muted)]">
                        <span>{formatTemplateCategoryLabel(tpl.category)}</span>
                        <span>·</span>
                        <span>{formatBehaviorProfileLabel(tpl.behaviorProfile)}</span>
                        <span>·</span>
                        <span>{formatReadScopeLabel(tpl.readScope?.tier, true)}</span>
                        <span className="tabular-nums">· v{tpl.templateVersion}</span>
                      </div>
                      {tpl.description && (
                        <p className="line-clamp-2 text-[12px] leading-relaxed text-[var(--gs-text-secondary)]">
                          {tpl.description}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    {!tpl.isArchived && projects.length > 0 && (
                      <IconActionButton
                        icon="plus"
                        label="添加到项目"
                        testId={`template-add-to-project-${tpl.slug}`}
                        onClick={() => {
                          setAddTargetTpl(tpl);
                          setCustomInstanceName(tpl.name);
                        }}
                      />
                    )}
                    <InlineMenu
                      align="end"
                      trigger={(tp) => (
                        <IconActionButton
                          {...tp}
                          icon="more-horizontal"
                          label={`管理模板 ${tpl.name}`}
                          testId={`template-more-${tpl.slug}`}
                        />
                      )}
                      items={[
                        ...(!tpl.isArchived && projects.length > 0
                          ? [
                              {
                                id: "add",
                                label: "添加到项目",
                                icon: "plus" as const,
                                onSelect: () => {
                                  setAddTargetTpl(tpl);
                                  setCustomInstanceName(tpl.name);
                                },
                              },
                            ]
                          : []),
                        {
                          id: "clone",
                          label: "克隆模板",
                          icon: "copy",
                          onSelect: () =>
                            void api.cloneMemberTemplate(tpl.id).then(() => {
                              setNotice(`已克隆「${tpl.name}」`);
                              return load();
                            }),
                        },
                        ...(tpl.source !== "system"
                          ? [
                              {
                                id: "edit",
                                label: "编辑模板",
                                icon: "edit" as const,
                                testId: `template-edit-${tpl.slug}`,
                                onSelect: () => setEditorTarget({ open: true, template: tpl }),
                              },
                            ]
                          : []),
                        {
                          id: "export",
                          label: "导出 JSON",
                          icon: "download",
                          onSelect: () => void handleExport(tpl),
                        },
                        ...(tpl.trust === "untrusted"
                          ? [
                              {
                                id: "trust",
                                label: "标记信任",
                                icon: "shield-check" as const,
                                onSelect: () => void api.trustMemberTemplate(tpl.id).then(() => load()),
                              },
                            ]
                          : []),
                        ...(tpl.source !== "system"
                          ? [
                              {
                                id: "archive",
                                label: tpl.isArchived ? "恢复模板" : "归档模板",
                                icon: tpl.isArchived ? ("archive-restore" as const) : ("archive" as const),
                                dividerBefore: true,
                                onSelect: () =>
                                  void (tpl.isArchived
                                    ? api.restoreMemberTemplate(tpl.id)
                                    : api.archiveMemberTemplate(tpl.id)
                                  ).then(() => load()),
                              },
                            ]
                          : []),
                      ]}
                    />
                  </div>
                </div>
              );
            })}
            {filteredTemplates.length === 0 && (
              <div className="md:col-span-2 rounded-xl border border-dashed border-[var(--gs-border)] py-10 text-center text-xs text-[var(--gs-text-muted)]">
                暂无符合条件的模板，点击右上角「新建模板」创建一个吧。
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "org" && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {orgTemplates.map((ot) => (
            <div
              key={ot.id}
              className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[14px] font-semibold text-[var(--gs-text-strong)]">
                  {ot.name}
                </span>
                <span className="shrink-0 text-[11px] text-[var(--gs-text-muted)] tabular-nums">
                  {ot.slots.length} 个席位 · v{ot.templateVersion}
                </span>
              </div>
              {ot.description && (
                <p className="text-[12px] leading-relaxed text-[var(--gs-text-secondary)]">
                  {ot.description}
                </p>
              )}
              <div className="text-[11px] text-[var(--gs-text-muted)]">
                {formatTemplateSourceLabel(ot.source)} · 上限 {ot.maxBots} 个机器人 / {ot.maxOrgDepth} 层
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "archetypes" && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {archetypes.map((a) => (
            <div
              key={a.id}
              className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-1.5"
            >
              <div className="text-[14px] font-semibold text-[var(--gs-text-strong)]">
                {a.name}
              </div>
              <div className="text-[12px] text-[var(--gs-text-secondary)]">
                {a.description || "基础角色原型"}
              </div>
            </div>
          ))}
        </div>
      )}

      {!embedded && tab === "studio-members" && <StudioMembersPanel embedded />}
      </div>

      {editorTarget.open && (
        <MemberTemplateEditorModal
          template={editorTarget.template}
          archetypes={archetypes}
          onClose={() => setEditorTarget({ open: false, template: null })}
          onSaved={() => {
            setNotice(editorTarget.template ? "模板已更新" : "模板已创建");
            void load();
          }}
        />
      )}

      {addTargetTpl && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          data-testid="template-add-to-project-modal"
        >
          <div
            className="gs-sheet-backdrop gs-modal-scrim fixed inset-0"
            onClick={() => {
              if (!addingBusy) setAddTargetTpl(null);
            }}
          />
          <div className="gs-surface-elevated relative z-10 w-full rounded-t-2xl border border-[var(--gs-border-strong)] p-5 space-y-3.5 text-xs sm:max-w-md sm:rounded-2xl">
            <div className="flex items-center gap-3">
              <MemberAvatar
                kind={addTargetTpl.kind}
                avatar={addTargetTpl.avatar}
                displayName={addTargetTpl.name}
                size="lg"
              />
              <div className="min-w-0">
                <h3 className="truncate text-[14px] font-semibold text-[var(--gs-text-strong)]">
                  将「{addTargetTpl.name}」添加到项目
                </h3>
                <p className="text-[11px] text-[var(--gs-text-muted)]">
                  加入后会作为独立成员出现在项目中，可随时修改头像与人设。
                </p>
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                目标项目
              </span>
              <StudioSelect
                value={targetProjectId}
                onChange={setTargetProjectId}
                options={projects.map((p) => ({ value: p.id, label: p.name }))}
                testId="template-target-project-select"
              />
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                在项目中的显示昵称
              </span>
              <input
                type="text"
                value={customInstanceName}
                onChange={(e) => setCustomInstanceName(e.target.value)}
                className="gs-input w-full rounded-lg px-3 py-2 text-base sm:py-1.5 sm:text-xs"
              />
            </label>

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setAddTargetTpl(null)}
                className="gs-btn-ghost min-h-[38px] rounded-lg border border-[var(--gs-border)] px-3.5 text-xs sm:min-h-[32px]"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="template-add-to-project-confirm-btn"
                disabled={addingBusy || !targetProjectId}
                onClick={() => void handleAddToProject()}
                className="gs-btn-primary min-h-[38px] rounded-lg px-4 text-xs font-semibold disabled:opacity-50 sm:min-h-[32px]"
              >
                {addingBusy ? "添加中…" : "确认添加"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
