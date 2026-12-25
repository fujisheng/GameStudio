import { useEffect, useState } from "react";
import type { CapabilityRunResult } from "@gamestudio/protocol";
import { StudioIcon } from "../../icons";
import { CapabilityCuiPalette } from "../../CapabilityCuiPalette";
import { ComposerModelSelector } from "../../composer/ComposerModelSelector";
import { ExecutionTraceNetworkView } from "../../ExecutionTraceNetworkView";
import { ExplorePlanPanel } from "../../ExplorePlanPanel";
import { LoginView } from "../../LoginView";
import { NativeUpdateToast } from "../../NativeUpdateToast";
import { ProjectPreviewView } from "../../ProjectPreviewView";
import { ReportAnnotationsPanel } from "../../ReportAnnotationsPanel";
import { ConnectorsRightDockPane } from "../../right-dock/ConnectorsRightDockPane";
import { ImageViewerPane } from "../../right-dock/ImageViewerPane";
import { TaskReportFileDiffPanel } from "../../TaskReportFileDiffPanel";
import { Card } from "../../ui/Card";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { Skeleton } from "../../ui/Skeleton";
import { WorkerLiveChatPanel } from "../../WorkerLiveChatPanel";
import { BrowserWorkspace } from "../../../lib/plugins/browser/BrowserWorkspace";
import { PreviewStartScreen } from "../../../lib/plugins/builtin/PreviewStartScreen";
import { MobileNeedsYouPage } from "../mobile/MobileNeedsYouPage";
import { NotificationCenter } from "../overlays/NotificationCenter";
import { ConnectionBanner } from "../shell/ConnectionBanner";
import {
  pushStudioNotification,
  resetNotificationsStoreForTests,
} from "../../../lib/v3/notifications";
import {
  GALLERY_ANNOTATIONS_CONTROLLER,
  GALLERY_DIFF_FILES,
  GALLERY_EXPLORE_PLAN,
  GALLERY_NOW,
  GALLERY_PROJECT,
  GALLERY_SKILLS,
  GALLERY_SVG_A,
  GALLERY_SVG_B,
  GALLERY_UPDATE_OUTCOME_MOBILE,
  GALLERY_WORKER_ENTRIES,
  GALLERY_WORKER_JOB,
  GalleryStudioProvider,
} from "./gallery-fixtures";

function MobileFullscreenFrame({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="gs-page flex h-dvh w-full max-w-full flex-col overflow-hidden bg-[var(--gs-surface)]">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--gs-border)] bg-[var(--gs-surface)] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]">
            <StudioIcon name="chevron-left" size="sm" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-[13.5px] font-semibold text-[var(--gs-text-strong)]">
              {title}
            </div>
            {subtitle ? (
              <div className="truncate text-[10.5px] text-[var(--gs-text-muted)]">
                {subtitle}
              </div>
            ) : null}
          </div>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">{children}</div>
    </div>
  );
}

/**
 * UI v3 P6-B 移动端瞬态/外部依赖状态隔离渲染画廊（仅 dev 模式通过 ?uiv3_p6b_gallery=<screenId> 激活，生产 dist 零包含）。
 * 全部 case 均挂载真实业务组件/面板/原语，不使用静态占位 JSX。
 */
