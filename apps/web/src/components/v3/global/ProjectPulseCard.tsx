import type { StudioOverviewProjectCard } from "@gamestudio/protocol";
import { PresetAvatar } from "../avatar/PresetAvatar";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { ProgressBar } from "../../ui/ProgressBar";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";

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

const PRIORITY_BADGE_TONE: Record<string, "danger" | "warning" | "neutral"> = {
  p0: "danger",
  p1: "warning",
  p2: "neutral",
  p3: "neutral",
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
        : pulse.runningCount > 0
          ? "accent"
          : "neutral";
  const engineLabel = ENGINE_LABELS[pulse.engineType] ?? pulse.engineType;
  const snippetTime = formatRelativeTime(directorSnippet?.at);

  return (
    <Card
      padding="md"
      testId={`project-pulse-card-${projectId}`}
      className="flex flex-col gap-3 transition-colors hover:border-[var(--gs-border-strong)]"
    >
      {/* Header */}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <StatusDot
            tone={healthMeta.tone}
            size={8}
            pulse={healthMeta.pulse && pulse.runningCount > 0}
            label={healthMeta.label}
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold leading-5 text-[var(--gs-text-strong)]">
              {pulse.name || pulse.projectName}
            </div>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--gs-text-muted)]">
              <span className="whitespace-nowrap">{engineLabel}</span>
              {pulse.runningCount > 0 ? (
                <>
                  <span>·</span>
                  <span className="whitespace-nowrap tabular-nums">{pulse.runningCount} 运行中</span>
                </>
              ) : null}
            </div>
          </div>
        </div>
        <div className="shrink-0">
          {effectiveNeedsYouCount > 0 ? (
            <Badge tone="warning" size="md" testId={`project-pulse-needs-${projectId}`}>
              <span className="whitespace-nowrap">待拍板 {effectiveNeedsYouCount}</span>
            </Badge>
          ) : (
            <Badge tone="neutral" size="sm">
              <span className="whitespace-nowrap">{healthMeta.label}</span>
            </Badge>
          )}
        </div>
      </div>

      {/* Milestone progress */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 text-[11.5px]">
          <span className="min-w-0 truncate text-[var(--gs-text-secondary,var(--gs-text))]">
            {milestone ? milestone.title : pulse.activeGoal || "当前进度"}
          </span>
          <span className="shrink-0 tabular-nums font-medium text-[var(--gs-text-muted)]">
            {progressPct}%
          </span>
        </div>
        <ProgressBar
          value={progressPct}
          tone={progressTone}
          size="md"
          label={`${pulse.name || pulse.projectName} 进度`}
        />
      </div>

      {/* Key item (expanded clearly in attention view or compact summary) */}
      {keyItem ? (
        <div
          className={`flex items-start gap-2 rounded-lg bg-[var(--gs-surface-subtle)] px-2.5 ${
            expandedAttention ? "py-2.5" : "py-1.5"
          }`}
        >
          <Badge tone={PRIORITY_BADGE_TONE[keyItem.priority] ?? "neutral"} size="sm">
            {keyItem.priority.toUpperCase()}
          </Badge>
          <span className="shrink-0 font-mono text-[11px] text-[var(--gs-text-muted)]">
            {keyItem.key}
          </span>
          <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--gs-text-strong)]">
            {keyItem.title}
          </span>
        </div>
      ) : null}

      {/* Director snippet */}
      {directorSnippet?.text ? (
        <p className="line-clamp-2 text-[12px] leading-5 text-[var(--gs-text-muted)]">
          {directorSnippet.text}
          {snippetTime ? (
            <span className="ml-1.5 text-[11px] text-[var(--gs-text-subtle)]">
              {snippetTime}
            </span>
          ) : null}
        </p>
      ) : (
        <p className="text-[12px] leading-5 text-[var(--gs-text-subtle)]">
          暂无最新汇报
        </p>
      )}

      {/* Footer: running member avatars + actions */}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex min-w-0 items-center gap-1.5">
          {runningMembers.length > 0 ? (
            <>
              <div className="flex items-center -space-x-1.5">
                {runningMembers.slice(0, 4).map((m) => (
                  <PresetAvatar
                    key={m.memberId}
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
                ))}
              </div>
              <span className="text-[11px] text-[var(--gs-text-muted)] tabular-nums">
                {runningMembers.length > 4 ? `+${runningMembers.length - 4}` : null}
              </span>
            </>
          ) : (
            <span className="text-[11px] text-[var(--gs-text-subtle)]">无运行中成员</span>
          )}
          {card.todaySpendUsd !== null && card.todaySpendUsd !== undefined ? (
            <span className="ml-1 text-[11px] tabular-nums text-[var(--gs-text-subtle)]">
              今日 ${card.todaySpendUsd.toFixed(2)}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onEnterComm(projectId)}
          >
            进入沟通
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onEnterBoard(projectId)}
          >
            进入看板
          </Button>
        </div>
      </div>
    </Card>
  );
}
