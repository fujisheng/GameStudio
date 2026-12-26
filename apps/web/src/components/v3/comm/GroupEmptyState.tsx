import { UnifiedChatHeader } from "../../chat/UnifiedChatHeader";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";

export interface GroupEmptyStateProps {
  onCreateGroup: () => void;
}

/**
 * UI v7 群聊默认空态视图（统一 48px UnifiedChatHeader + 无边框沉静居中空态）。
 */
export function GroupEmptyState({ onCreateGroup }: GroupEmptyStateProps) {
  return (
    <div
      data-testid="comm-group-empty-state"
      className="flex h-full min-h-0 flex-1 flex-col bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <UnifiedChatHeader
        testId="group-empty-header"
        title="群聊"
        subtitle="协作讨论组"
      />

      <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-10">
        <div className="flex w-full max-w-[440px] flex-col items-center text-center">
          <div
            aria-hidden="true"
            className="flex h-12 w-12 items-center justify-center rounded-[12px] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            <StudioIcon name="message-square-plus" size="lg" />
          </div>
          <h3 className="mt-4 text-[16px] font-semibold leading-[24px] text-[var(--foreground,var(--gs-text-strong))]">
            还没有创建群聊
          </h3>
          <p className="mt-2 max-w-[380px] text-[13px] leading-[20px] text-balance text-[var(--muted-foreground,var(--gs-text-muted))]">
            按专题创建群聊，与多位成员和 AI 协作讨论。
            <br />
            Solo 项目可直接在左侧发起 1v1 会话。
          </p>
          <div className="mt-6">
            <Button
              variant="primary"
              size="lg"
              testId="comm-empty-create-group-btn"
              className="h-[32px] px-4"
              onClick={onCreateGroup}
            >
              新建群聊
            </Button>
          </div>
          <p className="mt-5 text-[12px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            支持仅 @ 提及触发 Bot 回复，避免无意义刷屏。
          </p>
        </div>
      </div>
    </div>
  );
}
