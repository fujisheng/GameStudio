import type { Project } from "@gamestudio/protocol";
import {
  useMobileNavStack,
  type MobileProjectWorkbenchSubTab,
} from "../../../lib/mobile-navigation";
import {
  getMobileProjectBadgeTone,
  getProjectInitial,
} from "../../../lib/v3/project-presentation";
import { StudioIcon } from "../../icons";
import { MobileWorkbenchBoardTab } from "./workbench/MobileWorkbenchBoardTab";
import { MobileWorkbenchDocsTab } from "./workbench/MobileWorkbenchDocsTab";
import { MobileWorkbenchPreviewTab } from "./workbench/MobileWorkbenchPreviewTab";
import { MobileWorkbenchTasksTab } from "./workbench/MobileWorkbenchTasksTab";
import { MobileWorkbenchTeamTab } from "./workbench/MobileWorkbenchTeamTab";
import "../../../styles/mobile-v2.css";
import "../../../styles/v3/mobile-workbench.css";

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
 * Mobile v9.0 单项目移动工作台（压栈全屏，底部 Tab Bar 由 AppShell 隐藏）。
 * 顶栏 48px + env(safe-area-inset-top)（← 项目 · 正圆徽标+项目名 · 主管对话 · 搜索），
 * 5 轻下划线子页签（任务 / 看板 / 文档 / 预览 / 团队），挂载 5 个移动原生子视图；
 * 进入第 3 级详情（任务详情 / 文档阅读器 / 全屏预览 / 治理子页）时隐藏工作台顶栏与子页签，严格执行单顶栏铁律。
 */
export function MobileProjectWorkbench({
  project,
  subTab,
  onSubTabChange,
  onBack,
  onOpenSupervisorChat,
  onOpenSearch,
}: MobileProjectWorkbenchProps) {
  const mobileNavStack = useMobileNavStack();
  const isDetailOpen = mobileNavStack.projectDetailOpen;

  return (
    <div
      data-testid="mobile-project-workbench"
      data-project-id={project.id}
      data-workbench-subtab={subTab}
      data-detail-open={isDetailOpen ? "true" : "false"}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      {!isDetailOpen ? (
        <>
          <header
            data-testid="mobile-workbench-header"
            data-mobile-pushed-header="true"
            className="gs-mob-pushed-head"
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <button
                type="button"
                data-testid="mobile-workbench-back"
                aria-label="返回项目"
                onClick={onBack}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 border-0 bg-transparent px-1 text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
              >
                <StudioIcon name="arrow-left" size="sm" strokeWidth={1.8} />
                <span>项目</span>
              </button>
              <span
                aria-hidden="true"
                data-avatar-shape="circle"
                className={`inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${getMobileProjectBadgeTone(project.id)}`}
              >
                {getProjectInitial(project)}
              </span>
              <h1 className="min-w-0 truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                {project.name}
              </h1>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-testid="mobile-workbench-supervisor-btn"
                aria-label="主管对话"
                title="主管对话"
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
                  title="搜索"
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
                  className={`relative inline-flex min-h-[44px] shrink-0 items-center border-0 bg-transparent px-3 text-[13px] transition-colors ${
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
        </>
      ) : null}

      <div
        className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden${
          isDetailOpen ? "" : " pb-[env(safe-area-inset-bottom,0px)]"
        }`}
      >
        {subTab === "tasks" ? (
          <MobileWorkbenchTasksTab key={`${project.id}:tasks`} project={project} />
        ) : subTab === "board" ? (
          <MobileWorkbenchBoardTab key={`${project.id}:board`} project={project} />
        ) : subTab === "docs" ? (
          <MobileWorkbenchDocsTab key={`${project.id}:docs`} project={project} />
        ) : subTab === "preview" ? (
          <MobileWorkbenchPreviewTab key={`${project.id}:preview`} project={project} />
        ) : (
          <MobileWorkbenchTeamTab
            key={`${project.id}:team`}
            project={project}
            onOpenSupervisorChat={onOpenSupervisorChat}
          />
        )}
      </div>
    </div>
  );
}
