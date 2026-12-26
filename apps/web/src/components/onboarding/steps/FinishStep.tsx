import {
  getOutputLanguageMeta,
  normalizeOutputLanguage,
} from "@gamestudio/protocol";
import { useStudio } from "../../../lib/store";
import { getStudioTheme } from "../../../lib/themes";
import { StudioIcon } from "../../icons";
import type { OnboardingStepProps } from "../types";

export function FinishStep({ summary, onGoToStep }: OnboardingStepProps) {
  const { user, studioTheme, studioThemeId, studioSettings } = useStudio();
  const effectiveTheme = summary.themeId
    ? getStudioTheme(summary.themeId as typeof studioThemeId)
    : studioTheme;
  const effectiveLanguage = getOutputLanguageMeta(
    normalizeOutputLanguage(
      summary.outputLanguage ?? studioSettings?.outputLanguage,
    ),
  );
  const poolEntries = studioSettings?.modelPool?.entries ?? [];
  const topEntry = poolEntries[0] ?? null;
  const providerLabel =
    topEntry?.providerId ||
    summary.selectedProviderId ||
    studioSettings?.dispatcherAgent ||
    "暂未配置";
  const modelLabel =
    topEntry?.modelId ||
    summary.selectedModelId ||
    studioSettings?.dispatcherModel ||
    "";
  const projectLabel = summary.createdProjectName || "稍后在工作台创建";

  return (
    <div data-testid="onboarding-step-finish" className="space-y-5 text-xs">
      <div className="flex flex-col items-center text-center space-y-2 pt-2">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--gs-surface-subtle)] text-[var(--gs-text-strong)]">
          <StudioIcon name="check-circle" size="xl" tone="success" />
        </div>
        <h3 className="text-[18px] font-semibold tracking-tight text-[var(--gs-text-strong)]">
          一切准备就绪
        </h3>
        <p className="text-[12px] gs-text-secondary max-w-md leading-relaxed">
          以下是本次初始化的配置摘要，点击「进入工作台」即可开始创作。
        </p>
      </div>

      <div
        data-testid="onboarding-summary-card"
        className="gs-settings-list divide-y divide-[var(--gs-border)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2 gs-text-muted">
            <StudioIcon name="user" size="sm" tone="muted" />
            <span>账户与安全</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[var(--gs-text)]">
              {user?.displayName ?? "制作人"}
            </span>
            <span className="font-mono text-[11px] gs-text-muted">
              @{user?.username ?? "admin"}
            </span>
            {user?.mustChangePassword ? (
              <span className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[11px]">
                仍为默认密码
              </span>
            ) : (
              <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[11px]">
                密码已更新
              </span>
            )}
            <button
              type="button"
              data-testid="onboarding-finish-edit-account"
              onClick={() => onGoToStep("account")}
              className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] underline-offset-2 hover:underline"
            >
              修改
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2 gs-text-muted">
            <StudioIcon name="cpu" size="sm" tone="muted" />
            <span>AI 执行环境</span>
          </div>
          <div className="flex items-center gap-2 text-right font-medium text-[var(--gs-text)]">
            <span>
              {poolEntries.length > 0 ? (
                <>
                  <span>已选 {poolEntries.length} 个模型</span>
                  <span className="ml-1.5 font-mono text-[11px] gs-text-muted">
                    首选 {providerLabel} / {modelLabel}
                  </span>
                </>
              ) : (
                <>
                  <span>{providerLabel}</span>
                  {modelLabel ? (
                    <span className="ml-1.5 font-mono text-[11px] gs-text-muted">
                      {modelLabel}
                    </span>
                  ) : null}
                </>
              )}
            </span>
            <button
              type="button"
              data-testid="onboarding-finish-edit-runtime"
              onClick={() => onGoToStep("runtime")}
              className="text-[11px] font-normal gs-text-muted hover:text-[var(--gs-text)] underline-offset-2 hover:underline"
            >
              修改
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2 gs-text-muted">
            <StudioIcon name="palette" size="sm" tone="muted" />
            <span>外观与语言</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-medium text-[var(--gs-text)]">
            <span>{effectiveTheme.label}</span>
            <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[11px]">
              {effectiveTheme.mode === "dark" ? "深色" : "浅色"}
            </span>
            <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[11px]">
              {effectiveLanguage.label}
            </span>
            <button
              type="button"
              data-testid="onboarding-finish-edit-appearance"
              onClick={() => onGoToStep("appearance")}
              className="ml-0.5 text-[11px] font-normal gs-text-muted hover:text-[var(--gs-text)] underline-offset-2 hover:underline"
            >
              修改
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2 gs-text-muted">
            <StudioIcon name="folder-plus" size="sm" tone="muted" />
            <span>首个项目</span>
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-medium text-[var(--gs-text)] truncate max-w-[260px]">
              {projectLabel}
            </span>
            <button
              type="button"
              data-testid="onboarding-finish-edit-project"
              onClick={() => onGoToStep("project")}
              className="shrink-0 text-[11px] gs-text-muted hover:text-[var(--gs-text)] underline-offset-2 hover:underline"
            >
              修改
            </button>
          </div>
        </div>
      </div>

      <div className="text-center text-[11px] gs-text-muted">
        之后随时可在「设置 → 通用 → 启动引导」中点击「重新运行启动引导」。
      </div>
    </div>
  );
}
