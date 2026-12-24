import { useEffect, useState } from "react";
import type { CapabilityRunResult, Skill } from "@gamestudio/protocol";
import { StudioIcon } from "../../icons";
import { CapabilityCuiPalette } from "../../CapabilityCuiPalette";
import { CapabilityResultViewer } from "../../CapabilityResultViewer";
import { ComposerModelSelector } from "../../composer/ComposerModelSelector";
import { MediaLightbox } from "../../media/MediaLightbox";
import { PreviewDeviceOverlay } from "../../PreviewDeviceOverlay";
import { ComposerPendingQuotesBar } from "../../quotes/ComposerPendingQuotesBar";
import { QuoteContextMenu } from "../../quotes/QuoteContextMenu";
import { ImageViewerPane } from "../../right-dock/ImageViewerPane";
import { Button } from "../../ui/Button";
import { StatusDot } from "../../ui/StatusDot";
import { ToastStackPortal, useToast } from "../../ui/Toast";
import { NotificationCenter } from "../overlays/NotificationCenter";
import { StaleServerRecoveryDialog } from "../overlays/StaleServerRecoveryDialog";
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

const MOCK_CAPABILITY_RESULT: CapabilityRunResult = {
  ok: true,
  exitCode: 0,
  durationMs: 1248,
  slug: "gs-art-image-slicing",
  actionId: "slice-sheet",
  command: "node slice.mjs --input hero_sheet.png --auto-nine-slice",
  summary: "成功切分 12 个精灵帧并生成 9-Slice 边框元数据（Atlas 512x512，利用率 84%）。",
  stdout: "Detected 12 connected sprites\nPacked atlas: out/hero_atlas.png (512x512)\nNine-slice borders saved: out/hero_ui.meta.json",
  stderr: "",
  approvalRequired: false,
  artifacts: [
    {
      name: "hero_atlas.png",
      relPath: "artifacts/slice/hero_atlas.png",
      url: SAMPLE_SVG_A,
      kind: "image",
    },
  ],
  data: { sprites: 12, utilization: "84%" },
  viewerHint: "filmstrip",
} as unknown as CapabilityRunResult;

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
 * UI v3 P6-A 瞬态/外部依赖状态隔离渲染画廊（仅通过 ?uiv3_p6a_gallery=<screenId> 懒加载激活）。
 */
