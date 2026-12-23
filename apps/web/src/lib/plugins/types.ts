import type { CSSProperties, ReactNode } from "react";
import type { Project, StudioPluginRecord } from "@gamestudio/protocol";
import type { ProjectDispatchState } from "../api";

export type PreviewDeviceCutoutType =
  | "none"
  | "dynamic_island"
  | "notch"
  | "punch_hole";

export type PreviewDeviceGroup = "desktop" | "tablet" | "phone" | "custom";

export type PreviewOrientation = "portrait" | "landscape";

export interface PreviewSafeAreaInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface PreviewDeviceProfile {
  id: string;
  group: Exclude<PreviewDeviceGroup, "custom">;
  label: string;
  shortLabel: string;
  ratioLabel: string;
  /** Portrait-or-default physical screen width in pixels (null only for adaptive responsive window). */
  width: number | null;
  /** Portrait-or-default physical screen height in pixels (null only for adaptive responsive window). */
  height: number | null;
  defaultOrientation: PreviewOrientation;
  /** Corner radius in physical pixels relative to base width/height. */
  cornerRadius: number;
  cutoutType: PreviewDeviceCutoutType;
  /** Cutout box in portrait/default orientation in physical pixels relative to base width/height. */
  cutoutWidth?: number;
  cutoutHeight?: number;
  cutoutTopOffset?: number;
  hasHomeIndicator?: boolean;
  /** Safe-area insets in physical pixels relative to base width/height. */
  safeArea: PreviewSafeAreaInsets;
}

export interface GamePreviewViewport {
  profileId: string;
  orientation: PreviewOrientation;
  customWidth?: number;
  customHeight?: number;
  showSafeArea?: boolean;
}

export interface PreviewToolbarSlots {
  modeEl: HTMLDivElement | null;
  quickEl: HTMLDivElement | null;
  overflowEl: HTMLDivElement | null;
  closeOverflowMenu: () => void;
  compact: boolean;
}

export interface GamePreviewStageProps {
  project: Project;
  dispatchState: ProjectDispatchState | null;
  pluginRecord: StudioPluginRecord | null;
  viewport: GamePreviewViewport;
  bezelSizeClass: string;
  bezelStyle?: CSSProperties;
  reloadNonce: number;
  loading: boolean;
  onRefresh: () => void;
  onBackToChat: () => void;
  onOpenReport: (jobId?: string | null) => void;
  onOpenPluginStore: () => void;
  onCanPreviewChange?: (canPreview: boolean, externalUrl?: string | null) => void;
  onLiveActiveChange?: (active: boolean) => void;
  onSuggestDefaultViewport?: (viewport: GamePreviewViewport) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onExitFullscreen?: () => void;
  toolbarSlots?: PreviewToolbarSlots;
  initialMode?: string | null;
  paneActive?: boolean;
  layoutVariant?: "page" | "dock";
  layoutKey?: string;
}

export interface GamePreviewPlugin {
  id: string;
  name: string;
  description: string;
  engineTypes: ReadonlyArray<Project["engineType"]>;
  priority?: number;
  /** When true, the plugin portals its own concise mode switcher into `toolbarSlots.modeEl`. */
  providesModeSwitcher?: boolean;
  match: (project: Project, record?: StudioPluginRecord | null) => boolean;
  renderStage: (props: GamePreviewStageProps) => ReactNode;
}

export interface PluginDockPanelProps {
  variant: "docked" | "full";
  active?: boolean;
  payload: Record<string, unknown> | null;
  record: StudioPluginRecord;
  onClose: () => void;
  onToggleExpand: () => void;
  onOpenPluginStore: () => void;
}

export interface StudioSidebarNavContribution {
  testId: string;
  label: string;
  badge?: string;
  icon: "globe" | "blocks" | "gamepad" | "code" | "wrench";
  title?: string;
}

export interface StudioPreviewToolbarActionContribution {
  testId: string;
  label: string;
  icon: "globe" | "blocks" | "gamepad" | "code" | "wrench";
  title?: string;
  desktopOnly?: boolean;
  buildPayload?: (context: { externalPreviewUrl: string | null }) => Record<string, unknown> | null;
}

export type PluginLinkSurface = "chat" | "report" | "wiki" | "composer";

export interface StudioRightDockUtilityContribution {
  id: string;
  testId: string;
  label: string;
  icon: "globe" | "blocks" | "gamepad" | "code" | "wrench";
  priority?: number;
  paneKind: string;
  singletonKey?: string;
  keepAlive?: boolean;
  supportsWide?: boolean;
  desktopOnly?: boolean;
  ariaLabel?: string;
  resolveTitle?: (tab: { kind: string; payload: Record<string, unknown> }) => string;
}

export interface StudioLinkHandlerContribution {
  schemes: ReadonlyArray<string>;
  priority?: number;
  surfaces?: ReadonlyArray<PluginLinkSurface>;
  desktopOnly?: boolean;
  match?: (rawUrl: string) => boolean;
  buildOpenPaneInput: (url: string) => {
    kind: string;
    singletonKey?: string | null;
    payload?: Record<string, unknown>;
  };
}

export interface PluginSettingsPanelProps {
  record: StudioPluginRecord;
  canManage: boolean;
  onRefreshPlugins?: () => Promise<void>;
}

export type StudioStatusBarAlignment = "left" | "right";

export interface StatusBarItemRenderContext {
  isMobile: boolean;
  record: StudioPluginRecord | null;
}

export interface StudioStatusBarItemContribution {
  id: string;
  testId?: string;
  label: string;
  icon?: "globe" | "blocks" | "gamepad" | "code" | "wrench" | "activity" | "sliders";
  alignment?: StudioStatusBarAlignment;
  priority?: number;
  order?: number;
  desktopOnly?: boolean;
  render: (ctx: StatusBarItemRenderContext) => ReactNode;
}

/** 通用工具类前端插件契约（支持声明侧栏入口、右侧常驻工具栏、底部状态栏、链接拦截、停靠面板、设置面板与预览工具栏扩展点） */
export interface StudioToolPlugin {
  id: string;
  name: string;
  description: string;
  priority?: number;
  desktopOnly?: boolean;
  sidebarNav?: StudioSidebarNavContribution;
  previewToolbarAction?: StudioPreviewToolbarActionContribution;
  rightDockUtility?: StudioRightDockUtilityContribution;
  statusBar?: StudioStatusBarItemContribution;
  statusBarItems?: ReadonlyArray<StudioStatusBarItemContribution>;
  linkHandler?: StudioLinkHandlerContribution;
  settingsPanel?: {
    render: (props: PluginSettingsPanelProps) => ReactNode;
  };
  rightDockPanel?: {
    ariaLabel: string;
    drawerTestId: string;
    resizeHandleTestId: string;
    resizeAriaLabel: string;
    render: (props: PluginDockPanelProps) => ReactNode;
  };
}
