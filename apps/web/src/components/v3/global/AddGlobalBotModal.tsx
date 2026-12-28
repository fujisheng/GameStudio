import { useEffect, useState } from "react";
import type { ProjectOrgMember } from "@gamestudio/protocol";
import { api, STUDIO_GLOBAL_SCOPE_ID } from "../../../lib/api";
import { notifyCommThreadsChanged } from "../../../lib/api-v3/threads";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { StudioSelect } from "../../ui/StudioSelect";
import type { StudioSelectOption } from "../../../lib/select-controls";

export interface AddGlobalBotModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (member: ProjectOrgMember) => void;
}

const BEHAVIOR_PROFILE_OPTIONS: ReadonlyArray<StudioSelectOption> = [
  { value: "coordinator", label: "协调总控", hint: "拆解跨项目目标并协调成员" },
  { value: "specialist", label: "专家协作者", hint: "提供专业领域分析与建议" },
  { value: "reviewer", label: "审核把关", hint: "审查方案质量与风险边界" },
  { value: "contributor", label: "常规协作", hint: "参与群聊讨论与信息整理" },
  { value: "observer", label: "静默观察", hint: "仅在被 @ 提及时响应" },
];

/**
 * 固定高度内部滚动的新建全局机器人弹框（Quiet Style v4，零原生 select）。
 */
export function AddGlobalBotModal({
  open,
  onClose,
  onCreated,
}: AddGlobalBotModalProps) {
  const [displayName, setDisplayName] = useState("");
  const [title, setTitle] = useState("");
  const [behaviorProfile, setBehaviorProfile] = useState("specialist");
  const [charterMd, setCharterMd] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDisplayName("");
    setTitle("");
    setBehaviorProfile("specialist");
    setCharterMd("");
    setSubmitting(false);
    setError(null);
  }, [open]);

  const trimmedName = displayName.trim();
  const canSubmit = !submitting && trimmedName.length > 0 && trimmedName.length <= 80;

  const handleSubmit = async () => {
    if (!trimmedName) {
      setError("请填写机器人名称");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.createGlobalOrgMember({
        kind: "bot",
        displayName: trimmedName,
        title: title.trim() || undefined,
        behaviorProfile,
        charterMd: charterMd.trim() || undefined,
      });
      notifyCommThreadsChanged(STUDIO_GLOBAL_SCOPE_ID);
      onCreated?.(res.member);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加全局机器人失败");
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
      title="添加全局机器人"
      description="创建可跨项目参与会话与全局群聊的 AI 协作机器人"
      size="md"
      testId="add-global-bot-modal"
      dismissOnScrim={!submitting}
      dismissOnEscape={!submitting}
      className="gs-modal-fixed-height gs-modal-fixed-height-md"
      bodyClassName="flex min-h-0 flex-1 flex-col overflow-hidden p-0"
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
            机器人名称 <span className="text-[var(--destructive,var(--gs-danger))]">*</span>
          </span>
          <input
            type="text"
            data-testid="add-global-bot-name-input"
            value={displayName}
            maxLength={80}
            onChange={(e) => {
              setDisplayName(e.target.value);
              if (error) setError(null);
            }}
            placeholder="例如：架构顾问 Bot"
            className="gs-input h-9 w-full rounded-[7px] px-3 text-[13px] text-[var(--foreground,var(--gs-text))] outline-none"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
            岗位头衔（可选）
          </span>
          <input
            type="text"
            data-testid="add-global-bot-title-input"
            value={title}
            maxLength={80}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：跨项目技术统筹"
            className="gs-input h-8 w-full rounded-[7px] px-3 text-[12px] text-[var(--foreground,var(--gs-text))] outline-none"
          />
        </label>

        <div className="space-y-1.5">
          <span className="block text-[11px] font-semibold text-[var(--muted-foreground,var(--gs-text-secondary))]">
            协作行为定位
          </span>
          <StudioSelect
            value={behaviorProfile}
            onChange={setBehaviorProfile}
            options={BEHAVIOR_PROFILE_OPTIONS}
            ariaLabel="协作行为定位"
            testId="add-global-bot-profile-select"
          />
        </div>

        <label className="block space-y-1.5">
          <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
            角色章程 / 职责说明（可选）
          </span>
          <textarea
            data-testid="add-global-bot-charter-input"
            value={charterMd}
            rows={4}
            onChange={(e) => setCharterMd(e.target.value)}
            placeholder="描述该机器人在跨项目讨论中的职责范围、沟通偏好与禁止事项"
            className="gs-input w-full resize-none rounded-[7px] px-3 py-2 text-[12px] leading-5 text-[var(--foreground,var(--gs-text))] outline-none"
          />
        </label>

        {error ? (
          <div
            role="alert"
            data-testid="add-global-bot-error"
            className="rounded-[7px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[11px] text-[var(--destructive,var(--gs-danger))]"
          >
            {error}
          </div>
        ) : null}
      </form>

      <div className="flex shrink-0 items-center justify-end gap-2 gs-hairline-t px-5 py-3">
        <Button variant="ghost" size="lg" disabled={submitting} onClick={onClose}>
          取消
        </Button>
        <Button
          variant="primary"
          size="lg"
          testId="add-global-bot-submit-btn"
          disabled={!canSubmit}
          loading={submitting}
          onClick={() => void handleSubmit()}
        >
          添加机器人
        </Button>
      </div>
    </Dialog>
  );
}
