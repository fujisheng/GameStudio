import type { ComponentType } from "react";
import { WelcomeStep } from "./steps/WelcomeStep";
import { AccountStep } from "./steps/AccountStep";
import { RuntimeStep } from "./steps/RuntimeStep";
import { AppearanceStep } from "./steps/AppearanceStep";
import { ProjectStep } from "./steps/ProjectStep";
import { FinishStep } from "./steps/FinishStep";
import type {
  OnboardingSlotId,
  OnboardingSlotProps,
  OnboardingStepDefinition,
} from "./types";

const CORE_ONBOARDING_STEPS: ReadonlyArray<OnboardingStepDefinition> = [
  {
    id: "welcome",
    title: "欢迎使用 GameStudio",
    shortLabel: "欢迎",
    sidebarHint: "看板驱动 · AI 团队",
    description: "几步快速完成基础环境检查与个性化设置。",
    icon: "sparkles",
    skippable: true,
    nextLabel: "开始设置",
    component: WelcomeStep,
    order: 10,
  },
  {
    id: "account",
    title: "账户与安全",
    shortLabel: "账户",
    sidebarHint: "昵称、头像与密码",
    description: "确认你的显示昵称，并建议更新初始默认登录密码。",
    icon: "user",
    skippable: true,
    nextLabel: "下一步",
    skipStepLabel: "稍后修改",
    component: AccountStep,
    order: 20,
  },
  {
    id: "runtime",
    title: "AI 与执行环境",
    shortLabel: "AI 环境",
    sidebarHint: "探测 CLI 与模型",
    description: "自动探测本机已安装的 CLI 与可用模型，选择默认总控。",
    icon: "cpu",
    skippable: true,
    nextLabel: "下一步",
    skipStepLabel: "暂不设置",
    component: RuntimeStep,
    order: 30,
  },
  {
    id: "appearance",
    title: "外观与输出语言",
    shortLabel: "外观",
    sidebarHint: "Quiet · 跟随系统",
    description: "默认 Quiet 极简中性主题，支持深浅/跟随系统与精选 6 套（共 34 套预设）。",
    icon: "palette",
    skippable: true,
    nextLabel: "下一步",
    component: AppearanceStep,
    order: 40,
  },
  {
    id: "project",
    title: "首个项目",
    shortLabel: "项目",
    sidebarHint: "新建或导入工作区",
    description: "新建游戏项目或接入已有工作区，也可以稍后再创建。",
    icon: "folder-plus",
    skippable: true,
    nextLabel: "下一步",
    component: ProjectStep,
    order: 50,
  },
  {
    id: "finish",
    title: "一切准备就绪",
    shortLabel: "完成",
    sidebarHint: "核对摘要并开始",
    description: "确认本次配置摘要，随时可在设置中重新运行引导。",
    icon: "check-circle",
    skippable: false,
    nextLabel: "进入工作台",
    component: FinishStep,
    order: 60,
  },
];

const slotRegistry = new Map<
  OnboardingSlotId,
  ComponentType<OnboardingSlotProps>
>();
const extensionSteps = new Map<string, OnboardingStepDefinition>();

/** 注册可扩展插槽（如后续 UI 分支接入头像选择器、Phase 1A 接入组织模板选择器） */
export function registerOnboardingSlot(
  slotId: OnboardingSlotId,
  component: ComponentType<OnboardingSlotProps>,
): () => void {
  slotRegistry.set(slotId, component);
  return () => {
    if (slotRegistry.get(slotId) === component) {
      slotRegistry.delete(slotId);
    }
  };
}

export function getOnboardingSlot(
  slotId: OnboardingSlotId,
): ComponentType<OnboardingSlotProps> | null {
  return slotRegistry.get(slotId) ?? null;
}

/** 注册或覆写扩展步骤，供后续分支模块化接入 */
export function registerOnboardingStepExtension(
  definition: OnboardingStepDefinition,
): () => void {
  extensionSteps.set(definition.id, definition);
  return () => {
    if (extensionSteps.get(definition.id) === definition) {
      extensionSteps.delete(definition.id);
    }
  };
}

export function getResolvedOnboardingSteps(): OnboardingStepDefinition[] {
  const byId = new Map<string, OnboardingStepDefinition>();
  for (const step of CORE_ONBOARDING_STEPS) {
    byId.set(step.id, step);
  }
  for (const [id, ext] of extensionSteps.entries()) {
    byId.set(id, ext);
  }
  return Array.from(byId.values()).sort((a, b) => a.order - b.order);
}

export function resetOnboardingRegistryForTests(): void {
  slotRegistry.clear();
  extensionSteps.clear();
}
