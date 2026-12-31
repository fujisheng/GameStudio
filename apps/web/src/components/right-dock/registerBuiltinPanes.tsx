import { Suspense, createElement, lazy, type ComponentType } from "react";
import { extractResourceFileName } from "../../lib/markdown-plugins/resource-resolver";
import { splitDiffFilePath } from "../../lib/report-diff-utils";
import {
  defaultStudioToolPluginRegistry,
  syncToolPluginRightDockPanes,
} from "../../lib/plugins";
import {
  defaultRightDockPaneRegistry,
  registerRightDockPane,
  resolveCanonicalSingletonKey,
  type BotTurnReplayPanePayload,
  type CapabilityRunPanePayload,
  type ConnectorsPanePayload,
  type CreativePlanPanePayload,
  type DagTaskPanePayload,
  type FileDiffPanePayload,
  type GamePreviewPanePayload,
  type GlobalQueuePanePayload,
  type ImageViewerPanePayload,
  type KnowledgeDocPanePayload,
  type MemberProfilePanePayload,
  type NeedsYouQueuePanePayload,
  type OrgThreadPanePayload,
  type PluginDockPanePayload,
  type ProjectOverviewPanePayload,
  type RightDockOpenInMainAction,
  type RightDockOverflowMenuItem,
  type RightDockPaneRenderContext,
  type RightDockTab,
  type TaskReportPanePayload,
  type TracePanePayload,
  type TaskSummaryPanePayload,
  type WorkItemPanePayload,
  type WorkerSessionPanePayload,
} from "../../lib/right-dock";
import {
  dispatchRightDockOpenMain,
  dispatchRightDockShellAction,
} from "./RightDockShellBridge";

