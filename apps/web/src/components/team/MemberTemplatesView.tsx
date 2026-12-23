import { useCallback, useEffect, useState } from "react";
import type { Archetype, MemberTemplate, OrgTemplate } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { StudioIcon } from "../icons";
import { MemberTemplateEditorModal } from "./MemberTemplateEditorModal";
import { StudioMembersPanel } from "./StudioMembersPanel";

export function MemberTemplatesView() {
  const [tab, setTab] = useState<"member" | "org" | "archetypes" | "studio-members">("member");
  const [templates, setTemplates] = useState<MemberTemplate[]>([]);
  const [orgTemplates, setOrgTemplates] = useState<OrgTemplate[]>([]);
  const [archetypes, setArchetypes] = useState<Archetype[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [editorTarget, setEditorTarget] = useState<{ open: boolean; template: MemberTemplate | null }>({
    open: false,
    template: null,
  });
  const [importText, setImportText] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [mRes, oRes, aRes] = await Promise.all([
      api.listMemberTemplates({ includeArchived }),
      api.listOrgTemplates({ includeArchived }),
      api.listArchetypes(includeArchived),
    ]);
    setTemplates(mRes.templates);
    setOrgTemplates(oRes.templates);
    setArchetypes(aRes.archetypes);
  }, [includeArchived]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExport = async (tpl: MemberTemplate) => {
    const bundle = await api.exportMemberTemplate(tpl.id);
    const json = JSON.stringify(bundle, null, 2);
    await navigator.clipboard?.writeText(json).catch(() => undefined);
    setNotice(`已导出并复制「${tpl.name}」模板 JSON`);
  };

  const handleImport = async () => {
    try {
      const parsed = JSON.parse(importText);
      const res = await api.importMemberTemplate(parsed);
      setImportText("");
      setShowImport(false);
      setNotice(
        `已导入「${res.template.name}」（未信任状态）${res.warnings.length ? ` · 提示：${res.warnings.join("；")}` : ""}`,
      );
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "导入失败，请检查 JSON 格式");
    }
  };

  return (
    <div className="mx-auto max-w-5xl p-6 space-y-5" data-testid="member-templates-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--gs-text)]">成员与组织模板库</h2>
          <p className="text-xs text-[var(--gs-text-muted)] mt-0.5">
            模板实例化为独立快照；修改模板不会静默改变已存在项目成员。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 py-1.5 text-xs text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-subtle)]"
          >
            <StudioIcon name="file-up" className="h-3.5 w-3.5" />
            导入 JSON
          </button>
          <button
            type="button"
            data-testid="create-member-template-btn"
            onClick={() => setEditorTarget({ open: true, template: null })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--gs-accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--gs-accent-fg)]"
          >
            <StudioIcon name="plus" className="h-3.5 w-3.5" />
            新建成员模板
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-xs text-[var(--gs-text-secondary)]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <StudioIcon name="close" className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showImport && (
        <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-2">
          <textarea
            rows={5}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="粘贴导出的 member_template JSON bundle…"
            className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2 font-mono text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="rounded-lg border border-[var(--gs-border)] px-3 py-1 text-xs"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleImport()}
              className="rounded-lg bg-[var(--gs-accent)] px-3 py-1 text-xs text-[var(--gs-accent-fg)]"
            >
              导入（默认未信任）
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-0.5 text-xs">
          {(
            [
              ["member", `成员模板 (${templates.length})`],
              ["org", `组织预设 (${orgTemplates.length})`],
              ["archetypes", `基础原型 (${archetypes.length})`],
              ["studio-members", "跨项目成员"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-md px-3 py-1 font-medium ${
                tab === id
                  ? "bg-[var(--gs-surface)] text-[var(--gs-text)]"
                  : "text-[var(--gs-text-muted)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-1.5 text-xs text-[var(--gs-text-muted)] cursor-pointer">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
          />
          显示已归档
        </label>
      </div>

      {tab === "member" && (
        <div className="grid gap-3 md:grid-cols-2">
          {templates.map((tpl) => (
            <div
              key={tpl.id}
              className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <StudioIcon
                      name={tpl.kind === "human" ? "user" : "bot"}
                      className="h-4 w-4 text-[var(--gs-text-secondary)] shrink-0"
                    />
                    <span className="font-medium text-sm text-[var(--gs-text)] truncate">
                      {tpl.name}
                    </span>
                  </div>
                  <span className="shrink-0 rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--gs-text-muted)]">
                    v{tpl.templateVersion}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5 text-[10px] text-[var(--gs-text-muted)]">
                  <span>{tpl.source === "system" ? "内置只读" : tpl.source}</span>
                  <span>·</span>
                  <span>{tpl.category}</span>
                  {tpl.trust === "untrusted" && (
                    <span className="rounded bg-[var(--gs-warning-soft)] px-1 text-[var(--gs-warning)]">
                      未信任
                    </span>
                  )}
                  {tpl.isArchived && (
                    <span className="rounded bg-[var(--gs-surface-subtle)] px-1">已归档</span>
                  )}
                </div>
                {tpl.description && (
                  <p className="mt-2 text-xs text-[var(--gs-text-secondary)] line-clamp-2">
                    {tpl.description}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--gs-border)] pt-2.5 text-[11px]">
                <button
                  type="button"
                  onClick={() =>
                    void api.cloneMemberTemplate(tpl.id).then(() => load())
                  }
                  className="inline-flex items-center gap-1 rounded border border-[var(--gs-border)] px-2 py-1 hover:bg-[var(--gs-surface-subtle)]"
                >
                  <StudioIcon name="copy" className="h-3 w-3" />
                  克隆
                </button>
                {tpl.source !== "system" && (
                  <button
                    type="button"
                    onClick={() => setEditorTarget({ open: true, template: tpl })}
                    className="inline-flex items-center gap-1 rounded border border-[var(--gs-border)] px-2 py-1 hover:bg-[var(--gs-surface-subtle)]"
                  >
                    <StudioIcon name="edit" className="h-3 w-3" />
                    编辑
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleExport(tpl)}
                  className="inline-flex items-center gap-1 rounded border border-[var(--gs-border)] px-2 py-1 hover:bg-[var(--gs-surface-subtle)]"
                >
                  <StudioIcon name="download" className="h-3 w-3" />
                  导出
                </button>
                {tpl.trust === "untrusted" && (
                  <button
                    type="button"
                    onClick={() => void api.trustMemberTemplate(tpl.id).then(() => load())}
                    className="inline-flex items-center gap-1 rounded border border-[var(--gs-border)] px-2 py-1 text-[var(--gs-success)]"
                  >
                    <StudioIcon name="shield-check" className="h-3 w-3" />
                    标记信任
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
                    className="ml-auto inline-flex items-center gap-1 rounded px-2 py-1 text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-subtle)]"
                  >
                    <StudioIcon
                      name={tpl.isArchived ? "archive-restore" : "archive"}
                      className="h-3 w-3"
                    />
                    {tpl.isArchived ? "恢复" : "归档"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "org" && (
        <div className="grid gap-3 md:grid-cols-2">
          {orgTemplates.map((ot) => (
            <div
              key={ot.id}
              className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-sm text-[var(--gs-text)]">{ot.name}</span>
                <span className="rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--gs-text-muted)]">
                  {ot.slug}
                </span>
              </div>
              <p className="text-xs text-[var(--gs-text-secondary)]">{ot.description}</p>
              <div className="text-[11px] text-[var(--gs-text-muted)]">
                槽位：{ot.slots.length} 个 Bot · 最大深度 {ot.maxOrgDepth} · 上限 {ot.maxBots} 个 Bot
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void api.cloneOrgTemplate(ot.id).then(() => load())}
                  className="rounded border border-[var(--gs-border)] px-2.5 py-1 text-[11px]"
                >
                  克隆
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "archetypes" && (
        <div className="grid gap-3 md:grid-cols-2">
          {archetypes.map((arc) => (
            <div
              key={arc.id}
              className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-1.5"
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-sm text-[var(--gs-text)]">{arc.name}</span>
                <span className="rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--gs-text-muted)]">
                  {arc.maxReadScope}
                </span>
              </div>
              <p className="text-xs text-[var(--gs-text-secondary)]">{arc.description}</p>
              <div className="text-[11px] text-[var(--gs-text-muted)]">
                沙箱：只读协调器（无写文件/Shell/直出资产权限）
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "studio-members" && <StudioMembersPanel />}

      {editorTarget.open && (
        <MemberTemplateEditorModal
          template={editorTarget.template}
          archetypes={archetypes}
          onClose={() => setEditorTarget({ open: false, template: null })}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
}
