import { z } from "zod";
import { OutputLanguageSchema } from "./output-language.js";

/** 内置首次启动引导核心步骤顺序（保留扩展位供后续头像/组织模板插件接入） */
export const ONBOARDING_STEP_IDS = [
  "welcome",
  "account",
  "runtime",
  "appearance",
  "project",
  "finish",
] as const;

export const OnboardingStepIdSchema = z.enum(ONBOARDING_STEP_IDS);
export type OnboardingStepId = z.infer<typeof OnboardingStepIdSchema>;

export const OnboardingStepStatusSchema = z.enum([
  "pending",
  "completed",
  "skipped",
]);
export type OnboardingStepStatus = z.infer<typeof OnboardingStepStatusSchema>;

/** 灵活键值映射，兼容后续模块化步骤（如 avatar / organization）持久化 */
export const OnboardingStepsStateSchema = z.record(
  z.string().min(1).max(64),
  OnboardingStepStatusSchema,
);
export type OnboardingStepsState = z.infer<typeof OnboardingStepsStateSchema>;

export const OnboardingSummarySchema = z.object({
  themeId: z.string().trim().min(1).max(80).optional(),
  outputLanguage: OutputLanguageSchema.optional(),
  selectedProviderId: z.string().trim().max(120).optional(),
  selectedModelId: z.string().trim().max(240).optional(),
  dispatchPreset: z.string().trim().max(64).optional(),
  createdProjectId: z.string().trim().max(120).optional(),
  createdProjectName: z.string().trim().max(200).optional(),
  passwordUpdated: z.boolean().optional(),
});
export type OnboardingSummary = z.infer<typeof OnboardingSummarySchema>;

export const OnboardingStateSchema = z.object({
  version: z.number().int().min(1).default(1),
  required: z.boolean(),
  legacyDetected: z.boolean(),
  startedAt: z.number().int().nonnegative().nullable(),
  completedAt: z.number().int().nonnegative().nullable(),
  skippedAt: z.number().int().nonnegative().nullable(),
  reopenedAt: z.number().int().nonnegative().nullable(),
  currentStep: z.string().trim().min(1).max(64),
  steps: OnboardingStepsStateSchema,
  summary: OnboardingSummarySchema,
  updatedAt: z.number().int().nonnegative().nullable(),
});
export type OnboardingState = z.infer<typeof OnboardingStateSchema>;

export const PatchOnboardingActionSchema = z.enum([
  "progress",
  "complete",
  "skip",
  "reopen",
]);
export type PatchOnboardingAction = z.infer<typeof PatchOnboardingActionSchema>;

export const PatchOnboardingBodySchema = z.object({
  action: PatchOnboardingActionSchema.optional(),
  currentStep: z.string().trim().min(1).max(64).optional(),
  steps: OnboardingStepsStateSchema.optional(),
  summary: OnboardingSummarySchema.partial().optional(),
});
export type PatchOnboardingBody = z.infer<typeof PatchOnboardingBodySchema>;

export function createDefaultOnboardingSteps(): Record<
  OnboardingStepId,
  OnboardingStepStatus
> {
  return {
    welcome: "pending",
    account: "pending",
    runtime: "pending",
    appearance: "pending",
    project: "pending",
    finish: "pending",
  };
}
