import {
  defaultStudioToolPluginRegistry,
  resolveActiveRightDockUtilities,
  useStudioToolPlugins,
} from "../../../lib/plugins";
import type { OpenRightDockPaneInput } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { StudioIcon, type StudioIconName } from "../../icons";
import { formatModKey } from "../../../lib/platform-shortcuts";

interface LauncherCardSpec {
  id: string;
  testId: string;
  label: string;
  description: string;
  icon: StudioIconName;
  buildInput: (projectId: string | null, projectName?: string | null) => OpenRightDockPaneInput;
}

const LAUNCHER_CARDS: ReadonlyArray<LauncherCardSpec> = [
  {
    id: "browser",
    testId: "right-dock-empty-open-browser",
    label: "内置浏览器",
    description: "预览网页、文档或调试控制台",
    icon: "globe",
    buildInput: () => ({
      kind: "browser",
      payload: { tabSlot: "default" },
    }),
  },
  {
    id: "preview",
    testId: "right-dock-empty-open-preview",
    label: "游戏预览",
    description: "启动当前工程的实时试玩画面",
    icon: "gamepad",
    buildInput: (projectId, projectName) => ({
      kind: "game_preview",
      title: projectName ? `预览 · ${projectName}` : "游戏预览",
      payload: { projectId, mode: null },
    }),
  },
  {
    id: "connectors",
    testId: "right-dock-empty-open-connectors",
    label: "连接器",
    description: "MCP 服务、CLI 与桥接状态",
    icon: "link",
    buildInput: () => ({
      kind: "connectors",
      payload: {},
    }),
  },
  {
    id: "trace",
    testId: "right-dock-empty-open-trace",
    label: "执行轨迹与队列",
    description: "查看多代理调用链与耗时",
    icon: "activity",
    buildInput: () => ({
      kind: "trace",
      payload: {},
    }),
  },
  {
    id: "overview",
    testId: "right-dock-empty-open-overview",
    label: "运行中控台",
    description: "当前项目的工单与产物汇总",
    icon: "terminal",
    buildInput: (projectId) => ({
      kind: "project_overview",
      payload: { projectId },
    }),
  },
  {
    id: "queue",
    testId: "right-dock-empty-open-queue",
    label: "全局队列",
    description: "跨项目运行与排队任务",
    icon: "layers",
    buildInput: () => ({
      kind: "global_queue",
      payload: {},
    }),
  },
  {
    id: "needs_you",
    testId: "right-dock-empty-open-needs-you",
    label: "待我拍板",
    description: "集中处理决策、审批与 @ 提及",
    icon: "inbox",
    buildInput: () => ({
      kind: "needs_you_queue",
      payload: {},
    }),
  },
];

export interface RightDockEmptyStateProps {
  projectId: string | null;
  projectName?: string | null;
  onOpenPane: (input: OpenRightDockPaneInput) => void;
}

/**
 * UI v3 右侧栏空态快捷启动器。
 */
export function RightDockEmptyState({
  projectId,
  projectName,
  onOpenPane,
}: RightDockEmptyStateProps) {
  const studio = useOptionalStudio();
  useStudioToolPlugins(defaultStudioToolPluginRegistry);
  const browserEnabled =
    !studio?.studioPlugins ||
    studio.studioPlugins.length === 0 ||
    resolveActiveRightDockUtilities(
      defaultStudioToolPluginRegistry,
      studio.studioPlugins,
    ).some((entry) => entry.utility.paneKind === "browser");
  const visibleCards = browserEnabled
    ? LAUNCHER_CARDS
    : LAUNCHER_CARDS.filter((c) => c.id !== "browser");

  return (
    <div
      data-testid="right-dock-empty"
      className="gs-v3-dock-empty flex flex-1 min-h-0 flex-col overflow-y-auto gs-scroll-pane bg-[var(--page-canvas,var(--gs-surface))] px-4 py-5"
    >
      <p className="mb-3.5 text-[12px] leading-5 text-[var(--muted-foreground,var(--gs-text-muted))]">
        快速打开辅助工具，或点击主区任意链接在此查看。
      </p>

      <div className="grid grid-cols-2 gap-2">
        {visibleCards.map((card, idx) => {
          const isTrailingOrphan =
            visibleCards.length % 2 === 1 && idx === visibleCards.length - 1;
          return (
            <button
              key={card.id}
              type="button"
              data-testid={card.testId}
              onClick={() => onOpenPane(card.buildInput(projectId, projectName))}
              className={`gs-v3-dock-empty-card gs-ring-hairline flex overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-surface))] p-3 text-left transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))] ${
                isTrailingOrphan
                  ? "col-span-2 flex-row items-center gap-3"
                  : "flex-col items-stretch"
              }`}
            >
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--foreground,var(--gs-text-secondary))]">
                <StudioIcon name={card.icon} size="xs" strokeWidth={1.6} />
              </span>
              <span className={isTrailingOrphan ? "min-w-0 flex-1" : "mt-2 block"}>
                <span className="block text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                  {card.label}
                </span>
                <span className="mt-0.5 block text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {card.description}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
        快捷键：{formatModKey(".")} 切换右侧栏 · Esc 收起
      </div>
    </div>
  );
}
