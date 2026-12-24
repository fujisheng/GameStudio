import type { ComponentType } from "react";
import type {
  OnboardingStepStatus,
  OnboardingSummary,
} from "@gamestudio/protocol";
import type { StudioIconName } from "../icons";

export type OnboardingSlotId = "account.avatar" | "project.orgTemplate";

export interface OnboardingSlotProps {
  disabled?: boolean;
  onPatchSummary?: (patch: Partial<OnboardingSummary>) => void;
}

export type OnboardingBeforeNextHandler = () => Promise<boolean> | boolean;

export interface OnboardingStepProps {
  stepId: string;
  stepStatus: OnboardingStepStatus;
  summary: OnboardingSummary;
  stepsState: Record<string, OnboardingStepStatus>;
  busy: boolean;
  onPatchSummary: (patch: Partial<OnboardingSummary>) => void;
  onSetStepStatus: (stepId: string, status: OnboardingStepStatus) => void;
  onRegisterBeforeNext: (handler: OnboardingBeforeNextHandler | null) => void;
  onAdvance: (override?: {
    stepStatus?: OnboardingStepStatus;
    summaryPatch?: Partial<OnboardingSummary>;
  }) => Promise<void>;
  onComplete: (summaryPatch?: Partial<OnboardingSummary>) => Promise<void>;
  onGoToStep: (stepId: string) => void;
}

export interface OnboardingStepDefinition {
  id: string;
  title: string;
  shortLabel: string;
  sidebarHint?: string;
  description: string;
  icon: StudioIconName;
  skippable: boolean;
  nextLabel?: string;
  skipStepLabel?: string;
  component: ComponentType<OnboardingStepProps>;
  /** 可选排序权重，供后续扩展步骤（如组织模板、头像）按位置插入 */
  order: number;
}
