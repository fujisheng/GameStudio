import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  type Project,
  type SubscriptionUsageSummary,
} from "@gamestudio/protocol";
import { useAnimatedPresence } from "../../../lib/motion";
import {
  formatCol1ToggleShortcut,
  formatModKey,
  formatSettingsShortcut,
} from "../../../lib/platform-shortcuts";
import {
  COL1_DRAG_TOGGLE_THRESHOLD,
  COL1_EXPANDED_WIDTH,
  COL1_RAIL_WIDTH,
} from "../../../lib/spatial-layout-v5";
import { isMacDesktopPlatform } from "../../../lib/runtime";
import { useOptionalStudio } from "../../../lib/store";
import {
  deriveActiveDomain,
  useOptionalWorkspaceV3,
  type ActiveDomainV5,
} from "../../../lib/v3/workspace-context";
import type { ProjectAttentionSummary } from "../../../lib/v3/needs-you";
import { StudioIcon, type StudioIconName } from "../../icons";
import { SubscriptionQuotaEntry } from "../../SubscriptionQuotaEntry";
import { UserAvatar } from "../../UserAvatar";
import { StudioTooltip } from "../../ui/StudioTooltip";
import {
  ProjectSwitcherPopover,
  getProjectBadgeToneClass,
} from "./ProjectSwitcherPopover";
import { resolveRailDomain, useAllProjectsSubView } from "./Col2DomainHost";

const ACCOUNT_POPOVER_WIDTH = 256;
const ACCOUNT_POPOVER_GAP = 8;
const ACCOUNT_POPOVER_VIEWPORT_MARGIN = 8;
const FALLBACK_ACCOUNT_POPOVER_POS: {
  left: number;
  bottom: number;
  maxHeight?: number;
} = {
  left: 8,
  bottom: 52,
};

