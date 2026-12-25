import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  RightDockOpenInMainAction,
  RightDockOverflowMenuItem,
} from "../../lib/right-dock";

export interface RightDockShellRegistration {
  openInMain?: RightDockOpenInMainAction | null;
  onRefresh?: (() => void | Promise<void>) | null;
  refreshing?: boolean;
  overflowItems?: RightDockOverflowMenuItem[];
}

export interface RightDockOpenMainEventDetail {
  tabId?: string;
  target:
    | "board"
    | "reports"
    | "knowledge"
    | "worker_session"
    | "comm_member"
    | "comm_thread"
    | "team"
    | "preview"
    | "skills"
    | "settings"
    | "triage"
    | "global_board"
    | "studio"
    | "external_url";
  projectId?: string | null;
  itemId?: string | null;
  taskId?: string | null;
  path?: string | null;
  jobId?: string | null;
  memberId?: string | null;
  threadId?: string | null;
  planId?: string | null;
  boardView?: "overview" | "kanban" | "list" | "gantt" | "dependency";
  teamSection?: string | null;
  settingsSection?: string | null;
  settingsAnchor?: string | null;
  url?: string | null;
}

export const RIGHT_DOCK_OPEN_MAIN_EVENT = "gs:right-dock-open-main";
export const RIGHT_DOCK_SHELL_ACTION_EVENT = "gs:right-dock-action";

export function dispatchRightDockOpenMain(detail: RightDockOpenMainEventDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<RightDockOpenMainEventDetail>(RIGHT_DOCK_OPEN_MAIN_EVENT, {
      detail,
    }),
  );
}

export function dispatchRightDockShellAction(
  tabId: string,
  action: "refresh" | "open_in_main" | "menu",
  menuActionId?: string,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(RIGHT_DOCK_SHELL_ACTION_EVENT, {
      detail: { tabId, action, menuActionId },
    }),
  );
}

export function useRightDockShellActionListener(
  tabId: string,
  handler: (action: "refresh" | "open_in_main" | "menu", menuActionId?: string) => void,
): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const listener = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        tabId?: string;
        action?: "refresh" | "open_in_main" | "menu";
        menuActionId?: string;
      }>).detail;
      if (!detail || detail.tabId !== tabId || !detail.action) return;
      handlerRef.current(detail.action, detail.menuActionId);
    };
    window.addEventListener(RIGHT_DOCK_SHELL_ACTION_EVENT, listener);
    return () => window.removeEventListener(RIGHT_DOCK_SHELL_ACTION_EVENT, listener);
  }, [tabId]);
}

interface RightDockShellActionsContextValue {
  setRegistration: (tabId: string, reg: RightDockShellRegistration, sig: string) => void;
  clearRegistration: (tabId: string) => void;
}

const RightDockShellRegistryContext = createContext<
  Record<string, RightDockShellRegistration>
>({});
const RightDockShellActionsContext =
  createContext<RightDockShellActionsContextValue | null>(null);

export function RightDockShellBridgeProvider({ children }: { children: ReactNode }) {
  const [registrations, setRegistrations] = useState<
    Record<string, RightDockShellRegistration>
  >({});
  const sigRef = useRef<Record<string, string>>({});

  const setRegistration = useCallback(
    (tabId: string, reg: RightDockShellRegistration, sig: string) => {
      if (sigRef.current[tabId] === sig) return;
      sigRef.current[tabId] = sig;
      setRegistrations((prev) => ({
        ...prev,
        [tabId]: reg,
      }));
    },
    [],
  );

  const clearRegistration = useCallback((tabId: string) => {
    delete sigRef.current[tabId];
    setRegistrations((prev) => {
      if (!(tabId in prev)) return prev;
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
  }, []);

  const actions = useMemo<RightDockShellActionsContextValue>(
    () => ({ setRegistration, clearRegistration }),
    [setRegistration, clearRegistration],
  );

  return (
    <RightDockShellActionsContext.Provider value={actions}>
      <RightDockShellRegistryContext.Provider value={registrations}>
        {children}
      </RightDockShellRegistryContext.Provider>
    </RightDockShellActionsContext.Provider>
  );
}

export function useRightDockShellRegistry(): Record<string, RightDockShellRegistration> {
  return useContext(RightDockShellRegistryContext);
}

/**
 * Allows any mounted right-dock pane component to reactively publish its
 * `↗` main-view promotion, `↺` refresh handler/spinner, and `⋯` overflow menu items
 * to the single unified 48px RightDockHost header.
 */
export function useRegisterRightDockShell(
  tabId: string | undefined,
  reg: RightDockShellRegistration,
): void {
  const actions = useContext(RightDockShellActionsContext);
  const regRef = useRef(reg);
  regRef.current = reg;

  const openInMainLabel = reg.openInMain?.label ?? "";
  const openInMainDisabled = Boolean(reg.openInMain?.disabled);
  const openInMainTestId = reg.openInMain?.testId ?? "";
  const hasOpenInMain = Boolean(reg.openInMain);
  const hasRefresh = Boolean(reg.onRefresh);
  const refreshing = Boolean(reg.refreshing);
  const overflowSig = (reg.overflowItems ?? [])
    .map((i) => `${i.id}:${i.label}:${Boolean(i.disabled)}:${i.tone ?? "default"}`)
    .join("|");
  const sig = [
    hasOpenInMain ? "1" : "0",
    openInMainLabel,
    openInMainDisabled ? "1" : "0",
    openInMainTestId,
    hasRefresh ? "1" : "0",
    refreshing ? "1" : "0",
    overflowSig,
  ].join("||");

  useEffect(() => {
    if (!actions || !tabId) return;
    actions.setRegistration(
      tabId,
      {
        openInMain: hasOpenInMain
          ? {
              label: openInMainLabel,
              disabled: openInMainDisabled,
              testId: regRef.current.openInMain?.testId,
              onClick: () => regRef.current.openInMain?.onClick(),
            }
          : null,
        onRefresh: hasRefresh ? () => regRef.current.onRefresh?.() : null,
        refreshing,
        overflowItems: regRef.current.overflowItems ?? [],
      },
      sig,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, tabId, sig]);

  useEffect(() => {
    if (!actions || !tabId) return;
    return () => {
      actions.clearRegistration(tabId);
    };
  }, [actions, tabId]);
}
