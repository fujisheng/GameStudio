import { Suspense, lazy } from "react";
import type { Project } from "@gamestudio/protocol";
import type { MobileProjectWorkbenchSubTab } from "../../../lib/mobile-navigation";
import {
  getMobileProjectBadgeTone,
  getProjectInitial,
} from "../../../lib/v3/project-presentation";
import { StudioIcon } from "../../icons";
import "../../../styles/mobile-v2.css";

const LazyProjectBoardHome = lazy(() =>
  import("../board/ProjectBoardHome").then((m) => ({
    default: m.ProjectBoardHome,
  })),
);
const LazyProjectKnowledgeBaseView = lazy(() =>
  import("../../ProjectKnowledgeBaseView").then((m) => ({
    default: m.ProjectKnowledgeBaseView,
  })),
);
const LazyProjectPreviewView = lazy(() =>
  import("../../ProjectPreviewView").then((m) => ({
    default: m.ProjectPreviewView,
  })),
);
const LazyProjectTeamPanel = lazy(() =>
  import("../../team/ProjectTeamPanel").then((m) => ({
    default: m.ProjectTeamPanel,
  })),
);

export const MOBILE_WORKBENCH_SUBTABS: ReadonlyArray<{
  id: MobileProjectWorkbenchSubTab;
  label: string;
}> = [
  { id: "tasks", label: "任务" },
  { id: "board", label: "看板" },
  { id: "docs", label: "文档" },
  { id: "preview", label: "预览" },
  { id: "team", label: "团队" },
];

export interface MobileProjectWorkbenchProps {
  project: Project;
  subTab: MobileProjectWorkbenchSubTab;
  onSubTabChange: (subTab: MobileProjectWorkbenchSubTab) => void;
  onBack: () => void;
  onOpenSupervisorChat: (projectId: string) => void;
  onOpenSearch?: () => void;
}

/**
 * Mobile v9.0 pushed Single-Project Workbench shell (bottom tab bar hidden).
 * Phase A establishes the single `48px + env(safe-area-inset-top)` header,
 * 5 underline sub-tabs, and clean mount boundary for Phase C.
 */
export function MobileProjectWorkbench({
  project,
  subTab,
  onSubTabChange,
  onBack,
  onOpenSupervisorChat,
  onOpenSearch,
}: MobileProjectWorkbenchProps) {
  return (
    <div
      data-testid="mobile-project-workbench"
      data-project-id={project.id}
      data-workbench-subtab={subTab}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      <header
        data-testid="mobile-workbench-header"
        data-mobile-pushed-header="true"
        className="gs-mob-pushed-head"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            data-testid="mobile-workbench-back"
            aria-label="返回项目"
            onClick={onBack}
            className="gs-mob-icon-btn text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="arrow-left" size="sm" strokeWidth={1.8} />
          </button>
          <span
            aria-hidden="true"
            data-avatar-shape="circle"
            className={`inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${getMobileProjectBadgeTone(project.id)}`}
          >
            {getProjectInitial(project)}
          </span>
          <h1 className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
            {project.name}
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="mobile-workbench-supervisor-btn"
            aria-label="主管对话"
            onClick={() => onOpenSupervisorChat(project.id)}
            className="gs-mob-icon-btn"
          >
            <StudioIcon name="message" size="sm" strokeWidth={1.6} />
          </button>
          {onOpenSearch ? (
            <button
              type="button"
              data-testid="mobile-workbench-search-btn"
              aria-label="搜索"
              onClick={onOpenSearch}
              className="gs-mob-icon-btn"
            >
              <StudioIcon name="search" size="sm" strokeWidth={1.6} />
            </button>
          ) : null}
        </div>
      </header>

      <nav
        data-testid="mobile-workbench-subtabs"
        aria-label="项目工作台页签"
        className="gs-v3-no-scrollbar flex h-[44px] shrink-0 items-stretch gap-1 overflow-x-auto border-b border-[var(--border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-3"
      >
        {MOBILE_WORKBENCH_SUBTABS.map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`mobile-workbench-tab-${tab.id}`}
              data-active={active ? "true" : "false"}
              aria-current={active ? "page" : undefined}
              onClick={() => onSubTabChange(tab.id)}
              className={`relative inline-flex min-h-[44px] shrink-0 items-center px-3 text-[13px] transition-colors ${
                active
                  ? "font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                  : "font-medium text-[var(--muted-foreground,var(--gs-text-muted))]"
              }`}
            >
              <span>{tab.label}</span>
              {active ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-[var(--foreground,var(--gs-text-strong))]"
                />
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="gs-mob-suppress-inner-header flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pb-[env(safe-area-inset-bottom,0px)]">
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              正在加载…
            </div>
          }
        >
          {subTab === "tasks" ? (
            <LazyProjectBoardHome
              key={`${project.id}:tasks`}
              scope={{ kind: "project", projectId: project.id }}
              forceDomain="tasks"
            />
          ) : subTab === "board" ? (
            <LazyProjectBoardHome
              key={`${project.id}:board`}
              scope={{ kind: "project", projectId: project.id }}
              forceDomain="board"
            />
          ) : subTab === "docs" ? (
            <LazyProjectKnowledgeBaseView
              key={`${project.id}:docs`}
              projectId={project.id}
              projectName={project.name}
            />
          ) : subTab === "preview" ? (
            <LazyProjectPreviewView
              key={`${project.id}:preview`}
              project={project}
              dispatchState={null}
              loading={false}
              onRefresh={() => undefined}
              onOpenReport={() => undefined}
              onBackToChat={() => onOpenSupervisorChat(project.id)}
            />
          ) : (
            <LazyProjectTeamPanel
              key={`${project.id}:team`}
              projectId={project.id}
            />
          )}
        </Suspense>
      </div>
    </div>
  );
}
