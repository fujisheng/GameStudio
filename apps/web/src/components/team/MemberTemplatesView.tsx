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
import { StudioSelect } from "../ui/StudioSelect";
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
          : "mx-auto w-full max-w-5xl p-3.5 sm:p-6 space-y-4 sm:space-y-5"
      }
      data-testid="member-templates-view"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[var(--gs-text-strong)]">
            机器人与成员模板库
          </h2>
          <p className="mt-0.5 text-xs text-[var(--gs-text-muted)]">
            像挑选同事一样管理角色模板，添加到项目后拥有独立头像、人设与设置。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="gs-btn-ghost inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--gs-border)] px-3 text-xs sm:min-h-[34px]"
          >
            <StudioIcon name="file-up" size="xs" />
            <span>导入模板</span>
          </button>
          <button
            type="button"
            data-testid="create-member-template-btn"
            onClick={() => setEditorTarget({ open: true, template: null })}
            className="gs-btn-primary inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold sm:min-h-[34px]"
          >
            <StudioIcon name="plus" size="xs" />
            <span>新建模板</span>
          </button>
        </div>
      </div>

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

      {/* Tabs + Archived Toggle */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between border-b border-[var(--gs-hairline)] pb-1">
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {(
            embedded
              ? ([
                  ["member", `角色模板 (${templates.length})`],
                  ["org", `团队预设 (${orgTemplates.length})`],
                  ["archetypes", `基础原型 (${archetypes.length})`],
                ] as const)
              : ([
                  ["member", `角色模板 (${templates.length})`],
                  ["org", `团队预设 (${orgTemplates.length})`],
                  ["archetypes", `基础原型 (${archetypes.length})`],
                  ["studio-members", "跨项目成员"],
                ] as const)
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`templates-tab-${id}`}
              onClick={() => setTab(id)}
              className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === id
                  ? "bg-[var(--gs-surface-active)] text-[var(--gs-text-strong)]"
                  : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 text-xs text-[var(--gs-text-muted)] cursor-pointer">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
            className="h-3.5 w-3.5"
          />
          <span>显示已归档</span>
        </label>
      </div>

      {tab === "member" && (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="text"
              data-testid="templates-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索模板名字、角色或职能…"
              className="gs-input w-full rounded-lg px-3 py-2 text-base sm:flex-1 sm:py-1.5 sm:text-xs"
            />
            <div className="flex items-center gap-1">
              {(
                [
                  ["all", "全部"],
                  ["bot", "机器人"],
                  ["human", "人类"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setKindFilter(id)}
                  className={`min-h-[34px] shrink-0 rounded-full px-3 text-[11px] font-medium transition sm:min-h-[28px] ${
                    kindFilter === id
                      ? "bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                      : "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredTemplates.map((tpl) => {
              const isBot = isBotMemberKind(tpl.kind);
              return (
                <div
                  key={tpl.id}
                  data-testid={`template-card-${tpl.slug}`}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4"
                >
                  <div className="flex items-start gap-3">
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
                        <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[10px]">
                          {isBot ? "机器人" : "人类"}
                        </span>
                        <span className="shrink-0 text-[10px] text-[var(--gs-text-muted)]">
                          {formatTemplateSourceLabel(tpl.source)}
                        </span>
                        {tpl.trust === "untrusted" && (
                          <span className="gs-badge gs-badge-warning shrink-0 px-1.5 py-0 text-[10px]">
                            未信任
                          </span>
                        )}
                        {tpl.isArchived && (
                          <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[10px]">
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
                        <p className="line-clamp-2 text-[11.5px] leading-relaxed text-[var(--gs-text-secondary)]">
                          {tpl.description}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--gs-hairline)] pt-2.5 text-[11px]">
                    {!tpl.isArchived && projects.length > 0 && (
                      <button
                        type="button"
                        data-testid={`template-add-to-project-${tpl.slug}`}
                        onClick={() => {
                          setAddTargetTpl(tpl);
                          setCustomInstanceName(tpl.name);
                        }}
                        className="gs-btn-primary inline-flex min-h-[30px] items-center gap-1 rounded-md px-2.5 font-medium"
                      >
                        <StudioIcon name="plus" size="xs" />
                        <span>添加到项目</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        void api.cloneMemberTemplate(tpl.id).then(() => {
                          setNotice(`已克隆「${tpl.name}」`);
                          return load();
                        })
                      }
                      className="gs-btn-ghost inline-flex min-h-[30px] items-center gap-1 rounded-md border border-[var(--gs-border)] px-2"
                    >
                      <StudioIcon name="copy" size="xs" />
                      <span>克隆</span>
                    </button>
                    {tpl.source !== "system" && (
                      <button
                        type="button"
                        data-testid={`template-edit-${tpl.slug}`}
                        onClick={() => setEditorTarget({ open: true, template: tpl })}
                        className="gs-btn-ghost inline-flex min-h-[30px] items-center gap-1 rounded-md border border-[var(--gs-border)] px-2"
                      >
                        <StudioIcon name="edit" size="xs" />
                        <span>编辑</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleExport(tpl)}
                      className="gs-btn-ghost inline-flex min-h-[30px] items-center gap-1 rounded-md border border-[var(--gs-border)] px-2"
                    >
                      <StudioIcon name="download" size="xs" />
                      <span>导出</span>
                    </button>
                    {tpl.trust === "untrusted" && (
                      <button
                        type="button"
                        onClick={() => void api.trustMemberTemplate(tpl.id).then(() => load())}
                        className="gs-btn-ghost inline-flex min-h-[30px] items-center gap-1 rounded-md border border-[var(--gs-success)] px-2 text-[var(--gs-success)]"
                      >
                        <StudioIcon name="shield-check" size="xs" />
                        <span>标记信任</span>
                      </button>
                    )}
                    {tpl.source !== "system" && (
                      <button
                        type="button"
                        onClick={() =>
                          void (tpl.isArchived
                            ? api.restoreMemberTemplate(tpl.id)
                            : api.archiveMemberTemplate(tpl.id)
                          ).then(() => load())
                        }
                        className="ml-auto inline-flex min-h-[30px] items-center gap-1 rounded-md px-2 text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
                      >
                        <StudioIcon
                          name={tpl.isArchived ? "archive-restore" : "archive"}
                          size="xs"
                        />
                        <span>{tpl.isArchived ? "恢复" : "归档"}</span>
                      </button>
                    )}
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
                <span className="shrink-0 text-[10px] text-[var(--gs-text-muted)] tabular-nums">
                  {ot.slots.length} 个席位 · v{ot.templateVersion}
                </span>
              </div>
              {ot.description && (
                <p className="text-[11.5px] leading-relaxed text-[var(--gs-text-secondary)]">
                  {ot.description}
                </p>
              )}
              <div className="text-[10.5px] text-[var(--gs-text-muted)]">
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
              <div className="text-[13.5px] font-semibold text-[var(--gs-text-strong)]">
                {a.name}
              </div>
              <div className="text-[11.5px] text-[var(--gs-text-secondary)]">
                {a.description || "基础角色原型"}
              </div>
            </div>
          ))}
        </div>
      )}

      {!embedded && tab === "studio-members" && <StudioMembersPanel />}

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
