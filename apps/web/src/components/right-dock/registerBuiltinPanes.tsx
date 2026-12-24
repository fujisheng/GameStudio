import { Suspense, lazy } from "react";
import { extractResourceFileName } from "../../lib/markdown-plugins/resource-resolver";
import { splitDiffFilePath } from "../../lib/report-diff-utils";
import {
  defaultStudioToolPluginRegistry,
  syncToolPluginRightDockPanes,
} from "../../lib/plugins";
import {
  defaultRightDockPaneRegistry,
  registerRightDockPane,
  type CapabilityRunPanePayload,
  type ConnectorsPanePayload,
  type CreativePlanPanePayload,
  type DagTaskPanePayload,
  type FileDiffPanePayload,
  type GamePreviewPanePayload,
  type GlobalQueuePanePayload,
  type ImageViewerPanePayload,
  type NeedsYouQueuePanePayload,
  type OrgThreadPanePayload,
  type PluginDockPanePayload,
  type ProjectOverviewPanePayload,
  type TaskReportPanePayload,
  type TracePanePayload,
  type WorkItemPanePayload,
  type MemberProfilePanePayload,
  type BotTurnReplayPanePayload,
  type WorkerSessionPanePayload,
} from "../../lib/right-dock";
import { NeedsYouQueuePane } from "../v3/global/NeedsYouQueuePane";
import { ConnectorsRightDockPane } from "./ConnectorsRightDockPane";
import { FileDiffRightDockPane } from "./FileDiffRightDockPane";
import { GamePreviewRightDockPane } from "./GamePreviewRightDockPane";
import { ProjectOverviewRightDockPane } from "./ProjectOverviewRightDockPane";
import { TaskReportRightDockPane } from "./TaskReportRightDockPane";
import { TraceRightDockPane } from "./TraceRightDockPane";
import { WorkerSessionRightDockPane } from "./WorkerSessionRightDockPane";

const DockLoadingFallback = (
  <div className="p-4 text-xs text-[var(--gs-text-muted)]">加载中…</div>
);

const LazyPluginUtilityRightDockPane = lazy(() =>
  import("./BrowserRightDockPane").then((m) => ({
    default: m.PluginUtilityRightDockPane,
  })),
);
const LazyCapabilityRunRightDockPane = lazy(() =>
  import("./CapabilityRunRightDockPane").then((m) => ({
    default: m.CapabilityRunRightDockPane,
  })),
);
const LazyCreativePlanRightDockPane = lazy(() =>
  import("./CreativePlanRightDockPane").then((m) => ({
    default: m.CreativePlanRightDockPane,
  })),
);
const LazyDagTaskRightDockPane = lazy(() =>
  import("./DagTaskRightDockPane").then((m) => ({
    default: m.DagTaskRightDockPane,
  })),
);
const LazyGlobalQueueRightDockPane = lazy(() =>
  import("./GlobalQueueRightDockPane").then((m) => ({
    default: m.GlobalQueueRightDockPane,
  })),
);
const LazyImageViewerPane = lazy(() =>
  import("./ImageViewerPane").then((m) => ({
    default: m.ImageViewerPane,
  })),
);
const LazyPluginRightDockPane = lazy(() =>
  import("./PluginRightDockPane").then((m) => ({
    default: m.PluginRightDockPane,
  })),
);

const LazyWorkItemRightDockPane = lazy(() =>
  import("./WorkItemRightDockPane").then((m) => ({
    default: m.WorkItemRightDockPane,
  })),
);

const LazyMemberProfileRightDockPane = lazy(() =>
  import("./MemberProfileRightDockPane").then((m) => ({
    default: m.MemberProfileRightDockPane,
  })),
);

const LazyBotTurnReplayRightDockPane = lazy(() =>
  import("./BotTurnReplayRightDockPane").then((m) => ({
    default: m.BotTurnReplayRightDockPane,
  })),
);

const LazyThreadRepliesPane = lazy(() =>
  import("../v3/comm/ThreadRepliesPane").then((m) => ({
    default: m.ThreadRepliesPane,
  })),
);

let builtinRegistered = false;

/**
 * Idempotently registers all built-in right-dock panes into
 * `defaultRightDockPaneRegistry`. Future features and plugins follow this exact
 * same `registerRightDockPane({ kind, defaultTitle, icon, ... })` pattern.
 */