const DockLoadingFallback = (
  <div className="p-4 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
    加载中…
  </div>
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
const LazyKnowledgeDocRightDockPane = lazy(() =>
  import("./KnowledgeDocRightDockPane").then((m) => ({
    default: m.KnowledgeDocRightDockPane,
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
function createPreloadableLazy<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>,
): { Component: ComponentType<P>; preload: () => Promise<void> } {
  let Resolved: ComponentType<P> | null = null;
  let pending: Promise<{ default: ComponentType<P> }> | null = null;
  const load = () => {
    if (!pending) {
      pending = loader()
        .then((mod) => {
          Resolved = mod.default;
          return mod;
        })
        .catch((err) => {
          pending = null;
          throw err;
        });
    }
    return pending;
  };
  const LazyInner = lazy(load);
  const Component: ComponentType<P> = (props) =>
    Resolved ? createElement(Resolved, props) : createElement(LazyInner, props);
  return {
    Component,
    preload: () => load().then(() => undefined),
  };
}

const needsYouQueuePaneLoader = createPreloadableLazy<
  RightDockPaneRenderContext<NeedsYouQueuePanePayload>
>(() =>
  import("../v3/global/NeedsYouQueuePane").then((m) => ({
    default: m.NeedsYouQueuePane,
  })),
);
const connectorsPaneLoader = createPreloadableLazy<
  RightDockPaneRenderContext<ConnectorsPanePayload>
>(() =>
  import("./ConnectorsRightDockPane").then((m) => ({
    default: m.ConnectorsRightDockPane,
  })),
);
const fileDiffPaneLoader = createPreloadableLazy<
  RightDockPaneRenderContext<FileDiffPanePayload>
>(() =>
  import("./FileDiffRightDockPane").then((m) => ({
    default: m.FileDiffRightDockPane,
  })),
);
const gamePreviewPaneLoader = createPreloadableLazy<
  RightDockPaneRenderContext<GamePreviewPanePayload>
>(() =>
  import("./GamePreviewRightDockPane").then((m) => ({
    default: m.GamePreviewRightDockPane,
  })),
);
const projectOverviewPaneLoader = createPreloadableLazy<
  RightDockPaneRenderContext<ProjectOverviewPanePayload>
>(() =>
  import("./ProjectOverviewRightDockPane").then((m) => ({
    default: m.ProjectOverviewRightDockPane,
  })),
);
const taskReportPaneLoader = createPreloadableLazy<
  RightDockPaneRenderContext<TaskReportPanePayload>
>(() =>
  import("./TaskReportRightDockPane").then((m) => ({
    default: m.TaskReportRightDockPane,
  })),
);
const tracePaneLoader = createPreloadableLazy<
  RightDockPaneRenderContext<TracePanePayload>
>(() =>
  import("./TraceRightDockPane").then((m) => ({
    default: m.TraceRightDockPane,
  })),
);
const workerSessionPaneLoader = createPreloadableLazy<
  RightDockPaneRenderContext<WorkerSessionPanePayload>
>(() =>
  import("./WorkerSessionRightDockPane").then((m) => ({
    default: m.WorkerSessionRightDockPane,
  })),
);
const taskSummaryPaneLoader = createPreloadableLazy<
  RightDockPaneRenderContext<TaskSummaryPanePayload>
>(() =>
  import("./TaskConsolidatedSummaryRightDockPane").then((m) => ({
    default: m.TaskConsolidatedSummaryRightDockPane,
  })),
);

const LazyNeedsYouQueuePane = needsYouQueuePaneLoader.Component;
const LazyConnectorsRightDockPane = connectorsPaneLoader.Component;
const LazyFileDiffRightDockPane = fileDiffPaneLoader.Component;
const LazyGamePreviewRightDockPane = gamePreviewPaneLoader.Component;
const LazyProjectOverviewRightDockPane = projectOverviewPaneLoader.Component;
const LazyTaskReportRightDockPane = taskReportPaneLoader.Component;
const LazyTraceRightDockPane = tracePaneLoader.Component;
const LazyWorkerSessionRightDockPane = workerSessionPaneLoader.Component;
const LazyTaskSummaryRightDockPane = taskSummaryPaneLoader.Component;

/** 预加载 8 个按需拆分 Builtin Pane 分包并缓存引用，消除二次切换或测试首帧等待 */
export async function preloadBuiltinRightDockPanes(): Promise<void> {
  await Promise.allSettled([
    needsYouQueuePaneLoader.preload(),
    connectorsPaneLoader.preload(),
    fileDiffPaneLoader.preload(),
    gamePreviewPaneLoader.preload(),
    projectOverviewPaneLoader.preload(),
    taskReportPaneLoader.preload(),
    taskSummaryPaneLoader.preload(),
    tracePaneLoader.preload(),
    workerSessionPaneLoader.preload(),
  ]);
}

const PREFIX_STRIP_RE = /^(?:报告|方案|会话|任务|概览|预览|文档|回合回放)\s*·\s*/;
const SUFFIX_STRIP_RE = /\s*·\s*档案与设置$/;

function truncateShortTitle(raw: string, maxCjk = 10, maxAscii = 16): string {
  const cleaned = raw.replace(PREFIX_STRIP_RE, "").replace(SUFFIX_STRIP_RE, "").trim() || raw.trim();
  const isMostlyAscii = /^[\x20-\x7e]+$/.test(cleaned);
  const limit = isMostlyAscii ? maxAscii : maxCjk;
  if (cleaned.length <= limit) return cleaned;
  return `${cleaned.slice(0, limit)}…`;
}

function defaultRefreshHook<T>(ctx: RightDockPaneRenderContext<T>) {
  return () => dispatchRightDockShellAction(ctx.tab.id, "refresh");
}

function defaultOverflowHook(): () => RightDockOverflowMenuItem[] {
  return () => [];
}

function makeOpenInMainHook<T>(
  label: string,
  buildDetail: (ctx: RightDockPaneRenderContext<T>) => Parameters<typeof dispatchRightDockOpenMain>[0] | null,
): (ctx: RightDockPaneRenderContext<T>) => RightDockOpenInMainAction | null {
  return (ctx) => {
    const detail = buildDetail(ctx);
    if (!detail) return null;
    return {
      label,
      onClick: () => {
        dispatchRightDockOpenMain({ ...detail, tabId: ctx.tab.id });
        if (detail.target !== "external_url") {
          ctx.closeTab();
        }
      },
    };
  };
}

let builtinRegistered = false;

/**
 * Idempotently registers all 20 built-in right-dock panes (19 direct + plugin-synced
 * utility panes including `browser`) with canonical scopes and all 5 UI v3 shell hooks.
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
    // Patch synced utility panes (including `browser`) with UI v3 scope + all 5 shell hooks
    for (const plugin of defaultStudioToolPluginRegistry.listPlugins()) {
      const util = plugin.rightDockUtility;
      if (!util || !plugin.rightDockPanel) continue;
      const existing = defaultRightDockPaneRegistry.get(util.paneKind);
      if (!existing) continue;
      defaultRightDockPaneRegistry.register({
        ...existing,
        scope: existing.scope ?? "utility",
        resolveShortTitle:
          existing.resolveShortTitle ??
          ((tab: RightDockTab<Record<string, unknown>>) => {
            const title =
              (typeof tab.payload.title === "string" && tab.payload.title.trim()) ||
              tab.title ||
              util.label;
            return truncateShortTitle(title);
          }),
        resolveIcon: existing.resolveIcon ?? (() => util.icon),
        resolveOpenInMain:
          existing.resolveOpenInMain ??
          ((ctx: RightDockPaneRenderContext<Record<string, unknown>>) => {
            if (util.paneKind === "browser") {
              const url =
                typeof ctx.payload.url === "string" && ctx.payload.url.trim()
                  ? ctx.payload.url.trim()
                  : null;
              if (!url || !/^https?:\/\//i.test(url)) return null;
              return {
                label: "外部浏览器打开",
                onClick: () => {
                  window.open(url, "_blank", "noopener,noreferrer");
                },
              };
            }
            return null;
          }),
        resolveRefresh: existing.resolveRefresh ?? defaultRefreshHook,
        resolveOverflowMenu: existing.resolveOverflowMenu ?? defaultOverflowHook(),
      });
    }
    // Guarantee `browser` is registered with all 5 hooks even when plugin registry is empty in unit tests
    if (!defaultRightDockPaneRegistry.get("browser")) {
      registerRightDockPane<Record<string, unknown>>({
        kind: "browser",
        scope: "utility",
        defaultTitle: "内置浏览器",
        icon: "globe",
        ariaLabel: "内置浏览器",
        keepAlive: true,
        supportsWide: true,
        resolveSingletonKey: (p) =>
          `browser:${typeof p.tabSlot === "string" && p.tabSlot.trim() ? p.tabSlot.trim() : "default"}`,
        resolveShortTitle: (tab) =>
          truncateShortTitle(
            (typeof tab.payload.title === "string" && tab.payload.title) ||
              tab.title ||
              "浏览器",
          ),
        resolveIcon: () => "globe",
        resolveOpenInMain: (ctx) => {
          const url = typeof ctx.payload.url === "string" ? ctx.payload.url.trim() : "";
          if (!url || !/^https?:\/\//i.test(url)) return null;
          return {
            label: "外部浏览器打开",
            onClick: () => window.open(url, "_blank", "noopener,noreferrer"),
          };
        },
        resolveRefresh: defaultRefreshHook,
        resolveOverflowMenu: defaultOverflowHook(),
        render: (ctx) => (
          <Suspense fallback={DockLoadingFallback}>
            <LazyPluginUtilityRightDockPane
              tabId={ctx.tab.id}
              pluginId="gs.browser"
              active={ctx.active}
              payload={ctx.payload}
              wide={ctx.wide}
              closeTab={ctx.closeTab}
              toggleWide={ctx.toggleWide}
            />
          </Suspense>
        ),
      });
    }
  };
  syncUtilityPanes();
  defaultStudioToolPluginRegistry.subscribe(syncUtilityPanes);

  registerRightDockPane<ConnectorsPanePayload>({
    kind: "connectors",
    scope: "utility",
    defaultTitle: "连接器",
    icon: "link",
    ariaLabel: "连接器状态",
    resolveSingletonKey: () => "connectors",
    resolveShortTitle: () => "连接器",
    resolveIcon: () => "link",
    resolveOpenInMain: makeOpenInMainHook("前往连接设置", () => ({
      target: "settings",
      settingsSection: "plugins",
      settingsAnchor: "plugin-store",
    })),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyConnectorsRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<GamePreviewPanePayload>({
    kind: "game_preview",
    scope: "project_synced",
    defaultTitle: "游戏预览",
    icon: "gamepad",
    ariaLabel: "游戏预览",
    keepAlive: true,
    supportsWide: true,
    resolveSingletonKey: () => "game_preview",
    resolveTitle: (tab) => tab.title?.trim() || "游戏预览",
    resolveShortTitle: (tab) => truncateShortTitle(tab.title?.trim() || "游戏预览"),
    resolveIcon: () => "gamepad",
    resolveOpenInMain: makeOpenInMainHook("主区全宽预览", (ctx) =>
      ctx.payload.projectId
        ? { target: "preview", projectId: ctx.payload.projectId }
        : null,
    ),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyGamePreviewRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<ImageViewerPanePayload>({
    kind: "image_viewer",
    scope: "utility",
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
    resolveShortTitle: (tab) =>
      truncateShortTitle(
        tab.payload.title?.trim() ||
          tab.payload.alt?.trim() ||
          extractResourceFileName(tab.payload.sourcePath || tab.payload.src || "") ||
          "图片",
      ),
    resolveIcon: () => "image",
    resolveOpenInMain: (ctx) => {
      const src = ctx.payload.rawSrc || ctx.payload.src;
      if (!src) return null;
      return {
        label: "新窗口打开原图",
        onClick: () => {
          window.open(src, "_blank", "noopener,noreferrer");
        },
      };
    },
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyImageViewerPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<TaskReportPanePayload>({
    kind: "task_report",
    scope: "project",
    defaultTitle: "任务报告",
    icon: "file-text",
    ariaLabel: "任务报告",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.taskId?.trim() ? `report:${p.projectId?.trim() || "current"}:${p.taskId.trim()}` : null,
    resolveTitle: (tab) => tab.title?.trim() || (tab.payload.taskId ? `报告 · ${tab.payload.taskId}` : "任务报告"),
    resolveShortTitle: (tab) =>
      truncateShortTitle(tab.title?.trim() || tab.payload.taskId || "报告"),
    resolveIcon: () => "file-text",
    resolveOpenInMain: makeOpenInMainHook("在主区打开报告", (ctx) =>
      ctx.payload.taskId
        ? {
            target: "reports",
            projectId: ctx.payload.projectId ?? null,
            taskId: ctx.payload.taskId,
          }
        : null,
    ),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyTaskReportRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<KnowledgeDocPanePayload>({
    kind: "knowledge_doc",
    scope: "project",
    defaultTitle: "知识文档",
    icon: "book-open",
    ariaLabel: "知识文档阅读器",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.path?.trim() ? `kdoc:${p.projectId?.trim() || "current"}:${p.path.trim()}` : null,
    resolveTitle: (tab) =>
      tab.payload.title?.trim() ||
      tab.title?.trim() ||
      tab.payload.path.split("/").pop() ||
      "知识文档",
    resolveShortTitle: (tab) =>
      truncateShortTitle(
        tab.payload.title?.trim() ||
          tab.title?.trim() ||
          tab.payload.path.split("/").pop() ||
          "文档",
      ),
    resolveIcon: () => "book-open",
    resolveOpenInMain: makeOpenInMainHook("在主区编辑", (ctx) =>
      ctx.payload.path
        ? {
            target: "knowledge",
            projectId: ctx.payload.projectId,
            path: ctx.payload.path,
          }
        : null,
    ),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyKnowledgeDocRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<CreativePlanPanePayload>({
    kind: "creative_plan",
    scope: "project",
    defaultTitle: "创意方案",
    icon: "lightbulb",
    ariaLabel: "创意报告与子规划",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      resolveCanonicalSingletonKey(
        "creative_plan",
        p as unknown as Record<string, unknown>,
      ) ?? null,
    resolveTitle: (tab) =>
      tab.title?.trim() || (tab.payload.planId ? `方案 · ${tab.payload.planId}` : "创意方案"),
    resolveShortTitle: (tab) =>
      truncateShortTitle(tab.title?.trim() || tab.payload.planId || "方案"),
    resolveIcon: () => "lightbulb",
    resolveOpenInMain: makeOpenInMainHook("全屏查看创意方案", (ctx) =>
      ctx.payload.planId
        ? {
            target: "board",
            projectId: ctx.payload.projectId ?? null,
            planId: ctx.payload.planId,
          }
        : null,
    ),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyCreativePlanRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<WorkerSessionPanePayload>({
    kind: "worker_session",
    scope: "project",
    defaultTitle: "Worker 会话",
    icon: "message",
    ariaLabel: "子 Worker 实时会话",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.jobId?.trim() ? `worker:${p.projectId?.trim() || "current"}:${p.jobId.trim()}` : null,
    resolveTitle: (tab) =>
      tab.title?.trim() || (tab.payload.jobId ? `会话 · ${tab.payload.jobId}` : "Worker 会话"),
    resolveShortTitle: (tab) =>
      truncateShortTitle(tab.title?.trim() || tab.payload.jobId || "会话"),
    resolveIcon: () => "message",
    resolveOpenInMain: makeOpenInMainHook("主区宽屏打开", (ctx) =>
      ctx.payload.jobId
        ? {
            target: "worker_session",
            projectId: ctx.payload.projectId ?? null,
            jobId: ctx.payload.jobId,
          }
        : null,
    ),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyWorkerSessionRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<TaskSummaryPanePayload>({
    kind: "task_summary",
    scope: "project",
    defaultTitle: "汇总验收报告",
    icon: "clipboard-check",
    ariaLabel: "任务汇总验收报告",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.itemId?.trim() ? `tsum:${p.projectId?.trim() || "current"}:${p.itemId.trim()}` : null,
    resolveTitle: (tab) => tab.title?.trim() || "汇总验收报告",
    resolveShortTitle: (tab) => truncateShortTitle(tab.title?.trim() || "汇总验收"),
    resolveIcon: () => "clipboard-check",
    resolveOpenInMain: makeOpenInMainHook("在任务中打开", (ctx) =>
      ctx.payload.itemId
        ? {
            target: "board",
            projectId: ctx.payload.projectId ?? null,
            boardView: "kanban",
            itemId: ctx.payload.itemId,
          }
        : null,
    ),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyTaskSummaryRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<TracePanePayload>({
    kind: "trace",
    scope: "project",
    defaultTitle: "执行轨迹与队列",
    icon: "activity",
    ariaLabel: "执行轨迹与队列",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      `trace:${p.projectId?.trim() || "current"}:${p.jobId?.trim() || p.capsuleMessageId?.trim() || "latest"}`,
    resolveShortTitle: () => "执行轨迹",
    resolveIcon: () => "activity",
    // Pure auxiliary inspector: hidden in main area per Master Spec §2.4
    resolveOpenInMain: () => null,
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyTraceRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<FileDiffPanePayload>({
    kind: "file_diff",
    scope: "project",
    defaultTitle: "文件 Diff",
    icon: "file-diff",
    ariaLabel: "文件变更 Diff",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.taskId?.trim()
        ? p.filePath?.trim()
          ? `diff:${p.projectId?.trim() || "current"}:${p.taskId.trim()}:${p.filePath.trim()}`
          : `diff:${p.projectId?.trim() || "current"}:${p.taskId.trim()}`
        : null,
    resolveTitle: (tab) =>
      splitDiffFilePath(tab.payload.filePath || "").name || "文件 Diff",
    resolveShortTitle: (tab) =>
      truncateShortTitle(splitDiffFilePath(tab.payload.filePath || "").name || "Diff"),
    resolveIcon: () => "file-diff",
    resolveOpenInMain: makeOpenInMainHook("在任务报告中展开", (ctx) =>
      ctx.payload.taskId
        ? {
            target: "reports",
            projectId: ctx.payload.projectId ?? null,
            taskId: ctx.payload.taskId,
          }
        : null,
    ),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyFileDiffRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<CapabilityRunPanePayload>({
    kind: "capability_run",
    scope: "utility",
    defaultTitle: "能力运行结果",
    icon: "terminal",
    ariaLabel: "能力工具运行结果",
    supportsWide: true,
    resolveSingletonKey: (p) => {
      const slug = p.result?.slug;
      return slug ? `cap_run:${slug}` : null;
    },
    resolveTitle: (tab) => tab.payload.result?.slug || "能力运行结果",
    resolveShortTitle: (tab) =>
      truncateShortTitle(tab.payload.result?.slug || "能力运行"),
    resolveIcon: () => "terminal",
    resolveOpenInMain: makeOpenInMainHook("打开项目能力", () => ({
      target: "skills",
    })),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyCapabilityRunRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<DagTaskPanePayload>({
    kind: "dag_task",
    scope: "project",
    defaultTitle: "任务检查",
    icon: "kanban",
    ariaLabel: "DAG 任务检查器",
    resolveSingletonKey: (p) =>
      p.taskId?.trim() ? `dag:${p.projectId?.trim() || "current"}:${p.taskId.trim()}` : null,
    resolveTitle: (tab) =>
      tab.title?.trim() || (tab.payload.taskId ? `任务 · ${tab.payload.taskId}` : "任务检查"),
    resolveShortTitle: (tab) =>
      truncateShortTitle(tab.title?.trim() || tab.payload.taskId || "节点"),
    resolveIcon: () => "kanban",
    resolveOpenInMain: makeOpenInMainHook("在依赖视图定位", (ctx) => ({
      target: "board",
      projectId: ctx.payload.projectId ?? null,
      boardView: "dependency",
      taskId: ctx.payload.taskId,
    })),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyDagTaskRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<WorkItemPanePayload>({
    kind: "work_item",
    scope: "project",
    defaultTitle: "任务详情",
    icon: "kanban",
    ariaLabel: "Work Item 检查器",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.itemId?.trim() ? `wi:${p.projectId?.trim() || "current"}:${p.itemId.trim()}` : null,
    resolveTitle: (tab) => tab.title || "任务详情",
    resolveShortTitle: (tab) => truncateShortTitle(tab.title || "工单"),
    resolveIcon: () => "kanban",
    resolveOpenInMain: makeOpenInMainHook("在主区打开工作项", (ctx) => ({
      target: "board",
      projectId: ctx.payload.projectId,
      boardView: "kanban",
      itemId: ctx.payload.itemId,
    })),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyWorkItemRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<MemberProfilePanePayload>({
    kind: "member_profile",
    scope: "project",
    defaultTitle: "成员档案",
    icon: "bot",
    ariaLabel: "成员档案与人设",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.projectId?.trim() && p.memberId?.trim()
        ? `member:${p.projectId.trim()}:${p.memberId.trim()}`
        : null,
    resolveTitle: (tab) => tab.title || "成员档案",
    resolveShortTitle: (tab) => truncateShortTitle(tab.title || "成员"),
    resolveIcon: (tab) => (tab.payload.memberKind === "human" ? "user" : "bot"),
    resolveOpenInMain: makeOpenInMainHook("发起 1v1 私聊", (ctx) => ({
      target: "comm_member",
      projectId: ctx.payload.projectId,
      memberId: ctx.payload.memberId,
    })),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyMemberProfileRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<BotTurnReplayPanePayload>({
    kind: "bot_turn_replay",
    scope: "project",
    defaultTitle: "回合回放",
    icon: "activity",
    ariaLabel: "Bot 回合回放",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.projectId?.trim() && p.turnId?.trim()
        ? `turn:${p.projectId.trim()}:${p.turnId.trim()}`
        : null,
    resolveTitle: (tab) => tab.title || "回合回放",
    resolveShortTitle: (tab) => truncateShortTitle(tab.title || "回合"),
    resolveIcon: () => "activity",
    resolveOpenInMain: makeOpenInMainHook("查看团队成本", (ctx) => ({
      target: "team",
      projectId: ctx.payload.projectId,
      teamSection: "costs",
    })),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyBotTurnReplayRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<GlobalQueuePanePayload>({
    kind: "global_queue",
    scope: "global",
    defaultTitle: "全局队列",
    icon: "layers",
    ariaLabel: "全工作室执行队列",
    resolveSingletonKey: () => "global_queue",
    resolveShortTitle: () => "全局队列",
    resolveIcon: () => "layers",
    resolveOpenInMain: makeOpenInMainHook("打开全局总览", () => ({
      target: "global_board",
    })),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyGlobalQueueRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<NeedsYouQueuePanePayload>({
    kind: "needs_you_queue",
    scope: "global",
    defaultTitle: "待我拍板",
    icon: "inbox",
    ariaLabel: "跨项目待我拍板队列",
    resolveSingletonKey: () => "needs_you_queue",
    resolveShortTitle: () => "待我拍板",
    resolveIcon: () => "inbox",
    resolveOpenInMain: makeOpenInMainHook("打开收件箱", () => ({
      target: "triage",
    })),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyNeedsYouQueuePane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<OrgThreadPanePayload>({
    kind: "org_thread",
    scope: "project",
    defaultTitle: "话题线程",
    icon: "message",
    ariaLabel: "话题线程与关联任务",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.projectId?.trim() && p.threadId?.trim()
        ? `thread:${p.projectId.trim()}:${p.threadId.trim()}:${p.rootMessageId?.trim() || "root"}`
        : null,
    resolveTitle: (tab) => tab.title || "话题线程",
    resolveShortTitle: (tab) => truncateShortTitle(tab.title || "话题"),
    resolveIcon: () => "message",
    resolveOpenInMain: makeOpenInMainHook("在沟通中打开线程", (ctx) => ({
      target: "comm_thread",
      projectId: ctx.payload.projectId,
      threadId: ctx.payload.threadId,
    })),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyThreadRepliesPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<ProjectOverviewPanePayload>({
    kind: "project_overview",
    scope: "project",
    defaultTitle: "运行中控台",
    icon: "terminal",
    ariaLabel: "项目运行中控台",
    resolveSingletonKey: (p) =>
      `overview:${p.projectId?.trim() || "current"}`,
    resolveShortTitle: (tab) => truncateShortTitle(tab.title || "运行中控台"),
    resolveIcon: () => "terminal",
    resolveOpenInMain: makeOpenInMainHook("进入任务看板", (ctx) => ({
      target: "board",
      projectId: ctx.payload.projectId ?? null,
      boardView: "kanban",
    })),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyProjectOverviewRightDockPane {...ctx} />
      </Suspense>
    ),
  });

  registerRightDockPane<PluginDockPanePayload>({
    kind: "plugin",
    scope: "utility",
    defaultTitle: "插件面板",
    icon: "blocks",
    ariaLabel: "插件停靠面板",
    supportsWide: true,
    resolveSingletonKey: (p) =>
      p.pluginId?.trim() ? `plugin:${p.pluginId.trim()}` : null,
    resolveShortTitle: (tab) => truncateShortTitle(tab.title || tab.payload.pluginId || "插件"),
    resolveIcon: () => "blocks",
    resolveOpenInMain: makeOpenInMainHook("打开插件设置", () => ({
      target: "settings",
      settingsSection: "plugins",
    })),
    resolveRefresh: defaultRefreshHook,
    resolveOverflowMenu: defaultOverflowHook(),
    render: (ctx) => (
      <Suspense fallback={DockLoadingFallback}>
        <LazyPluginRightDockPane {...ctx} />
      </Suspense>
    ),
  });
}
