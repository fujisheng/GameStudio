/**
 * Visual QA recipes for P4 mobile core screens (390×844).
 */
export const P4_MOBILE_CORE_RECIPES = {
  // P4：移动核心 35 屏（390×844）
  ...(() => {
    const starInfo = (ctx) => ctx.seed?.projects?.["uiv3-star-survivor"] ?? null;
    const mistInfo = (ctx) => ctx.seed?.projects?.["uiv3-mist-detective"] ?? null;
    const findThreadId = (proj, kind, titlePart) => {
      const threads = proj?.threads ?? [];
      return (
        threads.find((t) => t.kind === kind && (!titlePart || (t.title ?? "").includes(titlePart)))?.id ??
        threads.find((t) => t.kind === kind)?.id ??
        null
      );
    };
    const mGlobal = (filter, extra = {}) => ({
      path: "/",
      localStorage: {
        gamestudio_v3_startup: "global_overview",
        gamestudio_v3_global_filter: filter,
        ...(extra.localStorage ?? {}),
      },
      ready: '[data-testid="global-overview-view"]',
      steps: [{ waitFor: '[data-testid="mobile-tab-bar"]' }, { sleep: 350 }, ...(extra.steps ?? [])],
      settleMs: 600,
      ...(extra.geometry === false ? { geometry: false } : {}),
    });
    const mBoard = (ctx, view, extra = {}) => {
      const pid = starInfo(ctx)?.id ?? "";
      return {
        path: extra.path ?? "/",
        localStorage: {
          gamestudio_v3_startup: "last_project_board",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: "overview",
          ...(pid ? { gamestudio_selected_project_id: pid, [`gamestudio_v3_board_view:${pid}`]: view } : {}),
          ...(extra.localStorage ?? {}),
        },
        ready: extra.ready ?? '[data-testid="mobile-project-header"]',
        steps: extra.steps ?? [{ sleep: 400 }],
        settleMs: extra.settleMs ?? 600,
        ...(extra.geometry === false ? { geometry: false } : {}),
      };
    };
    const mComm = (proj, tab, extra = {}) => {
      const pid = proj?.id ?? "";
      return {
        path: `/?qaMobileCommTab=${tab}`,
        localStorage: {
          gamestudio_v3_startup: "last_location",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: "comm",
          ...(pid ? { gamestudio_selected_project_id: pid } : {}),
          ...(extra.localStorage ?? {}),
        },
        ready: extra.ready ?? '[data-testid="mobile-comm-page"]',
        steps: extra.steps ?? [{ sleep: 400 }],
        settleMs: extra.settleMs ?? 600,
        ...(extra.geometry === false ? { geometry: false } : {}),
      };
    };
    return {
      // 全局 (5)
      "core-mobile-global-all": mGlobal("all"),
      "core-mobile-global-attention": mGlobal("attention"),
      "core-mobile-global-running": mGlobal("running"),
      "core-mobile-global-needs-you": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-inbox"]',
        steps: [
          { click: '[data-testid="mobile-tab-inbox"]' },
          { waitFor: '[data-testid="turn-based-inbox-view"]', timeoutMs: 8000 },
          { sleep: 350 },
        ],
        settleMs: 600,
      },
      "core-mobile-global-light": mGlobal("all"),
      // 看板 5 视图 (6)
      "core-mobile-board-overview": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { waitFor: '[data-testid="project-overview-home"]' },
            { waitFor: '[data-testid="milestone-summary-card"]' },
            { sleep: 300 },
          ],
        }),
      "core-mobile-board-overview-light": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { waitFor: '[data-testid="project-overview-home"]' },
            { waitFor: '[data-testid="milestone-summary-card"]' },
            { sleep: 300 },
          ],
        }),
      "core-mobile-board-kanban": (ctx) =>
        mBoard(ctx, "kanban", {
          steps: [
            { waitFor: '[data-testid="project-task-kanban-board"]' },
            { waitFor: '[data-testid="kanban-column-planned"]' },
            { sleep: 300 },
          ],
        }),
      "core-mobile-board-list": (ctx) =>
        mBoard(ctx, "list", {
          steps: [{ waitFor: '[data-testid="board-list-mobile-cards"]' }, { sleep: 300 }],
        }),
      "core-mobile-board-gantt": (ctx) =>
        mBoard(ctx, "gantt", {
          steps: [{ waitFor: '[data-testid="gantt-mobile-agenda"]' }, { sleep: 350 }],
        }),
      "core-mobile-board-dependency": (ctx) =>
        mBoard(ctx, "dependency", {
          steps: [{ waitFor: '[data-testid="board-dependency-mobile-list"]' }, { sleep: 350 }],
        }),
      // 详情 / 新建 / 抽屉 / 额度 (4)
      "core-mobile-task-detail": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { waitFor: '[data-testid^="key-task-row-"]' },
            { click: '[data-testid^="key-task-row-"]' },
            { waitFor: '[data-testid="mobile-hyperlink-sheet"], [data-testid="mobile-work-item-page"]' },
            { waitFor: '[data-testid="work-item-right-dock-pane"]' },
            { sleep: 350 },
          ],
          geometry: false,
        }),
      "core-mobile-more-popover": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { sleep: 250 },
        ],
        geometry: false,
      },
      "core-mobile-settings-home": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { click: '[data-testid="mobile-more-item-settings"]' },
          { waitFor: '[data-testid="mobile-settings-home"]' },
          { sleep: 300 },
        ],
        geometry: false,
      },
      "core-mobile-studio-pages": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { click: '[data-testid="mobile-more-item-studio_pages"]' },
          { waitFor: '[data-testid="mobile-studio-pages-list"]' },
          { sleep: 300 },
        ],
        geometry: false,
      },
      "core-mobile-hyperlink-sheet-stack": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { waitFor: '[data-testid^="key-task-row-"]' },
            { click: '[data-testid^="key-task-row-"]' },
            { waitFor: '[data-testid="mobile-hyperlink-sheet"]' },
            { sleep: 350 },
          ],
          geometry: false,
        }),
      "core-mobile-create-work-item": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { click: '[data-testid="mobile-project-header"] [data-testid="mobile-header-create-work-item"]' },
            { waitFor: '[data-testid="work-item-create-modal"]' },
            { sleep: 300 },
          ],
          geometry: false,
        }),
      "core-mobile-project-switcher": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-project-pill"]',
        steps: [
          { click: '[data-testid="mobile-project-pill"]' },
          { waitFor: '[data-testid="mobile-project-sheet"]' },
          { sleep: 300 },
        ],
        geometry: false,
      },
      "core-mobile-quota-popover": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { click: '[data-testid="mobile-more-item-settings"]' },
          { waitFor: '[data-testid="mobile-settings-home"]' },
          { click: '[data-testid="mobile-me-quota-card"]' },
          { waitFor: '[data-testid="subscription-quota-popover"]' },
          { sleep: 300 },
        ],
        geometry: false,
      },
      // 沟通 (9)
      "core-mobile-comm-supervisor": (ctx) =>
        mComm(starInfo(ctx), "supervisor", {
          steps: [{ waitFor: '[data-testid="supervisor-report-view"]' }, { sleep: 400 }],
        }),
      "core-mobile-comm-supervisor-light": (ctx) =>
        mComm(starInfo(ctx), "supervisor", {
          steps: [{ waitFor: '[data-testid="supervisor-report-view"]' }, { sleep: 400 }],
        }),
      "core-mobile-comm-groups-empty": (ctx) =>
        mComm(mistInfo(ctx), "groups", {
          steps: [{ waitFor: '[data-testid="comm-group-empty-state"]' }, { sleep: 300 }],
        }),
      "core-mobile-comm-create-group": (ctx) =>
        mComm(mistInfo(ctx), "groups", {
          steps: [
            { waitFor: '[data-testid="comm-empty-create-group-btn"]' },
            { click: '[data-testid="comm-empty-create-group-btn"]' },
            { waitFor: '[data-testid="create-group-modal"]' },
            { sleep: 300 },
          ],
          geometry: false,
        }),
      "core-mobile-comm-group-chat": (ctx) => {
        const star = starInfo(ctx);
        const grpId = findThreadId(star, "channel");
        return mComm(star, "groups", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-group-row-${grpId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-group-row-${grpId}"]` },
            { waitFor: '[data-testid="group-chat-view"]' },
            { sleep: 400 },
          ],
        });
      },
      "core-mobile-comm-group-thread": (ctx) => {
        const star = starInfo(ctx);
        const grpId = findThreadId(star, "channel");
        return mComm(star, "groups", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-group-row-${grpId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-group-row-${grpId}"]` },
            { waitFor: '[data-testid="group-open-thread-dock-btn"]' },
            { click: '[data-testid="group-open-thread-dock-btn"]' },
            { waitFor: '[data-testid="thread-replies-pane"]' },
            { sleep: 400 },
          ],
          geometry: false,
        });
      },
      "core-mobile-comm-dm-sessions": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        return mComm(star, "members", {
          localStorage: devId
            ? { [`gamestudio_v3_comm_prefs:${pid}`]: JSON.stringify({ [devId]: { expanded: true } }) }
            : {},
          steps: [
            { waitFor: '[data-testid="mobile-comm-page"] [data-testid="comm-member-session-list"]' },
            { sleep: 350 },
          ],
        });
      },
      "core-mobile-comm-dm-dark": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        const dmId = findThreadId(star, "dm", "压测");
        return mComm(star, "members", {
          localStorage: devId
            ? { [`gamestudio_v3_comm_prefs:${pid}`]: JSON.stringify({ [devId]: { expanded: true } }) }
            : {},
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-session-row-${dmId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-session-row-${dmId}"]` },
            { waitFor: '[data-testid="member-chat-view"]' },
            { sleep: 400 },
          ],
        });
      },
      "core-mobile-comm-dm-light": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        const dmId = findThreadId(star, "dm", "压测");
        return mComm(star, "members", {
          localStorage: devId
            ? { [`gamestudio_v3_comm_prefs:${pid}`]: JSON.stringify({ [devId]: { expanded: true } }) }
            : {},
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-session-row-${dmId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-session-row-${dmId}"]` },
            { waitFor: '[data-testid="member-chat-view"]' },
            { sleep: 400 },
          ],
        });
      },
      // 成员弹层 (4)
      "core-mobile-bot-context-sheet": (ctx) => {
        const star = starInfo(ctx);
        const artId = star?.members?.art ?? star?.members?.dev ?? "";
        return mComm(star, "members", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${artId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${artId}"]` },
            { waitFor: '[role="dialog"]' },
            { sleep: 300 },
          ],
          geometry: false,
        });
      },
      "core-mobile-bot-profile-sheet": (ctx) => {
        const star = starInfo(ctx);
        const devId = star?.members?.dev ?? "";
        return mComm(star, "members", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { waitFor: '[data-testid="member-menu-profile"]' },
            { click: '[data-testid="member-menu-profile"]' },
            { waitFor: '[data-testid="member-profile-right-dock-pane"]' },
            { sleep: 450 },
          ],
          geometry: false,
        });
      },
      "core-mobile-avatar-picker": (ctx) => {
        const star = starInfo(ctx);
        const devId = star?.members?.dev ?? "";
        return mComm(star, "members", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { waitFor: '[data-testid="member-menu-avatar"]' },
            { click: '[data-testid="member-menu-avatar"]' },
            { waitFor: '[data-testid="avatar-picker-modal"]' },
            { sleep: 350 },
          ],
          geometry: false,
        });
      },
      "core-mobile-add-member": (ctx) =>
        mComm(starInfo(ctx), "members", {
          steps: [
            { waitFor: '[data-testid="mobile-comm-add-member-btn"]' },
            { click: '[data-testid="mobile-comm-add-member-btn"]' },
            { waitFor: '[data-testid="add-member-modal"]' },
            { sleep: 350 },
          ],
          geometry: false,
        }),
      // 边界态 (3)
      "core-mobile-state-empty": (ctx) =>
        mBoard(ctx, "overview", {
          path: "/?qaBoardState=empty",
          steps: [
            { waitFor: '[data-testid="board-empty-state"]' },
            { sleep: 300 },
          ],
        }),
      "core-mobile-state-loading": (ctx) =>
        mBoard(ctx, "overview", {
          path: "/?qaBoardState=loading",
          steps: [
            { waitFor: '[data-testid="board-loading-skeleton"]' },
            { sleep: 250 },
          ],
          settleMs: 300,
        }),
      "core-mobile-state-error": (ctx) =>
        mBoard(ctx, "overview", {
          path: "/?qaBoardState=error",
          steps: [
            { waitFor: '[data-testid="board-error-state"]' },
            { sleep: 300 },
          ],
        }),
      // 扩展 (4)
      "ext-m-nav-drawer": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { click: '[data-testid="mobile-project-pill"]' },
            { waitFor: '[data-testid="mobile-project-sheet"]' },
            { sleep: 300 },
          ],
          geometry: false,
        }),
      "ext-m-nav-drawer-light": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { click: '[data-testid="mobile-project-pill"]' },
            { waitFor: '[data-testid="mobile-project-sheet"]' },
            { sleep: 300 },
          ],
          geometry: false,
        }),
      "ext-m-quota-sheet": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { click: '[data-testid="mobile-more-item-settings"]' },
          { waitFor: '[data-testid="studio-settings-view"]' },
          { sleep: 350 },
        ],
        geometry: false,
        settleMs: 500,
      },
      "ext-m-member-actions": (ctx) => {
        const star = starInfo(ctx);
        const devId = star?.members?.dev ?? star?.members?.art ?? "";
        return mComm(star, "members", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { waitFor: '[role="dialog"]' },
            { sleep: 300 },
          ],
          geometry: false,
        });
      },
    };
  })(),
};
