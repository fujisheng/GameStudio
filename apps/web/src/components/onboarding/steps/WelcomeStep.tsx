import { StudioIcon } from "../../icons";
import type { OnboardingStepProps } from "../types";

const OVERVIEW_ITEMS = [
  {
    icon: "kanban" as const,
    title: "看板驱动",
    desc: "以项目看板为主视界，需求、进行中与验收状态一眼看清。",
  },
  {
    icon: "users" as const,
    title: "AI 团队",
    desc: "总控与各专业 Bot 分工协作，独立沟通频道随时查看进度。",
  },
  {
    icon: "check-circle" as const,
    title: "你只拍板",
    desc: "关键决策与发布审批交由你确认，其余执行自动推进。",
  },
];

export function WelcomeStep(_props: OnboardingStepProps) {
  return (
    <div
      data-testid="onboarding-step-welcome"
      className="flex flex-col items-center text-center py-4 sm:py-6 space-y-6"
    >
      {/* Neutral foreground-only brand emblem (independent of external .gs-brand-mark CSS) */}
      <div
        data-testid="onboarding-brand-mark"
        className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text-strong)]"
      >
        <StudioIcon name="brand-mark" size="2xl" />
      </div>

      <div className="max-w-lg space-y-2.5">
        <h2 className="text-[22px] sm:text-[26px] font-semibold tracking-[-0.025em] text-[var(--gs-text-strong)]">
          欢迎使用 GameStudio
        </h2>
        <p className="text-xs sm:text-[13px] gs-text-secondary leading-relaxed">
          AI 原生游戏协同创作工作台。我们为你准备了一套简短的初始化向导，约 1 分钟即可进入工作状态。
        </p>
      </div>

      <div className="grid w-full gap-3 sm:grid-cols-3 text-left">
        {OVERVIEW_ITEMS.map((item) => (
          <div
            key={item.title}
            className="rounded-xl bg-[var(--gs-surface-subtle)] p-4 space-y-2 min-w-0"
          >
            <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--gs-surface)] text-[var(--gs-text)]">
              <StudioIcon name={item.icon} size="md" />
            </div>
            <div className="text-xs font-semibold text-[var(--gs-text)]">
              {item.title}
            </div>
            <p className="text-[11px] gs-text-muted leading-relaxed">
              {item.desc}
            </p>
          </div>
        ))}
      </div>

      <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--gs-surface-subtle)] px-3.5 py-1.5 text-[11px] gs-text-muted">
        <StudioIcon name="info" size="xs" tone="muted" className="shrink-0" />
        <span>所有配置均已预设默认值，随时可跳过或稍后在「设置 → 通用」重新运行。</span>
      </div>
    </div>
  );
}
