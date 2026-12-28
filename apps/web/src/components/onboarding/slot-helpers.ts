import { useSyncExternalStore, type ComponentType } from "react";
import type { OnboardingSlotId, OnboardingSlotProps } from "./types";

const slotRegistry = new Map<
  OnboardingSlotId,
  ComponentType<OnboardingSlotProps>
>();
const slotListeners = new Set<() => void>();
let slotVersion = 0;
let builtinSlotsLoadPromise: Promise<void> | null = null;

function notifySlotListeners(): void {
  slotVersion += 1;
  for (const listener of slotListeners) {
    listener();
  }
}

function subscribeSlots(listener: () => void): () => void {
  slotListeners.add(listener);
  return () => {
    slotListeners.delete(listener);
  };
}

function getSlotVersion(): number {
  return slotVersion;
}

/** 注册可扩展插槽（如头像选择器、组织模板选择器） */
export function registerOnboardingSlot(
  slotId: OnboardingSlotId,
  component: ComponentType<OnboardingSlotProps>,
): () => void {
  slotRegistry.set(slotId, component);
  notifySlotListeners();
  return () => {
    if (slotRegistry.get(slotId) === component) {
      slotRegistry.delete(slotId);
      notifySlotListeners();
    }
  };
}

export function getOnboardingSlot(
  slotId: OnboardingSlotId,
): ComponentType<OnboardingSlotProps> | null {
  return slotRegistry.get(slotId) ?? null;
}

export function useOnboardingSlot(
  slotId: OnboardingSlotId,
): ComponentType<OnboardingSlotProps> | null {
  useSyncExternalStore(subscribeSlots, getSlotVersion, getSlotVersion);
  return slotRegistry.get(slotId) ?? null;
}

/** 仅供测试重置插槽注册表与懒加载状态 */
export function clearOnboardingSlotsForTests(): void {
  slotRegistry.clear();
  builtinSlotsLoadPromise = null;
  notifySlotListeners();
}

/** 首次向导展开时按需异步注册内置插槽，避免冷启动静态拖入重型依赖 */
export function ensureBuiltinOnboardingSlotsLoaded(): Promise<void> {
  if (!builtinSlotsLoadPromise) {
    builtinSlotsLoadPromise = import("./registerBuiltinSlots")
      .then((m) => {
        m.ensureBuiltinOnboardingSlotsRegistered();
      })
      .catch((err) => {
        builtinSlotsLoadPromise = null;
        throw err;
      });
  }
  return builtinSlotsLoadPromise;
}
