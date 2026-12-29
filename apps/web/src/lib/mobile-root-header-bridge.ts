import { useEffect, useSyncExternalStore } from "react";
import type { MenuItem } from "../components/ui/Menu";

export interface MobileRootHeaderSlotState {
  tab: "comm" | "inbox" | "projects" | "me";
  searchOpen?: boolean;
  onToggleSearch?: () => void;
  plusMenuItems?: ReadonlyArray<MenuItem>;
  plusActionLabel?: string;
  inboxFilterItems?: ReadonlyArray<MenuItem>;
  inboxFilterActive?: boolean;
  inboxFilterLabel?: string;
  onInboxMarkAllRead?: () => void;
  inboxCanMarkAllRead?: boolean;
  onMeRefresh?: () => void;
  meRefreshing?: boolean;
}

type Listener = () => void;

let headerMountCount = 0;
let currentSlot: MobileRootHeaderSlotState | null = null;
const mountListeners = new Set<Listener>();
const slotListeners = new Set<Listener>();

function emitMount() {
  for (const fn of mountListeners) fn();
}

function emitSlot() {
  for (const fn of slotListeners) fn();
}

export function registerMobileShellHeaderMounted(): () => void {
  headerMountCount += 1;
  if (headerMountCount === 1) emitMount();
  return () => {
    headerMountCount = Math.max(0, headerMountCount - 1);
    if (headerMountCount === 0) emitMount();
  };
}

export function useMobileShellHeaderMounted(): boolean {
  return useSyncExternalStore(
    (cb) => {
      mountListeners.add(cb);
      return () => mountListeners.delete(cb);
    },
    () => headerMountCount > 0,
    () => false,
  );
}

function setMobileRootHeaderSlot(slot: MobileRootHeaderSlotState | null) {
  currentSlot = slot;
  emitSlot();
}

export function useMobileRootHeaderSlot(): MobileRootHeaderSlotState | null {
  return useSyncExternalStore(
    (cb) => {
      slotListeners.add(cb);
      return () => slotListeners.delete(cb);
    },
    () => currentSlot,
    () => null,
  );
}

/**
 * Registers the active mobile root tab's header actions into the single 48px
 * MobileProjectHeader rendered by MobileShellHeader.
 * Clears automatically when the registering view unmounts or switches out.
 */
export function useRegisterMobileRootHeaderSlot(
  slot: MobileRootHeaderSlotState | null,
): void {
  useEffect(() => {
    if (!slot) {
      return;
    }
    setMobileRootHeaderSlot(slot);
    return () => {
      if (currentSlot === slot) {
        setMobileRootHeaderSlot(null);
      }
    };
  }, [slot]);
}
