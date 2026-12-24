import { useState } from "react";
import type { NeedsYouQueuePanePayload, RightDockPaneRenderContext } from "../../../lib/right-dock";
import type { NeedsYouItem } from "../../../lib/v3/needs-you";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { PresetAvatar } from "../avatar/PresetAvatar";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { EmptyState } from "../../ui/EmptyState";
import { StatusDot } from "../../ui/StatusDot";
import { useToast } from "../../ui/Toast";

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
export function NeedsYouQueuePane(
  _props: Partial<RightDockPaneRenderContext<NeedsYouQueuePanePayload>>,
) {
  const v3 = useOptionalWorkspaceV3();
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [freeTextById, setFreeTextById] = useState<Record<string, string>>({});

  const items = v3?.needsYouItems ?? [];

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
      className="flex h-full min-h-0 flex-1 flex-col bg-[var(--gs-bg)]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--gs-border)] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <StatusDot tone={items.length > 0 ? "warning" : "neutral"} size={7} />
          <span className="truncate text-[12.5px] font-semibold text-[var(--gs-text-strong)]">
            待我拍板
          </span>
          {items.length > 0 ? (
            <Badge tone="warning" size="sm">
              {items.length}
            </Badge>
          ) : null}
        </div>
        {v3 ? (
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="refresh"
            loading={v3.overviewLoading}
            onClick={() => {
              void Promise.allSettled([v3.refreshOverview(), v3.refreshOrgInbox()]);
            }}
          >
            刷新
          </Button>
        ) : null}
      </div>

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
              return (
                <Card
                  key={item.id}
                  padding="sm"
                  testId={`needs-you-item-${item.id}`}
                  className="flex flex-col gap-2"
                >
                  <div className="flex items-start gap-2">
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
                        <Badge tone="neutral" size="sm">
                          {SOURCE_LABELS[item.source]}
                        </Badge>
                      </div>
                      <div className="mt-0.5 text-[12.5px] font-semibold leading-5 text-[var(--gs-text-strong)]">
                        {item.title}
                      </div>
                    </div>
                  </div>

                  {item.summary ? (
                    <p className="text-[11.5px] leading-5 text-[var(--gs-text-muted)]">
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
                      className="h-7 rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 text-[11.5px] text-[var(--gs-text)] placeholder:text-[var(--gs-text-subtle)] outline-none focus:border-[var(--gs-accent)]"
                    />
                  ) : null}

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {item.options.length > 0 ? (
                      item.options.map((opt) => (
                        <Button
                          key={opt.value}
                          variant={
                            opt.tone === "primary"
                              ? "primary"
                              : opt.tone === "danger"
                                ? "danger"
                                : "secondary"
                          }
                          size="sm"
                          disabled={isBusy}
                          loading={isBusy}
                          onClick={() => void handleRespond(item, opt.value)}
                        >
                          {opt.label}
                        </Button>
                      ))
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => void handleRespond(item, "")}
                      >
                        提交
                      </Button>
                    )}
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
