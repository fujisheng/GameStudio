import type { StudioOverviewProjectCard } from "@gamestudio/protocol";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { PriorityMicroText } from "../../board/WorkItemCard";
import { PresetAvatar } from "../avatar/PresetAvatar";
import { Card } from "../../ui/Card";
import { IconActionButton } from "../../ui/IconActionButton";
import { InlineMenu } from "../pages/PageHeader";
import { ProgressBar } from "../../ui/ProgressBar";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import {
  getProjectBadgeToneClass,
  getProjectInitial,
} from "../shell/ProjectSwitcherPopover";

const ENGINE_LABELS: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具/其他",
};

const HEALTH_DOT: Record<
  StudioOverviewProjectCard["health"],
  { tone: StatusDotTone; label: string; pulse?: boolean }
> = {
  attention: { tone: "warning", label: "需关注" },
  risk: { tone: "danger", label: "有风险" },
  normal: { tone: "success", label: "运行正常", pulse: true },
  idle: { tone: "neutral", label: "空闲" },
};

function formatRelativeTime(ts?: number | null): string | null {
  if (!ts || !Number.isFinite(ts)) return null;
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return `${Math.floor(diffSec / 86_400)} 天前`;
}

export interface ProjectPulseCardProps {
  card: StudioOverviewProjectCard;
  expandedAttention?: boolean;
  needsYouCountOverride?: number;
  onEnterBoard: (projectId: string) => void;
  onEnterComm: (projectId: string) => void;
}