export function P6bMobileGallery({ screenId }: { screenId: string }) {
  const [imageSrc, setImageSrc] = useState(GALLERY_SVG_A);
  const [draft, setDraft] = useState("");
  const [selectedDiffPath, setSelectedDiffPath] = useState(GALLERY_DIFF_FILES[0]!.path);

  useEffect(() => {
    if (screenId === "ext-m-notifications") {
      resetNotificationsStoreForTests();
      pushStudioNotification({
        id: "qa-m-n1",
        category: "needs_you",
        title: "待拍板：确认 Boss 二阶段技能冷却",
        description: "主策划已提交 3 组数值对照，等待确认",
        tone: "warning",
        projectName: "星际幸存者",
        actionLabel: "去拍板",
        createdAt: GALLERY_NOW - 120_000,
      });
      pushStudioNotification({
        id: "qa-m-n2",
        category: "mention",
        title: "@制作人 请确认 HUD 触控按钮间距",
        description: "UI 美术上传了 390×844 对比稿",
        tone: "info",
        projectName: "星际幸存者",
        createdAt: GALLERY_NOW - 420_000,
      });
      pushStudioNotification({
        id: "qa-m-n3",
        category: "system",
        title: "Web 预演构建已完成",
        description: "产物大小 18.4 MB · 0 errors",
        tone: "success",
        projectName: "星际幸存者",
        createdAt: GALLERY_NOW - 980_000,
        read: true,
      });
    }
  }, [screenId]);

  switch (screenId) {
    case "ext-m-server-error":
      return (
        <GalleryStudioProvider>
          <LoginView
            initialServerErrorDiagnostics="请求 http://192.168.1.42:3900/healthz 超时（ERR_CONNECTION_TIMED_OUT）。请确认同一局域网并检查服务状态。"
          />
        </GalleryStudioProvider>
      );

    case "ext-m-triage-empty":
      return (
        <GalleryStudioProvider>
          <MobileFullscreenFrame title="待我拍板" subtitle="全部项目已处理">
            <MobileNeedsYouPage />
          </MobileFullscreenFrame>
        </GalleryStudioProvider>
      );

    case "ext-m-report-annotation":
      return (
        <GalleryStudioProvider>
          <MobileFullscreenFrame title="报告批注" subtitle="Boss 性能优化报告">
            <ReportAnnotationsPanel
              projectId={GALLERY_PROJECT.id}
              targetKind="task_report"
              targetKey="uiv3-rep-combat-m2"
              targetTitle="Boss 性能优化报告"
              sourceTaskId="uiv3-rep-combat-m2"
              layout="compact"
              controller={GALLERY_ANNOTATIONS_CONTROLLER}
            />
          </MobileFullscreenFrame>
        </GalleryStudioProvider>
      );

    case "ext-m-empty-error-states":
      return (
        <MobileFullscreenFrame title="状态规范" subtitle="空状态 / 加载骨架 / 错误">
          <div className="space-y-3 p-4">
            <Card padding="md" className="space-y-2">
              <div className="text-[11px] font-semibold text-[var(--gs-text-muted)]">
                空状态 · 知识库
              </div>
              <EmptyState
                size="sm"
                icon="book-open"
                title="还没有项目文档"
                description="生成 GDD 或上传设计规范后会自动同步到此处。"
              />
            </Card>
            <Card padding="md" className="space-y-2.5">
              <div className="text-[11px] font-semibold text-[var(--gs-text-muted)]">
                加载骨架 · 任务报告
              </div>
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-5/6" />
              <Skeleton className="h-16 w-full rounded-lg" />
            </Card>
            <Card padding="md">
              <ErrorState
                size="sm"
                title="报告索引拉取失败"
                message="服务端返回 HTTP 503，请检查控制面连接后重试。"
                onRetry={() => undefined}
                retryLabel="重新加载"
              />
            </Card>
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-browser":
      return (
        <GalleryStudioProvider browserMode="stopped">
          <MobileFullscreenFrame title="内置浏览器" subtitle="localhost:4173/preview">
            <BrowserWorkspace
              variant="full"
              active={true}
              initialUrl="http://127.0.0.1:4173/preview"
              onClose={() => undefined}
            />
          </MobileFullscreenFrame>
        </GalleryStudioProvider>
      );

    case "ext-m-preview-start":
      return (
        <GalleryStudioProvider>
          <MobileFullscreenFrame title="游戏预览" subtitle="星际幸存者 · WebGL">
            <PreviewStartScreen
              modeLabel="WebGL 实时预览"
              metaLabel="60 FPS · 支持虚拟摇杆与控制台"
              startLabel="启动预览"
              onStart={() => undefined}
            />
          </MobileFullscreenFrame>
        </GalleryStudioProvider>
      );

    case "ext-m-preview-live":
    case "ext-m-preview-live-light":
      return (
        <GalleryStudioProvider>
          <MobileFullscreenFrame title="游戏预览运行中" subtitle="星际幸存者 · 触控视口">
            <ProjectPreviewView
              project={GALLERY_PROJECT}
              dispatchState={null}
              loading={false}
              variant="dock"
              active={true}
              wide={false}
              onRefresh={() => undefined}
              onOpenReport={() => undefined}
              onBackToChat={() => undefined}
            />
          </MobileFullscreenFrame>
        </GalleryStudioProvider>
      );

    case "ext-m-preview-error":
      return (
        <GalleryStudioProvider>
          <MobileFullscreenFrame title="游戏预览错误" subtitle="星际幸存者 · 构建中断">
            <PreviewStartScreen
              modeLabel="Web 预演构建失败（Exit 1）"
              errorMsg="TS2345: Argument of type 'number' is not assignable to parameter of type 'SkillId' at src/combat/boss.ts:84"
              startLabel="重新构建"
              onStart={() => undefined}
            />
          </MobileFullscreenFrame>
        </GalleryStudioProvider>
      );

    case "ext-m-image-viewer":
      return (
        <MobileFullscreenFrame title="图片查看器" subtitle="boss_concept.png">
          <div className="flex h-full flex-col">
            <ImageViewerPane
              tab={{
                id: "qa-img-1",
                singletonKey: "qa-img-1",
                openedAt: GALLERY_NOW,
                kind: "image_viewer",
                title: "boss_concept.png",
                payload: { src: imageSrc, title: "boss_concept.png" },
              }}
              active={true}
              wide={false}
              isMobileViewport={true}
              payload={{
                src: imageSrc,
                title: "boss_concept.png",
                width: 800,
                height: 450,
                sizeBytes: 245760,
                onSendToChat: () => undefined,
                gallery: [
                  { id: "g-1", alt: "Boss 概念稿", src: GALLERY_SVG_A, title: "boss_concept.png", width: 800, height: 450 },
                  { id: "g-2", alt: "HUD 布局", src: GALLERY_SVG_B, title: "hud_layout.png", width: 800, height: 450 },
                ],
              }}
              closeTab={() => undefined}
              closeDock={() => undefined}
              toggleWide={() => undefined}
              updateTab={({ payloadPatch }) => {
                if (typeof payloadPatch?.src === "string") {
                  setImageSrc(payloadPatch.src);
                }
              }}
              openPane={() => ""}
            />
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-file-diff":
      return (
        <GalleryStudioProvider>
          <MobileFullscreenFrame title="文件 Diff" subtitle="src/core/CombatController.ts">
            <TaskReportFileDiffPanel
              projectId={GALLERY_PROJECT.id}
              taskId="uiv3-rep-combat-m2"
              filePath={selectedDiffPath}
              files={GALLERY_DIFF_FILES}
              onSelectFile={(f) => setSelectedDiffPath(f.path)}
              onBackToReport={() => undefined}
            />
          </MobileFullscreenFrame>
        </GalleryStudioProvider>
      );

    case "ext-m-worker-session":
      return (
        <GalleryStudioProvider>
          <MobileFullscreenFrame title="Worker 实时会话" subtitle="主程 Bot · 周程序">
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
              compact
            />
          </MobileFullscreenFrame>
        </GalleryStudioProvider>
      );

    case "ext-m-trace":
      return (
        <MobileFullscreenFrame title="执行追踪" subtitle="纵向时间线">
          <div className="p-3">
            <ExecutionTraceNetworkView
              trace={
                {
                  projectId: "p-qa",
                  scope: "latest",
                  selectedBatchId: "b-1",
                  generatedAt: GALLERY_NOW,
                  coordinator: {
                    id: "coord-1",
                    kind: "coordinator",
                    label: "总控策划",
                    status: "running",
                    startedAt: GALLERY_NOW - 45_000,
                    finishedAt: null,
                    turnCount: 3,
                  },
                  batches: [{ id: "b-1", label: "当前批次", startedAt: GALLERY_NOW - 45_000, status: "running" }],
                  nodes: [],
                  edges: [],
                  steps: [
                    {
                      id: "s-1",
                      kind: "user_request",
                      title: "调整 Boss 二阶段技能冷却",
                      timestamp: GALLERY_NOW - 40_000,
                      actorLabel: "制作人",
                    },
                    {
                      id: "s-2",
                      kind: "coordinator_plan_done",
                      title: "拆解为数值更新与回归测试",
                      timestamp: GALLERY_NOW - 25_000,
                      actorLabel: "总控策划",
                    },
                    {
                      id: "s-3",
                      kind: "worker_started",
                      title: "程序 Bot 开始修改 boss.ts",
                      timestamp: GALLERY_NOW - 10_000,
                      actorLabel: "程序 Bot",
                    },
                  ],
                } as unknown as Parameters<typeof ExecutionTraceNetworkView>[0]["trace"]
              }
              loading={false}
              error={null}
              scope="latest"
              selectedBatchId="b-1"
              onSelectBatch={() => undefined}
              onRefresh={() => undefined}
              onOpenJobReport={() => undefined}
              onOpenJobLogs={() => undefined}
            />
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-model-selector":
      return (
        <div className="gs-page flex h-dvh w-full flex-col justify-end bg-[var(--gs-bg)] p-3">
          <div className="rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 flex items-center justify-between gap-2">
            <span className="text-xs text-[var(--gs-text-muted)]">选择执行模型</span>
            <ComposerModelSelector
              providerId="antigravity"
              modelId="gemini-2.5-pro"
              modelLabel="Gemini 2.5 Pro"
              modelEffort="high"
              showAutoOption
              modelPool={{
                entries: [
                  {
                    providerId: "antigravity",
                    modelId: "gemini-2.5-pro",
                    cells: { text: "high", reasoning: "high", coding: "high", vision: "high" },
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
                  resolvedPath: "/usr/local/bin/agy",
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
              ]}
              canSwitch={true}
              onSwitch={() => undefined}
            />
          </div>
        </div>
      );

    case "ext-m-update-toast":
      return (
        <div className="gs-page relative flex h-dvh w-full flex-col justify-end bg-[var(--gs-bg)] p-4">
          <NativeUpdateToast
            serverVersion="0.7.0"
            previewOutcome={GALLERY_UPDATE_OUTCOME_MOBILE}
          />
        </div>
      );

    case "ext-m-notifications":
      return (
        <div className="gs-page h-dvh w-full bg-[var(--gs-bg)]">
          <NotificationCenter
            open={true}
            onClose={() => undefined}
            pushBanner={{
              title: "新拍板提醒 · 星际幸存者",
              body: "主策划刚提交二阶段掉落调整方案（本地应用内横幅 G-14）",
              onDismiss: () => undefined,
            }}
          />
        </div>
      );

    case "ext-m-confirm-delete":
      return (
        <div className="gs-page h-dvh w-full bg-[var(--gs-bg)]">
          <ConfirmDialog
            open={true}
            title="确认删除星际幸存者？"
            description="将移除本地工作区登记、会话历史与任务记录，此操作不可撤销。"
            tone="danger"
            confirmLabel="确认删除"
            requireTypedText="star-eclipse"
            testId="qa-confirm-delete"
            onConfirm={() => undefined}
            onCancel={() => undefined}
          />
        </div>
      );

    case "ext-m-connection-lost":
      return (
        <MobileFullscreenFrame title="星际幸存者" subtitle="连接已中断">
          <ConnectionBanner
            visible={true}
            serverRestartState={{ phase: "idle", message: null, activeTasksCount: 0 }}
            wsStatus="disconnected"
            syncStatus="error"
            syncError="与控制面连接已断开，已保留当前内容"
            reconnectAttempt={3}
            nextRetrySeconds={5}
            onOpenRecoveryDialog={() => undefined}
            onRetry={() => undefined}
          />
          <div className="p-4">
            <Card padding="md">
              <ErrorState
                size="sm"
                title="正在自动重连控制面"
                message="草稿消息与已打开的任务上下文均保留在本地缓存中，恢复连接后将自动同步。"
                onRetry={() => undefined}
                retryLabel="立即重连"
              />
            </Card>
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-slash-palette":
      return (
        <div className="gs-page flex h-dvh w-full flex-col justify-end bg-[var(--gs-bg)] p-3">
          <CapabilityCuiPalette
            skills={GALLERY_SKILLS}
            query="/"
            onClose={() => undefined}
            onInsertPrompt={() => undefined}
            onRunResult={(_res: CapabilityRunResult) => undefined}
          />
          <div className="rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 py-2.5 text-xs text-[var(--gs-text-muted)]">
            / 输入斜杠调起能力指令…
          </div>
        </div>
      );

    case "ext-m-creative-plan":
      return (
        <GalleryStudioProvider>
          <MobileFullscreenFrame title="创意方案" subtitle="星际幸存者 · 第 1-3 关波次">
            <div className="p-3">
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
          </MobileFullscreenFrame>
        </GalleryStudioProvider>
      );

    case "ext-m-connectors":
      return (
        <GalleryStudioProvider>
          <MobileFullscreenFrame title="连接器" subtitle="外部渠道与桥接状态">
            <ConnectorsRightDockPane />
          </MobileFullscreenFrame>
        </GalleryStudioProvider>
      );

    default:
      return (
        <MobileFullscreenFrame title="P6-B 画廊" subtitle={screenId}>
          <div className="p-6 text-xs text-[var(--gs-text-muted)]">
            未知的 P6-B 移动端画廊屏：{screenId}
          </div>
        </MobileFullscreenFrame>
      );
  }
}