export function getProjectMonogram(project: Pick<Project, "name" | "slug">): string {
  const name = project.name.trim() || project.slug.trim() || "G";
  // CJK first char stays crisp as a single glyph
  if (/^[\u3400-\u9fff]/.test(name)) {
    return name.slice(0, 1);
  }
  const camelTokens = name
    .replace(/[^a-zA-Z0-9\s_-]+/g, " ")
    .split(/[\s_-]+/)
    .filter(Boolean);
  if (camelTokens.length >= 2) {
    return `${camelTokens[0]![0] ?? ""}${camelTokens[1]![0] ?? ""}`.toUpperCase();
  }
  const upperCaps = name.match(/[A-Z]/g);
  if (/^\d/.test(name) && upperCaps && upperCaps.length >= 2) {
    return `${name[0]}${upperCaps[1]}`.toUpperCase();
  }
  if (upperCaps && upperCaps.length >= 2) {
    return `${upperCaps[0]}${upperCaps[1]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export interface PrimaryIconRailProps {
  onOpenCommandPalette: () => void;
  onOpenNotifications?: () => void;
  unreadNotificationsCount?: number;
  notificationAnchorRef?: RefObject<HTMLButtonElement | null>;
  accountMenuOpen: boolean;
  setAccountMenuOpen: (next: boolean | ((prev: boolean) => boolean)) => void;
  accountMenuRef: RefObject<HTMLDivElement | null>;
  quotaPopoverOpen: boolean;
  setQuotaPopoverOpen: (open: boolean) => void;
  subscriptionUsage: SubscriptionUsageSummary | null;
  subscriptionUsageLoading: boolean;
  subscriptionUsageError: string | null;
  onRefreshSubscriptionUsage: (forceRefresh?: boolean) => Promise<void> | void;
  onClearQuotaCooldown?: (poolKey: string) => Promise<void> | void;
  roleLabel: string;
  dismissedDefaultPwdNotice: boolean;
  setDismissedDefaultPwdNotice: (dismissed: boolean) => void;
  hasRuntimeDrift: boolean;
  needsRepoRebuild: boolean;
  needsServerRestart: boolean;
  canSelfRebuild: boolean;
  rebuildingBackendServer: boolean;
  restartingBackendServer: boolean;
  reloadingLatestWeb: boolean;
  isNativeApp: boolean;
  isLocalDesktopServer: boolean;
  clientBundleStale: boolean;
  serverWebBuildMismatch: boolean;
  pendingMigrationsCount: number;
  onSelfRebuildFromMenu: () => void;
  onRestartServerFromMenu: () => void;
  onReloadLatestWeb: () => void;
  pendingProposalsCount?: number;
  activeProjRunning?: number;
  commUnread?: boolean;
  previewLive?: boolean;
}

interface CoreDomainItemSpec {
  domain: ActiveDomainV5;
  label: string;
  tooltip: string;
  shortcutKey: string;
  icon: StudioIconName;
  testId: string;
  dotTone?: "brand" | "warning" | "success" | null;
  dotTestId?: string;
  badgeCount?: number;
  unread?: boolean;
}

/**
 * 3+1 Col 1 Primary Icon Rail (52px default rail ↔ 180px compact text rail).
 * - Zone A: Unified Scope Switcher squircle emblem (All Projects / Single Project) + top collapse/expand rail toggle + ⌘K search.
 * - Zone B: Locked 7 core domains (inbox [sole numeric badge], comm, tasks, board, docs, team, preview [C1]).
 * - Zone C (mt-auto): Single clean Owner avatar trigger opening Codex-style account menu popover
 *   (settings [⌘, / Ctrl+,], quota, theme toggle, security, maintenance, logout).
 * - Zero left accent bars: active state uses soft neutral --sidebar-accent squircle only.
 */
export function PrimaryIconRail({
  onOpenCommandPalette,
  onOpenNotifications: _onOpenNotifications,
  unreadNotificationsCount: _unreadNotificationsCount = 0,
  notificationAnchorRef: _notificationAnchorRef,
  accountMenuOpen,
  setAccountMenuOpen,
  accountMenuRef,
  quotaPopoverOpen,
  setQuotaPopoverOpen,
  subscriptionUsage,
  subscriptionUsageLoading,
  subscriptionUsageError,
  onRefreshSubscriptionUsage,
  onClearQuotaCooldown,
  roleLabel,
  dismissedDefaultPwdNotice,
  setDismissedDefaultPwdNotice,
  hasRuntimeDrift,
  needsRepoRebuild,
  needsServerRestart,
  canSelfRebuild,
  rebuildingBackendServer,
  restartingBackendServer,
  reloadingLatestWeb,
  isNativeApp,
  isLocalDesktopServer,
  clientBundleStale,
  serverWebBuildMismatch,
  pendingMigrationsCount,
  onSelfRebuildFromMenu,
  onRestartServerFromMenu,
  onReloadLatestWeb,
  pendingProposalsCount = 0,
  activeProjRunning = 0,
  commUnread = false,
  previewLive = false,
}: PrimaryIconRailProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const allProjectsSubView = useAllProjectsSubView();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherTriggerRef = useRef<HTMLButtonElement | null>(null);
  const localAccountRef = useRef<HTMLDivElement | null>(null);
  const accountTriggerRef = useRef<HTMLButtonElement | null>(null);
  const accountContainerRef = accountMenuRef ?? localAccountRef;
  const accountMenuPresence = useAnimatedPresence(accountMenuOpen);
  const [accountPopoverPos, setAccountPopoverPos] = useState(
    FALLBACK_ACCOUNT_POPOVER_POS,
  );
  const isMacDesktop = isMacDesktopPlatform();

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (
        accountContainerRef.current &&
        !accountContainerRef.current.contains(ev.target as Node)
      ) {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [accountContainerRef, accountMenuOpen, setAccountMenuOpen]);

  const projects = studio?.projects ?? [];
  const selectedProjectId = studio?.selectedProjectId ?? "all";
  const activeTab = studio?.activeTab ?? "global_board";
  const projectViewMode = studio?.projectViewMode ?? "overview";

  const sidebarProject = useMemo(() => {
    if (selectedProjectId && selectedProjectId !== "all") {
      const exact = projects.find((p) => p.id === selectedProjectId);
      if (exact) return exact;
    }
    return projects[0] ?? null;
  }, [projects, selectedProjectId]);
  const sidebarProjectId = sidebarProject?.id ?? null;

  const pulseById = useMemo(
    () =>
      new Map(
        (studio?.dispatchOverview.projects ?? []).map((p) => [p.projectId, p]),
      ),
    [studio?.dispatchOverview.projects],
  );

  const runningCountById = useMemo(() => {
    const out: Record<string, number> = {};
    for (const p of projects) {
      const dp = pulseById.get(p.id);
      const count = dp?.runningCount ?? dp?.activeWorkersCount ?? 0;
      if (count > 0) out[p.id] = count;
    }
    return out;
  }, [projects, pulseById]);

  const attentionById = useMemo(() => {
    const out: Record<string, ProjectAttentionSummary> = {};
    for (const p of projects) {
      const attn = v3?.projectAttentionById?.[p.id];
      const dp = pulseById.get(p.id);
      const needsYouCount = attn
        ? attn.needsYouCount
        : (dp?.pendingDecisionCount ?? 0);
      const runningCount = attn
        ? attn.runningCount
        : (dp?.runningCount ?? dp?.activeWorkersCount ?? 0);
      const isRunning = attn ? attn.isRunning : runningCount > 0;
      const hasNeedsYou = needsYouCount > 0;
      out[p.id] = {
        projectId: p.id,
        needsYouCount,
        hasNeedsYou,
        isRunning,
        runningCount,
        signal: hasNeedsYou ? "waiting_for_user" : isRunning ? "running" : "idle",
      };
    }
    return out;
  }, [projects, pulseById, v3?.projectAttentionById]);

  const hasOtherProjectPending = useMemo(() => {
    if (!sidebarProjectId) return false;
    return projects.some(
      (p) =>
        p.id !== sidebarProjectId &&
        (attentionById[p.id]?.needsYouCount ?? 0) > 0,
    );
  }, [attentionById, projects, sidebarProjectId]);

  const totalNeedsYouCount =
    v3?.needsYouCount ??
    ((studio?.dispatchOverview.pendingDecisions.length ?? 0) +
      (studio?.dispatchOverview.pendingEvolutionCount ?? 0) +
      (studio?.inbox.blockers.length ?? 0) +
      (studio?.inbox.gates.length ?? 0));

  const activeDomain: ActiveDomainV5 =
    v3?.activeDomain ?? deriveActiveDomain(activeTab, projectViewMode);
  const isAllScope = Boolean(v3?.isAllProjectsScope) || activeDomain === "studio";
  const effectiveRailDomain = resolveRailDomain(activeDomain, activeTab);
  const showOtherProjectPending = !isAllScope && hasOtherProjectPending;

  const col1Mode = studio?.col1Mode ?? "rail";
  const isExpanded = col1Mode === "expanded";
  const col1Width = isExpanded ? COL1_EXPANDED_WIDTH : COL1_RAIL_WIDTH;
  const col1WidthRef = useRef(col1Width);
  col1WidthRef.current = col1Width;
  const [col1Hovered, setCol1Hovered] = useState(false);
  const [col1Dragging, setCol1Dragging] = useState(false);
  const col1DragSessionRef = useRef<{
    mode: "pointer" | "mouse";
    pointerId: number | null;
    targetEl: HTMLDivElement | null;
    hasPointerCapture: boolean;
    startX: number;
    startWidth: number;
    lastExpanded: boolean;
    prevBodyCursor: string;
    prevBodyUserSelect: string;
    removeListeners: () => void;
  } | null>(null);

  const finishCol1Drag = useCallback(() => {
    const session = col1DragSessionRef.current;
    if (!session) return;
    col1DragSessionRef.current = null;
    session.removeListeners();
    if (
      session.hasPointerCapture &&
      session.pointerId !== null &&
      session.targetEl
    ) {
      try {
        session.targetEl.releasePointerCapture?.(session.pointerId);
      } catch {
        // ignore pointer release errors
      }
    }
    if (typeof document !== "undefined") {
      document.body.style.cursor = session.prevBodyCursor;
      document.body.style.userSelect = session.prevBodyUserSelect;
    }
    setCol1Dragging(false);
    setCol1Hovered(false);
  }, []);

  useEffect(() => {
    return () => finishCol1Drag();
  }, [finishCol1Drag]);

  const handleCol1DragMove = useCallback(
    (clientX: number) => {
      const session = col1DragSessionRef.current;
      if (!session || !studio) return;
      const projectedWidth = session.startWidth + (clientX - session.startX);
      const nextExpanded = projectedWidth >= COL1_DRAG_TOGGLE_THRESHOLD;
      if (nextExpanded !== session.lastExpanded) {
        session.lastExpanded = nextExpanded;
        studio.setCol1Expanded(nextExpanded);
      }
    },
    [studio],
  );

  const startCol1Drag = useCallback(
    (
      mode: "pointer" | "mouse",
      clientX: number,
      pointerId: number | null,
      targetEl: HTMLDivElement | null,
    ) => {
      if (col1DragSessionRef.current) return;
      let hasPointerCapture = false;
      if (mode === "pointer" && pointerId !== null && targetEl) {
        try {
          targetEl.setPointerCapture?.(pointerId);
          hasPointerCapture = true;
        } catch {
          hasPointerCapture = false;
        }
      }
      const prevBodyCursor =
        typeof document !== "undefined" ? document.body.style.cursor : "";
      const prevBodyUserSelect =
        typeof document !== "undefined" ? document.body.style.userSelect : "";
      if (typeof document !== "undefined") {
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }
      const onPointerMove = (ev: PointerEvent) => {
        if (
          col1DragSessionRef.current?.mode === "pointer" &&
          (col1DragSessionRef.current.pointerId === null ||
            ev.pointerId === col1DragSessionRef.current.pointerId)
        ) {
          handleCol1DragMove(ev.clientX);
        }
      };
      const onPointerUp = (ev: PointerEvent) => {
        if (
          col1DragSessionRef.current?.mode === "pointer" &&
          (col1DragSessionRef.current.pointerId === null ||
            ev.pointerId === col1DragSessionRef.current.pointerId)
        ) {
          finishCol1Drag();
        }
      };
      const onMouseMove = (ev: MouseEvent) => {
        if (col1DragSessionRef.current?.mode === "mouse") {
          handleCol1DragMove(ev.clientX);
        }
      };
      const onMouseUp = () => {
        if (col1DragSessionRef.current?.mode === "mouse") {
          finishCol1Drag();
        }
      };
      const removeListeners = () => {
        if (typeof window === "undefined") return;
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
        window.removeEventListener("blur", finishCol1Drag);
      };
      if (typeof window !== "undefined") {
        window.addEventListener("pointermove", onPointerMove);
        window.addEventListener("pointerup", onPointerUp);
        window.addEventListener("pointercancel", onPointerUp);
        window.addEventListener("mousemove", onMouseMove);
        window.addEventListener("mouseup", onMouseUp);
        window.addEventListener("blur", finishCol1Drag);
      }
      const startWidth = col1WidthRef.current;
      col1DragSessionRef.current = {
        mode,
        pointerId,
        targetEl,
        hasPointerCapture,
        startX: clientX,
        startWidth,
        lastExpanded: startWidth >= COL1_DRAG_TOGGLE_THRESHOLD,
        prevBodyCursor,
        prevBodyUserSelect,
        removeListeners,
      };
      setCol1Dragging(true);
    },
    [finishCol1Drag, handleCol1DragMove],
  );

  useLayoutEffect(() => {
    if (!accountMenuPresence.mounted || typeof window === "undefined") return;
    const updatePosition = () => {
      const trigger = accountTriggerRef.current ?? accountContainerRef.current;
      if (!trigger) {
        setAccountPopoverPos(FALLBACK_ACCOUNT_POPOVER_POS);
        return;
      }
      const rect = trigger.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setAccountPopoverPos(FALLBACK_ACCOUNT_POPOVER_POS);
        return;
      }
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const maxLeft = Math.max(
        ACCOUNT_POPOVER_VIEWPORT_MARGIN,
        vw - ACCOUNT_POPOVER_WIDTH - ACCOUNT_POPOVER_VIEWPORT_MARGIN,
      );
      const left = Math.max(
        ACCOUNT_POPOVER_VIEWPORT_MARGIN,
        Math.min(Math.round(rect.left), maxLeft),
      );
      const bottom = Math.max(
        ACCOUNT_POPOVER_VIEWPORT_MARGIN,
        Math.round(vh - rect.top + ACCOUNT_POPOVER_GAP),
      );
      const maxHeight = Math.max(
        200,
        Math.floor(rect.top - ACCOUNT_POPOVER_GAP - ACCOUNT_POPOVER_VIEWPORT_MARGIN),
      );
      setAccountPopoverPos({ left, bottom, maxHeight });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [accountContainerRef, accountMenuPresence.mounted, isExpanded]);

  const inboxBadgeLabel =
    totalNeedsYouCount > 99 ? "99+" : String(totalNeedsYouCount);

  const handleSelectDomain = useCallback(
    (domain: ActiveDomainV5) => {
      if (!studio) return;
      if (isAllScope) {
        if (!v3?.isAllProjectsScope) {
          v3?.selectAllProjectsScope?.();
        }
        if (domain === "inbox") {
          studio.setActiveTab("triage", { navigationMode: "peer" });
          return;
        }
        if (domain === "settings") {
          studio.openSettings(studio.settingsSection || "general");
          return;
        }
        if (domain === "comm") {
          studio.setActiveTab("global_chat", { navigationMode: "peer" });
          return;
        }
        if (domain === "tasks") {
          if (v3?.enterProjectTasks && sidebarProjectId) {
            v3.enterProjectTasks(sidebarProjectId, { navigationMode: "peer" });
          } else {
            v3?.setActiveDomain("tasks", { projectId: sidebarProjectId ?? undefined });
          }
          return;
        }
        if (domain === "board") {
          studio.setActiveTab("global_board", { navigationMode: "peer" });
          studio.setCol2Open?.(true);
          return;
        }
        if (domain === "team") {
          const teamTab =
            allProjectsSubView.team === "capabilities" ||
            allProjectsSubView.team === "workflows" ||
            allProjectsSubView.team === "nodes" ||
            allProjectsSubView.team === "users" ||
            allProjectsSubView.team === "member_templates"
              ? allProjectsSubView.team
              : "member_templates";
          studio.setActiveTab(teamTab, { navigationMode: "peer" });
          return;
        }
        v3?.setActiveDomain(domain, { projectId: sidebarProjectId ?? undefined });
        return;
      }
      if (domain === "tasks" && v3?.enterProjectTasks && sidebarProjectId) {
        v3.enterProjectTasks(sidebarProjectId, { navigationMode: "peer" });
        return;
      }
      if (domain === "board" && v3?.enterProjectBoard && sidebarProjectId) {
        v3.enterProjectBoard(sidebarProjectId, {
          navigationMode: "peer",
          autoCollapseCol2: true,
        });
        return;
      }
      if (v3?.setActiveDomain) {
        v3.setActiveDomain(domain, { projectId: sidebarProjectId ?? undefined });
        return;
      }
      if (domain === "inbox") {
        studio.setActiveTab("triage", { navigationMode: "peer" });
      } else if (domain === "comm" && sidebarProjectId) {
        studio.openProjectView(sidebarProjectId, "comm", { navigationMode: "peer" });
      } else if ((domain === "work" || domain === "tasks") && sidebarProjectId) {
        studio.markProjectSubviewSeen?.(sidebarProjectId, "reports");
        studio.openProjectView(sidebarProjectId, "board", { navigationMode: "peer" });
      } else if (domain === "board" && sidebarProjectId) {
        studio.openProjectView(sidebarProjectId, "overview", { navigationMode: "peer" });
      } else if (domain === "docs" && sidebarProjectId) {
        studio.openProjectView(sidebarProjectId, "knowledge", { navigationMode: "peer" });
      } else if (domain === "team" && sidebarProjectId) {
        studio.openProjectView(sidebarProjectId, "team", { navigationMode: "peer" });
      } else if (domain === "preview" && sidebarProjectId) {
        // Strict C1: center preview only, never opens RightDock
        studio.openProjectView(sidebarProjectId, "preview", { navigationMode: "peer" });
      } else if (domain === "studio") {
        studio.setActiveTab("global_board", { navigationMode: "peer" });
      } else if (domain === "settings") {
        studio.openSettings(studio.settingsSection || "general");
      }
    },
    [allProjectsSubView.board, allProjectsSubView.comm, allProjectsSubView.team, isAllScope, sidebarProjectId, studio, v3],
  );

  const handleSelectAllProjectsScope = useCallback(() => {
    setSwitcherOpen(false);
    v3?.selectAllProjectsScope?.();
    if (effectiveRailDomain === "board") {
      const boardTab =
        allProjectsSubView.board === "workflows"
          ? "workflows"
          : allProjectsSubView.board === "studio"
            ? "studio"
            : "global_board";
      studio?.setActiveTab(boardTab, { navigationMode: "peer" });
      studio?.setCol2Open?.(true);
    } else if (effectiveRailDomain === "comm") {
      studio?.setActiveTab("global_chat", { navigationMode: "peer" });
    } else if (effectiveRailDomain === "team") {
      const teamTab =
        allProjectsSubView.team === "capabilities" ||
        allProjectsSubView.team === "nodes" ||
        allProjectsSubView.team === "users" ||
        allProjectsSubView.team === "member_templates"
          ? allProjectsSubView.team
          : "member_templates";
      studio?.setActiveTab(teamTab, { navigationMode: "peer" });
    }
  }, [allProjectsSubView.board, allProjectsSubView.comm, allProjectsSubView.team, effectiveRailDomain, studio, v3]);

  const handleSelectProject = useCallback(
    (projectId: string) => {
      setSwitcherOpen(false);
      if (activeDomain === "studio") {
        v3?.selectSingleProjectScope?.(projectId);
        if (effectiveRailDomain === "comm") {
          v3?.enterProjectComm?.(projectId, { navigationMode: "peer" });
        } else if (effectiveRailDomain === "team") {
          studio?.openProjectView(projectId, "team", { navigationMode: "peer" });
        } else {
          v3?.enterProjectBoard?.(projectId, { navigationMode: "peer" });
        }
        return;
      }
      if (v3?.selectSingleProjectScope) {
        v3.selectSingleProjectScope(projectId);
      } else if (v3?.switchProjectPreservingView) {
        v3.switchProjectPreservingView(projectId);
      } else {
        studio?.openProjectView(projectId, "overview", { navigationMode: "peer" });
      }
    },
    [activeDomain, effectiveRailDomain, studio, v3],
  );

  const handleOpenProjectSettingsInProject = useCallback(
    (projectId: string) => {
      setSwitcherOpen(false);
      if (v3?.setTeamSubView) {
        studio?.openProjectView(projectId, "team", { navigationMode: "peer" });
        v3.setTeamSubView("project_settings");
      } else {
        studio?.openProjectView(projectId, "team", { navigationMode: "peer" });
      }
    },
    [studio, v3],
  );

  const workUnread = Boolean(
    sidebarProjectId &&
      (studio?.isProjectSubviewUnread?.(sidebarProjectId, "overview") ||
        studio?.isProjectSubviewUnread?.(sidebarProjectId, "reports")),
  );
  const docsUnread = Boolean(
    sidebarProjectId && studio?.isProjectSubviewUnread?.(sidebarProjectId, "knowledge"),
  );
  const teamUnread = Boolean(
    sidebarProjectId && studio?.isProjectSubviewUnread?.(sidebarProjectId, "skills"),
  );

  useEffect(() => {
    if (
      (activeDomain === "work" ||
        activeDomain === "tasks" ||
        activeDomain === "board") &&
      sidebarProjectId &&
      studio?.isProjectSubviewUnread?.(sidebarProjectId, "reports")
    ) {
      studio.markProjectSubviewSeen?.(sidebarProjectId, "reports");
    }
  }, [activeDomain, sidebarProjectId, studio]);

  const coreDomains: CoreDomainItemSpec[] = [
    {
      domain: "inbox",
      label: "收件箱",
      tooltip: "收件箱",
      shortcutKey: "1",
      icon: "inbox",
      testId: "v1-nav-inbox",
      badgeCount: totalNeedsYouCount,
    },
    {
      domain: "comm",
      label: "会话",
      tooltip: "会话",
      shortcutKey: "2",
      icon: "message",
      testId: "rail-nav-comm",
      dotTone: commUnread || activeProjRunning > 0 ? "brand" : null,
      dotTestId: "rail-nav-comm-dot",
      unread: commUnread,
    },
    {
      domain: "tasks",
      label: "任务",
      tooltip: "任务",
      shortcutKey: "3",
      icon: "clipboard-check",
      testId: "rail-nav-tasks",
      dotTone: workUnread ? "brand" : null,
      dotTestId: "project-view-unread-overview",
      unread: workUnread,
    },
    {
      domain: "board",
      label: "看板",
      tooltip: "看板",
      shortcutKey: "4",
      icon: "kanban",
      testId: "project-view-tab-board",
    },
    {
      domain: "docs",
      label: "文档",
      tooltip: "文档",
      shortcutKey: "5",
      icon: "book-open",
      testId: "rail-nav-docs",
      dotTone: docsUnread ? "brand" : null,
      dotTestId: "rail-nav-docs-dot",
      unread: docsUnread,
    },
    {
      domain: "team",
      label: "团队",
      tooltip: "团队与治理",
      shortcutKey: "6",
      icon: "users",
      testId: "project-view-tab-team",
      dotTone: pendingProposalsCount > 0 ? "warning" : teamUnread ? "brand" : null,
      dotTestId: "rail-nav-team-dot",
      unread: teamUnread,
    },
    {
      domain: "preview",
      label: "预览",
      tooltip: "游戏预览",
      shortcutKey: "7",
      icon: "gamepad",
      testId: "v1-nav-preview",
      dotTone: previewLive ? "success" : null,
      dotTestId: "rail-nav-preview-dot",
    },
  ];

  if (!studio) return null;
  const {
    user,
    theme,
    toggleTheme,
    openSettings,
    setAccountModalOpen,
    openCreateProjectModal,
    refreshAll,
    refreshRuntimeAndDispatch,
    loadingData,
    logout,
    can,
    serverRestartState,
    wsStatus,
    toggleCol1Mode,
  } = studio;

  const accountPopover = accountMenuPresence.mounted ? (
    <div
      data-testid="account-menu-popover"
      data-motion-state={accountMenuPresence.phase}
      data-popover-placement="top-start"
      role="menu"
      aria-label="账户与设置菜单"
      style={{
        left: `${accountPopoverPos.left}px`,
        bottom: `${accountPopoverPos.bottom}px`,
        maxHeight:
          accountPopoverPos.maxHeight !== undefined
            ? `${accountPopoverPos.maxHeight}px`
            : "calc(100vh - 60px)",
      }}
      className="gs-popover gs-squircle fixed z-[75] w-[256px] max-w-[calc(100vw-16px)] space-y-0.5 overflow-y-auto rounded-[12px] bg-[var(--surface-raised)] p-1.5 text-[12px] gs-ring-hairline-menu"
    >
      <div className="mb-1 flex items-center justify-between gap-2 gs-hairline-b px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <UserAvatar user={user} size="md" />
          <div className="min-w-0">
            <div className="truncate font-semibold text-[var(--foreground)]">
              {user?.displayName ?? "创作者"}
            </div>
            <div className="truncate font-mono text-[11px] text-[var(--muted-foreground)]">
              @{user?.username ?? "admin"}
            </div>
          </div>
        </div>
        <span className="shrink-0 text-[11px] text-[var(--muted-foreground)]">
          {roleLabel}
        </span>
      </div>

      {/* Quota Pulse inside Owner avatar popover */}
      <div className="py-0.5">
        <SubscriptionQuotaEntry
          variant="sidebar-footer"
          fullWidth
          testIdPrefix="subscription-quota"
          wsStatus={wsStatus}
          usage={subscriptionUsage}
          loading={subscriptionUsageLoading}
          error={subscriptionUsageError}
          open={quotaPopoverOpen}
          suppressHover={false}
          onOpenChange={(nextOpen) => {
            if (nextOpen && !subscriptionUsage && !subscriptionUsageLoading) {
              void onRefreshSubscriptionUsage(false);
            }
            setQuotaPopoverOpen(nextOpen);
          }}
          onRefresh={onRefreshSubscriptionUsage}
          onClearCooldown={onClearQuotaCooldown}
          onOpenQuotaSettings={() => {
            setAccountMenuOpen(false);
            openSettings("quotas", "subscription-quota-config");
          }}
        />
      </div>

      <div className="my-1 gs-hairline-t" />

      {user?.mustChangePassword && !dismissedDefaultPwdNotice ? (
        <div
          data-testid="default-password-banner"
          className="gs-callout gs-callout-warning mx-0.5 mb-1 flex items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-[11px]"
        >
          <button
            type="button"
            data-testid="banner-change-password-button"
            onClick={() => {
              setAccountMenuOpen(false);
              setAccountModalOpen(true);
            }}
            className="inline-flex min-w-0 items-center gap-1.5 text-left text-[var(--gs-text-secondary)] transition hover:text-[var(--foreground)]"
          >
            <StudioIcon name="key" size="xs" tone="warning" className="shrink-0" />
            <span className="truncate font-medium">修改默认管理员密码</span>
          </button>
          <button
            type="button"
            aria-label="暂不提醒修改默认密码"
            onClick={() => setDismissedDefaultPwdNotice(true)}
            className="gs-icon-btn shrink-0 rounded p-0.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        </div>
      ) : null}

      {hasRuntimeDrift ? (
        <div
          data-testid="server-stale-warning"
          className="gs-callout gs-callout-warning mx-0.5 mb-1 space-y-1.5 rounded-lg p-2"
        >
          <div className="flex items-start gap-1.5 text-[11px] leading-snug text-[var(--gs-text-secondary)]">
            <StudioIcon name="shield-alert" size="sm" tone="warning" className="mt-0.5" />
            <span>
              {needsRepoRebuild
                ? `检测到源码存在未构建改动，需先构建再重启服务端生效${
                    pendingMigrationsCount ? `（含待执行迁移 ${pendingMigrationsCount} 项）` : ""
                  }`
                : needsServerRestart
                  ? `服务版本与前端/迁移存在滞后，建议重启服务端使新版本生效${
                      pendingMigrationsCount ? `（待执行迁移 ${pendingMigrationsCount} 项）` : ""
                    }`
                  : "检测到网页端已有新版本构建，刷新页面即可加载最新界面与图标"}
            </span>
          </div>
          {canSelfRebuild ? (
            <button
              type="button"
              data-testid="menu-self-rebuild-restart-button"
              disabled={rebuildingBackendServer}
              onClick={onSelfRebuildFromMenu}
              className="gs-btn-primary inline-flex w-full items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition disabled:opacity-60"
            >
              <StudioIcon name="refresh" size="xs" spin={rebuildingBackendServer} />
              <span>{rebuildingBackendServer ? "正在构建并重启..." : "一键构建并重启"}</span>
            </button>
          ) : null}
          {needsServerRestart && !canSelfRebuild && (isLocalDesktopServer || can("governance_manage")) ? (
            <button
              type="button"
              data-testid="restart-server-from-menu-button"
              disabled={restartingBackendServer}
              onClick={onRestartServerFromMenu}
              className="gs-btn-primary inline-flex w-full items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition disabled:opacity-60"
            >
              <StudioIcon name="refresh" size="xs" spin={restartingBackendServer} />
              <span>
                {restartingBackendServer
                  ? "正在重启服务端..."
                  : isLocalDesktopServer
                    ? "立即重启本地服务端"
                    : "立即重启服务端"}
              </span>
            </button>
          ) : null}
          {!isNativeApp && (clientBundleStale || serverWebBuildMismatch) ? (
            <button
              type="button"
              data-testid="reload-latest-web-button"
              disabled={reloadingLatestWeb}
              onClick={() => {
                setAccountMenuOpen(false);
                onReloadLatestWeb();
              }}
              className="gs-btn-ghost inline-flex h-[28px] w-full items-center justify-center gap-1 rounded-[6px] px-2 text-[11px] font-medium transition-colors disabled:opacity-60"
            >
              <StudioIcon name="refresh" size="xs" spin={reloadingLatestWeb} />
              <span>{reloadingLatestWeb ? "正在清理缓存并刷新..." : "立即刷新加载新版页面"}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      <button
        type="button"
        role="menuitem"
        data-testid="nav-settings"
        onClick={() => {
          setAccountMenuOpen(false);
          openSettings("general");
        }}
        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition ${
          activeTab === "settings" ? "gs-nav-item-active" : "gs-nav-item"
        }`}
      >
        <span className="flex items-center gap-2">
          <StudioIcon name="settings" size="sm" tone="muted" />
          <span>设置</span>
        </span>
        <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">
          {formatSettingsShortcut()}
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="menu-theme-toggle-button"
        onClick={() => toggleTheme()}
        className="gs-nav-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition"
      >
        <span className="flex items-center gap-2">
          <StudioIcon name={theme === "dark" ? "sun" : "moon"} size="sm" tone="muted" />
          <span>外观主题</span>
        </span>
        <span className="text-[11px] text-[var(--muted-foreground)]">
          {theme === "dark" ? "深色" : "浅色"}
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="open-account-modal-button"
        onClick={() => {
          setAccountMenuOpen(false);
          setAccountModalOpen(true);
        }}
        className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition"
      >
        <StudioIcon name="user-cog" size="sm" tone="muted" />
        <span>账户与安全</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="menu-refresh-all-button"
        onClick={() => {
          setAccountMenuOpen(false);
          void refreshRuntimeAndDispatch({ forceRefreshRuntime: true });
          void refreshAll();
        }}
        className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition"
      >
        <StudioIcon name="refresh" size="sm" tone="muted" spin={loadingData} />
        <span>刷新全部数据</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="menu-reload-client-ui-button"
        disabled={reloadingLatestWeb}
        onClick={() => {
          setAccountMenuOpen(false);
          onReloadLatestWeb();
        }}
        className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition disabled:opacity-60"
      >
        <StudioIcon name="refresh" size="sm" tone="muted" spin={reloadingLatestWeb} />
        <span>{reloadingLatestWeb ? "正在刷新界面..." : "刷新客户端界面"}</span>
      </button>

      {isLocalDesktopServer || can("governance_manage") ? (
        <button
          type="button"
          role="menuitem"
          data-testid="menu-restart-server-button"
          disabled={restartingBackendServer || serverRestartState.phase === "restarting"}
          onClick={onRestartServerFromMenu}
          className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition disabled:opacity-60"
        >
          <StudioIcon
            name="refresh"
            size="sm"
            tone="muted"
            spin={restartingBackendServer || serverRestartState.phase === "restarting"}
          />
          <span>
            {restartingBackendServer || serverRestartState.phase === "restarting"
              ? "正在重启服务端..."
              : isLocalDesktopServer
                ? "重启本地服务端"
                : "重启服务端"}
          </span>
        </button>
      ) : null}

      <div className="my-1 gs-hairline-t" />

      <button
        type="button"
        role="menuitem"
        data-testid="menu-logout-button"
        onClick={() => {
          setAccountMenuOpen(false);
          void logout();
        }}
        className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:text-[var(--destructive)]"
      >
        <StudioIcon name="logout" size="sm" />
        <span>退出登录</span>
      </button>
    </div>
  ) : null;

  const searchShortcut = formatModKey("K");
  const railResizeShortcut = formatCol1ToggleShortcut();
  const railResizeLabel = `拖拽调整左侧导航栏 · 双击切换 (${railResizeShortcut})`;

  const renderRailTooltip = (
    content: string,
    shortcut: string | undefined,
    node: React.ReactElement,
  ) => {
    if (isExpanded) return node;
    return (
      <StudioTooltip content={content} shortcut={shortcut} placement="right">
        {node}
      </StudioTooltip>
    );
  };

  return (
    <aside
      data-testid="primary-icon-rail"
      data-v5-col1="true"
      data-3plus1-col="1"
      data-expanded={isExpanded ? "true" : "false"}
      data-col1-mode={col1Mode}
      data-dragging={col1Dragging ? "true" : "false"}
      data-mac-inset={isMacDesktop ? "true" : "false"}
      aria-label="主域图标导航"
      style={{ "--gs-v5-col1-w": `${col1Width}px` } as CSSProperties}
      className="gs-v5-col1 relative z-[25] flex h-full shrink-0 flex-col min-h-0 select-none overflow-visible"
    >
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {/* macOS Electron native traffic light safe area */}
      {isMacDesktop ? (
        <div
          data-testid="mac-traffic-light-inset"
          data-tauri-drag-region
          className="h-[36px] w-full shrink-0"
        />
      ) : null}

      {/* Zone A: Project Switcher + Top Rail Collapse Toggle + Global Search */}
      <div
        data-testid="primary-rail-zone-a"
        className={`flex shrink-0 flex-col gap-1 ${
          isExpanded ? "px-2 pt-1.5 pb-1" : "items-center px-1.5 pt-1.5 pb-1"
        }`}
      >
        <div
          className={
            isExpanded
              ? "relative flex w-full items-center gap-1"
              : "relative flex flex-col items-center gap-1"
          }
        >
          {renderRailTooltip(
            isAllScope
              ? "全部项目（点击切换作用域）"
              : sidebarProject
                ? `切换项目（${sidebarProject.name}）`
                : "选择或新建项目",
            formatModKey("P"),
            <button
              ref={switcherTriggerRef}
              type="button"
              data-testid="project-switcher-trigger"
              data-scope={isAllScope ? "all" : "project"}
              aria-haspopup="menu"
              aria-expanded={switcherOpen}
              aria-label={
                isAllScope
                  ? "切换项目：全部项目"
                  : sidebarProject
                    ? `切换项目：${sidebarProject.name}`
                    : "选择或新建项目"
              }
              title={
                isAllScope
                  ? `切换项目：全部项目 (${formatModKey("P")})`
                  : sidebarProject
                    ? `切换项目：${sidebarProject.name} (${formatModKey("P")})`
                    : `选择或新建项目 (${formatModKey("P")})`
              }
              onClick={() => setSwitcherOpen((prev) => !prev)}
              className={`gs-v5-rail-btn ${
                isExpanded
                  ? "min-w-0 flex-1 justify-start gap-2 px-1.5 h-[32px]"
                  : "h-[32px] w-[32px] justify-center"
              }`}
            >
              {isAllScope ? (
                <span
                  aria-hidden="true"
                  data-scope="all"
                  data-avatar-shape="circle"
                  className="gs-v2-proj-badge gs-v2-proj-badge-brand shrink-0 !h-[26px] !w-[26px] !rounded-full"
                >
                  <StudioIcon name="layers" size="sm" />
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  data-initial={sidebarProject ? getProjectMonogram(sidebarProject) : "GS"}
                  data-avatar-shape="circle"
                  className={`gs-v2-proj-badge shrink-0 !h-[26px] !w-[26px] !text-[11px] !rounded-full ${
                    sidebarProject
                      ? getProjectBadgeToneClass(sidebarProject.id)
                      : "gs-v2-proj-badge-brand"
                  }`}
                />
              )}
              {isExpanded ? (
                <>
                  <span className="min-w-0 flex-1 truncate text-left text-[13px] font-semibold text-[var(--foreground)]">
                    {isAllScope ? "全部项目" : (sidebarProject?.name ?? "暂无项目")}
                  </span>
                  <StudioIcon
                    name="chevrons-up-down"
                    size="xs"
                    className="shrink-0 text-[var(--faint-foreground)]"
                  />
                </>
              ) : null}
              {showOtherProjectPending ? (
                <span
                  data-testid="project-switcher-other-pending-dot"
                  data-dot-tone="warning"
                  aria-hidden="true"
                  className="gs-v5-rail-dot bg-[var(--warning)]"
                />
              ) : null}
            </button>,
          )}
        </div>

        {renderRailTooltip(
          "全局搜索与命令",
          searchShortcut,
          <button
            type="button"
            data-testid="v1-sidebar-search-trigger"
            aria-label={`全局搜索与命令 (${searchShortcut})`}
            title={`全局搜索与命令 (${searchShortcut})`}
            onClick={onOpenCommandPalette}
            className={`gs-v5-rail-btn ${
              isExpanded
                ? "w-full justify-start gap-2 px-2 h-[30px]"
                : "h-[30px] w-[32px] justify-center"
            }`}
          >
            <StudioIcon name="search" size="md" strokeWidth={1.65} className="shrink-0" />
            {isExpanded ? (
              <>
                <span className="min-w-0 flex-1 truncate text-left text-[12px]">
                  搜索
                </span>
                <span className="shrink-0 font-mono text-[11px] text-[var(--faint-foreground)]">
                  {searchShortcut}
                </span>
              </>
            ) : null}
          </button>,
        )}
      </div>

      <div className={`gs-v5-rail-sep ${isExpanded ? "mx-3 w-auto" : "mx-auto"}`} aria-hidden="true" />

      {/* Zone B: Locked 7 Core Project Domains */}
      <nav
        data-testid="primary-rail-zone-b"
        aria-label="核心项目域"
        className={`flex shrink-0 flex-col gap-[2px] ${
          isExpanded ? "px-2" : "items-center px-1.5"
        }`}
      >
        {coreDomains.map((item) => {
          const active = effectiveRailDomain === item.domain;
          const shortcut = formatModKey(item.shortcutKey);
          const showBadge =
            item.domain === "inbox" && (item.badgeCount ?? 0) > 0;
          const dotColorClass =
            item.dotTone === "warning"
              ? "bg-[var(--warning)]"
              : item.dotTone === "success"
                ? "bg-[var(--success)]"
                : item.dotTone === "brand"
                  ? "bg-[var(--brand)]"
                  : "";

          return (
            <div key={item.domain} className={isExpanded ? "w-full" : "contents"}>
              {renderRailTooltip(
                item.tooltip,
                shortcut,
                <button
                  type="button"
                  data-testid={item.testId}
                  data-rail-domain={item.domain}
                  data-active={active ? "true" : "false"}
                  data-unread={item.unread ? "true" : "false"}
                  aria-current={active ? "page" : undefined}
                  aria-label={
                    showBadge ? `${item.tooltip} (${inboxBadgeLabel})` : item.tooltip
                  }
                  title={`${item.tooltip} (${shortcut})`}
                  onClick={() => handleSelectDomain(item.domain)}
                  className={`gs-v5-rail-btn ${
                    isExpanded
                      ? "w-full justify-start gap-2 px-2 h-[30px]"
                      : "h-[32px] w-[34px] justify-center"
                  }`}
                >
                  <StudioIcon
                    name={item.icon}
                    size="md"
                    strokeWidth={active ? 1.85 : 1.65}
                    className="shrink-0"
                  />
                  {isExpanded ? (
                    <span className="min-w-0 flex-1 truncate text-left text-[13px]">
                      {item.label}
                    </span>
                  ) : null}
                  {showBadge ? (
                    <span
                      data-testid="v1-nav-inbox-badge"
                      className={`gs-v5-rail-badge tabular-nums ${
                        isExpanded ? "ml-auto static" : "absolute top-[0px] right-[-2px]"
                      }`}
                    >
                      {inboxBadgeLabel}
                    </span>
                  ) : item.dotTone ? (
                    <span
                      data-testid={item.dotTestId}
                      data-dot-tone={item.dotTone}
                      aria-hidden="true"
                      className={`${
                        isExpanded ? "ml-auto h-1.5 w-1.5 rounded-full shrink-0" : "gs-v5-rail-dot"
                      } ${dotColorClass}`}
                    />
                  ) : null}
                </button>,
              )}
            </div>
          );
        })}
      </nav>

      {/* Spacer pushing Zone C strictly to bottom */}
      <div className="min-h-2 flex-1" />

      <div className={`gs-v5-rail-sep ${isExpanded ? "mx-3 w-auto" : "mx-auto"}`} aria-hidden="true" />

      {/* Zone C: Minimal single Owner avatar (Codex-style menu hosts Settings, theme, security, logout) */}
      <div
        data-testid="primary-rail-zone-c"
        className={`flex shrink-0 flex-col gap-[2px] ${
          isExpanded ? "px-2 pb-3" : "items-center px-1.5 pb-3"
        }`}
      >
        <div
          ref={accountContainerRef}
          className={
            isExpanded
              ? "relative flex w-full items-center"
              : "relative flex justify-center overflow-visible"
          }
        >
          {accountPopover}
          {isExpanded || accountMenuOpen ? (
            <button
              ref={accountTriggerRef}
              type="button"
              data-testid="account-menu-trigger"
              aria-label="账户与设置"
              aria-haspopup="menu"
              aria-expanded={accountMenuOpen}
              onClick={() => {
                setQuotaPopoverOpen(false);
                setAccountMenuOpen((prev) => !prev);
              }}
              className={`gs-v5-rail-btn ${
                isExpanded
                  ? "h-[32px] min-w-0 flex-1 justify-start gap-2 px-1.5"
                  : "relative h-[32px] w-[32px] justify-center rounded-full"
              }`}
            >
              <UserAvatar user={user} size="sm" testId="sidebar-user-avatar" />
              {isExpanded ? (
                <span className="min-w-0 flex-1 truncate text-left text-[12px] font-medium text-[var(--foreground)]">
                  {user?.displayName || user?.username || "制作人"}
                </span>
              ) : null}
              {user?.mustChangePassword || hasRuntimeDrift ? (
                <span
                  data-testid="avatar-security-dot"
                  className={
                    isExpanded
                      ? "h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--warning)]"
                      : "gs-v5-rail-dot bg-[var(--warning)]"
                  }
                />
              ) : null}
            </button>
          ) : (
            <StudioTooltip content="账户与设置" shortcut={formatSettingsShortcut()} placement="right">
              <button
                ref={accountTriggerRef}
                type="button"
                data-testid="account-menu-trigger"
                aria-label="账户与设置"
                aria-haspopup="menu"
                aria-expanded={accountMenuOpen}
                title={`账户与设置 (${formatSettingsShortcut()})`}
                onClick={() => {
                  setQuotaPopoverOpen(false);
                  setAccountMenuOpen((prev) => !prev);
                }}
                className="gs-v5-rail-btn relative h-[32px] w-[32px] justify-center rounded-full"
              >
                <UserAvatar user={user} size="sm" testId="sidebar-user-avatar" />
                {user?.mustChangePassword || hasRuntimeDrift ? (
                  <span
                    data-testid="avatar-security-dot"
                    className="gs-v5-rail-dot bg-[var(--warning)]"
                  />
                ) : null}
              </button>
            </StudioTooltip>
          )}
        </div>
      </div>
      </div>

      {col1Dragging && typeof document !== "undefined"
        ? createPortal(
            <div
              data-testid="col1-resize-overlay"
              aria-hidden="true"
              className="fixed inset-0 z-50 cursor-col-resize select-none"
            />,
            document.body,
          )
        : null}

      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="拖拽调整左侧导航栏"
        aria-valuemin={COL1_RAIL_WIDTH}
        aria-valuemax={COL1_EXPANDED_WIDTH}
        aria-valuenow={col1Width}
        aria-valuetext={`${col1Width}px`}
        data-testid="col1-resize-handle"
        data-hovered={col1Hovered ? "true" : "false"}
        data-dragging={col1Dragging ? "true" : "false"}
        data-tauri-drag-region="false"
        title={railResizeLabel}
        onMouseEnter={() => setCol1Hovered(true)}
        onMouseLeave={() => setCol1Hovered(false)}
        onPointerDown={(ev: ReactPointerEvent<HTMLDivElement>) => {
          if (ev.pointerType === "mouse" && ev.button !== 0) return;
          ev.preventDefault();
          startCol1Drag("pointer", ev.clientX, ev.pointerId, ev.currentTarget);
        }}
        onMouseDown={(ev: ReactMouseEvent<HTMLDivElement>) => {
          if (ev.button !== 0 || col1DragSessionRef.current) return;
          ev.preventDefault();
          startCol1Drag("mouse", ev.clientX, null, ev.currentTarget);
        }}
        onDoubleClick={(ev: ReactMouseEvent<HTMLDivElement>) => {
          ev.preventDefault();
          toggleCol1Mode();
        }}
        onKeyDown={(ev: ReactKeyboardEvent<HTMLDivElement>) => {
          if (ev.key === "ArrowRight") {
            ev.preventDefault();
            studio.setCol1Expanded(true);
          } else if (ev.key === "ArrowLeft") {
            ev.preventDefault();
            studio.setCol1Expanded(false);
          } else if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            toggleCol1Mode();
          }
        }}
        className="gs-col1-resize-handle hidden lg:block"
      />

      <ProjectSwitcherPopover
        open={switcherOpen}
        projects={projects}
        activeProjectId={sidebarProjectId}
        pinnedProjectIds={v3?.pinnedProjectIds ?? []}
        attentionById={attentionById}
        runningCountById={runningCountById}
        isAllProjectsScope={isAllScope}
        onSelectAllProjectsScope={handleSelectAllProjectsScope}
        onSelectProject={handleSelectProject}
        onOpenAllProjects={handleSelectAllProjectsScope}
        onOpenProjectSettings={handleOpenProjectSettingsInProject}
        onCreateProject={() => openCreateProjectModal("idea")}
        onClose={() => setSwitcherOpen(false)}
        anchorRef={switcherTriggerRef}
      />
    </aside>
  );
}
