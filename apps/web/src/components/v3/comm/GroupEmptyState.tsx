import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";

export interface GroupEmptyStateProps {
  onCreateGroup: () => void;
}

/**
 * UI v3 群聊默认空态视图（对齐 core-comm-groups-empty.svg）。
 */
export function GroupEmptyState({ onCreateGroup }: GroupEmptyStateProps) {
  return (
    <div
      data-testid="comm-group-empty-state"
      className="flex h-full min-h-0 flex-1 flex-col bg-[var(--gs-surface)]"
    >
      <div
        data-v3-title-row="true"
        className="flex h-[54px] shrink-0 items-center gap-2.5 border-b border-[var(--gs-border)] px-5"
      >
        <h2 className="text-[14.5px] font-semibold text-[var(--gs-text-strong)]">
          群聊
        </h2>
        <span className="truncate text-[11px] text-[var(--gs-text-muted)]">
          默认无群聊 · 按需创建协作讨论组
        </span>
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <Card
          padding="lg"
          className="flex w-full max-w-[490px] flex-col items-center rounded-[12px] px-8 py-9 text-center"
        >
          <div
            aria-hidden="true"
            className="flex h-[54px] w-[54px] items-center justify-center rounded-[14px] border border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] text-[22px] font-medium text-[var(--gs-text-muted)]"
          >
            #
          </div>
          <h3 className="mt-4 text-[16px] font-semibold text-[var(--gs-text-strong)]">
            还没有创建群聊
          </h3>
          <p className="mt-2 max-w-[380px] text-[11.5px] leading-5 text-[var(--gs-text-muted)]">
            GameStudio 默认不自动建群，避免无意义消息打扰。需要多人与 AI 成员联合讨论某专题时，随时创建一个群。
          </p>
          <div className="mt-5">
            <Button
              variant="primary"
              size="lg"
              testId="comm-empty-create-group-btn"
              onClick={onCreateGroup}
            >
              + 新建群聊
            </Button>
          </div>
          <div className="my-5 h-px w-full bg-[var(--gs-border)]" />
          <div className="space-y-1.5 text-[10px] text-[var(--gs-text-subtle)]">
            <div>常用群聊建议：M2 核心战斗协作 · 出包前验收 · 数值评审</div>
            <div>Solo 项目无需建群，直接在左侧与单个成员 1v1 沟通即可</div>
          </div>
        </Card>
      </div>
    </div>
  );
}
