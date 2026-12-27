import { useMemo, useState } from "react";
import type { NeedsYouQueuePanePayload, RightDockPaneRenderContext } from "../../../lib/right-dock";
import {
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
} from "../../../lib/v3/inbox-sections";
import {
  filterVisibleNeedsYouItems,
  type NeedsYouItem,
} from "../../../lib/v3/needs-you";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { PresetAvatar } from "../avatar/PresetAvatar";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { EmptyState } from "../../ui/EmptyState";
import { IconActionButton } from "../../ui/IconActionButton";
import { InlineMenu } from "../pages/PageHeader";
import { useToast } from "../../ui/Toast";
import {
  dispatchRightDockOpenMain,
  useRegisterRightDockShell,
} from "../../right-dock/RightDockShellBridge";

const SOURCE_LABELS: Record<NeedsYouItem["source"], string> = {
  work_item: "工作项",
  dispatch_decision: "调度决策",
  org_message: "协作提醒",
  org_proposal: "成员提议",
  evolution: "自进化",
  gate: "门禁",
  blocker: "阻塞",
};

/**
 * UI v3 右栏「待我拍板」跨项目队列面板（needs_you_queue）。
 * 数据来自 WorkspaceV3Context.needsYouItems（归并去重按 createdAt 降序），支持原地选择答复。
 */