export function ensureBuiltinRightDockPanesRegistered(): void {
  if (builtinRegistered) return;
  builtinRegistered = true;

  const syncUtilityPanes = () => {
    syncToolPluginRightDockPanes(
      defaultStudioToolPluginRegistry,
      defaultRightDockPaneRegistry,
      (props) => (
        <Suspense fallback={DockLoadingFallback}>
          <LazyPluginUtilityRightDockPane {...props} />
        </Suspense>
      ),
    );
  };
  syncUtilityPanes();
  defaultStudioToolPluginRegistry.subscribe(syncUtilityPanes);

  registerRightDockPane<ConnectorsPanePayload>({
    kind: "connectors",
    defaultTitle: "连接器",
    icon: "link",
    ariaLabel: "连接器状态",
    resolveSingletonKey: () => "connectors",
    render: () => <ConnectorsRightDockPane />,
  });

  registerRightDockPane<GamePreviewPanePayload>({
    kind: "game_preview",
    defaultTitle: "游戏预览",
    icon: "gamepad",
    ariaLabel: "游戏预览",
    keepAlive: true,
    supportsWide: true,
    resolveSingletonKey: () => "game_preview",
    resolveTitle: (tab) => tab.title?.trim() || "游戏预览",
    render: (ctx) => <GamePreviewRightDockPane {...ctx} />,
  });

  registerRightDockPane<ImageViewerPanePayload>({
    kind: "image_viewer",
    defaultTitle: "图片预览",
    icon: "image",
    ariaLabel: "图片查看器",
    supportsWide: true,
    resolveSingletonKey: (p) => (p.src?.trim() ? `img:${p.src.trim()}` : null),
    resolveTitle: (tab) =>
      tab.payload.title?.trim() ||
      tab.payload.alt?.trim() ||
      extractResourceFileName(tab.payload.sourcePath || tab.payload.src || "") ||
      "图片预览",
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyImageViewerPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<TaskReportPanePayload>({
    kind: "task_report",
    defaultTitle: "任务报告",
    icon: "file-text",
    ariaLabel: "任务报告",
    supportsWide: true,
    resolveSingletonKey: (p) => (p.taskId?.trim() ? `report:${p.taskId.trim()}` : null),
    resolveTitle: (tab) =>
      tab.payload.taskId ? `报告 · ${tab.payload.taskId}` : "任务报告",
    render: (ctx) => <TaskReportRightDockPane {...ctx} />,
  });

  registerRightDockPane<CreativePlanPanePayload>({
    kind: "creative_plan",
    defaultTitle: "创意方案",
    icon: "lightbulb",
    ariaLabel: "创意报告与子规划",
    supportsWide: true,
    resolveSingletonKey: (p) => (p.planId?.trim() ? `plan:${p.planId.trim()}` : null),
    resolveTitle: (tab) =>
      tab.payload.planId ? `方案 · ${tab.payload.planId}` : "创意方案",
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyCreativePlanRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<WorkerSessionPanePayload>({
    kind: "worker_session",
    defaultTitle: "Worker 会话",
    icon: "message",
    ariaLabel: "子 Worker 实时会话",
    supportsWide: true,
    resolveSingletonKey: (p) => (p.jobId?.trim() ? `worker:${p.jobId.trim()}` : null),
    resolveTitle: (tab) =>
      tab.payload.jobId ? `会话 · ${tab.payload.jobId}` : "Worker 会话",
    render: (ctx) => <WorkerSessionRightDockPane {...ctx} />,
  });

  registerRightDockPane<TracePanePayload>({
    kind: "trace",
    defaultTitle: "协作轨迹",
    icon: "network",
    ariaLabel: "多代理协作轨迹",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.jobId?.trim()
        ? `trace:job:${p.jobId.trim()}`
        : p.capsuleMessageId?.trim()
          ? `trace:cap:${p.capsuleMessageId.trim()}`
          : "trace:latest",
    render: (ctx) => <TraceRightDockPane {...ctx} />,
  });

  registerRightDockPane<FileDiffPanePayload>({
    kind: "file_diff",
    defaultTitle: "文件 Diff",
    icon: "file-code",
    ariaLabel: "文件变更 Diff",
    supportsWide: true,
    resolveSingletonKey: (p) => (p.taskId?.trim() ? `diff:${p.taskId.trim()}` : null),
    resolveTitle: (tab) =>
      splitDiffFilePath(tab.payload.filePath || "").name || "文件 Diff",
    render: (ctx) => <FileDiffRightDockPane {...ctx} />,
  });

  registerRightDockPane<CapabilityRunPanePayload>({
    kind: "capability_run",
    defaultTitle: "能力运行结果",
    icon: "terminal",
    ariaLabel: "能力工具运行结果",
    supportsWide: true,
    resolveSingletonKey: (p) => {
      const slug = p.result?.slug;
      return slug ? `cap:${slug}` : null;
    },
    resolveTitle: (tab) => tab.payload.result?.slug || "能力运行结果",
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyCapabilityRunRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<DagTaskPanePayload>({
    kind: "dag_task",
    defaultTitle: "任务检查",
    icon: "kanban",
    ariaLabel: "DAG 任务检查器",
    resolveSingletonKey: (p) => (p.taskId?.trim() ? `dag:${p.taskId.trim()}` : null),
    resolveTitle: (tab) =>
      tab.payload.taskId ? `任务 · ${tab.payload.taskId}` : "任务检查",
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyDagTaskRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<WorkItemPanePayload>({
    kind: "work_item",
    defaultTitle: "任务详情",
    icon: "kanban",
    ariaLabel: "Work Item 检查器",
    supportsWide: true,
    resolveSingletonKey: (p) => (p.itemId?.trim() ? `wi:${p.itemId.trim()}` : null),
    resolveTitle: (tab) => tab.title || "任务详情",
    render: (ctx) => (
      <Suspense fallback={<div className="p-4 text-xs text-[var(--gs-text-muted)]">加载中…</div>}>
        <LazyWorkItemRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<MemberProfilePanePayload>({
    kind: "member_profile",
    defaultTitle: "成员档案与人设",
    icon: "bot",
    ariaLabel: "成员档案与人设",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.projectId?.trim() && p.memberId?.trim()
        ? `mprof:${p.projectId.trim()}:${p.memberId.trim()}`
        : null,
    resolveTitle: (tab) => tab.title || "成员档案与人设",
    render: (ctx) => (
      <Suspense fallback={<div className="p-4 text-xs text-[var(--gs-text-muted)]">加载中…</div>}>
        <LazyMemberProfileRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<BotTurnReplayPanePayload>({
    kind: "bot_turn_replay",
    defaultTitle: "Bot 回合回放",
    icon: "activity",
    ariaLabel: "Bot 回合回放",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.projectId?.trim() && p.turnId?.trim()
        ? `bturn:${p.projectId.trim()}:${p.turnId.trim()}`
        : null,
    resolveTitle: (tab) => tab.title || "Bot 回合回放",
    render: (ctx) => (
      <Suspense fallback={<div className="p-4 text-xs text-[var(--gs-text-muted)]">加载中…</div>}>
        <LazyBotTurnReplayRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<GlobalQueuePanePayload>({
    kind: "global_queue",
    defaultTitle: "全局队列",
    icon: "layers",
    ariaLabel: "全工作室执行队列",
    resolveSingletonKey: () => "global_queue",
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyGlobalQueueRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<NeedsYouQueuePanePayload>({
    kind: "needs_you_queue",
    defaultTitle: "待我拍板",
    icon: "inbox",
    ariaLabel: "跨项目待我拍板队列",
    resolveSingletonKey: () => "needs_you_queue",
    render: (ctx) => <NeedsYouQueuePane {...ctx} />,
  });

  registerRightDockPane<OrgThreadPanePayload>({
    kind: "org_thread",
    defaultTitle: "话题线程",
    icon: "message",
    ariaLabel: "话题线程与关联任务",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.projectId?.trim() && p.threadId?.trim()
        ? `org_thread:${p.projectId.trim()}:${p.threadId.trim()}:${p.rootMessageId?.trim() || "all"}`
        : null,
    resolveTitle: (tab) => tab.title || "话题线程",
    render: (ctx) => (
      <Suspense fallback={<div className="p-4 text-xs text-[var(--gs-text-muted)]">加载中…</div>}>
        <LazyThreadRepliesPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<ProjectOverviewPanePayload>({
    kind: "project_overview",
    defaultTitle: "执行概览",
    icon: "cpu",
    ariaLabel: "项目执行概览",
    resolveSingletonKey: (p) =>
      p.projectId?.trim() ? `overview:${p.projectId.trim()}` : "overview:current",
    render: (ctx) => <ProjectOverviewRightDockPane {...ctx} />,
  });

  registerRightDockPane<PluginDockPanePayload>({
    kind: "plugin",
    defaultTitle: "插件面板",
    icon: "blocks",
    ariaLabel: "插件停靠面板",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.pluginId?.trim() ? `plugin:${p.pluginId.trim()}` : null,
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyPluginRightDockPane {...ctx} />
      </Suspense>
    ),
  });
}
