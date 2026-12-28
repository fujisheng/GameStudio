/**
 * Visual QA recipes for P3 communication mode and P6-A extended desktop right-dock/overlays.
 */
export const P3_COMM_AND_P6A_DOCK_RECIPES = {
  // P3：沟通模式 12 屏
  ...(() => {
    const starInfo = (ctx) => ctx.seed?.projects?.["uiv3-star-survivor"] ?? null;
    const mistInfo = (ctx) => ctx.seed?.projects?.["uiv3-mist-detective"] ?? null;
    const commBaseStorage = (projectId, sel, prefs) => ({
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_selected_project_id: projectId,
      gamestudio_project_view: "comm",
      ...(sel ? { [`gamestudio_v3_comm_sel:${projectId}`]: JSON.stringify(sel) } : {}),
      ...(prefs ? { [`gamestudio_v3_comm_prefs:${projectId}`]: JSON.stringify(prefs) } : {}),
    });
    const findThreadId = (proj, kind, titlePart) => {
      const threads = proj?.threads ?? [];
      return (
        threads.find((t) => t.kind === kind && (!titlePart || (t.title ?? "").includes(titlePart)))?.id ??
        threads.find((t) => t.kind === kind)?.id ??
        null
      );
    };
    return {
      "core-comm-supervisor-report-dark": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        return {
          path: "/",
          localStorage: commBaseStorage(pid, { kind: "supervisor" }),
          ready: '[data-testid="supervisor-report-view"]',
          steps: [{ waitFor: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]' }, { sleep: 400 }],
          settleMs: 700,
        };
      },
      "core-comm-supervisor-report-light": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        return {
          path: "/",
          localStorage: commBaseStorage(pid, { kind: "supervisor" }),
          ready: '[data-testid="supervisor-report-view"]',
          steps: [{ waitFor: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]' }, { sleep: 400 }],
          settleMs: 700,
        };
      },
      "core-comm-groups-empty": (ctx) => {
        const mist = mistInfo(ctx);
        const pid = mist?.id ?? "";
        return {
          path: "/",
          localStorage: commBaseStorage(pid, { kind: "group", threadId: "__empty__" }),
          ready: '[data-testid="comm-group-empty-state"]',
          steps: [{ waitFor: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]' }, { sleep: 300 }],
          settleMs: 600,
        };
      },
      "core-comm-create-group-modal": (ctx) => {
        const mist = mistInfo(ctx);
        const pid = mist?.id ?? "";
        return {
          path: "/",
          localStorage: commBaseStorage(pid, { kind: "group", threadId: "__empty__" }),
          ready: '[data-testid="v1-sessions-create-group"]',
          steps: [
            { click: '[data-testid="v1-sessions-create-group"]' },
            { waitFor: '[data-testid="create-group-modal"]' },
            { sleep: 250 },
          ],
          settleMs: 500,
        };
      },
      "core-comm-group-chat-active": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const grpId = findThreadId(star, "channel");
        return {
          path: "/",
          localStorage: commBaseStorage(pid, grpId ? { kind: "group", threadId: grpId } : { kind: "supervisor" }),
          ready: '[data-testid="group-chat-view"]',
          steps: [
            { waitFor: '[data-testid="group-open-thread-dock-btn"]' },
            { click: '[data-testid="group-open-thread-dock-btn"]' },
            { waitFor: '[data-testid="thread-replies-pane"]' },
            { sleep: 400 },
          ],
          settleMs: 700,
        };
      },
      "core-comm-dm-list-sessions": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        const dmId = findThreadId(star, "dm", "压测");
        return {
          path: "/",
          localStorage: commBaseStorage(
            pid,
            devId ? { kind: "member", memberId: devId, ...(dmId ? { threadId: dmId } : {}) } : { kind: "supervisor" },
            devId ? { [devId]: { expanded: true } } : undefined,
          ),
          ready: '[data-testid="member-chat-view"]',
          steps: [{ waitFor: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]' }, { sleep: 350 }],
          settleMs: 700,
        };
      },
      "core-comm-dm-chat-light": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        const dmId = findThreadId(star, "dm", "压测");
        return {
          path: "/",
          localStorage: commBaseStorage(
            pid,
            devId ? { kind: "member", memberId: devId, ...(dmId ? { threadId: dmId } : {}) } : { kind: "supervisor" },
            devId ? { [devId]: { expanded: true } } : undefined,
          ),
          ready: '[data-testid="member-chat-view"]',
          steps: [{ waitFor: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]' }, { sleep: 350 }],
          settleMs: 700,
        };
      },
      "core-comm-bot-context-menu": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        return {
          path: "/",
          localStorage: commBaseStorage(
            pid,
            devId ? { kind: "member", memberId: devId } : { kind: "supervisor" },
          ),
          ready: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]',
          steps: [
            ...(devId ? [{ waitFor: `[data-testid="comm-member-more-${devId}"], [data-testid="v1-nav-bot-${devId}"]`, timeoutMs: 8000 }] : []),
            { sleep: 250 },
          ],
          settleMs: 500,
        };
      },
      "core-comm-bot-profile-persona": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        return {
          path: "/",
          localStorage: {
            gamestudio_v3_startup: "last_location",
            gamestudio_active_tab: "chat",
            gamestudio_project_view: "team",
            ...(pid ? { gamestudio_selected_project_id: pid } : {}),
          },
          ready: '[data-testid="project-team-panel"]',
          steps: [
            { waitFor: `[data-testid="member-open-profile-${devId}"]` },
            { click: `[data-testid="member-open-profile-${devId}"]` },
            { waitFor: '[data-testid="member-profile-right-dock-pane"]' },
            { waitFor: '[data-testid="profile-tab-profile"]' },
            { sleep: 500 },
          ],
          settleMs: 700,
        };
      },
      "core-comm-bot-profile-memory": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        return {
          path: "/",
          localStorage: {
            gamestudio_v3_startup: "last_location",
            gamestudio_active_tab: "chat",
            gamestudio_project_view: "team",
            ...(pid ? { gamestudio_selected_project_id: pid } : {}),
          },
          ready: '[data-testid="project-team-panel"]',
          steps: [
            { waitFor: `[data-testid="member-open-profile-${devId}"]` },
            { click: `[data-testid="member-open-profile-${devId}"]` },
            { waitFor: '[data-testid="member-profile-right-dock-pane"]' },
            { click: '[data-testid="profile-tab-memory"]' },
            { waitFor: '[data-testid="member-memory-panel"]' },
            { sleep: 500 },
          ],
          settleMs: 700,
        };
      },
      "core-comm-bot-profile-model-budget": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        return {
          path: "/",
          localStorage: {
            gamestudio_v3_startup: "last_location",
            gamestudio_active_tab: "chat",
            gamestudio_project_view: "team",
            ...(pid ? { gamestudio_selected_project_id: pid } : {}),
          },
          ready: '[data-testid="project-team-panel"]',
          steps: [
            { waitFor: `[data-testid="member-open-profile-${devId}"]` },
            { click: `[data-testid="member-open-profile-${devId}"]` },
            { waitFor: '[data-testid="member-profile-right-dock-pane"]' },
            { click: '[data-testid="profile-tab-config"]' },
            { waitFor: '[data-testid="profile-config-save-btn"]' },
            { sleep: 500 },
          ],
          settleMs: 700,
        };
      },
      "core-comm-add-member-modal": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        return {
          path: "/",
          localStorage: {
            gamestudio_v3_startup: "last_location",
            gamestudio_active_tab: "chat",
            gamestudio_project_view: "team",
            ...(pid ? { gamestudio_selected_project_id: pid } : {}),
          },
          ready: '[data-testid="team-open-add-member-btn"]',
          steps: [
            { click: '[data-testid="team-open-add-member-btn"]' },
            { waitFor: '[data-testid="add-member-modal"]' },
            { sleep: 400 },
          ],
          settleMs: 600,
        };
      },
      // P6-A：Extended 桌面右侧查看器 + 弹层/通知/确认/恢复/灯箱（31 屏）
      "ext-dock-browser": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="v1-sidebar-search-trigger"]',
        steps: [
          { click: '[data-testid="v1-sidebar-search-trigger"]' },
          { waitFor: '[data-testid="palette-item-dock-browser"]' },
          { click: '[data-testid="palette-item-dock-browser"]' },
          { waitFor: '[data-testid="browser-toolbar"], [data-testid="browser-workspace"]', timeoutMs: 8000 },
          { sleep: 400 },
        ],
        settleMs: 500,
      },
      "ext-dock-browser-import": {
        path: "/?uiv3_p6a_gallery=ext-dock-browser-import",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-browser-error": {
        path: "/?uiv3_p6a_gallery=ext-dock-browser-error",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-preview-start": (ctx) => ({
        path: "/",
        localStorage: {
          gamestudio_v3_startup: "last_project_board",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: "overview",
          ...(ctx.projectIdBySlug["uiv3-star-survivor"]
            ? {
                gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"],
                [`gamestudio_v3_board_view:${ctx.projectIdBySlug["uiv3-star-survivor"]}`]: "overview",
              }
            : {}),
        },
        ready: '[data-testid="header-tool-dock-toggle"], [data-testid="v1-nav-preview"]',
        steps: [
          { click: '[data-testid="header-tool-dock-toggle"]' },
          { waitFor: '[data-testid="right-dock-tool-rail-preview"]', timeoutMs: 8000 },
          { click: '[data-testid="right-dock-tool-rail-preview"]' },
          { waitFor: '[data-testid="right-dock-game-preview-pane"]', timeoutMs: 8000 },
          { waitFor: '[data-testid="preview-idle-start-screen"], [data-testid="project-preview-view"]', timeoutMs: 8000 },
          { sleep: 400 },
        ],
        settleMs: 500,
      }),
      "ext-dock-preview-live": {
        path: "/?uiv3_p6a_gallery=ext-dock-preview-live",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-preview-live-light": {
        path: "/?uiv3_p6a_gallery=ext-dock-preview-live-light",
        geometry: false,
        settleMs: 400,
      },
      "ext-preview-fullscreen-device": {
        path: "/?uiv3_p6a_gallery=ext-preview-fullscreen-device",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-preview-error": {
        path: "/?uiv3_p6a_gallery=ext-dock-preview-error",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-image-viewer": {
        path: "/?uiv3_p6a_gallery=ext-dock-image-viewer",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-file-diff": {
        path: "/?uiv3_p6a_gallery=ext-dock-file-diff",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-worker-session": {
        path: "/?uiv3_p6a_gallery=ext-dock-worker-session",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-trace": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "last_location", gamestudio_active_tab: "chat", gamestudio_project_view: "comm" },
        ready: '[data-testid="supervisor-open-overview-dock"]',
        steps: [
          { click: '[data-testid="supervisor-open-overview-dock"]' },
          { waitFor: '[data-testid="execution-inspector-drawer"]' },
          { click: '[data-testid="right-dock-more-menu-trigger"]' },
          { waitFor: '[role="menuitem"]' },
          { sleep: 350 },
        ],
        settleMs: 500,
      },
      "ext-dock-task-report": {
        path: "/?uiv3_p6a_gallery=ext-dock-task-report",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-dag-task": {
        path: "/?uiv3_p6a_gallery=ext-dock-dag-task",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-bot-turn-replay": {
        path: "/?uiv3_p6a_gallery=ext-dock-bot-turn-replay",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-capability-run": {
        path: "/?uiv3_p6a_gallery=ext-dock-capability-run",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-project-overview": (ctx) => ({
        path: "/",
        localStorage: {
          gamestudio_v3_startup: "last_location",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: "comm",
          ...(ctx.projectIdBySlug["uiv3-star-survivor"]
            ? {
                gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"],
                [`gamestudio_v3_comm_sel:${ctx.projectIdBySlug["uiv3-star-survivor"]}`]: JSON.stringify({ kind: "supervisor" }),
              }
            : {}),
        },
        ready: '[data-testid="supervisor-open-overview-dock"]',
        steps: [
          { click: '[data-testid="supervisor-open-overview-dock"]' },
          { waitFor: '[data-testid="execution-inspector-drawer"]' },
          { sleep: 350 },
        ],
        settleMs: 500,
      }),
      "ext-dock-connectors": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="v1-sidebar-search-trigger"]',
        steps: [
          { click: '[data-testid="v1-sidebar-search-trigger"]' },
          { waitFor: '[data-testid="palette-item-dock-connectors"]' },
          { click: '[data-testid="palette-item-dock-connectors"]' },
          { waitFor: '[data-testid="right-dock-connectors-pane"]' },
          { sleep: 350 },
        ],
        settleMs: 500,
      },
      "ext-dock-creative-plan": {
        path: "/?uiv3_p6a_gallery=ext-dock-creative-plan",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-multitab-wide": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="v1-sidebar-search-trigger"]',
        steps: [
          { click: '[data-testid="v1-sidebar-search-trigger"]' },
          { waitFor: '[data-testid="palette-item-global-needs-you"]' },
          { click: '[data-testid="palette-item-global-needs-you"]' },
          { click: '[data-testid="v1-sidebar-search-trigger"]' },
          { waitFor: '[data-testid="palette-item-dock-connectors"]' },
          { click: '[data-testid="palette-item-dock-connectors"]' },
          { waitFor: '[data-testid="right-dock-tool-rail-preview"]' },
          { click: '[data-testid="right-dock-tool-rail-preview"]' },
          { waitFor: '[data-testid="right-dock-tool-rail-browser"]' },
          { click: '[data-testid="right-dock-tool-rail-browser"]' },
          { waitFor: '[data-testid="right-dock-tab-overflow-trigger"], [data-testid="right-dock-wide-toggle"]' },
          { sleep: 250 },
        ],
        settleMs: 500,
      },
      "ext-dock-empty": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="global-overview-kpis"]',
        steps: [
          { sleep: 250 },
          { eval: 'window.dispatchEvent(new CustomEvent("gs:v3-open-empty-dock"))' },
          { waitFor: '[data-testid="right-dock-empty"]' },
          { sleep: 250 },
        ],
        settleMs: 500,
      },
      "ext-popover-quota": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="subscription-quota-trigger"]',
        steps: [
          { click: '[data-testid="subscription-quota-trigger"]' },
          { sleep: 300 },
        ],
        settleMs: 500,
      },
      "ext-popover-model-selector": {
        path: "/?uiv3_p6a_gallery=ext-popover-model-selector",
        geometry: false,
        ready: '[data-testid="worker-model-switcher-trigger"]',
        steps: [
          { click: '[data-testid="worker-model-switcher-trigger"]' },
          { sleep: 250 },
        ],
        settleMs: 400,
      },
      "ext-command-palette": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="v1-sidebar-search-trigger"]',
        steps: [
          { click: '[data-testid="v1-sidebar-search-trigger"]' },
          { waitFor: '[data-testid="command-palette-dialog"]' },
          {
            eval: `(() => {
              const el = document.querySelector('[data-testid="command-palette-input"]');
              if (!el) return false;
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
              setter?.call(el, "M2");
              el.dispatchEvent(new Event("input", { bubbles: true }));
              return true;
            })()`,
          },
          { waitFor: '[data-testid^="palette-item-search-"]', timeoutMs: 8000 },
          { sleep: 250 },
        ],
        settleMs: 500,
      },
      "ext-toasts-notifications": {
        path: "/?uiv3_p6a_gallery=ext-toasts-notifications",
        geometry: false,
        settleMs: 450,
      },
      "ext-toasts-notifications-light": {
        path: "/?uiv3_p6a_gallery=ext-toasts-notifications-light",
        geometry: false,
        settleMs: 450,
      },
      "ext-confirm-delete": (ctx) => ({
        path: "/",
        localStorage: {
          gamestudio_v3_startup: "last_location",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: "knowledge",
          ...(ctx.projectIdBySlug["uiv3-star-survivor"]
            ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
            : {}),
        },
        ready: '[data-testid="project-sidebar-menu-trigger"]',
        steps: [
          { click: '[data-testid="project-sidebar-menu-trigger"]' },
          { click: '[data-testid="project-sidebar-delete-action"]' },
          { waitFor: '[data-testid="delete-project-confirm-dialog"]' },
          { sleep: 250 },
        ],
        settleMs: 500,
      }),
      "ext-recovery-stale-server": {
        path: "/?uiv3_p6a_gallery=ext-recovery-stale-server",
        geometry: false,
        settleMs: 400,
      },
      "ext-media-lightbox": {
        path: "/?uiv3_p6a_gallery=ext-media-lightbox",
        geometry: false,
        settleMs: 400,
      },
      "ext-slash-capability-palette": {
        path: "/?uiv3_p6a_gallery=ext-slash-capability-palette",
        geometry: false,
        settleMs: 400,
      },
      "ext-quote-context-menu": {
        path: "/?uiv3_p6a_gallery=ext-quote-context-menu",
        geometry: false,
        settleMs: 400,
      },
    };
  })(),
};
