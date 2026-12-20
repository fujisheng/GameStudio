import type { ReactNode } from "react";
import type { Project, StudioPluginRecord } from "@gamestudio/protocol";
import type { ProjectDispatchState } from "../api";

export type GamePreviewViewport =
  | "responsive"
  | "16:9"
  | "9:16"
  | "4:3"
  | "3:4";

export interface GamePreviewStageProps {
  project: Project;
  dispatchState: ProjectDispatchState | null;
  pluginRecord: StudioPluginRecord | null;
  viewport: GamePreviewViewport;
  bezelSizeClass: string;
  reloadNonce: number;
  loading: boolean;
  onRefresh: () => void;
  onBackToChat: () => void;
  onOpenReport: (jobId?: string | null) => void;
  onOpenPluginStore: () => void;
  onCanPreviewChange?: (canPreview: boolean, externalUrl?: string | null) => void;
  onSuggestDefaultViewport?: (viewport: GamePreviewViewport) => void;
}

export interface GamePreviewPlugin {
  id: string;
  name: string;
  description: string;
  engineTypes: ReadonlyArray<Project["engineType"]>;
  priority?: number;
  match: (project: Project, record?: StudioPluginRecord | null) => boolean;
  renderStage: (props: GamePreviewStageProps) => ReactNode;
}

export interface PluginDockPanelProps {
  variant: "docked" | "full";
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
  buildPayload?: (context: { externalPreviewUrl: string | null }) => Record<string, unknown> | null;
}

/** 通用工具类前端插件契约（支持声明侧栏入口、右侧停靠面板与预览工具栏扩展点） */
export interface StudioToolPlugin {
  id: string;
  name: string;
  description: string;
  priority?: number;
  sidebarNav?: StudioSidebarNavContribution;
  previewToolbarAction?: StudioPreviewToolbarActionContribution;
  rightDockPanel?: {
    ariaLabel: string;
    drawerTestId: string;
    resizeHandleTestId: string;
    resizeAriaLabel: string;
    render: (props: PluginDockPanelProps) => ReactNode;
  };
}
