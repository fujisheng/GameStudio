/**
 * Visual QA recipes for P0 avatar picker, P1 global overview, P2 board, and trailing popovers/modals.
 */
export function boardRecipe(ctx, view, extra = {}) {
  const pid = ctx?.projectIdBySlug?.["uiv3-star-survivor"] ?? "";
  return {
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_project_board",
      ...(pid ? { gamestudio_selected_project_id: pid, [`gamestudio_v3_board_view:${pid}`]: view } : {}),
      gamestudio_project_view: "overview",
      ...(extra.localStorage ?? {}),
    },
    settleMs: 600,
    ...extra,
    ...(extra.localStorage
      ? {
          localStorage: {
            gamestudio_v3_startup: "last_project_board",
            ...(pid ? { gamestudio_selected_project_id: pid, [`gamestudio_v3_board_view:${pid}`]: view } : {}),
            gamestudio_project_view: "overview",
            ...extra.localStorage,
          },
        }
      : {}),
  };
}

export const P0_P1_RECIPES = {
  // P0：头像选择器（P0-B）——真实打开沟通模式成员「更换头像」弹窗
  "core-comm-avatar-picker-modal": (ctx) => {
    const star = ctx.seed?.projects?.["uiv3-star-survivor"] ?? null;
    const pid = star?.id ?? "";
    const devId = star?.members?.dev ?? "";
    return {
      path: "/",
      localStorage: {
        gamestudio_v3_startup: "last_location",
        gamestudio_active_tab: "chat",
        gamestudio_project_view: "comm",
        ...(pid
          ? {
              gamestudio_selected_project_id: pid,
              [`gamestudio_v3_comm_sel:${pid}`]: JSON.stringify({ kind: "supervisor" }),
            }
          : {}),
      },
      ready: devId ? `[data-testid="comm-member-more-${devId}"]` : '[data-testid="comm-sidebar"]',
      steps: devId
        ? [
            { click: `[data-testid="comm-member-more-${devId}"]` },
            { waitFor: '[data-testid="member-menu-avatar"]' },
            { click: '[data-testid="member-menu-avatar"]' },
            { waitFor: '[data-testid="avatar-picker-modal"]' },
            { sleep: 350 },
          ]
        : [{ sleep: 300 }],
      geometry: false,
      settleMs: 500,
    };
  },
  // P1：全局总览 6 屏
  "core-global-overview-all": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "all" },
    ready: '[data-testid="global-overview-view"]',
    steps: [{ waitFor: '[data-testid="global-overview-kpis"]' }, { sleep: 300 }],
    settleMs: 600,
  },
  "core-global-overview-attention": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "attention" },
    ready: '[data-testid="global-overview-view"]',
    steps: [{ waitFor: '[data-testid="global-overview-kpis"]' }, { sleep: 300 }],
    settleMs: 600,
  },
  "core-global-overview-running": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "running" },
    ready: '[data-testid="global-overview-view"]',
    steps: [{ waitFor: '[data-testid="global-overview-kpis"]' }, { sleep: 300 }],
    settleMs: 600,
  },
  "core-global-overview-cross-needs-you": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "all" },
    ready: '[data-testid="v1-sidebar-search-trigger"]',
    steps: [
      { click: '[data-testid="v1-sidebar-search-trigger"]' },
      { waitFor: '[data-testid="palette-item-global-needs-you"]' },
      { click: '[data-testid="palette-item-global-needs-you"]' },
      { waitFor: '[data-testid="needs-you-queue-pane"]' },
      { sleep: 300 },
    ],
    settleMs: 600,
  },
  "core-global-overview-empty": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "all" },
    ready: '[data-testid="global-overview-empty"]',
    steps: [{ sleep: 300 }],
    settleMs: 500,
  },
  "core-global-overview-light": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "all" },
    ready: '[data-testid="global-overview-view"]',
    steps: [{ waitFor: '[data-testid="global-overview-kpis"]' }, { sleep: 300 }],
    settleMs: 600,
  },
};

