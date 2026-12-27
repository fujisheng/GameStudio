import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createDefaultOnboardingSteps,
  type OnboardingStepStatus,
  type OnboardingSummary,
} from "@gamestudio/protocol";
import { useBackOverlay } from "../../lib/back-overlay-registry";
import { isWindowsElectronRuntime } from "../../lib/runtime";
import { useStudio } from "../../lib/store";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { StudioIcon } from "../icons";
import { SystemThemeSync } from "../v3/settings/SystemThemeSync";
import { getResolvedOnboardingSteps } from "./registry";
import type { OnboardingBeforeNextHandler } from "./types";

export function OnboardingWizard() {
  const {
    onboardingState,
    onboardingOpen,
    updateOnboarding,
    createProjectModalOpen,
    openProjectChat,
    studioThemeId,
  } = useStudio();

  const steps = useMemo(() => getResolvedOnboardingSteps(), []);
  const workspaceV3 = useOptionalWorkspaceV3();
  const isWindowsElectron = isWindowsElectronRuntime();

  const resolveInitialStepIndex = useCallback(() => {
    const savedId = onboardingState?.currentStep;
    if (!savedId) return 0;
    const idx = steps.findIndex((s) => s.id === savedId);
    return idx >= 0 ? idx : 0;
  }, [onboardingState?.currentStep, steps]);

  const [activeIndex, setActiveIndex] = useState<number>(resolveInitialStepIndex);
  const [stepsState, setStepsState] = useState<Record<string, OnboardingStepStatus>>(
    () => ({
      ...createDefaultOnboardingSteps(),
      ...(onboardingState?.steps ?? {}),
    }),
  );
  const [summary, setSummary] = useState<OnboardingSummary>(
    () => ({ ...(onboardingState?.summary ?? {}) }),
  );
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [skipConfirmOpen, setSkipConfirmOpen] = useState(false);

  const beforeNextRef = useRef<OnboardingBeforeNextHandler | null>(null);
  const lastSyncedReopenRef = useRef<number | null>(
    onboardingState?.reopenedAt ?? null,
  );
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!onboardingOpen || !onboardingState) return;
    if (
      onboardingState.reopenedAt !== null &&
      onboardingState.reopenedAt !== lastSyncedReopenRef.current
    ) {
      lastSyncedReopenRef.current = onboardingState.reopenedAt;
      setActiveIndex(resolveInitialStepIndex());
      setStepsState({
        ...createDefaultOnboardingSteps(),
        ...(onboardingState.steps ?? {}),
      });
      setSummary({ ...(onboardingState.summary ?? {}) });
      setSkipConfirmOpen(false);
      setErrorMsg(null);
    }
  }, [onboardingOpen, onboardingState, resolveInitialStepIndex]);

  useEffect(() => {
    bodyScrollRef.current?.scrollTo?.({ top: 0 });
  }, [activeIndex]);

  const activeStep = steps[activeIndex] ?? steps[0]!;
  const isFirst = activeIndex === 0;
  const isLast = activeIndex === steps.length - 1;
  const StepComponent = activeStep.component;

  const registerBeforeNext = useCallback(
    (handler: OnboardingBeforeNextHandler | null) => {
      beforeNextRef.current = handler;
    },
    [],
  );

  const patchSummary = useCallback((patch: Partial<OnboardingSummary>) => {
    setSummary((prev) => ({ ...prev, ...patch }));
  }, []);

  const setStepStatus = useCallback(
    (stepId: string, status: OnboardingStepStatus) => {
      setStepsState((prev) => ({ ...prev, [stepId]: status }));
    },
    [],
  );

  const persistProgress = useCallback(
    async (
      nextStepId: string,
      nextSteps: Record<string, OnboardingStepStatus>,
      nextSummary: OnboardingSummary,
    ) => {
      try {
        await updateOnboarding({
          action: "progress",
          currentStep: nextStepId,
          steps: nextSteps,
          summary: nextSummary,
        });
      } catch {
        // 进度同步失败不阻塞本地向导操作；完成/跳过时会强校验持久化
      }
    },
    [updateOnboarding],
  );

  const handleGoToStep = useCallback(
    (stepId: string) => {
      const targetIdx = steps.findIndex((s) => s.id === stepId);
      if (targetIdx < 0) return;
      setErrorMsg(null);
      setActiveIndex(targetIdx);
      void persistProgress(stepId, stepsState, summary);
    },
    [persistProgress, steps, stepsState, summary],
  );

  const handleBack = useCallback(() => {
    if (isFirst || busy) return;
    setErrorMsg(null);
    const prevIdx = Math.max(0, activeIndex - 1);
    const prevStep = steps[prevIdx]!;
    setActiveIndex(prevIdx);
    void persistProgress(prevStep.id, stepsState, summary);
  }, [activeIndex, busy, isFirst, persistProgress, steps, stepsState, summary]);

  const handleAdvance = useCallback(
    async (override?: {
      stepStatus?: OnboardingStepStatus;
      summaryPatch?: Partial<OnboardingSummary>;
    }) => {
      if (busy) return;
      setErrorMsg(null);
      setBusy(true);
      try {
        if (!override?.stepStatus && beforeNextRef.current) {
          const ok = await beforeNextRef.current();
          if (!ok) {
            return;
          }
        }
        const statusToSet: OnboardingStepStatus =
          override?.stepStatus ?? "completed";
        const nextSteps: Record<string, OnboardingStepStatus> = {
          ...stepsState,
          [activeStep.id]: statusToSet,
        };
        const nextSummary: OnboardingSummary = {
          ...summary,
          ...(override?.summaryPatch ?? {}),
        };
        setStepsState(nextSteps);
        setSummary(nextSummary);

        const nextIdx = Math.min(steps.length - 1, activeIndex + 1);
        const nextStep = steps[nextIdx]!;
        setActiveIndex(nextIdx);
        await persistProgress(nextStep.id, nextSteps, nextSummary);
      } finally {
        setBusy(false);
      }
    },
    [activeIndex, activeStep.id, busy, persistProgress, steps, stepsState, summary],
  );

  const handleComplete = useCallback(
    async (summaryPatch?: Partial<OnboardingSummary>) => {
      if (busy) return;
      setErrorMsg(null);
      setBusy(true);
      try {
        const finalSummary: OnboardingSummary = {
          ...summary,
          themeId: summary.themeId ?? studioThemeId,
          ...(summaryPatch ?? {}),
        };
        const finalSteps: Record<string, OnboardingStepStatus> = {
          ...stepsState,
          finish: "completed",
        };
        await updateOnboarding({
          action: "complete",
          currentStep: "finish",
          steps: finalSteps,
          summary: finalSummary,
        });
        if (finalSummary.createdProjectId) {
          if (workspaceV3?.enterProjectBoard) {
            workspaceV3.enterProjectBoard(finalSummary.createdProjectId);
          } else {
            openProjectChat(finalSummary.createdProjectId);
          }
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : "保存完成状态失败，请重试",
        );
      } finally {
        setBusy(false);
      }
    },
    [
      busy,
      openProjectChat,
      stepsState,
      studioThemeId,
      summary,
      updateOnboarding,
      workspaceV3,
    ],
  );

  const handleConfirmSkip = useCallback(async () => {
    if (busy) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      const nextSteps: Record<string, OnboardingStepStatus> = {
        ...stepsState,
        [activeStep.id]:
          stepsState[activeStep.id] === "completed" ? "completed" : "skipped",
      };
      await updateOnboarding({
        action: "skip",
        currentStep: activeStep.id,
        steps: nextSteps,
        summary,
      });
      setSkipConfirmOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "跳过引导失败，请重试");
    } finally {
      setBusy(false);
    }
  }, [activeStep.id, busy, stepsState, summary, updateOnboarding]);

  useEffect(() => {
    if (!onboardingOpen || createProjectModalOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setSkipConfirmOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [createProjectModalOpen, onboardingOpen]);

  useBackOverlay(
    onboardingOpen && !createProjectModalOpen,
    () => {
      if (skipConfirmOpen) {
        setSkipConfirmOpen(false);
      } else if (!isFirst) {
        handleBack();
      } else {
        setSkipConfirmOpen(true);
      }
    },
    "onboarding-wizard",
  );

  if (!onboardingOpen) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="首次启动设置向导"
      data-testid="onboarding-wizard"
      data-active-step={activeStep.id}
      className={`gs-modal-scrim fixed inset-0 z-[45] flex items-end sm:items-center justify-center p-0 sm:p-6 ${
        isWindowsElectron ? "pt-[calc(var(--gs-win-caption-h,36px)+0.75rem)]" : "pt-safe"
      } pb-safe`}
    >
      <SystemThemeSync />
      <div
        data-motion-state="entered"
        className="gs-v3-onboarding-shell gs-modal-fixed-height-wizard h-dvh max-h-dvh rounded-none sm:rounded-[14px]"
      >
        {/* Left Rail (desktop) / Top Strip (mobile) — single tablist for unique step testids */}
        <aside className="gs-v3-onboarding-rail flex shrink-0 flex-col">
          <div className="hidden md:flex items-center gap-2.5 border-b border-[var(--gs-border)] px-5 py-4">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text-strong)]">
              <StudioIcon name="brand-mark" size="sm" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold tracking-tight text-[var(--gs-text-strong)]">
                GameStudio
              </div>
              <div className="truncate text-[11px] gs-text-muted">首次启动引导</div>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="引导步骤进度"
            className="flex flex-row items-stretch gap-1 overflow-x-auto px-3 py-2.5 md:flex-1 md:flex-col md:overflow-y-auto md:px-3 md:py-3"
          >
            {steps.map((step, idx) => {
              const status = stepsState[step.id];
              const isCurrent = idx === activeIndex;
              const isDone = status === "completed";
              return (
                <button
                  key={step.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-current={isCurrent ? "step" : undefined}
                  data-testid={`onboarding-progress-step-${step.id}`}
                  data-current={isCurrent ? "true" : "false"}
                  data-completed={isDone ? "true" : "false"}
                  onClick={() => handleGoToStep(step.id)}
                  className="gs-v3-onboarding-step flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left md:w-full"
                >
                  <span className="gs-v3-onboarding-step-circle">
                    {isDone && !isCurrent ? (
                      <StudioIcon name="check" size="xs" />
                    ) : (
                      idx + 1
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-medium">
                      {step.shortLabel}
                    </span>
                    {step.sidebarHint ? (
                      <span className="hidden md:block truncate text-[11px] gs-text-muted">
                        {step.sidebarHint}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="hidden md:flex items-center justify-between border-t border-[var(--gs-border)] px-5 py-3 text-[11px] gs-text-muted">
            <span>随时可在设置重跑</span>
          </div>
        </aside>

        {/* Right Main Content */}
        <div className="gs-v3-onboarding-main flex min-h-0 flex-1 flex-col overflow-hidden">
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--gs-border)] px-5 py-3.5 sm:px-6">
            <div className="flex items-center gap-2 min-w-0">
              <span
                data-testid="onboarding-step-counter"
                className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px] font-medium tabular-nums shrink-0"
              >
                步骤 {activeIndex + 1} / {steps.length}
              </span>
              <span className="text-xs font-semibold text-[var(--gs-text)] truncate">
                {activeStep.title}
              </span>
            </div>

            {!isLast && (
              <button
                type="button"
                data-testid="onboarding-skip-button"
                disabled={busy}
                onClick={() => setSkipConfirmOpen((v) => !v)}
                className="gs-btn-ghost shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium gs-text-muted hover:text-[var(--gs-text)]"
              >
                跳过引导
              </button>
            )}
          </header>

          {/* Body */}
          <div
            ref={bodyScrollRef}
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane px-5 py-5 sm:px-6 space-y-4"
          >
            {activeIndex > 0 && activeIndex < steps.length - 1 && (
              <div className="space-y-1">
                <h2 className="text-[17px] font-semibold tracking-tight text-[var(--gs-text-strong)]">
                  {activeStep.title}
                </h2>
                <p className="text-xs gs-text-muted leading-relaxed">
                  {activeStep.description}
                </p>
              </div>
            )}

            <StepComponent
              stepId={activeStep.id}
              stepStatus={stepsState[activeStep.id] ?? "pending"}
              summary={summary}
              stepsState={stepsState}
              busy={busy}
              onPatchSummary={patchSummary}
              onSetStepStatus={setStepStatus}
              onRegisterBeforeNext={registerBeforeNext}
              onAdvance={handleAdvance}
              onComplete={handleComplete}
              onGoToStep={handleGoToStep}
            />

            {errorMsg && (
              <div
                data-testid="onboarding-error"
                role="alert"
                className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2.5 text-xs"
              >
                {errorMsg}
              </div>
            )}
          </div>

          {/* Footer */}
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--gs-border)] px-5 py-3.5 sm:px-6">
            <div>
              {!isFirst && (
                <button
                  type="button"
                  data-testid="onboarding-back-button"
                  disabled={busy}
                  onClick={handleBack}
                  className="gs-btn-ghost inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-[var(--gs-border)] px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                >
                  <StudioIcon name="arrow-left" size="xs" />
                  <span>上一步</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {!isLast && activeStep.skipStepLabel && (
                <button
                  type="button"
                  data-testid="onboarding-step-skip-button"
                  disabled={busy}
                  onClick={() => void handleAdvance({ stepStatus: "skipped" })}
                  className="gs-btn-ghost rounded-lg px-3 py-1.5 text-xs font-medium gs-text-muted hover:text-[var(--gs-text)] disabled:opacity-50"
                >
                  {activeStep.skipStepLabel}
                </button>
              )}

              {isLast ? (
                <button
                  type="button"
                  data-testid="onboarding-finish-button"
                  disabled={busy}
                  onClick={() => void handleComplete()}
                  className="gs-btn-primary inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  {busy && <StudioIcon name="loader" size="xs" spin />}
                  <span>进入工作台</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="onboarding-next-button"
                  disabled={busy}
                  onClick={() => void handleAdvance()}
                  className="gs-btn-primary inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  {busy && <StudioIcon name="loader" size="xs" spin />}
                  <span>{activeStep.nextLabel ?? "下一步"}</span>
                  {!busy && <StudioIcon name="arrow-right" size="xs" />}
                </button>
              )}
            </div>
          </footer>
        </div>
      </div>

      {/* Skip confirmation: bottom Sheet on mobile (<sm), centered alertdialog on desktop */}
      {skipConfirmOpen && (
        <div
          className="gs-modal-scrim fixed inset-0 z-[55] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) {
              setSkipConfirmOpen(false);
            }
          }}
        >
          <div
            data-testid="onboarding-skip-confirm"
            data-presentation="sheet"
            role="alertdialog"
            aria-modal="true"
            aria-label="跳过首次启动引导"
            className="gs-v3-onboarding-skip-dialog w-full sm:max-w-md rounded-t-2xl sm:rounded-xl p-5 pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)] sm:pb-5 space-y-4"
          >
            <div aria-hidden="true" className="gs-v3-mobile-sheet-handle sm:hidden" />
            <div className="space-y-1.5">
              <h3 className="text-[15px] font-semibold text-[var(--gs-text-strong)]">
                确定跳过首次启动引导吗？
              </h3>
              <p className="text-xs gs-text-muted leading-relaxed">
                默认配置已经为你准备好。之后随时可在「设置 → 通用」重新打开引导。
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setSkipConfirmOpen(false)}
                className="gs-btn-ghost min-h-[44px] sm:min-h-0 rounded-lg border border-[var(--gs-border)] px-3 py-1.5 text-xs font-medium"
              >
                继续引导
              </button>
              <button
                type="button"
                data-testid="onboarding-skip-confirm-button"
                disabled={busy}
                onClick={() => void handleConfirmSkip()}
                className="gs-btn-primary min-h-[44px] sm:min-h-0 rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
              >
                跳过并进入
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
