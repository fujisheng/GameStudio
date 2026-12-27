import type { StudioPluginRecord } from "@gamestudio/protocol";
import { BUILTIN_BROWSER_PLUGIN_ID } from "@gamestudio/protocol";
import {
  defaultStudioToolPluginRegistry,
  resolveActiveRightDockUtilities,
  type StudioToolPlugin,
} from "../../lib/plugins";
import { formatBrowserShortcut } from "../../lib/platform-shortcuts";
import type { OpenRightDockPaneInput, RightDockPaneKind } from "../../lib/right-dock";
import type { StudioIconName } from "../icons";

export interface IndependentRightDockToolSpec {
  id: string;
  kind: RightDockPaneKind;
  label: string;
  description: string;
  icon: StudioIconName;
  railTestId: string;
  emptyCardTestId: string;
  shortcut?: () => string;
  pluginId?: string;
  buildInput: (
    projectId: string | null,
    projectName?: string | null,
  ) => OpenRightDockPaneInput;
}

/**
 * Class A — Strictly independent RightDock tools that deliver complete standalone
 * value without clicking any left-side item, card, message, or hyperlink first.
 *
 * Class B context-driven viewers (e.g. `trace`, `project_overview`, `global_queue`,
 * `needs_you_queue`, `work_item`, `task_report`, `knowledge_doc`, `file_diff`, etc.)
 * MUST NOT appear here, in the 36px attached tool rail, or in empty-state launcher cards.
 */
export const BUILTIN_INDEPENDENT_RIGHT_DOCK_TOOLS: ReadonlyArray<IndependentRightDockToolSpec> =
  [
    {
      id: "browser",
      kind: "browser",
      label: "内置浏览器",
      description: "预览网页、文档或调试控制台",
      icon: "globe",
      railTestId: "right-dock-tool-rail-browser",
      emptyCardTestId: "right-dock-empty-open-browser",
      shortcut: () => formatBrowserShortcut(),
      pluginId: BUILTIN_BROWSER_PLUGIN_ID,
      buildInput: () => ({
        kind: "browser",
        payload: { tabSlot: "default" },
      }),
    },
    {
      id: "preview",
      kind: "game_preview",
      label: "游戏预览",
      description: "启动当前工程的实时试玩画面",
      icon: "gamepad",
      railTestId: "right-dock-tool-rail-preview",
      emptyCardTestId: "right-dock-empty-open-preview",
      buildInput: (projectId, projectName) => ({
        kind: "game_preview",
        title: projectName ? `预览 · ${projectName}` : "游戏预览",
        payload: { projectId, mode: null },
      }),
    },
    {
      id: "connectors",
      kind: "connectors",
      label: "连接器",
      description: "MCP 服务、CLI 与桥接状态",
      icon: "link",
      railTestId: "right-dock-tool-rail-connectors",
      emptyCardTestId: "right-dock-empty-open-connectors",
      buildInput: () => ({
        kind: "connectors",
        payload: {},
      }),
    },
  ];

export const INDEPENDENT_RIGHT_DOCK_BUILTIN_KINDS: ReadonlySet<string> = new Set(
  BUILTIN_INDEPENDENT_RIGHT_DOCK_TOOLS.map((tool) => tool.kind),
);

export const BANNED_STANDALONE_PANE_KINDS: ReadonlySet<string> = new Set([
  "trace",
  "project_overview",
  "global_queue",
  "needs_you_queue",
  "work_item",
  "task_report",
  "knowledge_doc",
  "file_diff",
  "worker_session",
  "dag_task",
  "member_profile",
  "bot_turn_replay",
  "org_thread",
  "image_viewer",
  "capability_run",
  "creative_plan",
  "plugin",
]);

export function isIndependentRightDockToolKind(kind: string): boolean {
  return INDEPENDENT_RIGHT_DOCK_BUILTIN_KINDS.has(kind);
}

/**
 * Resolves the active Class A independent tools for both the 36px attached tool rail
 * and the empty-state quick launcher. Dynamically hides `browser` when `gs.browser`
 * is explicitly disabled, and appends any enabled third-party tool plugins declaring
 * `rightDockUtility` (excluding banned Class B built-in kinds).
 */
export function resolveIndependentRightDockTools(
  studioPlugins?: ReadonlyArray<StudioPluginRecord>,
  _registeredPlugins?: ReadonlyArray<StudioToolPlugin>,
): IndependentRightDockToolSpec[] {
  const activeUtilities = resolveActiveRightDockUtilities(
    defaultStudioToolPluginRegistry,
    studioPlugins,
  );
  const browserEnabled =
    !studioPlugins ||
    studioPlugins.length === 0 ||
    activeUtilities.some(
      (entry) =>
        entry.plugin.id === BUILTIN_BROWSER_PLUGIN_ID ||
        entry.utility.paneKind === "browser",
    );

  const builtins = browserEnabled
    ? [...BUILTIN_INDEPENDENT_RIGHT_DOCK_TOOLS]
    : BUILTIN_INDEPENDENT_RIGHT_DOCK_TOOLS.filter((tool) => tool.id !== "browser");

  const seenKinds = new Set<string>(builtins.map((tool) => tool.kind));
  const extraPlugins: IndependentRightDockToolSpec[] = [];
  for (const { plugin, utility } of activeUtilities) {
    if (
      plugin.id === BUILTIN_BROWSER_PLUGIN_ID ||
      utility.paneKind === "browser" ||
      BANNED_STANDALONE_PANE_KINDS.has(utility.paneKind) ||
      seenKinds.has(utility.paneKind)
    ) {
      continue;
    }
    seenKinds.add(utility.paneKind);
    extraPlugins.push({
      id: `plugin:${utility.id}`,
      kind: utility.paneKind,
      label: utility.label,
      description: plugin.description || utility.label,
      icon: utility.icon,
      railTestId: `right-dock-tool-rail-plugin-${utility.id}`,
      emptyCardTestId: `right-dock-empty-open-plugin-${utility.id}`,
      pluginId: plugin.id,
      buildInput: () => ({
        kind: utility.paneKind,
        singletonKey: utility.singletonKey ?? utility.id,
        payload: {},
      }),
    });
  }

  return [...builtins, ...extraPlugins];
}
