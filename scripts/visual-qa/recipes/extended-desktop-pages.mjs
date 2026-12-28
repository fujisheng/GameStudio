/**
 * Visual QA recipes for P5-B extended project secondary pages & studio-level pages.
 */
export const P5B_EXTENDED_DESKTOP_RECIPES = {
  // P5-B：Extended 项目次级页 + 工作室级页面（27 屏）
  "ext-triage-needs-you": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="v1-nav-inbox"]',
    steps: [
      { click: '[data-testid="v1-nav-inbox"]' },
      { waitFor: '[data-testid="turn-based-inbox-view"], [data-testid="quick-triage-view"]' },
      { sleep: 400 },
    ],
    settleMs: 600,
  },
  "ext-triage-needs-you-light": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="v1-nav-inbox"]',
    steps: [
      { click: '[data-testid="v1-nav-inbox"]' },
      { waitFor: '[data-testid="turn-based-inbox-view"], [data-testid="quick-triage-view"]' },
      { sleep: 400 },
    ],
    settleMs: 600,
  },
  "ext-triage-empty": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="v1-nav-inbox"]',
    steps: [
      { click: '[data-testid="v1-nav-inbox"]' },
      { waitFor: '[data-testid="turn-based-inbox-view"], [data-testid="col2-inbox-panel"]' },
      { click: '[data-testid="project-switcher-trigger"]' },
      { waitFor: '[data-testid="project-switcher-popover"]' },
      { key: "Escape" },
      { sleep: 250 },
    ],
    settleMs: 500,
  },
  "ext-global-inbox": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="v1-nav-inbox"]',
    steps: [
      { click: '[data-testid="v1-nav-inbox"]' },
      { waitFor: '[data-testid="turn-based-inbox-view"], [data-testid="col2-inbox-panel"]' },
      { sleep: 350 },
    ],
    settleMs: 600,
  },
  "ext-wiki-list": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "knowledge",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-knowledge-base-view"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  }),
  "ext-wiki-doc": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "knowledge",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-knowledge-base-view"]',
    steps: [
      {
        eval: `(() => {
          const item = document.querySelector('[data-testid="col2-docs-wiki-item"][data-path*="ecs-performance-budget"]');
          if (!item) {
            const toggle = document.querySelector('[data-testid="col2-docs-group-architecture-toggle"]');
            if (toggle && toggle.getAttribute("aria-expanded") !== "true") toggle.click();
          }
        })()`,
      },
      { waitFor: '[data-testid="col2-docs-wiki-item"][data-path*="ecs-performance-budget"], [data-testid="kb-doc-item"][data-path*="ecs-performance-budget"]', timeoutMs: 8000 },
      { click: '[data-testid="col2-docs-wiki-item"][data-path*="ecs-performance-budget"], [data-testid="kb-doc-item"][data-path*="ecs-performance-budget"]' },
      { sleep: 450 },
    ],
    settleMs: 600,
  }),
  "ext-wiki-doc-light": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "knowledge",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-knowledge-base-view"]',
    steps: [
      { waitFor: '[data-testid="col2-docs-wiki-item"], [data-testid="kb-doc-item"]', timeoutMs: 8000 },
      { click: '[data-testid="col2-docs-wiki-item"], [data-testid="kb-doc-item"]' },
      { sleep: 450 },
    ],
    settleMs: 600,
  }),
  "ext-wiki-empty": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "knowledge",
      ...(ctx.projectIdBySlug["uiv3-tide-workshop"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-tide-workshop"] }
        : {}),
    },
    ready: '[data-testid="project-knowledge-base-view"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  }),
  "ext-wiki-structure-check": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "team",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="col2-team-project-settings"]',
    steps: [
      { click: '[data-testid="col2-team-project-settings"]' },
      { waitFor: '[data-testid="project-settings-structure-section"], [data-testid="wiki-structure-panel"]' },
      { sleep: 350 },
    ],
    settleMs: 600,
  }),
  "ext-reports-list": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "reports",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-task-reports-view"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  }),
  "ext-report-detail": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "reports",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-task-reports-view"]',
    steps: [
      { waitFor: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]', timeoutMs: 8000 },
      { click: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]' },
      { waitFor: '[data-testid="task-report-detail-view"]', timeoutMs: 8000 },
      { sleep: 400 },
    ],
    settleMs: 600,
  }),
  "ext-report-detail-light": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "reports",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-task-reports-view"]',
    steps: [
      { waitFor: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]', timeoutMs: 8000 },
      { click: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]' },
      { waitFor: '[data-testid="task-report-detail-view"]', timeoutMs: 8000 },
      { sleep: 400 },
    ],
    settleMs: 600,
  }),
  "ext-report-annotations": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "reports",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-task-reports-view"]',
    steps: [
      { waitFor: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]', timeoutMs: 8000 },
      { click: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]' },
      { waitFor: '[data-testid="task-report-annotations-toggle"]', timeoutMs: 8000 },
      { click: '[data-testid="task-report-annotations-toggle"]' },
      { waitFor: '[data-testid="task-report-annotations-sidebar"]', timeoutMs: 8000 },
      { sleep: 400 },
    ],
    settleMs: 600,
  }),
  "ext-reports-empty-error": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "reports",
      ...(ctx.projectIdBySlug["uiv3-tide-workshop"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-tide-workshop"] }
        : {}),
    },
    ready: '[data-testid="project-task-reports-view"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  }),
  "ext-project-capabilities": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "skills",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-capabilities-view"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  }),
  "ext-project-team": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "team",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-team-panel"]',
    steps: [{ sleep: 450 }],
    settleMs: 600,
  }),
  "ext-project-org-graph": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "team",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="col2-team-view-org_graph"], [data-testid="team-tab-org-graph"]',
    steps: [
      { click: '[data-testid="col2-team-view-org_graph"], [data-testid="team-tab-org-graph"]' },
      { waitFor: '[data-testid="org-graph-panel"]' },
      { sleep: 400 },
    ],
    settleMs: 600,
  }),
  "ext-project-turns-cost": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "team",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="col2-team-view-costs"], [data-testid="team-tab-costs"]',
    steps: [
      { click: '[data-testid="col2-team-view-costs"], [data-testid="team-tab-costs"]' },
      { waitFor: '[data-testid="turns-cost-trend-panel"]' },
      { sleep: 450 },
    ],
    settleMs: 600,
  }),
  "ext-project-create-new": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="project-switcher-trigger"]',
    steps: [
      { click: '[data-testid="project-switcher-trigger"]' },
      { waitFor: '[data-testid="project-switcher-create-project"]' },
      { click: '[data-testid="project-switcher-create-project"]' },
      { waitFor: '[data-testid="create-project-tab-idea"]' },
      { sleep: 300 },
    ],
    settleMs: 500,
  },
  "ext-project-import-error": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="project-switcher-trigger"]',
    steps: [
      { click: '[data-testid="project-switcher-trigger"]' },
      { waitFor: '[data-testid="project-switcher-create-project"]' },
      { click: '[data-testid="project-switcher-create-project"]' },
      { waitFor: '[data-testid="create-project-tab-import"]' },
      { click: '[data-testid="create-project-tab-import"]' },
      {
        eval: `(() => {
          const inp = document.querySelector('input[placeholder*="MyUnityGame"]');
          if (inp) {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
            setter.call(inp, "/Volumes/FData/nonexistent-uiv3-qa-path");
            inp.dispatchEvent(new Event("input", { bubbles: true }));
            inp.dispatchEvent(new Event("change", { bubbles: true }));
          }
        })()`,
      },
      { sleep: 150 },
      { click: '[data-testid="import-preview-structure-btn"]' },
      { waitFor: '[data-testid="import-path-error-state"]' },
      { sleep: 250 },
    ],
    settleMs: 500,
  },
  "ext-global-dispatch": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "last_location", gamestudio_active_tab: "global_chat" },
    ready: '[data-testid="studio-global-dispatcher-chat"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  },
  "ext-global-dispatch-light": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "last_location", gamestudio_active_tab: "global_chat" },
    ready: '[data-testid="studio-global-dispatcher-chat"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  },
  "ext-global-workflows": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="col2-studio-tool-workflows"]',
    steps: [
      { click: '[data-testid="col2-studio-tool-workflows"]' },
      { waitFor: '[data-testid="workflows-view"]' },
      { sleep: 400 },
    ],
    settleMs: 600,
  },
  "ext-global-workflow-launch": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="col2-studio-tool-workflows"]',
    steps: [
      { click: '[data-testid="col2-studio-tool-workflows"]' },
      { waitFor: '[data-testid="workflows-view"]' },
      { click: '[data-testid^="workflow-template-"] button[aria-label="启动工作流"]' },
      { waitFor: '[data-testid="launch-workflow-modal"]' },
      { waitFor: '[data-testid="workflow-launch-submit-btn"]' },
      { click: '[data-testid="workflow-launch-submit-btn"]' },
      { waitFor: '[data-testid="workflow-launch-validation-error"]' },
      { sleep: 250 },
    ],
    settleMs: 500,
  },
  "ext-global-creator-studio": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="col2-studio-tool-studio"]',
    steps: [
      { click: '[data-testid="col2-studio-tool-studio"]' },
      { waitFor: '[data-testid="game-creator-studio"]' },
      { sleep: 450 },
    ],
    settleMs: 600,
  },
  "ext-global-nodes": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="col2-studio-tool-nodes"]',
    steps: [
      { click: '[data-testid="col2-studio-tool-nodes"]' },
      { waitFor: '[data-testid="nodes-governance-view"]' },
      { sleep: 400 },
    ],
    settleMs: 600,
  },
};
