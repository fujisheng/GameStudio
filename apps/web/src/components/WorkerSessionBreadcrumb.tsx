import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { StudioIcon } from "./icons";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import type { WorkerSessionSummary } from "../lib/api";
import { getWorkerJobStatusMeta } from "../lib/dispatch-turn-status";
import { resolveWorkerJobSignal } from "../lib/status-signals";
import type { ProjectViewMode } from "../lib/store";
import {
  buildWorkerSessionBreadcrumb,
  canSwitchWorkerInBreadcrumb,
} from "../lib/worker-session-breadcrumb";

export interface WorkerSessionBreadcrumbSibling {
  id: string;
  roleLabel: string;
  taskTitle: string;
  status: string;
}

export interface WorkerSessionBreadcrumbProps {
  projectId: string;
  projectName: string;
  jobId: string;
  taskTitle: string;
  roleLabel: string;
  status: string;
  returnView?: ProjectViewMode | null;
  siblingJobs?: ReadonlyArray<WorkerSessionBreadcrumbSibling>;
  workers?: ReadonlyArray<WorkerSessionSummary>;
  selectedAssignmentId?: string | null;
  onNavigateProject: () => void;
  onNavigateTask: () => void;
  onSwitchSiblingJob?: (jobId: string) => void;
  onSelectAssignment?: (assignmentId: string | null) => void;
  testIdPrefix?: string;
}

