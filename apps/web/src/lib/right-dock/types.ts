import type { ReactNode } from "react";
import type { StudioIconName } from "../../components/icons";
import type { CapabilityRunResult } from "@gamestudio/protocol";
import type { MediaLightboxItem } from "../media-viewer";

/**
 * Adaptive Right-Dock Extension Contract
 * --------------------------------------
 * Features and plugins register custom right-sidebar detail panes in one place
 * via `registerRightDockPane(definition)` without modifying dock chrome or store
 * reducer logic:
 *
 * 1. Define a unique `kind` (e.g. `"my_plugin.inspector"`) and payload shape.
 * 2. Provide `defaultTitle`, optional `resolveTitle(tab)`, `icon`, and `render(ctx)`.
 * 3. Optional `resolveSingletonKey(payload)` deduplicates matching tabs (focus +
 *    payload merge); return `null` to always append a fresh tab.
 * 4. Optional `keepAlive: true` keeps the pane mounted (hidden with CSS) while
 *    other tabs are active so stateful sessions / WebSockets stay alive.
 * 5. Optional `supportsWide: true` enables the dock-header wide/normal toggle.
 * 6. Optional `resolveHeaderActions(ctx)` appends compact per-pane actions.
 * 7. Open or focus the pane from anywhere with `openRightDockPane({ kind, payload })`.
 */

export type BuiltinRightDockPaneKind =
  | "browser"
  | "connectors"
  | "game_preview"
  | "image_viewer"
  | "task_report"
  | "creative_plan"
  | "worker_session"
  | "trace"
  | "file_diff"
  | "capability_run"
  | "dag_task"
  | "work_item"
  | "member_profile"
  | "bot_turn_replay"
  | "global_queue"
  | "needs_you_queue"
  | "org_thread"
  | "project_overview"
  | "plugin";

export type RightDockPaneKind = BuiltinRightDockPaneKind | (string & {});

export interface BrowserPanePayload {
  url?: string | null;
  navNonce?: number;
}

export interface ConnectorsPanePayload {
  section?: string | null;
}

export interface GamePreviewPanePayload {
  projectId?: string | null;
  mode?: string | null;
}

export interface ImageViewerPanePayload {
  src: string;
  rawSrc?: string;
  alt?: string;
  title?: string;
  sourcePath?: string;
  sourceLabel?: string;
  mimeType?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  wikiPath?: string;
  gallery?: MediaLightboxItem[];
  onSendToChat?: (item: { src: string; title?: string; sourcePath?: string }) => void;
}

export interface TaskReportPanePayload {
  projectId?: string | null;
  taskId: string;
  capsuleMessageId?: string | null;
}

export interface CreativePlanPanePayload {
  projectId?: string | null;
  planId: string;
}

export interface WorkerSessionPanePayload {
  projectId?: string | null;
  jobId: string;
}

export interface TracePanePayload {
  projectId?: string | null;
  jobId?: string | null;
  capsuleMessageId?: string | null;
}

export interface FileDiffPanePayload {
  projectId?: string | null;
  taskId: string;
  filePath: string;
}

export interface CapabilityRunPanePayload {
  result: CapabilityRunResult;
}

export interface DagTaskPanePayload {
  taskId: string;
}

export interface WorkItemPanePayload {
  projectId: string;
  itemId: string;
}

export interface MemberProfilePanePayload {
  projectId: string;
  memberId: string;
  initialTab?: "profile" | "config" | "memory" | "turns" | "revisions";
}

export interface BotTurnReplayPanePayload {
  projectId: string;
  turnId: string;
  memberId?: string;
}

export interface GlobalQueuePanePayload {
  filter?: string;
}

export interface NeedsYouQueuePanePayload {
  projectId?: string | null;
}

export interface OrgThreadPanePayload {
  projectId: string;
  threadId: string;
  rootMessageId?: string | null;
  initialTab?: "replies" | "tasks";
}

export interface ProjectOverviewPanePayload {
  projectId?: string | null;
  capsuleMessageId?: string | null;
}

export interface PluginDockPanePayload {
  pluginId: string;
  pluginPayload?: Record<string, unknown> | null;
}

export interface RightDockTab<TPayload = Record<string, unknown>> {
  id: string;
  kind: RightDockPaneKind;
  title?: string;
  singletonKey: string | null;
  payload: TPayload;
  openedAt: number;
}

export interface RightDockState {
  open: boolean;
  tabs: RightDockTab[];
  activeTabId: string | null;
  wide: boolean;
}

export interface OpenRightDockPaneInput<TPayload = Record<string, unknown>> {
  kind: RightDockPaneKind;
  payload?: TPayload;
  title?: string;
  /** Pass `null` to force appending a new tab even if the definition has a singleton resolver. */
  singletonKey?: string | null;
  /** Whether to focus this tab immediately (default: true). */
  activate?: boolean;
  /** Whether to open the dock panel if collapsed (default: true). */
  openDock?: boolean;
}

export interface RightDockHeaderAction {
  id: string;
  label: string;
  icon?: StudioIconName;
  testId?: string;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void;
}

export interface RightDockPaneRenderContext<TPayload = Record<string, unknown>> {
  tab: RightDockTab<TPayload>;
  payload: TPayload;
  active: boolean;
  wide: boolean;
  isMobileViewport: boolean;
  openPane: <TNext = Record<string, unknown>>(
    input: OpenRightDockPaneInput<TNext>,
  ) => string;
  updateTab: (patch: { title?: string; payloadPatch?: Partial<TPayload> }) => void;
  closeTab: () => void;
  closeDock: () => void;
  toggleWide: () => void;
}

export interface RightDockPaneDefinition<TPayload = Record<string, unknown>> {
  kind: RightDockPaneKind;
  defaultTitle: string;
  resolveTitle?: (tab: RightDockTab<TPayload>) => string;
  icon: StudioIconName;
  resolveSingletonKey?: (payload: TPayload) => string | null;
  keepAlive?: boolean;
  supportsWide?: boolean;
  ariaLabel?: string;
  resolveHeaderActions?: (
    ctx: RightDockPaneRenderContext<TPayload>,
  ) => RightDockHeaderAction[];
  render: (ctx: RightDockPaneRenderContext<TPayload>) => ReactNode;
}