export function NeedsYouQueuePane({
  tab,
  openPane,
  closeTab,
}: Partial<RightDockPaneRenderContext<NeedsYouQueuePanePayload>>) {
  const v3 = useOptionalWorkspaceV3();
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [freeTextById, setFreeTextById] = useState<Record<string, string>>({});
  const snoozedIds = useSnoozedInboxIds();
  const pendingHiddenIds = usePendingHiddenInboxIds();

  const items = useMemo(
    () =>
      filterVisibleNeedsYouItems(
        v3?.visibleNeedsYouItems ?? v3?.needsYouItems ?? [],
        { snoozedIds, pendingHiddenIds },
      ),
    [pendingHiddenIds, snoozedIds, v3?.needsYouItems, v3?.visibleNeedsYouItems],
  );

  useRegisterRightDockShell(tab?.id, {
    openInMain: {
      label: "在收件箱打开全部待办",
      onClick: () => {
        dispatchRightDockOpenMain({ target: "triage" });
        closeTab?.();
      },
    },
    onRefresh: v3
      ? () => void Promise.allSettled([v3.refreshOverview(), v3.refreshOrgInbox()])
      : null,
    refreshing: Boolean(v3?.overviewLoading),
  });

  const handleOpenItemDetail = (item: NeedsYouItem) => {
    if (!openPane) return;
    if (item.source === "work_item" && item.rawEntityId && item.projectId) {
      openPane({
        kind: "work_item",
        fromRightDock: true,
        title: item.title,
        payload: { projectId: item.projectId, itemId: item.rawEntityId },
      });
      return;
    }
    if (item.source === "blocker" && item.taskId) {
      openPane({
        kind: "dag_task",
        fromRightDock: true,
        title: item.title,
        payload: { projectId: item.projectId, taskId: item.taskId },
      });
      return;
    }
    if (
      (item.source === "dispatch_decision" || item.source === "gate" || item.source === "blocker") &&
      item.rawEntityId
    ) {
      openPane({
        kind: "task_report",
        fromRightDock: true,
        title: item.title,
        payload: { projectId: item.projectId, taskId: item.rawEntityId },
      });
      return;
    }
    if (item.source === "org_message" && item.rawEntityId && item.projectId) {
      openPane({
        kind: "org_thread",
        fromRightDock: true,
        title: item.title,
        payload: {
          projectId: item.projectId,
          threadId: item.threadId ?? item.rawEntityId,
          rootMessageId: item.rawEntityId,
        },
      });
      return;
    }
    openPane({
      kind: "project_overview",
      fromRightDock: true,
      payload: { projectId: item.projectId },
    });
  };

  const handleRespond = async (item: NeedsYouItem, choice: string) => {
    setBusyId(item.id);
    try {
      const note = freeTextById[item.id]?.trim();
      await item.respond(choice, note || undefined);
      setFreeTextById((prev) => {
        if (!(item.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
      toast.success("已提交答复", { description: item.title });
    } catch (err) {
      toast.error("提交失败", {
        description: err instanceof Error ? err.message : "请稍后重试",
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      data-testid="needs-you-queue-pane"
      className="flex h-full min-h-0 flex-1 flex-col bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {items.length === 0 ? (
          <EmptyState
            size="sm"
            icon="check-circle"
            title="暂无待拍板事项"
            description="所有项目的决策与审批都会汇总在这里，你可以原地处理。"
          />
        ) : (
          <div className="flex flex-col gap-2.5">
            {items.map((item) => {
              const isBusy = busyId === item.id;
              const primaryOpt = item.options.find((o) => o.tone === "primary") ?? item.options[0] ?? null;
              const secondaryOpts = primaryOpt
                ? item.options.filter((o) => o.value !== primaryOpt.value)
                : [];
              return (
                <Card
                  key={item.id}
                  padding="sm"
                  variant="default"
                  testId={`needs-you-item-${item.id}`}
                  className="gs-ring-hairline gs-squircle flex flex-col gap-2 border-0"
                >
                  <button
                    type="button"
                    data-testid={`needs-you-open-${item.id}`}
                    onClick={() => handleOpenItemDetail(item)}
                    className="flex w-full items-start gap-2 rounded-md text-left transition hover:opacity-85"
                  >
                    <PresetAvatar
                      presetId={item.avatarPresetId ?? "b01"}
                      kind="bot"
                      size={24}
                      alt={item.projectName}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--gs-text-muted)]">
                        <span className="truncate font-medium text-[var(--gs-text-secondary,var(--gs-text))]">
                          {item.projectName}
                        </span>
                        {item.itemKey ? (
                          <span className="font-mono">{item.itemKey}</span>
                        ) : null}
                        <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          · {SOURCE_LABELS[item.source]}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[13px] font-semibold leading-5 text-[var(--gs-text-strong)] hover:underline">
                        {item.title}
                      </div>
                    </div>
                  </button>

                  {item.summary ? (
                    <p className="text-[12px] leading-5 text-[var(--gs-text-muted)]">
                      {item.summary}
                    </p>
                  ) : null}

                  {item.source === "work_item" || item.source === "dispatch_decision" ? (
                    <input
                      type="text"
                      value={freeTextById[item.id] ?? ""}
                      onChange={(ev) =>
                        setFreeTextById((prev) => ({
                          ...prev,
                          [item.id]: ev.target.value,
                        }))
                      }
                      placeholder="可选补充说明…"
                      className="gs-input h-7 rounded-[7px] px-2 text-[12px]"
                    />
                  ) : null}

                  <div className="flex items-center gap-1.5 pt-0.5">
                    {primaryOpt ? (
                      <Button
                        variant={primaryOpt.tone === "danger" ? "danger" : "ghost"}
                        size="sm"
                        disabled={isBusy}
                        loading={isBusy}
                        className={
                          primaryOpt.tone === "danger"
                            ? undefined
                            : "bg-[var(--surface-hover,var(--gs-surface-subtle))] hover:bg-[var(--surface-selected,var(--gs-surface-hover))]"
                        }
                        onClick={() => void handleRespond(item, primaryOpt.value)}
                      >
                        {primaryOpt.label}
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={isBusy}
                        className="bg-[var(--surface-hover,var(--gs-surface-subtle))] hover:bg-[var(--surface-selected,var(--gs-surface-hover))]"
                        onClick={() => void handleRespond(item, "")}
                      >
                        提交
                      </Button>
                    )}
                    {secondaryOpts.length > 0 ? (
                      <InlineMenu
                        align="start"
                        trigger={(tp) => (
                          <IconActionButton
                            {...tp}
                            icon="more-horizontal"
                            label="更多拍板选项"
                            testId={`needs-you-more-${item.id}`}
                          />
                        )}
                        items={[
                          ...secondaryOpts.map((opt) => ({
                            id: opt.value,
                            label: opt.label,
                            tone: opt.tone === "danger" ? ("danger" as const) : ("default" as const),
                            disabled: isBusy,
                            onSelect: () => void handleRespond(item, opt.value),
                          })),
                          {
                            id: "open-detail",
                            label: "查看完整详情",
                            icon: "external-link",
                            onSelect: () => handleOpenItemDetail(item),
                          },
                        ]}
                      />
                    ) : null}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
