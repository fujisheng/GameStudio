import { useEffect, useState } from "react";
import { isBotMemberKind, type ProjectOrgMember } from "@gamestudio/protocol";
import { STUDIO_GLOBAL_SCOPE_ID } from "../../../lib/api";
import {
  createGroup,
  notifyCommThreadsChanged,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import { MemberAvatar } from "../../MemberAvatar";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";

export interface CreateGroupModalProps {
  open: boolean;
  projectId: string;
  members: ReadonlyArray<ProjectOrgMember>;
  title?: string;
  description?: string;
  onClose: () => void;
  onCreated?: (thread: OrgThreadV3) => void;
}

/**
 * UI v3 新建群聊弹窗（固定高度内部滚动，支持项目群聊与全局群聊）。
 * 名称必填 ≤120；至少选 1 名成员；默认勾选「仅 @ 提及触发 Bot 回复」。
 */
export function CreateGroupModal({
  open,
  projectId,
  members,
  title: titleProp,
  description: descriptionProp,
  onClose,
  onCreated,
}: CreateGroupModalProps) {
  const isGlobalScope = projectId === STUDIO_GLOBAL_SCOPE_ID;
  const modalTitle = titleProp ?? (isGlobalScope ? "新建全局群聊" : "新建群聊");
  const modalDescription =
    descriptionProp ??
    (isGlobalScope
      ? "选择全局成员与跨项目 AI 机器人，共同协作讨论"
      : "选择项目内的成员与 AI 同事，共同讨论专题或关联任务");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [mentionOnly, setMentionOnly] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setDescription("");
    setSelectedIds([]);
    setMentionOnly(true);
    setSubmitting(false);
    setError(null);
  }, [open]);

  const selectableMembers = members.filter((m) => m.enabled);
  const trimmedTitle = title.trim();
  const titleTooLong = trimmedTitle.length > 120;
  const canSubmit =
    !submitting &&
    trimmedTitle.length > 0 &&
    !titleTooLong &&
    selectedIds.length > 0;

  const toggleMember = (memberId: string) => {
    setError(null);
    setSelectedIds((prev) =>
      prev.includes(memberId)
        ? prev.filter((id) => id !== memberId)
        : [...prev, memberId],
    );
  };

  const handleSubmit = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("请填写群聊名称");
      return;
    }
    if (trimmedTitle.length > 120) {
      setError("群聊名称不能超过 120 个字符");
      return;
    }
    if (selectedIds.length === 0) {
      setError("请至少选择 1 名成员");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const thread = await createGroup(projectId, {
        title: trimmedTitle,
        description: description.trim(),
        participants: selectedIds,
        mentionOnly,
      });
      notifyCommThreadsChanged(projectId);
      onCreated?.(thread);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建群聊失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={modalTitle}
      description={modalDescription}
      size="md"
      testId="create-group-modal"
      dismissOnScrim={!submitting}
      className="gs-modal-fixed-height gs-modal-fixed-height-md"
      bodyClassName="flex min-h-0 flex-1 flex-col overflow-hidden p-0"
      footer={
        <>
          <Button
            variant="ghost"
            size="lg"
            disabled={submitting}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            variant="primary"
            size="lg"
            testId="create-group-submit-btn"
            disabled={!canSubmit}
            loading={submitting}
            onClick={() => void handleSubmit()}
          >
            创建群聊
          </Button>
        </>
      }
    >
      <form
        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs"
        onSubmit={(ev) => {
          ev.preventDefault();
          void handleSubmit();
        }}
      >
        <label className="block space-y-1.5">
          <span className="text-[11px] font-semibold text-[var(--muted-foreground,var(--gs-text-secondary))]">
            群聊名称 <span className="text-[var(--destructive,var(--gs-danger))]">*</span>
          </span>
          <input
            type="text"
            data-testid="create-group-title-input"
            value={title}
            maxLength={125}
            onChange={(e) => {
              setTitle(e.target.value);
              if (error) setError(null);
            }}
            placeholder="例如：M2 核心战斗协作"
            className="gs-input h-9 w-full rounded-[7px] px-3 text-[13px] text-[var(--foreground,var(--gs-text))] outline-none"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
            群说明（可选）
          </span>
          <input
            type="text"
            data-testid="create-group-desc-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="例如：围绕 WI-204 / WI-211 的合成数值与压测联动讨论"
            className="gs-input h-8 w-full rounded-[7px] px-3 text-[12px] text-[var(--foreground,var(--gs-text))] outline-none"
          />
        </label>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--muted-foreground,var(--gs-text-secondary))]">
              选择成员（已选 {selectedIds.length} / {selectableMembers.length}）
            </span>
          </div>
          {selectableMembers.length === 0 ? (
            <div className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-4 text-center text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              当前项目暂无可选成员，请先添加成员或机器人。
            </div>
          ) : (
            <div className="grid max-h-[220px] grid-cols-1 gap-1.5 overflow-y-auto pr-0.5 sm:grid-cols-2">
              {selectableMembers.map((member) => {
                const checked = selectedIds.includes(member.memberId);
                const isBot = isBotMemberKind(member.kind);
                return (
                  <button
                    key={member.memberId}
                    type="button"
                    aria-pressed={checked}
                    data-testid={`create-group-member-${member.memberId}`}
                    onClick={() => toggleMember(member.memberId)}
                    className={`flex h-[50px] items-center gap-2.5 rounded-[8px] border-0 px-2.5 text-left transition-colors ${
                      checked
                        ? "bg-[var(--surface-selected,var(--gs-surface-active))]"
                        : "bg-[var(--muted-fill,var(--gs-surface-elevated))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    }`}
                  >
                    <MemberAvatar
                      kind={member.kind}
                      avatar={member.avatar}
                      displayName={member.displayName}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                        {member.displayName}
                      </div>
                      <div className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {member.title || (isBot ? "AI 伙伴" : "协作成员")} ·{" "}
                        {isBot ? "Bot" : "人类"}
                      </div>
                    </div>
                    <span
                      aria-hidden="true"
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${
                        checked
                          ? "border-[var(--brand,var(--gs-accent))] bg-[var(--brand,var(--gs-accent))] text-[var(--primary-foreground,var(--gs-accent-fg))]"
                          : "border-[var(--input-border,var(--gs-border-strong))] bg-transparent"
                      }`}
                    >
                      {checked ? <StudioIcon name="check" size="xs" /> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-elevated))] px-3 py-2.5">
          <input
            type="checkbox"
            data-testid="create-group-mention-only"
            checked={mentionOnly}
            onChange={(e) => setMentionOnly(e.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 accent-[var(--brand,var(--gs-accent))]"
          />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-[11px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
              仅在被 @ 提及时通知并触发 Bot 回复
            </div>
            <div className="text-[11px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
              群聊主持规则：防止多个机器人互相无限回复造成额度浪费。
            </div>
          </div>
        </label>

        {titleTooLong ? (
          <div
            role="alert"
            data-testid="create-group-title-limit-hint"
            className="rounded-[7px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[11px] text-[var(--destructive,var(--gs-danger))]"
          >
            群聊名称不能超过 120 个字符
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            data-testid="create-group-error"
            className="rounded-[7px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[11px] text-[var(--destructive,var(--gs-danger))]"
          >
            {error}
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}
