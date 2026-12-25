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
      singletonKey: "browser",
      payload: {},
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
      singletonKey: "game_preview",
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
      singletonKey: "connectors",
      payload: {},
    }),
  },
  {
    id: "trace",
    testId: "right-dock-empty-open-trace",
    label: "协作轨迹",
    description: "查看多代理调用链与耗时",
    icon: "network",
    buildInput: () => ({
      kind: "trace",
      singletonKey: "trace:latest",
      payload: {},
    }),
  },
  {
    id: "overview",
    testId: "right-dock-empty-open-overview",
    label: "执行概览",
    description: "当前项目的工单与产物汇总",
    icon: "cpu",
    buildInput: (projectId) => ({
      kind: "project_overview",
      singletonKey: projectId ? `overview:${projectId}` : "overview:current",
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
      singletonKey: "global_queue",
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
      singletonKey: "needs_you_queue",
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
 * UI v3 右侧栏空态快捷启动器（ext-dock-empty）。
 * 仅在右栏被显式以空标签打开时展示，不改变关闭最后一个标签自动收起的既有行为。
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
      className="gs-v3-dock-empty flex flex-1 min-h-0 flex-col overflow-y-auto gs-scroll-pane px-4 py-5"
    >
      <div className="mb-4 space-y-1">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--gs-text-strong)]">
          <StudioIcon name="panel-right-open" size="sm" tone="muted" />
          <span>右侧查看器</span>
        </div>
        <p className="text-[11.5px] leading-relaxed text-[var(--gs-text-muted)]">
          选择一个面板快速打开，或从最右侧常驻工具栏随时切换。
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {visibleCards.map((card) => (
          <button
            key={card.id}
            type="button"
            data-testid={card.testId}
            onClick={() => onOpenPane(card.buildInput(projectId, projectName))}
            className="gs-v3-dock-empty-card"
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--gs-surface)] text-[var(--gs-text-secondary)] border border-[var(--gs-border)]">
              <StudioIcon name={card.icon} size="xs" />
            </span>
            <span className="mt-1 text-[12px] font-medium text-[var(--gs-text-strong)]">
              {card.label}
            </span>
            <span className="text-[10.5px] leading-snug text-[var(--gs-text-muted)]">
              {card.description}
            </span>
          </button>
        ))}
      </div>

      <div className="mt-auto pt-5 flex items-center justify-between border-t border-[var(--gs-border)] text-[10.5px] text-[var(--gs-text-subtle)]">
        <span>快捷切换</span>
        <span className="font-mono tabular-nums">
          {`${formatModKey(".")} 展开/收起 · Esc 关闭`}
        </span>
      </div>
    </div>
  );
}
