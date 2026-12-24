import { useEffect, useState } from "react";
import type { CapabilityRunResult, Skill } from "@gamestudio/protocol";
import { StudioIcon } from "../../icons";
import { CapabilityCuiPalette } from "../../CapabilityCuiPalette";
import { ComposerModelSelector } from "../../composer/ComposerModelSelector";
import { ExecutionTraceNetworkView } from "../../ExecutionTraceNetworkView";
import { ImageViewerPane } from "../../right-dock/ImageViewerPane";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { EmptyState } from "../../ui/EmptyState";
import { Skeleton } from "../../ui/Skeleton";
import { StatusDot } from "../../ui/StatusDot";
import { NotificationCenter } from "../overlays/NotificationCenter";
import { ConnectionBanner } from "../shell/ConnectionBanner";
import {
  pushStudioNotification,
  resetNotificationsStoreForTests,
} from "../../../lib/v3/notifications";

const NOW = Date.now();

const SAMPLE_SVG_A =
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450"><rect width="800" height="450" fill="hsl(220,18%,13%)"/><rect x="48" y="48" width="704" height="354" rx="16" fill="hsl(221,19%,17%)" stroke="hsl(222,18%,26%)" stroke-width="2"/><circle cx="240" cy="225" r="76" fill="hsl(222,19%,24%)"/><rect x="360" y="168" width="320" height="24" rx="6" fill="hsl(222,19%,29%)"/><rect x="360" y="212" width="240" height="16" rx="6" fill="hsl(222,20%,22%)"/><rect x="360" y="246" width="180" height="16" rx="6" fill="hsl(222,20%,22%)"/></svg>`,
  );

const SAMPLE_SVG_B =
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450"><rect width="800" height="450" fill="hsl(222,19%,11%)"/><rect x="64" y="64" width="672" height="322" rx="14" fill="hsl(220,18%,15%)" stroke="hsl(219,17%,24%)" stroke-width="2"/><rect x="120" y="120" width="220" height="210" rx="10" fill="hsl(220,17%,21%)"/><rect x="372" y="120" width="308" height="96" rx="10" fill="hsl(220,17%,21%)"/><rect x="372" y="234" width="308" height="96" rx="10" fill="hsl(220,17%,21%)"/></svg>`,
  );

const MOCK_SKILLS: Skill[] = [
  {
    id: "sk-1",
    slug: "gs-art-image-slicing",
    name: "自动切图与 9-Slice",
    description: "识别透明连通域并导出图集与边框元数据",
    scope: "studio",
    status: "active",
    ownerRole: "art",
    cuiSpec: { slashCommand: "/slice", aliases: ["cut"] },
  },
  {
    id: "sk-2",
    slug: "gs-vfx-shader-textures",
    name: "程序化 VFX 贴图",
    description: "生成无缝噪声、溶解遮罩与 Ramp LUT",
    scope: "studio",
    status: "active",
    ownerRole: "vfx",
    cuiSpec: { slashCommand: "/vfx", aliases: ["noise"] },
  },
  {
    id: "sk-3",
    slug: "gs-qa-blind-review",
    name: "独立盲审与门禁",
    description: "启动无头试玩探针并生成分级缺陷报告",
    scope: "studio",
    status: "active",
    ownerRole: "qa",
    cuiSpec: { slashCommand: "/blind-review", aliases: ["qa"] },
  },
  {
    id: "sk-4",
    slug: "gs-design-config-luban",
    name: "Luban 配表校验",
    description: "检查主键外键并生成 C# / TS DTO 绑定",
    scope: "studio",
    status: "active",
    ownerRole: "design",
    cuiSpec: { slashCommand: "/luban", aliases: ["table"] },
  },
] as unknown as Skill[];