export function WorkerSessionBreadcrumb({
  projectId,
  projectName,
  jobId,
  taskTitle,
  roleLabel,
  status,
  returnView = null,
  siblingJobs = [],
  workers = [],
  selectedAssignmentId = null,
  onNavigateProject,
  onNavigateTask,
  onSwitchSiblingJob,
  onSelectAssignment,
  testIdPrefix = "worker-breadcrumb",
}: WorkerSessionBreadcrumbProps) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const segments = useMemo(
    () =>
      buildWorkerSessionBreadcrumb({
        projectId,
        projectName,
        jobId,
        taskTitle,
        roleLabel,
        returnView,
      }),
    [projectId, projectName, jobId, taskTitle, roleLabel, returnView],
  );

  const projectSeg = segments[0]!;
  const taskSeg = segments[1]!;
  const workerSeg = segments[2]!;

  const canSwitch = canSwitchWorkerInBreadcrumb(
    siblingJobs.length,
    workers.length,
  );
  const signal = resolveWorkerJobSignal(status);
  const statusMeta = getWorkerJobStatusMeta(status);

  useEffect(() => {
    setSwitcherOpen(false);
  }, [jobId]);

  useLayoutEffect(() => {
    if (!switcherOpen || typeof window === "undefined") {
      setMenuStyle(null);
      return;
    }
    const updatePos = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const menuWidth = Math.min(340, Math.max(260, window.innerWidth - 24));
      const rawLeft = rect.left > 0 ? rect.left : 16;
      const clampedLeft = Math.max(
        12,
        Math.min(rawLeft, window.innerWidth - menuWidth - 12),
      );
      const top = rect.bottom > 0 ? rect.bottom + 6 : 48;
      setMenuStyle({
        position: "fixed",
        top,
        left: clampedLeft,
        width: menuWidth,
        zIndex: 60,
      });
    };
    updatePos();
    window.addEventListener("resize", updatePos);
    return () => {
      window.removeEventListener("resize", updatePos);
    };
  }, [switcherOpen]);

  useEffect(() => {
    if (!switcherOpen) return;
    const handlePointerDown = (ev: MouseEvent | TouchEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setSwitcherOpen(false);
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setSwitcherOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [switcherOpen]);

  const navTestId =
    testIdPrefix === "worker-breadcrumb"
      ? "worker-session-breadcrumb"
      : `${testIdPrefix}-session`;

  const switcherMenu =
    switcherOpen && canSwitch ? (
      <div
        ref={menuRef}
        role="menu"
        data-testid={`${testIdPrefix}-switcher-menu`}
        style={
          menuStyle ?? {
            position: "fixed",
            top: 48,
            left: 16,
            width: 300,
            zIndex: 60,
          }
        }
        className="gs-floating gs-selectable rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] p-1.5 text-xs"
      >
        {siblingJobs.length > 1 && (
          <div className="space-y-0.5">
            <div className="px-2 py-1 text-[11px] font-medium gs-text-muted">
              运行中 Worker ({siblingJobs.length})
            </div>
            {siblingJobs.map((sib) => {
              const selected = sib.id === jobId;
              const sibSignal = resolveWorkerJobSignal(sib.status);
              return (
                <button
                  key={sib.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  data-testid={`worker-switcher-job-${sib.id}`}
                  onClick={() => {
                    setSwitcherOpen(false);
                    if (!selected) {
                      onSwitchSiblingJob?.(sib.id);
                    }
                  }}
                  className={`flex w-full items-start justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                    selected
                      ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text)] font-medium"
                      : "text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
                  }`}
                >
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="flex items-center gap-2 min-w-0">
                      <StatusSignalIndicator signal={sibSignal} showQuietIcon />
                      <span className="truncate font-medium">
                        {sib.roleLabel}
                      </span>
                    </span>
                    <span className="block truncate pl-3.5 text-[11px] font-normal gs-text-muted">
                      {sib.taskTitle}
                    </span>
                  </span>
                  {selected && (
                    <StudioIcon
                      name="check"
                      size="xs"
                      tone="secondary"
                      className="mt-0.5 shrink-0"
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {siblingJobs.length > 1 && workers.length > 1 && (
          <div className="my-1 h-px bg-[var(--gs-hairline)]" />
        )}

        {workers.length > 1 && (
          <div className="space-y-0.5">
            <div className="px-2 py-1 text-[11px] font-medium gs-text-muted">
              执行轮次 ({workers.length})
            </div>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={selectedAssignmentId === null}
              data-testid="worker-switcher-round-all"
              onClick={() => {
                setSwitcherOpen(false);
                onSelectAssignment?.(null);
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                selectedAssignmentId === null
                  ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text)] font-medium"
                  : "text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
              }`}
            >
              <span>全部轮次 ({workers.length})</span>
              {selectedAssignmentId === null && (
                <StudioIcon name="check" size="xs" tone="secondary" />
              )}
            </button>
            {workers.map((ws) => {
              const selected = selectedAssignmentId === ws.assignmentId;
              const roundMeta = getWorkerJobStatusMeta(ws.status);
              return (
                <button
                  key={ws.assignmentId}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  data-testid={`worker-switcher-round-${ws.assignmentId}`}
                  onClick={() => {
                    setSwitcherOpen(false);
                    onSelectAssignment?.(selected ? null : ws.assignmentId);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                    selected
                      ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text)] font-medium"
                      : "text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
                  }`}
                >
                  <span className="truncate font-mono text-[11px]">
                    #{ws.attemptNo} {ws.providerId}
                    {ws.effectiveModelLabel
                      ? ` · ${ws.effectiveModelLabel}`
                      : ""}
                  </span>
                  <span className="inline-flex items-center gap-1.5 shrink-0">
                    <span className={`text-[11px] ${roundMeta.textClass}`}>
                      {roundMeta.label}
                    </span>
                    {selected && (
                      <StudioIcon name="check" size="xs" tone="secondary" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    ) : null;

  return (
    <nav
      aria-label="Worker 会话路径"
      data-testid={navTestId}
      data-tauri-drag-region
      className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden"
    >
      <button
        type="button"
        data-tauri-drag-region="false"
        data-testid={`${testIdPrefix}-project`}
        title={projectSeg.tooltip}
        onClick={onNavigateProject}
        className="inline-flex h-[24px] max-w-[132px] shrink-0 items-center overflow-hidden rounded-md px-1.5 text-[13px] font-medium tracking-[-0.01em] text-[var(--gs-text-secondary)] transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
      >
        <span className="min-w-0 truncate">{projectSeg.label}</span>
      </button>

      <StudioIcon
        name="chevron-right"
        size="xs"
        tone="muted"
        className="shrink-0 opacity-45"
      />

      <button
        type="button"
        data-tauri-drag-region="false"
        data-testid={`${testIdPrefix}-task`}
        title={taskSeg.tooltip}
        onClick={onNavigateTask}
        className="inline-flex h-[24px] min-w-[48px] max-w-[260px] flex-initial items-center overflow-hidden rounded-md px-1.5 text-[13px] font-medium tracking-[-0.01em] text-[var(--gs-text-secondary)] transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
      >
        <span className="min-w-0 truncate">{taskSeg.label}</span>
      </button>

      <StudioIcon
        name="chevron-right"
        size="xs"
        tone="muted"
        className="shrink-0 opacity-45"
      />

      {canSwitch ? (
        <button
          ref={triggerRef}
          type="button"
          data-tauri-drag-region="false"
          data-testid={`${testIdPrefix}-worker`}
          aria-haspopup="menu"
          aria-expanded={switcherOpen}
          title="切换并行 Worker 或查看执行轮次"
          onClick={() => setSwitcherOpen((prev) => !prev)}
          className={`inline-flex h-[24px] min-w-[100px] max-w-[240px] shrink items-center gap-1 rounded-md px-1.5 text-[13px] font-semibold tracking-[-0.015em] text-[var(--gs-text)] transition hover:bg-[var(--gs-surface-hover)] ${
            switcherOpen ? "bg-[var(--gs-surface-hover)]" : ""
          }`}
        >
          <span className="truncate">{workerSeg.label}</span>
          {siblingJobs.length > 1 && (
            <span className="shrink-0 font-mono text-[11px] font-normal gs-text-muted tabular-nums">
              ({siblingJobs.length})
            </span>
          )}
          <span
            className="gs-chevron-flip inline-flex shrink-0 opacity-60"
            data-open={switcherOpen ? "true" : "false"}
          >
            <StudioIcon name="chevron-down" size="xs" />
          </span>
        </button>
      ) : (
        <span
          aria-current="page"
          data-tauri-drag-region
          data-testid={`${testIdPrefix}-worker`}
          title={workerSeg.tooltip}
          className="min-w-[100px] max-w-[240px] shrink truncate px-1 py-0.5 text-[13px] font-semibold tracking-[-0.015em] text-[var(--gs-text)]"
        >
          {workerSeg.label}
        </span>
      )}

      <span
        data-tauri-drag-region
        data-testid={`${testIdPrefix}-status`}
        className="ml-1.5 mr-1.5 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] font-medium"
      >
        <StatusSignalIndicator signal={signal} showQuietIcon />
        <span className={statusMeta.textClass}>{statusMeta.label}</span>
      </span>

      {switcherMenu &&
        (typeof document !== "undefined"
          ? createPortal(switcherMenu, document.body)
          : switcherMenu)}
    </nav>
  );
}