export function ProjectPulseCard({
  card,
  expandedAttention = false,
  needsYouCountOverride,
  onEnterBoard,
  onEnterComm,
}: ProjectPulseCardProps) {
  const rightDock = useOptionalRightDockActions();
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const { pulse, milestone, keyItem, directorSnippet, runningMembers, needsYouCount, health } =
    card;
  const effectiveNeedsYouCount = needsYouCountOverride ?? needsYouCount;
  const projectId = pulse.projectId || pulse.id;
  const healthMeta = HEALTH_DOT[health];
  const progressPct =
    milestone?.progressPct ??
    (pulse.totalCount > 0 ? Math.round((pulse.doneCount / pulse.totalCount) * 100) : 0);
  const progressTone =
    health === "risk"
      ? "danger"
      : health === "attention"
        ? "warning"
        : health === "normal" || pulse.runningCount > 0
          ? "success"
          : "neutral";
  const engineLabel = ENGINE_LABELS[pulse.engineType] ?? pulse.engineType;
  const snippetTime = formatRelativeTime(directorSnippet?.at);

  const projectName = pulse.name || pulse.projectName || pulse.slug || "未命名项目";
  const projectInitial = getProjectInitial({ name: projectName, slug: pulse.slug || projectId });
  const badgeToneClass = getProjectBadgeToneClass(projectId);

  return (
    <Card
      padding="md"
      interactive
      testId={`project-pulse-card-${projectId}`}
      onClick={() => onEnterBoard(projectId)}
      className="gs-v2-proj-card gs-squircle flex h-full flex-col gap-3"
    >
      {/* Header */}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            aria-hidden="true"
            data-testid={`project-pulse-avatar-${projectId}`}
            data-avatar-shape="circle"
            className={`gs-v2-proj-badge gs-v2-proj-badge-lg rounded-full ${badgeToneClass}`}
          >
            {projectInitial}
          </span>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              data-testid={`project-pulse-open-${projectId}`}
              onClick={(e) => {
                e.stopPropagation();
                onEnterBoard(projectId);
              }}
              className="block max-w-full truncate text-left text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))] hover:text-[var(--brand,var(--gs-accent-text))]"
            >
              {projectName}
            </button>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {effectiveNeedsYouCount > 0 && (health === "risk" || pulse.runningCount > 0) ? (
                <StatusDot
                  tone={health === "risk" ? "danger" : "success"}
                  size={6}
                  pulse={pulse.runningCount > 0}
                  label={health === "risk" ? "有风险" : "运行中"}
                />
              ) : null}
              <span className="whitespace-nowrap">{engineLabel}</span>
              {pulse.runningCount > 0 ? (
                <>
                  <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                  <span className="whitespace-nowrap tabular-nums">{pulse.runningCount} 运行中</span>
                </>
              ) : null}
            </div>
          </div>
        </div>
        <div className="shrink-0">
          {effectiveNeedsYouCount > 0 ? (
            <button
              type="button"
              data-testid={`project-pulse-needs-${projectId}`}
              onClick={(e) => {
                e.stopPropagation();
                (rightDock?.openRightDockPane ?? studio?.openRightDockPane)?.({
                  kind: "needs_you_queue",
                  title: "待我拍板",
                  payload: { projectId },
                });
              }}
              className="inline-flex h-[24px] items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 text-[11px] font-medium leading-[15px] text-[var(--warning,var(--gs-warning))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <StatusDot tone="warning" size={6} />
              <span className="whitespace-nowrap tabular-nums">待拍板 {effectiveNeedsYouCount}</span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              <StatusDot
                tone={healthMeta.tone}
                size={6}
                pulse={healthMeta.pulse && pulse.runningCount > 0}
                label={healthMeta.label}
              />
              <span className="whitespace-nowrap">{healthMeta.label}</span>
            </span>
          )}
        </div>
      </div>

      {/* Milestone progress */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span className="min-w-0 truncate text-[var(--muted-foreground,var(--gs-text-secondary))]">
            {milestone ? milestone.title : pulse.activeGoal || "当前进度"}
          </span>
          <span className="shrink-0 tabular-nums font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
            {progressPct}%
          </span>
        </div>
        <ProgressBar
          value={progressPct}
          tone={progressTone}
          size="md"
          label={`${projectName} 进度`}
        />
      </div>

      {/* Key item (clickable -> work_item in right dock) */}
      {keyItem ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            (rightDock?.openRightDockPane ?? studio?.openRightDockPane)?.({
              kind: "work_item",
              title: keyItem.title,
              payload: { projectId, itemId: keyItem.id },
            });
          }}
          className={`flex w-full items-center gap-2 rounded-[6px] border-0 bg-transparent px-1.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] ${
            expandedAttention ? "py-1.5" : "py-1"
          }`}
        >
          <PriorityMicroText priority={keyItem.priority} />
          <span className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
            {keyItem.key}
          </span>
          <span className="min-w-0 flex-1 truncate text-[12px] leading-4 text-[var(--foreground,var(--gs-text-strong))]">
            {keyItem.title}
          </span>
        </button>
      ) : null}

      {/* Director snippet */}
      {directorSnippet?.text ? (
        <p className="line-clamp-2 text-[12px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          {directorSnippet.text}
          {snippetTime ? (
            <>
              <span
                aria-hidden="true"
                className="mx-1.5 text-[var(--faint-foreground,var(--gs-text-subtle))]"
              >
                ·
              </span>
              <span className="text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                {snippetTime}
              </span>
            </>
          ) : null}
        </p>
      ) : (
        <p className="gs-p5-pulse-empty-snippet text-[11px] leading-[18px]">
          暂无最新汇报
        </p>
      )}

      {/* Footer: running member avatars + actions */}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 gs-hairline-t pt-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {runningMembers.length > 0 ? (
            <>
              <div className="flex items-center -space-x-1.5">
                {runningMembers.slice(0, 4).map((m) => (
                  <span
                    key={m.memberId}
                    className="inline-flex rounded-full ring-2 ring-[var(--surface,var(--gs-card))]"
                  >
                    <PresetAvatar
                      presetId={
                        typeof m.avatar?.presetId === "string"
                          ? m.avatar.presetId
                          : typeof m.avatar?.avatarId === "string"
                            ? m.avatar.avatarId
                            : "b02"
                      }
                      tone={typeof m.avatar?.tone === "string" ? m.avatar.tone : undefined}
                      kind={m.kind === "bot" ? "bot" : "human"}
                      size={20}
                      alt={m.displayName}
                    />
                  </span>
                ))}
              </div>
              <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                {runningMembers.length > 4 ? `+${runningMembers.length - 4}` : null}
              </span>
            </>
          ) : (
            <span className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">无运行中成员</span>
          )}
          {card.todaySpendUsd !== null && card.todaySpendUsd !== undefined ? (
            <span className="ml-1 text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
              今日 ${card.todaySpendUsd.toFixed(2)}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
          <IconActionButton
            icon="message"
            label="进入沟通"
            testId={`project-pulse-comm-${projectId}`}
            onClick={() => onEnterComm(projectId)}
          />
          <InlineMenu
            align="end"
            trigger={(tp) => (
              <IconActionButton
                {...tp}
                icon="more-horizontal"
                label="更多项目操作"
                testId={`project-pulse-more-${projectId}`}
              />
            )}
            items={[
              {
                id: "board",
                label: "进入看板",
                icon: "kanban",
                onSelect: () => onEnterBoard(projectId),
              },
              {
                id: "comm",
                label: "进入沟通",
                icon: "message",
                onSelect: () => onEnterComm(projectId),
              },
              {
                id: "overview",
                label: "辅助面板打开运行中控台",
                icon: "grid-overview",
                onSelect: () =>
                  (rightDock?.openRightDockPane ?? studio?.openRightDockPane)?.({
                    kind: "project_overview",
                    payload: { projectId },
                  }),
              },
              {
                id: "preview",
                label: "辅助面板打开游戏预览",
                icon: "gamepad",
                onSelect: () =>
                  (rightDock?.openRightDockPane ?? studio?.openRightDockPane)?.({
                    kind: "game_preview",
                    payload: { projectId, mode: null },
                  }),
              },
              {
                id: "team",
                label: "团队设置",
                icon: "users",
                onSelect: () => {
                  if (v3?.isAllProjectsScope) {
                    (rightDock?.openRightDockPane ?? studio?.openRightDockPane)?.({
                      kind: "project_overview",
                      payload: { projectId },
                    });
                    return;
                  }
                  studio?.openProjectView?.(projectId, "team", { navigationMode: "drill" });
                },
              },
            ]}
          />
        </div>
      </div>
    </Card>
  );
}
