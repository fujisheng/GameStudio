import { useEffect, useState } from "react";
import { StudioIcon } from "../../icons";
import { CapabilityCuiPalette } from "../../CapabilityCuiPalette";
import { CapabilityResultViewer } from "../../CapabilityResultViewer";
import { ComposerModelSelector } from "../../composer/ComposerModelSelector";
import { ExplorePlanPanel } from "../../ExplorePlanPanel";
import { InspectorTaskReportBody } from "../../InspectorTaskReportBody";
import { LoginView } from "../../LoginView";
import { MediaLightbox } from "../../media/MediaLightbox";
import { NativeUpdateToast } from "../../NativeUpdateToast";
import { PreviewDeviceOverlay } from "../../PreviewDeviceOverlay";
import { ProjectPreviewView } from "../../ProjectPreviewView";
import { ComposerPendingQuotesBar } from "../../quotes/ComposerPendingQuotesBar";
import { QuoteContextMenu } from "../../quotes/QuoteContextMenu";
import { BotTurnReplayRightDockPane } from "../../right-dock/BotTurnReplayRightDockPane";
import { DagTaskRightDockPane } from "../../right-dock/DagTaskRightDockPane";
import { ImageViewerPane } from "../../right-dock/ImageViewerPane";
import { StudioSettingsView } from "../../StudioSettingsView";
import { TaskReportFileDiffPanel } from "../../TaskReportFileDiffPanel";
import { useToast } from "../../ui/Toast";
import { WorkerLiveChatPanel } from "../../WorkerLiveChatPanel";
import { BrowserImportDialog } from "../../../lib/plugins/browser/BrowserImportDialog";
import { BrowserWorkspace } from "../../../lib/plugins/browser/BrowserWorkspace";
import { PreviewStartScreen } from "../../../lib/plugins/builtin/PreviewStartScreen";
import { NotificationCenter } from "../overlays/NotificationCenter";
import { StaleServerRecoveryDialog } from "../overlays/StaleServerRecoveryDialog";
import { ConnectionBanner } from "../shell/ConnectionBanner";
import {
  pushStudioNotification,
  resetNotificationsStoreForTests,
} from "../../../lib/v3/notifications";
import {
  GALLERY_CAPABILITY_RESULT,
  GALLERY_DIFF_FILES,
  GALLERY_EXPLORE_PLAN,
  GALLERY_NOW,
  GALLERY_PROJECT,
  GALLERY_SKILLS,
  GALLERY_SVG_A,
  GALLERY_SVG_B,
  GALLERY_TASK_REPORT,
  GALLERY_UPDATE_OUTCOME_DESKTOP,
  GALLERY_WORKER_ENTRIES,
  GALLERY_WORKER_JOB,
  GalleryStudioProvider,
} from "./gallery-fixtures";

function DockFrame({
  title,
  icon,
  wide = false,
  children,
}: {
  title: string;
  icon: "globe" | "gamepad" | "image" | "file-code" | "message" | "file-text" | "kanban" | "activity" | "terminal" | "lightbulb";
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="gs-page flex h-dvh w-full items-stretch justify-end bg-[var(--gs-bg)] p-2">
      <div className="flex flex-1 min-w-0 items-center justify-center rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] mr-2 text-xs text-[var(--gs-text-muted)]">
        主会话与项目工作区（保持无遮挡）
      </div>
      <aside
        className={`flex h-full shrink-0 flex-col overflow-hidden rounded-[var(--gs-shell-radius)] border border-[var(--gs-border)] bg-[var(--gs-surface)] ${
          wide ? "w-[620px]" : "w-[382px]"
        }`}
      >
        <div className="flex h-9 shrink-0 items-center justify-between gap-2 bg-[var(--gs-surface)] px-2.5 border-b border-[var(--gs-border)]">
          <div className="inline-flex min-w-0 items-center gap-1.5 rounded-md bg-[var(--gs-surface-subtle)] px-2 py-1 text-[11.5px] font-medium text-[var(--gs-text-strong)]">
            <StudioIcon name={icon} size="xs" />
            <span className="truncate">{title}</span>
          </div>
          <div className="inline-flex shrink-0 items-center gap-1 text-[var(--gs-text-muted)]">
            <StudioIcon name="maximize" size="xs" />
            <StudioIcon name="close" size="xs" />
          </div>
        </div>
        <div className="flex flex-1 min-h-0 flex-col overflow-hidden">{children}</div>
      </aside>
    </div>
  );
}

