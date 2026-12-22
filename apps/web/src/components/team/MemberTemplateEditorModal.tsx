import { useState } from "react";
import type { Archetype, MemberTemplate } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";

interface MemberTemplateEditorModalProps {
  template: MemberTemplate | null;
  archetypes: Archetype[];
  onClose: () => void;
  onSaved: () => void;
}

export function MemberTemplateEditorModal({
  template,
  archetypes,
  onClose,
  onSaved,
}: MemberTemplateEditorModalProps) {
  const isEdit = Boolean(template);
  const [slug, setSlug] = useState(template?.slug ?? "");
  const [name, setName] = useState(template?.name ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const [category, setCategory] = useState(template?.category ?? "general");
  const [kind, setKind] = useState<"human" | "bot" | "any">(template?.kind ?? "bot");
  const [archetypeId, setArchetypeId] = useState(
    template?.archetypeId ?? archetypes[0]?.id ?? "specialist",
  );
  const [defaultTitle, setDefaultTitle] = useState(template?.defaultTitle ?? "");
  const [charterMd, setCharterMd] = useState(template?.charterMd ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !slug.trim()) {
      setError("请填写模板标识和名称");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (template) {
        await api.updateMemberTemplate(template.id, {
          slug: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          category: category.trim(),
          kind,
          archetypeId,
          defaultTitle: defaultTitle.trim(),
          charterMd,
        });
      } else {
        await api.createMemberTemplate({
          slug: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          category: category.trim() || "general",
          kind,
          archetypeId,
          defaultTitle: defaultTitle.trim(),
          charterMd,
          scope: "studio",
        });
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      data-testid="member-template-editor-modal"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] shadow-lg">
        <div className="flex items-center justify-between border-b border-[var(--gs-border)] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[var(--gs-text)]">
            {isEdit ? "编辑成员模板" : "新建成员模板"}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-md p-1 text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-subtle)]"
          >
            <StudioIcon name="close" className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-3 p-5 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[var(--gs-text-secondary)]">名称</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：关卡策划 Bot"
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--gs-text-secondary)]">Slug</label>
              <input
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="level-designer-bot"
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-[var(--gs-text-secondary)]">类型</label>
              <StudioSelect
                value={kind}
                onChange={(v) => setKind(v as "human" | "bot" | "any")}
                options={[
                  { value: "bot", label: "Bot 代理" },
                  { value: "human", label: "人类席位" },
                  { value: "any", label: "通用" },
                ]}
                size="sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--gs-text-secondary)]">基础原型</label>
              <StudioSelect
                value={archetypeId}
                onChange={setArchetypeId}
                options={archetypes.map((a) => ({ value: a.id, label: a.name }))}
                size="sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--gs-text-secondary)]">默认头衔</label>
              <input
                type="text"
                value={defaultTitle}
                onChange={(e) => setDefaultTitle(e.target.value)}
                placeholder="策划"
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[var(--gs-text-secondary)]">分类</label>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--gs-text-secondary)]">简介</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[var(--gs-text-secondary)]">
              职责章程（只读协调约束自动强制执行）
            </label>
            <textarea
              rows={5}
              value={charterMd}
              onChange={(e) => setCharterMd(e.target.value)}
              placeholder="定义该成员的职责范围、验收准则与汇报要求…"
              className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2"
            />
          </div>

          {error && (
            <div className="rounded-lg bg-[var(--gs-danger-soft)] px-3 py-2 text-[var(--gs-danger)]">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[var(--gs-border)] px-3.5 py-1.5 text-[var(--gs-text-secondary)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[var(--gs-accent)] px-4 py-1.5 font-medium text-[var(--gs-accent-fg)] disabled:opacity-50"
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