export const P2_BOARD_RECIPES = {
  // P2：项目看板 11 屏
  "core-board-overview-default": (ctx) =>
    boardRecipe(ctx, "overview", {
      ready: '[data-testid="project-overview-home"]',
      steps: [
        { waitFor: '[data-testid="milestone-summary-card"]' },
        { waitFor: '[data-testid="key-tasks-list"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-overview-light": (ctx) =>
    boardRecipe(ctx, "overview", {
      ready: '[data-testid="project-overview-home"]',
      steps: [
        { waitFor: '[data-testid="milestone-summary-card"]' },
        { waitFor: '[data-testid="key-tasks-list"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-kanban": (ctx) =>
    boardRecipe(ctx, "kanban", {
      ready: '[data-testid="project-task-kanban-board"]',
      steps: [
        { waitFor: '[data-testid="kanban-column-planned"]' },
        { waitFor: '[data-testid="kanban-column-in_progress"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-list": (ctx) =>
    boardRecipe(ctx, "list", {
      ready: '[data-testid="project-task-kanban-board"]',
      steps: [{ waitFor: '[data-testid="kanban-column-planned"]' }, { sleep: 300 }],
    }),
  "core-board-gantt": (ctx) =>
    boardRecipe(ctx, "gantt", {
      ready: '[data-testid="project-task-kanban-board"]',
      steps: [{ waitFor: '[data-testid="board-gantt-view"]' }, { sleep: 400 }],
    }),
  "core-board-dependency": (ctx) =>
    boardRecipe(ctx, "dependency", {
      ready: '[data-testid="project-task-kanban-board"]',
      steps: [
        { waitFor: '[data-testid="board-dependency-view"]' },
        { waitFor: '[data-testid="board-header-filter-trigger"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-filter-search": (ctx) =>
    boardRecipe(ctx, "kanban", {
      ready: '[data-testid="kanban-search-input"]',
      steps: [
        {
          eval: `(() => {
            const input = document.querySelector('[data-testid="kanban-search-input"]');
            if (!input) return false;
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            setter?.call(input, "武器");
            input.dispatchEvent(new Event("input", { bubbles: true }));
            return true;
          })()`,
        },
        { waitFor: '[data-testid="search-highlight"]' },
        { waitFor: '[data-testid="board-active-filter-chips"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-empty": (ctx) =>
    boardRecipe(ctx, "overview", {
      path: "/?qaBoardState=empty",
      ready: '[data-testid="project-overview-home"]',
      steps: [
        { waitFor: '[data-testid="board-empty-state"]' },
        { waitFor: '[data-testid="board-empty-ask-director-btn"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-loading": (ctx) =>
    boardRecipe(ctx, "overview", {
      path: "/?qaBoardState=loading",
      ready: '[data-testid="project-overview-home"]',
      steps: [{ waitFor: '[data-testid="board-loading-skeleton"]' }, { sleep: 200 }],
      settleMs: 300,
    }),
  "core-board-create-work-item-modal": (ctx) =>
    boardRecipe(ctx, "overview", {
      ready: '[data-testid="board-header-create-btn"]',
      steps: [
        { waitFor: '[data-testid="milestone-summary-card"]' },
        { click: '[data-testid="board-header-create-btn"]' },
        { waitFor: '[data-testid="work-item-create-modal"]' },
        { sleep: 300 },
      ],
      geometry: false,
    }),
  "core-board-task-detail-dock": (ctx) =>
    boardRecipe(ctx, "overview", {
      ready: '[data-testid="key-tasks-list"]',
      steps: [
        { waitFor: '[data-testid^="key-task-row-"]' },
        { click: '[data-testid^="key-task-row-"]' },
        { waitFor: '[data-testid="work-item-right-dock-pane"]' },
        { waitFor: '[data-testid="work-item-needs-you-card"]' },
        { sleep: 300 },
      ],
    }),
};

export const TRAILING_POPOVER_MODAL_RECIPES = {
  "popover-board-filter": (ctx) =>
    boardRecipe(ctx, "dependency", {
      ready: '[data-testid="board-header-filter-trigger"]',
      steps: [
        { waitFor: '[data-testid="board-dependency-view"]' },
        { click: '[data-testid="board-header-filter-trigger"]' },
        { waitFor: '[data-testid="board-filter-popover"]' },
        { waitFor: '[data-testid="dependency-critical-toggle"]' },
        { sleep: 250 },
      ],
      geometry: false,
    }),
  "popover-wiki-filter": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "knowledge",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="wiki-filters-toggle"]',
    steps: [
      { click: '[data-testid="wiki-filters-toggle"]' },
      { waitFor: '[data-testid="wiki-filter-popover"]' },
      { sleep: 250 },
    ],
    geometry: false,
    settleMs: 500,
  }),
  "modal-launch-workflow": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="global-studio-tools-trigger"]',
    steps: [
      { click: '[data-testid="global-studio-tools-trigger"]' },
      { waitFor: '[data-testid="global-tool-workflows"]' },
      { click: '[data-testid="global-tool-workflows"]' },
      { waitFor: '[data-testid="workflows-view"]' },
      { click: '[data-testid^="workflow-template-"] button[aria-label="启动工作流"]' },
      { waitFor: '[data-testid="launch-workflow-modal"]' },
      { sleep: 250 },
    ],
    geometry: false,
    settleMs: 500,
  },
};