function MobileFullscreenFrame({
  title,
  subtitle,
  right,
  children,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="gs-page flex h-dvh w-full max-w-full flex-col overflow-hidden bg-[var(--gs-bg)]">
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
        {right ? <div className="flex shrink-0 items-center gap-1">{right}</div> : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">{children}</div>
    </div>
  );
}

/**
 * UI v3 P6-B 移动端瞬态/外部依赖状态隔离渲染画廊（仅通过 ?uiv3_p6b_gallery=<screenId> 懒加载激活）。
 */
export function P6bMobileGallery({ screenId }: { screenId: string }) {
  const [imageSrc, setImageSrc] = useState(SAMPLE_SVG_A);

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
        createdAt: NOW - 120_000,
      });
      pushStudioNotification({
        id: "qa-m-n2",
        category: "mention",
        title: "@制作人 请确认 HUD 触控按钮间距",
        description: "UI 美术上传了 390×844 对比稿",
        tone: "info",
        projectName: "星际幸存者",
        createdAt: NOW - 420_000,
      });
      pushStudioNotification({
        id: "qa-m-n3",
        category: "system",
        title: "Web 预演构建已完成",
        description: "产物大小 18.4 MB · 0 errors",
        tone: "success",
        projectName: "星际幸存者",
        createdAt: NOW - 980_000,
        read: true,
      });
    }
  }, [screenId]);

  switch (screenId) {
    case "ext-m-server-error":
      return (
        <div className="gs-page flex min-h-dvh w-full items-center justify-center bg-[var(--gs-bg)] px-4 py-6">
          <div className="gs-card gs-v3-login-card w-full max-w-[360px] rounded-[14px] border border-[var(--gs-border)] bg-[var(--gs-surface)] p-5 space-y-4">
            <div className="flex items-center gap-3">
              <div className="gs-brand-mark h-10 w-10 shrink-0">
                <StudioIcon name="brand-mark" size="2xl" weight="bold" />
              </div>
              <div className="min-w-0">
                <h1 className="text-[19px] font-semibold text-[var(--gs-text-strong)]">
                  GameStudio
                </h1>
                <div className="text-[12px] text-[var(--gs-text-muted)]">
                  AI 游戏协同创作台
                </div>
              </div>
            </div>
            <div
              data-testid="login-server-error-diagnostics"
              className="gs-v3-login-diagnostics rounded-xl border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] p-3.5 text-xs space-y-2.5"
            >
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--gs-text-strong)]">
                <StatusDot tone="danger" size={7} />
                <span>无法连接到 GameStudio 服务端</span>
              </div>
              <div className="leading-relaxed text-[var(--gs-text-secondary)]">
                请求 http://192.168.1.42:3900/healthz 超时（ERR_CONNECTION_TIMED_OUT）。
              </div>
              <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-2 font-mono text-[11px] text-[var(--gs-text-muted)] break-all">
                目标地址：http://192.168.1.42:3900
              </div>
              <ul className="list-disc pl-4 space-y-1 text-[11px] text-[var(--gs-text-muted)]">
                <li>确认桌面端或控制面服务已启动并监听端口</li>
                <li>确认手机与服务端处于同一局域网</li>
                <li>不在同一局域网时，可切换至「外网中转」</li>
              </ul>
              <div className="flex flex-wrap gap-2 pt-0.5">
                <Button variant="primary" size="sm" leadingIcon="refresh">
                  重新检测连接
                </Button>
                <Button variant="secondary" size="sm" leadingIcon="radio">
                  切换外网中转
                </Button>
              </div>
            </div>
          </div>
        </div>
      );

    case "ext-m-triage-empty":
      return (
        <MobileFullscreenFrame title="待我拍板" subtitle="全部项目已处理">
          <div className="flex h-full flex-col items-center justify-center p-6">
            <div data-testid="triage-empty-state" className="w-full max-w-sm">
              <EmptyState
                size="md"
                icon="check-circle"
                title="暂无待拍板事项"
                description="所有项目的决策、审批与 @提及均已处理完成，有新事项时会第一时间汇总到这里。"
              />
            </div>
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-report-annotation":
      return (
        <div className="gs-page relative flex h-dvh w-full flex-col overflow-hidden bg-[var(--gs-bg)]">
          <div className="p-4 space-y-3 opacity-60">
            <div className="h-5 w-48 rounded bg-[var(--gs-surface-subtle)]" />
            <div className="h-24 w-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)]" />
            <div className="h-32 w-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)]" />
          </div>
          <div className="gs-modal-scrim fixed inset-0 z-50 flex items-end">
            <div
              data-testid="task-report-annotations-sidebar"
              data-presentation="sheet"
              className="flex max-h-[78dvh] w-full flex-col gap-3 rounded-t-2xl border-t border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] p-4 pb-6"
            >
              <div aria-hidden="true" className="gs-v3-mobile-sheet-handle" />
              <div className="flex items-center justify-between gap-2">
                <div className="text-[14px] font-semibold text-[var(--gs-text-strong)]">
                  报告批注（2）
                </div>
                <StudioIcon name="close" size="xs" tone="muted" />
              </div>
              <Card padding="sm" className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <Badge tone="warning" size="sm">待修改</Badge>
                  <span className="font-mono text-[10.5px] text-[var(--gs-text-muted)]">第 3 节</span>
                </div>
                <div className="text-[var(--gs-text)]">
                  「二阶段冷却 4.5s」偏长，建议缩短到 3.2s 并补测移动端帧率。
                </div>
              </Card>
              <Card padding="sm" className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <Badge tone="success" size="sm">已确认</Badge>
                  <span className="font-mono text-[10.5px] text-[var(--gs-text-muted)]">工件</span>
                </div>
                <div className="text-[var(--gs-text)]">
                  HUD 安全区在 390×844 下无裁切，可通过验收。
                </div>
              </Card>
              <div className="flex gap-2 pt-1">
                <input
                  readOnly
                  value=""
                  placeholder="补充批注或转交总控处理…"
                  className="gs-input h-10 flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 text-xs"
                />
                <Button variant="primary" size="md">
                  发送
                </Button>
              </div>
            </div>
          </div>
        </div>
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
            <Card padding="md" className="space-y-2 border-[var(--gs-danger)] bg-[var(--gs-danger-soft)]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--gs-danger)]">
                <StudioIcon name="alert-triangle" size="sm" />
                <span>报告索引拉取失败</span>
              </div>
              <p className="text-[11.5px] text-[var(--gs-text-secondary)]">
                服务端返回 HTTP 503，请检查控制面连接后重试。
              </p>
              <Button variant="secondary" size="sm" leadingIcon="refresh">
                重新加载
              </Button>
            </Card>
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-browser":
      return (
        <MobileFullscreenFrame
          title="内置浏览器"
          subtitle="localhost:4173/preview"
          right={
            <button
              type="button"
              data-testid="browser-mobile-overflow-btn"
              aria-label="更多操作"
              className="gs-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]"
            >
              <StudioIcon name="more-horizontal" size="sm" />
            </button>
          }
        >
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-1.5 border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2">
              <StudioIcon name="globe" size="xs" tone="muted" />
              <div className="min-w-0 flex-1 truncate rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--gs-text)]">
                http://127.0.0.1:4173/preview
              </div>
              <StudioIcon name="refresh" size="xs" tone="muted" />
            </div>
            <div className="relative flex-1 bg-[var(--gs-bg)] p-4">
              <div className="h-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-3">
                <div className="text-sm font-semibold text-[var(--gs-text-strong)]">
                  星际幸存者 · Web 预演
                </div>
                <div className="h-44 w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] flex items-center justify-center text-xs text-[var(--gs-text-muted)]">
                  实时画面输出区域（390×844）
                </div>
                <div className="text-[11px] text-[var(--gs-text-muted)]">
                  支持刷新、复制链接、外部浏览器打开与异常重试。
                </div>
              </div>
              <div className="absolute right-3 top-2 w-44 rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface-elevated)] p-1.5 text-xs space-y-0.5">
                {["刷新页面", "复制地址", "外部浏览器打开", "切换移动视口"].map((label) => (
                  <div
                    key={label}
                    className="rounded-lg px-2.5 py-2 text-[var(--gs-text)]"
                  >
                    {label}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-preview-start":
      return (
        <MobileFullscreenFrame title="游戏预览" subtitle="星际幸存者 · WebGL">
          <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
            <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text-strong)]">
              <StudioIcon name="gamepad" size="lg" />
            </span>
            <div className="space-y-1">
              <div className="text-[15px] font-semibold text-[var(--gs-text-strong)]">
                点击开始试玩
              </div>
              <p className="text-xs text-[var(--gs-text-muted)]">
                将在隔离预览容器内启动构建，并挂载触控摇杆与实时控制台。
              </p>
            </div>
            <Button variant="primary" size="lg" leadingIcon="play">
              启动预览
            </Button>
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-preview-live":
    case "ext-m-preview-live-light":
      return (
        <MobileFullscreenFrame
          title="游戏预览运行中"
          subtitle="60 FPS · 触控已启用"
          right={<Badge tone="success" size="sm">运行中</Badge>}
        >
          <div className="flex h-full flex-col">
            <div className="relative flex-1 bg-[var(--gs-surface-subtle)] p-3 flex items-center justify-center">
              <img
                src={SAMPLE_SVG_A}
                alt="游戏运行预览画面"
                className="max-h-full w-full rounded-xl border border-[var(--gs-border)] object-cover"
              />
            </div>
            <div className="border-t border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-2">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-semibold text-[var(--gs-text-strong)]">
                  控制台输出（3）
                </span>
                <span className="text-[var(--gs-text-muted)]">收起</span>
              </div>
              <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 font-mono text-[10.5px] leading-relaxed text-[var(--gs-text-secondary)] space-y-1">
                <div>[boot] SceneMain loaded in 340ms</div>
                <div>[audio] WebAudio unlocked (touch)</div>
                <div>[net] Mock telemetry connected</div>
              </div>
            </div>
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-preview-error":
      return (
        <MobileFullscreenFrame
          title="游戏预览错误"
          subtitle="星际幸存者 · 构建中断"
          right={<Badge tone="danger" size="sm">失败</Badge>}
        >
          <div className="p-4 space-y-3">
            <Card padding="md" className="border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--gs-danger)]">
                <StudioIcon name="alert-triangle" size="sm" />
                <span>Web 预演构建失败（Exit 1）</span>
              </div>
              <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 font-mono text-[10.5px] text-[var(--gs-text-secondary)] break-all">
                TS2345: Argument of type &apos;number&apos; is not assignable to parameter of type &apos;SkillId&apos; at src/combat/boss.ts:84
              </div>
              <div className="flex gap-2 pt-1">
                <Button variant="primary" size="sm" leadingIcon="refresh">
                  重新构建
                </Button>
                <Button variant="secondary" size="sm">
                  发送到总控修复
                </Button>
              </div>
            </Card>
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-image-viewer":
      return (
        <MobileFullscreenFrame title="图片查看器" subtitle="boss_concept.png">
          <div className="flex h-full flex-col">
            <ImageViewerPane
              tab={{
                id: "qa-img-1",
                singletonKey: "qa-img-1",
                openedAt: NOW,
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
                  { id: "g-1", alt: "Boss 概念稿", src: SAMPLE_SVG_A, title: "boss_concept.png", width: 800, height: 450 },
                  { id: "g-2", alt: "HUD 布局", src: SAMPLE_SVG_B, title: "hud_layout.png", width: 800, height: 450 },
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
        <MobileFullscreenFrame title="文件 Diff" subtitle="src/combat/boss.ts">
          <div className="p-3 space-y-3">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 py-2 text-xs">
              <span className="truncate font-mono text-[var(--gs-text-strong)]">
                src/combat/boss.ts
              </span>
              <Badge tone="neutral" size="sm">折行</Badge>
            </div>
            <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] font-mono text-[11px] leading-relaxed overflow-hidden">
              <div className="border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1 text-[var(--gs-text-muted)]">
                @@ -41,4 +41,6 @@
              </div>
              <div className="px-3 py-1 text-[var(--gs-text-secondary)]">
                export const PHASE_TWO_HP = 0.5;
              </div>
              <div className="bg-[var(--gs-danger-soft)] px-3 py-1 text-[var(--gs-danger)]">
                - export const COOLDOWN_MS = 4500;
              </div>
              <div className="bg-[var(--gs-success-soft)] px-3 py-1 text-[var(--gs-success)]">
                + export const COOLDOWN_MS = 3200;
              </div>
              <div className="bg-[var(--gs-success-soft)] px-3 py-1 text-[var(--gs-success)]">
                + export const TELEGRAPH_MS = 850;
              </div>
            </div>
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-worker-session":
      return (
        <MobileFullscreenFrame
          title="Worker 实时会话"
          subtitle="程序 Bot · codex"
          right={<Badge tone="warning" size="sm">执行中</Badge>}
        >
          <div className="flex h-full flex-col justify-between p-3 gap-3">
            <div className="space-y-2.5 text-xs">
              <Card padding="sm" className="space-y-1">
                <div className="font-semibold text-[var(--gs-text-strong)]">
                  任务：调整 Boss 二阶段技能冷却并补测
                </div>
                <div className="text-[11px] text-[var(--gs-text-muted)]">
                  已修改 2 个文件 · 运行单测中
                </div>
              </Card>
              <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 font-mono text-[10.5px] leading-relaxed text-[var(--gs-text-secondary)] space-y-1">
                <div>&gt; edit src/combat/boss.ts</div>
                <div>&gt; npm test -- boss-phase.test.ts</div>
                <div>PASS boss-phase.test.ts (6/6)</div>
              </div>
            </div>
            <div className="flex items-center gap-2 border-t border-[var(--gs-border)] pt-2">
              <input
                readOnly
                value=""
                placeholder="向 Worker 追加纠偏指令…"
                className="gs-input h-10 flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 text-xs"
              />
              <Button variant="primary" size="md">发送</Button>
            </div>
          </div>
        </MobileFullscreenFrame>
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
                  generatedAt: NOW,
                  coordinator: {
                    id: "coord-1",
                    kind: "coordinator",
                    label: "总控策划",
                    status: "running",
                    startedAt: NOW - 45_000,
                    finishedAt: null,
                    turnCount: 3,
                  },
                  batches: [{ id: "b-1", label: "当前批次", startedAt: NOW - 45_000, status: "running" }],
                  nodes: [],
                  edges: [],
                  steps: [
                    {
                      id: "s-1",
                      kind: "user_request",
                      title: "调整 Boss 二阶段技能冷却",
                      timestamp: NOW - 40_000,
                      actorLabel: "制作人",
                    },
                    {
                      id: "s-2",
                      kind: "coordinator_plan_done",
                      title: "拆解为数值更新与回归测试",
                      timestamp: NOW - 25_000,
                      actorLabel: "总控策划",
                    },
                    {
                      id: "s-3",
                      kind: "worker_started",
                      title: "程序 Bot 开始修改 boss.ts",
                      timestamp: NOW - 10_000,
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
          <div className="rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral" size="sm">附件 · boss_concept.png</Badge>
            </div>
            <ComposerModelSelector
              providerId="codex"
              modelId="gpt-5"
              modelLabel="GPT-5"
              modelEffort="medium"
              providers={[
                {
                  id: "codex",
                  displayName: "Codex",
                  available: true,
                  resolvedPath: "/usr/local/bin/codex",
                  version: "1.0.0",
                  supportsHttpMcp: true,
                  supportsStdioMcp: true,
                  models: [
                    {
                      id: "gpt-5",
                      name: "GPT-5",
                      supportedEfforts: [
                        { value: "low", name: "低" },
                        { value: "medium", name: "中" },
                        { value: "high", name: "高" },
                      ],
                    },
                    { id: "gpt-5-mini", name: "GPT-5 Mini" },
                  ],
                },
              ]}
              canSwitch={true}
              onSwitch={() => undefined}
            />
          </div>
          <div className="gs-modal-scrim fixed inset-0 z-[90] flex items-end">
            <div
              data-testid="worker-model-switcher-menu"
              data-presentation="sheet"
              className="flex max-h-[68dvh] w-full flex-col gap-2 rounded-t-2xl border-t border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] p-4 pb-6"
            >
              <div aria-hidden="true" className="gs-v3-mobile-sheet-handle" />
              <div className="text-[14px] font-semibold text-[var(--gs-text-strong)]">
                选择模型与执行 CLI
              </div>
              {["默认模型（优先已认证订阅）", "GPT-5", "GPT-5 Mini", "Gemini Pro"].map(
                (name, i) => (
                  <div
                    key={name}
                    className={`flex min-h-[44px] items-center justify-between rounded-xl border px-3 text-xs ${
                      i === 1
                        ? "border-[var(--gs-accent)] bg-[var(--gs-surface-subtle)] font-semibold text-[var(--gs-text-strong)]"
                        : "border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text)]"
                    }`}
                  >
                    <span>{name}</span>
                    {i === 1 ? <StudioIcon name="check" size="xs" /> : null}
                  </div>
                ),
              )}
            </div>
          </div>
        </div>
      );

    case "ext-m-update-toast":
      return (
        <div className="gs-page relative flex h-dvh w-full flex-col justify-between bg-[var(--gs-bg)] p-4">
          <div
            data-testid="native-update-toast"
            className="gs-floating flex items-center gap-2 rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface-elevated)] px-3 py-2.5 text-xs"
          >
            <StudioIcon name="sparkles" size="sm" tone="accent" />
            <span className="min-w-0 flex-1 text-[var(--gs-text)]">
              发现新版界面 v0.8.0（无需重装）
            </span>
            <Button variant="primary" size="sm">立即应用</Button>
          </div>
          <div className="gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              role="alertdialog"
              data-testid="native-force-update-dialog"
              className="w-full max-w-sm rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] p-5 space-y-3"
            >
              <div className="flex items-center gap-2 text-[15px] font-semibold text-[var(--gs-text-strong)]">
                <StudioIcon name="download" size="sm" tone="accent" />
                <span>发现必需更新</span>
              </div>
              <p className="text-xs leading-relaxed text-[var(--gs-text-secondary)]">
                当前客户端版本过低，请安装新版 Android 壳 v0.9.0 后继续连接工作台。
              </p>
              <Button variant="primary" size="lg" className="min-h-[44px] w-full">
                立即下载并安装
              </Button>
            </div>
          </div>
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
          <div className="p-4 space-y-3">
            <Card padding="md" className="space-y-2 text-xs">
              <div className="font-semibold text-[var(--gs-text-strong)]">
                正在自动重连控制面
              </div>
              <p className="text-[var(--gs-text-muted)]">
                草稿消息与已打开的任务上下文均保留在本地缓存中，恢复连接后将自动同步。
              </p>
              <div className="flex gap-2">
                <Button variant="primary" size="sm" leadingIcon="retry">立即重连</Button>
                <Button variant="secondary" size="sm">切换外网中转</Button>
              </div>
            </Card>
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-slash-palette":
      return (
        <div className="gs-page flex h-dvh w-full flex-col justify-end bg-[var(--gs-bg)] p-3">
          <CapabilityCuiPalette
            skills={MOCK_SKILLS}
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
        <MobileFullscreenFrame title="创意方案" subtitle="星际幸存者 · 已锁定决策">
          <div className="space-y-3 p-4 text-xs">
            <Card padding="md" className="space-y-1.5">
              <div className="font-semibold text-[var(--gs-text-strong)]">核心目标</div>
              <ul className="list-disc pl-4 space-y-1 text-[var(--gs-text-secondary)]">
                <li>单局 8 分钟高压生存循环与武器进化反馈</li>
                <li>移动端单手虚拟摇杆 60 FPS 稳定体验</li>
              </ul>
            </Card>
            <Card padding="md" className="space-y-1.5">
              <div className="font-semibold text-[var(--gs-text-strong)]">非目标</div>
              <ul className="list-disc pl-4 space-y-1 text-[var(--gs-text-secondary)]">
                <li>首发阶段暂不支持多人实时联机</li>
                <li>不引入重型 3D PBR 材质管线</li>
              </ul>
            </Card>
            <Card padding="md" className="space-y-1.5">
              <div className="font-semibold text-[var(--gs-text-strong)]">锁定决策</div>
              <div className="flex flex-wrap gap-1.5">
                <Badge tone="neutral" size="sm">竖屏单手</Badge>
                <Badge tone="neutral" size="sm">程序化 VFX</Badge>
                <Badge tone="neutral" size="sm">离线存档</Badge>
              </div>
            </Card>
          </div>
        </MobileFullscreenFrame>
      );

    case "ext-m-connectors":
      return (
        <MobileFullscreenFrame title="连接器" subtitle="外部渠道与桥接状态">
          <div className="space-y-2.5 p-4 text-xs">
            {[
              { name: "Orca 多 CLI 桥接", desc: "支持 Codex / Claude Code / Gemini 并发", ok: true },
              { name: "Git 工作树同步", desc: "自动创建任务分支与 Diff 快照", ok: true },
              { name: "Webhook 日报推送", desc: "待配置接收地址", ok: false },
            ].map((item) => (
              <Card key={item.name} padding="md" className="flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="truncate font-semibold text-[var(--gs-text-strong)]">
                    {item.name}
                  </div>
                  <div className="truncate text-[11px] text-[var(--gs-text-muted)]">
                    {item.desc}
                  </div>
                </div>
                <Badge tone={item.ok ? "success" : "neutral"} size="sm">
                  {item.ok ? "已连接" : "未配置"}
                </Badge>
              </Card>
            ))}
          </div>
        </MobileFullscreenFrame>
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