export function P6aOverlayGallery({ screenId }: { screenId: string }) {
  const toast = useToast();
  const [lightboxIdx, setLightboxIdx] = useState(0);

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
        createdAt: NOW - 120_000,
      });
      pushStudioNotification({
        id: "qa-n2",
        category: "mention",
        title: "@制作人 请确认主界面 HUD 字号与留白",
        description: "UI 美术上传了 Light/Dark 双主题对比稿",
        tone: "info",
        projectName: "星际幸存者",
        createdAt: NOW - 480_000,
      });
      pushStudioNotification({
        id: "qa-n3",
        category: "system",
        title: "Web 预演构建已完成",
        description: "产物大小 18.4 MB · 0 errors",
        tone: "success",
        projectName: "星际幸存者",
        createdAt: NOW - 1_200_000,
        read: true,
      });
      toast.info("后台任务已同步完成", {
        id: "qa-toast-1",
        description: "星际幸存者 · 战斗数值回归通过",
        durationMs: 0,
      });
    }
  }, [screenId, toast]);

  switch (screenId) {
    case "ext-dock-browser-import":
      return (
        <div className="gs-page flex h-dvh w-full items-center justify-center bg-[var(--gs-bg)]">
          <div className="gs-modal-scrim fixed inset-0 flex items-center justify-center p-4">
            <div className="w-full max-w-[490px] rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] p-4 text-xs space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-[13.5px] font-semibold text-[var(--gs-text-strong)]">
                    导入其他浏览器数据
                  </h3>
                  <p className="text-[11px] text-[var(--gs-text-muted)] mt-0.5">
                    正在异步导入 Chrome Default 配置的书签与登录态 Cookies
                  </p>
                </div>
                <StudioIcon name="close" size="xs" tone="muted" />
              </div>
              <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-[var(--gs-text)]">导入登录态 Cookies</span>
                  <span className="font-mono tabular-nums text-[var(--gs-text-muted)]">64%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gs-surface)]">
                  <div className="h-full w-[64%] rounded-full bg-[var(--gs-accent)]" />
                </div>
                <div className="text-[10.5px] text-[var(--gs-text-muted)]">
                  已处理 128 / 200 条记录 · 原浏览器数据不会被修改
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" size="sm">取消导入</Button>
              </div>
            </div>
          </div>
        </div>
      );

    case "ext-dock-browser-error":
      return (
        <DockFrame title="内置浏览器" icon="globe">
          <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-[var(--gs-border)] px-2.5">
            <StudioIcon name="arrow-left" size="xs" tone="muted" />
            <StudioIcon name="refresh" size="xs" tone="muted" />
            <div className="flex-1 truncate rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-1 font-mono text-[11px] text-[var(--gs-text-muted)]">
              http://127.0.0.1:4173/preview
            </div>
          </div>
          <div className="m-3 rounded-xl border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] p-3 text-xs space-y-2">
            <div className="flex items-center gap-2 font-medium text-[var(--gs-danger)]">
              <StudioIcon name="alert-triangle" size="xs" />
              <span>页面连接失败（ERR_CONNECTION_REFUSED）</span>
            </div>
            <p className="text-[11px] text-[var(--gs-text-muted)]">
              目标服务未在本地端口响应，请确认预览进程已启动后重试。
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" leadingIcon="retry">重新加载</Button>
              <Button variant="ghost" size="sm">忽略</Button>
            </div>
          </div>
        </DockFrame>
      );

    case "ext-dock-preview-live":
    case "ext-dock-preview-live-light":
      return (
        <DockFrame title="预览 · 星际幸存者" icon="gamepad" wide>
          <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--gs-border)] px-3 text-[11px]">
            <div className="flex items-center gap-2">
              <StatusDot tone="success" size={6} />
              <span className="font-medium text-[var(--gs-text-strong)]">实时运行</span>
              <span className="font-mono tabular-nums text-[var(--gs-text-muted)]">60 FPS · 16.4ms</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">WebGL</span>
              <Button variant="ghost" size="sm">控制台</Button>
              <Button variant="secondary" size="sm">全屏</Button>
            </div>
          </div>
          <div className="flex flex-1 min-h-0 flex-col bg-[var(--gs-surface-subtle)] p-3 gap-3">
            <div className="flex flex-1 items-center justify-center rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] overflow-hidden">
              <img src={SAMPLE_SVG_A} alt="游戏实时预览画面" className="h-full w-full object-contain" />
            </div>
            <div className="shrink-0 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 font-mono text-[10.5px] text-[var(--gs-text-muted)] space-y-1">
              <div className="text-[var(--gs-text-strong)]">[Engine] Scene BootMenu loaded in 412ms</div>
              <div>[Input] Virtual gamepad ready (polling 60Hz)</div>
              <div className="text-[var(--gs-warning)]">[Audio] Waiting for first user gesture to unlock WebAudio</div>
            </div>
          </div>
        </DockFrame>
      );

    case "ext-preview-fullscreen-device":
      return (
        <div className="gs-page flex h-dvh w-full flex-col bg-[var(--gs-bg)]">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--gs-border)] bg-[var(--gs-surface)] px-4 text-xs">
            <div className="flex items-center gap-2">
              <StatusDot tone="success" size={6} />
              <span className="font-semibold text-[var(--gs-text-strong)]">星际幸存者 · iPhone 16 Pro</span>
              <span className="font-mono text-[11px] text-[var(--gs-text-muted)]">393×852 · 竖屏</span>
            </div>
            <span className="font-mono text-[10.5px] text-[var(--gs-text-subtle)]">按 Esc 退出全屏</span>
          </div>
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="relative h-[680px] w-[313px] overflow-hidden rounded-[40px] border border-[var(--gs-border-strong)] bg-[var(--gs-terminal-bg)]">
              <img src={SAMPLE_SVG_A} alt="设备预览" className="h-full w-full object-cover" />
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
        <DockFrame title="预览 · 星际幸存者" icon="gamepad">
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs">
            <div className="rounded-full border border-[var(--gs-border)] bg-[var(--gs-warning-soft)] p-3">
              <StudioIcon name="alert-triangle" size="md" tone="warning" />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-semibold text-[var(--gs-text-strong)]">
                未检测到可用的预览构建
              </div>
              <p className="text-[11px] text-[var(--gs-text-muted)] max-w-[260px]">
                当前工程尚未输出 WebGL 产物或本机未安装 Unity 6000.x 编辑器。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="primary" size="sm">重新构建</Button>
              <Button variant="secondary" size="sm">查看日志</Button>
            </div>
          </div>
        </DockFrame>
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
                src: SAMPLE_SVG_A,
                title: "boss_stage.png",
                width: 800,
                height: 450,
                sourcePath: "docs/art/boss_stage.png",
                gallery: [
                  { id: "g1", src: SAMPLE_SVG_A, alt: "boss_stage.png", title: "boss_stage.png" },
                  { id: "g2", src: SAMPLE_SVG_B, alt: "hud_wireframe.png", title: "hud_wireframe.png" },
                ],
                onSendToChat: () => undefined,
              },
              openedAt: NOW,
            }}
            payload={{
              src: SAMPLE_SVG_A,
              title: "boss_stage.png",
              width: 800,
              height: 450,
              sourcePath: "docs/art/boss_stage.png",
              gallery: [
                { id: "g1", src: SAMPLE_SVG_A, alt: "boss_stage.png", title: "boss_stage.png" },
                { id: "g2", src: SAMPLE_SVG_B, alt: "hud_wireframe.png", title: "hud_wireframe.png" },
              ],
              onSendToChat: () => undefined,
            }}
            active
            wide={false}
            isMobileViewport={false}
            openPane={() => ""}
            updateTab={() => {}}
            closeTab={() => {}}
            closeDock={() => {}}
            toggleWide={() => {}}
          />
        </DockFrame>
      );

    case "ext-dock-file-diff":
      return (
        <DockFrame title="CombatController.ts" icon="file-code" wide>
          <div className="p-3.5 space-y-2.5 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 font-mono text-[11px]">
              <span className="truncate text-[var(--gs-text-strong)]">src/core/CombatController.ts</span>
              <span className="shrink-0 tabular-nums space-x-2">
                <span className="text-[var(--gs-success)]">+14</span>
                <span className="text-[var(--gs-danger)]">-6</span>
              </span>
            </div>
            <div className="overflow-hidden rounded-lg border border-[var(--gs-border)] font-mono text-[11px] leading-5">
              <div className="bg-[var(--gs-surface-subtle)] px-3 py-1 text-[10px] text-[var(--gs-text-muted)]">
                @@ -42,6 +42,10 @@ applyCritDamage()
              </div>
              <div className="px-3 text-[var(--gs-text-muted)]">  const base = weapon.attack * skill.ratio;</div>
              <div className="bg-[var(--gs-danger-soft)] px-3 text-[var(--gs-danger)]">- return Math.round(base * (isCrit ? 1.5 : 1));</div>
              <div className="bg-[var(--gs-success-soft)] px-3 text-[var(--gs-success)]">+ const mult = isCrit ? Math.min(2.5, stats.critDamage) : 1;</div>
              <div className="bg-[var(--gs-success-soft)] px-3 text-[var(--gs-success)]">+ return Math.max(1, Math.round(base * mult));</div>
              <div className="px-3 text-[var(--gs-text-muted)]">{"}"}</div>
            </div>
          </div>
        </DockFrame>
      );

    case "ext-dock-worker-session":
      return (
        <DockFrame title="会话 · 主程 Worker" icon="message">
          <div className="flex items-center justify-between border-b border-[var(--gs-border)] px-3.5 py-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-[var(--gs-text-strong)] font-medium">
              <StatusDot tone="accent" size={6} />
              <span>运行中 · 02:18</span>
            </span>
            <Button variant="secondary" size="sm">停止</Button>
          </div>
          <div className="p-3.5 space-y-2.5 text-xs">
            <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 text-[11.5px] text-[var(--gs-text)]">
              已定位 Boss 二阶段切换时的帧率抖动，正在将粒子预热迁移到关卡加载阶段。
            </div>
            <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-2 font-mono text-[10.5px] text-[var(--gs-text-muted)]">
              tool: apply_edits · Assets/Scripts/BossPool.cs (+18 -4)
            </div>
            <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-2 font-mono text-[10.5px] text-[var(--gs-text-muted)]">
              tool: run_tests · CombatSuite 24/24 passed
            </div>
          </div>
        </DockFrame>
      );

    case "ext-dock-task-report":
      return (
        <DockFrame title="报告 · Boss 性能优化" icon="file-text">
          <div className="p-3.5 space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2">
              {[
                ["用例通过", "24 项通过"],
                ["改动文件", "3 个"],
                ["P95 帧耗", "11.2ms"],
              ].map(([k, v]) => (
                <div key={k} className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2">
                  <div className="text-[10px] text-[var(--gs-text-muted)]">{k}</div>
                  <div className="mt-0.5 font-mono text-[13px] font-semibold text-[var(--gs-text-strong)] tabular-nums">{v}</div>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-1.5">
              <div className="font-semibold text-[var(--gs-text-strong)]">交付摘要</div>
              <p className="text-[11.5px] leading-relaxed text-[var(--gs-text-muted)]">
                完成了 Boss 二阶段对象池预热改造，消除了首次释放弹幕时的 GC 峰值，全部单元测试通过。
              </p>
            </div>
            <Button variant="secondary" size="sm">查看文件 Diff</Button>
          </div>
        </DockFrame>
      );

    case "ext-dock-dag-task":
      return (
        <DockFrame title="任务 · T-108 弹幕池" icon="kanban">
          <div className="p-3.5 space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <StatusDot tone="warning" size={7} />
              <span className="font-semibold text-[var(--gs-text-strong)]">等待前置任务合并</span>
            </div>
            <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-warning-soft)] p-2.5 text-[11.5px] text-[var(--gs-text)]">
              前置依赖 T-105「战斗事件总线重构」正在等待评审通过。
            </div>
            <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-1.5">
              <div className="text-[10.5px] text-[var(--gs-text-muted)]">上游依赖</div>
              <div className="font-mono text-[11px] text-[var(--gs-text)]">T-105 · 战斗事件总线重构</div>
            </div>
          </div>
        </DockFrame>
      );

    case "ext-dock-bot-turn-replay":
      return (
        <DockFrame title="回合回放 · 主策划" icon="activity">
          <div className="p-3.5 space-y-2.5 text-xs">
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 text-[11px]">
              <div>
                <div className="text-[10px] text-[var(--gs-text-muted)]">Tokens</div>
                <div className="font-mono tabular-nums text-[var(--gs-text-strong)]">1,240 / 480</div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--gs-text-muted)]">耗时</div>
                <div className="font-mono tabular-nums text-[var(--gs-text-strong)]">842ms · 2 次工具</div>
              </div>
            </div>
            {[
              ["#1", "gsorg_get_work_item", "120ms", true],
              ["#2", "gsorg_post_message", "84ms", false],
            ].map(([seq, name, ms, selected]) => (
              <div
                key={String(seq)}
                className={`rounded-xl border p-2.5 space-y-1 ${
                  selected
                    ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-hover)]"
                    : "border-[var(--gs-border)] bg-[var(--gs-surface)]"
                }`}
              >
                <div className="flex items-center justify-between font-mono text-[11px]">
                  <span className="font-semibold text-[var(--gs-text-strong)]">{seq} {name}</span>
                  <span className="text-[10px] text-[var(--gs-text-muted)] tabular-nums">{ms}</span>
                </div>
                <div className="text-[10.5px] text-[var(--gs-text-muted)]">ok · 参数已脱敏记录</div>
              </div>
            ))}
          </div>
        </DockFrame>
      );

    case "ext-dock-capability-run":
      return (
        <DockFrame title="gs-art-image-slicing" icon="terminal" wide>
          <div className="p-3.5 overflow-y-auto gs-scroll-pane">
            <CapabilityResultViewer result={MOCK_CAPABILITY_RESULT} compact />
          </div>
        </DockFrame>
      );

    case "ext-dock-creative-plan":
      return (
        <DockFrame title="方案 · 肉鸽波次节奏" icon="lightbulb">
          <div className="p-3.5 space-y-3 text-xs">
            <div className="space-y-1">
              <div className="text-[13px] font-semibold text-[var(--gs-text-strong)]">
                第 1-3 关锯齿波浪节奏方案
              </div>
              <p className="text-[11px] text-[var(--gs-text-muted)]">
                每 90 秒安排一次高压精英潮，随后给予 20 秒拾取缓冲与升级窗口。
              </p>
            </div>
            {["T1 · 配置 WaveSchedule 表", "T2 · 实现精英怪预告警示", "T3 · 跑 1000 局无头心流仿真"].map((t) => (
              <div key={t} className="flex items-center gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-2 text-[11.5px] text-[var(--gs-text)]">
                <StudioIcon name="check" size="xs" tone="success" />
                <span>{t}</span>
              </div>
            ))}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm">保存草稿</Button>
              <Button variant="primary" size="sm">转为看板任务</Button>
            </div>
          </div>
        </DockFrame>
      );

    case "ext-toasts-notifications":
    case "ext-toasts-notifications-light":
      return (
        <div className="gs-page flex h-dvh w-full flex-col bg-[var(--gs-bg)]">
          <div className="flex flex-1 items-center justify-center text-xs text-[var(--gs-text-muted)]">
            通知中心与统一右下角 Toast 堆叠预览
          </div>
          <NotificationCenter
            open={true}
            onClose={() => {}}
            onOpenNeedsYouDock={() => {}}
          />
          <ToastStackPortal>
            <div className="gs-v3-toast-card rounded-xl px-3 py-2 text-xs flex items-center gap-2 w-[340px]">
              <StatusDot tone="accent" size={7} />
              <span className="flex-1 text-[var(--gs-text-strong)]">发现桌面端新版 v0.7.1，可原位更新</span>
              <Button variant="primary" size="sm">更新</Button>
            </div>
          </ToastStackPortal>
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
            onRetry={() => {}}
            onOpenRecoveryDialog={() => {}}
          />
          <StaleServerRecoveryDialog
            open={true}
            mode="stale_server"
            clientBuild="build-2026.12.24-a"
            serverBuild="build-2026.12.24-b"
            clientVersion="0.7.0"
            serverVersion="0.7.1"
            activeTasksCount={2}
            onPrimaryAction={() => {}}
            onDismiss={() => {}}
          />
        </div>
      );

    case "ext-media-lightbox":
      return (
        <div className="gs-page h-dvh w-full bg-[var(--gs-bg)]">
          <MediaLightbox
            open={true}
            items={[
              { id: "m1", src: SAMPLE_SVG_A, alt: "Boss 场景概念图", title: "boss_stage.png", width: 800, height: 450 },
              { id: "m2", src: SAMPLE_SVG_B, alt: "HUD 布局线框稿", title: "hud_wireframe.png", width: 800, height: 450 },
            ]}
            index={lightboxIdx}
            onIndexChange={setLightboxIdx}
            onClose={() => {}}
            onOpenInRightDock={() => {}}
          />
        </div>
      );

    case "ext-slash-capability-palette":
      return (
        <div className="gs-page flex h-dvh w-full items-end justify-center bg-[var(--gs-bg)] p-8">
          <div className="w-full max-w-[680px]">
            <CapabilityCuiPalette
              skills={MOCK_SKILLS}
              query="/"
              onClose={() => {}}
              onInsertPrompt={() => {}}
              onRunResult={() => {}}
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
              providerId="codex-cli"
              modelId="gpt-5"
              modelLabel="GPT-5"
              modelEffort="medium"
              canSwitch={true}
              providers={[
                {
                  id: "codex-cli",
                  displayName: "Codex CLI",
                  available: true,
                  models: [
                    { id: "gpt-5", label: "GPT-5", efforts: [{ value: "low", name: "低" }, { value: "medium", name: "中" }, { value: "high", name: "高" }] },
                    { id: "gpt-5-mini", label: "GPT-5 Mini" },
                  ],
                },
                {
                  id: "gemini-cli",
                  displayName: "Gemini CLI",
                  available: true,
                  models: [
                    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
                    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
                  ],
                },
              ] as never}
              onSwitch={() => {}}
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
              onUpdateQuote={() => {}}
              onRemoveQuote={() => {}}
              onLocateSource={() => {}}
            />
            <QuoteContextMenu
              open={true}
              x={620}
              y={360}
              headerLabel="选中文本操作"
              items={[
                { id: "quote", label: "引用到输入框", icon: "quote", hint: "Q", onSelect: () => {} },
                { id: "task", label: "转为工作项", icon: "kanban", hint: "T", onSelect: () => {} },
                { id: "note", label: "添加批注", icon: "edit", onSelect: () => {} },
                { id: "copy", label: "复制原文", icon: "copy", dividerBefore: true, onSelect: () => {} },
              ]}
              onClose={() => {}}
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