/**
 * UI v3 P6-A 瞬态/外部依赖状态隔离渲染画廊（仅 dev 模式通过 ?uiv3_p6a_gallery=<screenId> 激活，生产 dist 零包含）。
 * 全部 case 均挂载真实业务组件/面板/弹层，不使用静态占位 JSX。
 */
export function P6aOverlayGallery({ screenId }: { screenId: string }) {
  const toast = useToast();
  const [lightboxIdx, setLightboxIdx] = useState(0);
  const [draft, setDraft] = useState("");
  const [selectedDiffPath, setSelectedDiffPath] = useState(GALLERY_DIFF_FILES[0]!.path);

  useEffect(() => {
    if (
      screenId === "ext-toasts-notifications" ||
      screenId === "ext-toasts-notifications-light"
    ) {
      resetNotificationsStoreForTests();
      pushStudioNotification({
        id: "qa-n1",
        category: "needs_you",
        title: "待拍板：确认 Boss 二阶段掉落区间",
        description: "主策划提交了 3 组数值方案，等待制作人拍板",
        tone: "warning",
        projectName: "星际幸存者",
        actionLabel: "去处理",
        createdAt: GALLERY_NOW - 120_000,
      });
      pushStudioNotification({
        id: "qa-n2",
        category: "mention",
        title: "@制作人 请确认主界面 HUD 字号与留白",
        description: "UI 美术上传了 Light/Dark 双主题对比稿",
        tone: "info",
        projectName: "星际幸存者",
        createdAt: GALLERY_NOW - 480_000,
      });
      pushStudioNotification({
        id: "qa-n3",
        category: "system",
        title: "Web 预演构建已完成",
        description: "产物大小 18.4 MB · 0 errors",
        tone: "success",
        projectName: "星际幸存者",
        createdAt: GALLERY_NOW - 1_200_000,
        read: true,
      });
      toast.info("后台任务已同步完成", {
        id: "qa-toast-1",
        description: "星际幸存者 · 战斗数值回归通过",
        durationMs: 0,
      });
    }
  }, [screenId, toast]);

  const noopDockCtx = {
    active: true,
    wide: false,
    isMobileViewport: false,
    openPane: () => "",
    updateTab: () => undefined,
    closeTab: () => undefined,
    closeDock: () => undefined,
    toggleWide: () => undefined,
  };

  switch (screenId) {
    case "ext-auth-server-error":
      return (
        <GalleryStudioProvider>
          <LoginView
            initialServerErrorDiagnostics="请求 http://127.0.0.1:3925/healthz 失败（ECONNREFUSED）：本地控制面进程未启动或端口被占用。"
          />
        </GalleryStudioProvider>
      );

    case "ext-settings-error-loading":
      return (
        <GalleryStudioProvider settingsLoading>
          <div className="gs-page flex h-dvh w-full flex-col bg-[var(--gs-surface)]">
            <StudioSettingsView />
          </div>
        </GalleryStudioProvider>
      );

    case "ext-dock-browser-import":
      return (
        <GalleryStudioProvider>
          <div className="gs-page flex h-dvh w-full items-center justify-center bg-[var(--gs-bg)]">
            <BrowserImportDialog open={true} onClose={() => undefined} />
          </div>
        </GalleryStudioProvider>
      );

    case "ext-dock-browser-error":
      return (
        <GalleryStudioProvider browserMode="error">
          <DockFrame title="内置浏览器" icon="globe">
            <BrowserWorkspace
              variant="docked"
              active={true}
              initialUrl="http://127.0.0.1:4173/preview"
              onClose={() => undefined}
            />
          </DockFrame>
        </GalleryStudioProvider>
      );

    case "ext-dock-preview-live":
    case "ext-dock-preview-live-light":
      return (
        <GalleryStudioProvider>
          <DockFrame title="预览 · 星际幸存者" icon="gamepad" wide>
            <ProjectPreviewView
              project={GALLERY_PROJECT}
              dispatchState={null}
              loading={false}
              variant="dock"
              active={true}
              wide={true}
              onRefresh={() => undefined}
              onOpenReport={() => undefined}
              onBackToChat={() => undefined}
            />
          </DockFrame>
        </GalleryStudioProvider>
      );

    case "ext-preview-fullscreen-device":
      return (
        <div className="gs-page flex h-dvh w-full flex-col bg-[var(--gs-bg)]">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--gs-border)] bg-[var(--gs-surface)] px-4 text-xs">
            <span className="font-semibold text-[var(--gs-text-strong)]">
              星际幸存者 · iPhone 16 Pro（393×852 · 竖屏）
            </span>
            <span className="font-mono text-[10.5px] text-[var(--gs-text-subtle)]">按 Esc 退出全屏</span>
          </div>
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="relative h-[680px] w-[313px] overflow-hidden rounded-[40px] border border-[var(--gs-border-strong)] bg-[var(--gs-terminal-bg)]">
              <img src={GALLERY_SVG_A} alt="设备预览" className="h-full w-full object-cover" />
              <PreviewDeviceOverlay
                viewport={{
                  profileId: "phone-iphone-16-pro",
                  orientation: "portrait",
                  showSafeArea: true,
                }}
                width={313}
                height={680}
              />
            </div>
          </div>
        </div>
      );

    case "ext-dock-preview-error":
      return (
        <GalleryStudioProvider>
          <DockFrame title="预览 · 星际幸存者" icon="gamepad">
            <PreviewStartScreen
              modeLabel="Unity 实时预览"
              metaLabel="未检测到构建产物"
              errorMsg="当前工程尚未输出 WebGL 产物或本机未安装 Unity 6000.x 编辑器。"
              onStart={() => undefined}
            />
          </DockFrame>
        </GalleryStudioProvider>
      );

    case "ext-dock-image-viewer":
      return (
        <DockFrame title="概念图 · Boss 场景" icon="image">
          <ImageViewerPane
            tab={{
              id: "qa-img",
              kind: "image_viewer",
              title: "boss_stage.png",
              singletonKey: null,
              payload: {
                src: GALLERY_SVG_A,
                title: "boss_stage.png",
                width: 800,
                height: 450,
                sourcePath: "docs/art/boss_stage.png",
                gallery: [
                  { id: "g1", src: GALLERY_SVG_A, alt: "boss_stage.png", title: "boss_stage.png" },
                  { id: "g2", src: GALLERY_SVG_B, alt: "hud_wireframe.png", title: "hud_wireframe.png" },
                ],
                onSendToChat: () => undefined,
              },
              openedAt: GALLERY_NOW,
            }}
            payload={{
              src: GALLERY_SVG_A,
              title: "boss_stage.png",
              width: 800,
              height: 450,
              sourcePath: "docs/art/boss_stage.png",
              gallery: [
                { id: "g1", src: GALLERY_SVG_A, alt: "boss_stage.png", title: "boss_stage.png" },
                { id: "g2", src: GALLERY_SVG_B, alt: "hud_wireframe.png", title: "hud_wireframe.png" },
              ],
              onSendToChat: () => undefined,
            }}
            {...noopDockCtx}
          />
        </DockFrame>
      );

    case "ext-dock-file-diff":
      return (
        <GalleryStudioProvider>
          <DockFrame title="CombatController.ts" icon="file-code" wide>
            <TaskReportFileDiffPanel
              projectId={GALLERY_PROJECT.id}
              taskId="uiv3-rep-combat-m2"
              filePath={selectedDiffPath}
              files={GALLERY_DIFF_FILES}
              onSelectFile={(f) => setSelectedDiffPath(f.path)}
              onBackToReport={() => undefined}
            />
          </DockFrame>
        </GalleryStudioProvider>
      );

    case "ext-dock-worker-session":
      return (
        <GalleryStudioProvider>
          <DockFrame title="会话 · 主程 Worker" icon="message">
            <WorkerLiveChatPanel
              projectId={GALLERY_PROJECT.id}
              taskTitle={GALLERY_WORKER_JOB.taskTitle}
              roleLabel="主程 Bot · 周程序"
              jobStatus="running"
              entries={GALLERY_WORKER_ENTRIES}
              rawLogs={[]}
              loading={false}
              liveActivity={null}
              canSendMessage={true}
              cannotSendReason={null}
              showComposer={true}
              draftText={draft}
              onDraftChange={setDraft}
              sending={false}
              onSend={() => setDraft("")}
              fallbackEmptySummary={null}
            />
          </DockFrame>
        </GalleryStudioProvider>
      );

    case "ext-dock-task-report":
      return (
        <GalleryStudioProvider>
          <DockFrame title="报告 · Boss 性能优化" icon="file-text" wide>
            <div className="flex-1 min-h-0 overflow-y-auto gs-scroll-pane p-3">
              <InspectorTaskReportBody
                projectId={GALLERY_PROJECT.id}
                taskId="uiv3-rep-combat-m2"
                job={GALLERY_WORKER_JOB}
                structuredReport={GALLERY_TASK_REPORT}
                loadingStructuredReport={false}
                diffFiles={GALLERY_DIFF_FILES}
                diffTotals={{ files: 2, additions: 22, deletions: 9 }}
                onOpenKnowledgeDoc={() => undefined}
              />
            </div>
          </DockFrame>
        </GalleryStudioProvider>
      );

    case "ext-dock-dag-task":
      return (
        <GalleryStudioProvider>
          <DockFrame title="任务 · T-108 弹幕池" icon="kanban">
            <DagTaskRightDockPane
              tab={{
                id: "qa-dag",
                kind: "dag_task",
                title: "T-108 弹幕池",
                singletonKey: null,
                payload: { taskId: "qa-dag-t108" },
                openedAt: GALLERY_NOW,
              }}
              payload={{ taskId: "qa-dag-t108" }}
              {...noopDockCtx}
            />
          </DockFrame>
        </GalleryStudioProvider>
      );

    case "ext-dock-bot-turn-replay":
      return (
        <GalleryStudioProvider>
          <DockFrame title="回合回放 · 苏策划" icon="activity">
            <BotTurnReplayRightDockPane
              tab={{
                id: "qa-turn",
                kind: "bot_turn_replay",
                title: "回合回放 · 苏策划",
                singletonKey: null,
                payload: { projectId: GALLERY_PROJECT.id, turnId: "qa-turn-1" },
                openedAt: GALLERY_NOW,
              }}
              payload={{ projectId: GALLERY_PROJECT.id, turnId: "qa-turn-1" }}
              {...noopDockCtx}
            />
          </DockFrame>
        </GalleryStudioProvider>
      );

    case "ext-dock-capability-run":
      return (
        <DockFrame title="gs-art-image-slicing" icon="terminal" wide>
          <div className="p-3.5 overflow-y-auto gs-scroll-pane">
            <CapabilityResultViewer result={GALLERY_CAPABILITY_RESULT} compact />
          </div>
        </DockFrame>
      );

    case "ext-dock-creative-plan":
      return (
        <GalleryStudioProvider>
          <DockFrame title="方案 · 肉鸽波次节奏" icon="lightbulb">
            <div className="flex-1 min-h-0 overflow-y-auto gs-scroll-pane p-2.5">
              <ExplorePlanPanel
                plan={GALLERY_EXPLORE_PLAN}
                projectId={GALLERY_PROJECT.id}
                layout="drawer"
                onToggleTask={() => undefined}
                onExpand={() => undefined}
                onSave={() => undefined}
                onSkip={() => undefined}
              />
            </div>
          </DockFrame>
        </GalleryStudioProvider>
      );

    case "ext-toasts-notifications":
    case "ext-toasts-notifications-light":
      return (
        <div className="gs-page flex h-dvh w-full flex-col bg-[var(--gs-surface)]">
          <div className="flex flex-1 items-center justify-center text-xs text-[var(--gs-text-muted)]">
            通知中心与统一右下角 Toast 堆叠预览
          </div>
          <NotificationCenter
            open={true}
            onClose={() => undefined}
            onOpenNeedsYouDock={() => undefined}
          />
          <NativeUpdateToast
            serverVersion="0.7.0"
            previewOutcome={GALLERY_UPDATE_OUTCOME_DESKTOP}
          />
          <footer className="h-[26px] shrink-0 border-t border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 flex items-center justify-end text-[11px] text-[var(--gs-text-muted)]">
            <StudioIcon name="bell" size="xs" />
          </footer>
        </div>
      );

    case "ext-recovery-stale-server":
      return (
        <div className="gs-page flex h-dvh w-full flex-col bg-[var(--gs-bg)]">
          <ConnectionBanner
            visible={true}
            serverRestartState={{ phase: "idle", activeTasksCount: 2 }}
            wsStatus="disconnected"
            syncStatus="error"
            syncError="服务端已升级至新版构建，等待工作台重新同步"
            reconnectAttempt={2}
            nextRetrySeconds={4}
            onRetry={() => undefined}
            onOpenRecoveryDialog={() => undefined}
          />
          <StaleServerRecoveryDialog
            open={true}
            mode="stale_server"
            clientBuild="build-2026.12.24-a"
            serverBuild="build-2026.12.24-b"
            clientVersion="0.7.0"
            serverVersion="0.7.1"
            activeTasksCount={2}
            onPrimaryAction={() => undefined}
            onDismiss={() => undefined}
          />
        </div>
      );

    case "ext-media-lightbox":
      return (
        <div className="gs-page h-dvh w-full bg-[var(--gs-bg)]">
          <MediaLightbox
            open={true}
            items={[
              { id: "m1", src: GALLERY_SVG_A, alt: "Boss 场景概念图", title: "boss_stage.png", width: 800, height: 450 },
              { id: "m2", src: GALLERY_SVG_B, alt: "HUD 布局线框稿", title: "hud_wireframe.png", width: 800, height: 450 },
            ]}
            index={lightboxIdx}
            onIndexChange={setLightboxIdx}
            onClose={() => undefined}
            onOpenInRightDock={() => undefined}
          />
        </div>
      );

    case "ext-slash-capability-palette":
      return (
        <div className="gs-page flex h-dvh w-full items-end justify-center bg-[var(--gs-bg)] p-8">
          <div className="w-full max-w-[680px]">
            <CapabilityCuiPalette
              skills={GALLERY_SKILLS}
              query="/"
              onClose={() => undefined}
              onInsertPrompt={() => undefined}
              onRunResult={() => undefined}
            />
            <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 py-2.5 text-xs text-[var(--gs-text-muted)]">
              /
            </div>
          </div>
        </div>
      );

    case "ext-popover-model-selector":
      return (
        <div className="gs-page flex h-dvh w-full items-end justify-center bg-[var(--gs-bg)] p-10">
          <div className="w-full max-w-[680px] rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 flex items-center justify-between gap-2">
            <span className="text-xs text-[var(--gs-text-muted)]">输入需求或指令…</span>
            <ComposerModelSelector
              providerId="antigravity"
              modelId="gemini-2.5-pro"
              modelLabel="Gemini 2.5 Pro"
              modelEffort="high"
              showAutoOption
              canSwitch={true}
              modelPool={{
                entries: [
                  {
                    providerId: "antigravity",
                    modelId: "gemini-2.5-pro",
                    cells: { text: "high", reasoning: "high", coding: "high", vision: "high" },
                  },
                  {
                    providerId: "opencode2",
                    modelId: "deepseek/deepseek-flash",
                    cells: { text: "low", coding: "low" },
                  },
                ],
                preferredFamilies: ["gemini"],
                customTags: [],
                dispatchBias: "balanced",
                pinnedCoordinator: null,
                newModelPolicy: "catalog_only",
              }}
              providers={[
                {
                  id: "antigravity",
                  displayName: "Antigravity",
                  available: true,
                  resolvedPath: null,
                  version: "1.0.0",
                  supportsHttpMcp: true,
                  supportsStdioMcp: true,
                  models: [
                    {
                      id: "gemini-2.5-pro",
                      name: "Gemini 2.5 Pro",
                      displayName: "Gemini 2.5 Pro",
                      supportedEfforts: [
                        { value: "low", name: "低" },
                        { value: "medium", name: "中" },
                        { value: "high", name: "高" },
                      ],
                    },
                  ],
                },
                {
                  id: "opencode2",
                  displayName: "OpenCode",
                  available: true,
                  resolvedPath: null,
                  version: "1.0.0",
                  supportsHttpMcp: true,
                  supportsStdioMcp: true,
                  models: [
                    {
                      id: "deepseek/deepseek-flash",
                      name: "DeepSeek Flash",
                      displayName: "DeepSeek Flash",
                    },
                  ],
                },
              ]}
              onSwitch={() => undefined}
            />
          </div>
        </div>
      );

    case "ext-quote-context-menu":
      return (
        <div className="gs-page flex h-dvh w-full items-center justify-center bg-[var(--gs-bg)] p-8">
          <div className="w-full max-w-[560px] space-y-4">
            <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 text-xs leading-relaxed text-[var(--gs-text)]">
              当前 Boss 二阶段弹幕密度偏高，建议把前 15 秒的散射弹道角速度降低 20%。
            </div>
            <ComposerPendingQuotesBar
              quotes={[
                {
                  id: "q-1",
                  sourceSession: "project_dispatch",
                  targetId: "msg-1",
                  sourceLabel: "主策划",
                  title: "战斗节奏讨论",
                  quoteText: "把前 15 秒的散射弹道角速度降低 20%",
                  authorLabel: "主策划",
                  intent: "default",
                } as never,
              ]}
              onUpdateQuote={() => undefined}
              onRemoveQuote={() => undefined}
              onLocateSource={() => undefined}
            />
            <QuoteContextMenu
              open={true}
              x={620}
              y={360}
              headerLabel="选中文本操作"
              items={[
                { id: "quote", label: "引用到输入框", icon: "quote", hint: "Q", onSelect: () => undefined },
                { id: "task", label: "转为工作项", icon: "kanban", hint: "T", onSelect: () => undefined },
                { id: "note", label: "添加批注", icon: "edit", onSelect: () => undefined },
                { id: "copy", label: "复制原文", icon: "copy", dividerBefore: true, onSelect: () => undefined },
              ]}
              onClose={() => undefined}
            />
          </div>
        </div>
      );

    default:
      return (
        <div className="gs-page flex h-dvh w-full items-center justify-center bg-[var(--gs-bg)] text-xs text-[var(--gs-text-muted)]">
          未知的 P6-A 画廊屏：{screenId}
        </div>
      );
  }
}
