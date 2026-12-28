/**
 * Browser-side collectors for Trial Polish R2, R3, and R5 conditional DOM gates.
 * Serialized verbatim into Runtime.evaluate; must not reference outer module scope.
 */
export async function collectR2R3R5(cfg, h, out) {
  const { visible, firstVisible, describe } = h;
  const { col1El, col2El, col4Open } = h.shell;
  // ---- Trial Polish R2 DOM audits (3 conditional gates) ----
  const r2AvatarEls = Array.from(document.querySelectorAll("[data-avatar-kind]")).filter(visible);
  if (r2AvatarEls.length > 0) {
    const badShapes = [];
    const badRadii = [];
    const badFrames = [];
    for (const av of r2AvatarEls) {
      const shape = av.getAttribute("data-avatar-shape") || "";
      if (shape !== "circle") {
        badShapes.push(`${shape || "missing"} @ ${describe(av)}`);
      }
      const ar = av.getBoundingClientRect();
      const minSide = Math.min(ar.width, ar.height);
      if (minSide > 0) {
        const rawRad = getComputedStyle(av).borderTopLeftRadius || "0";
        const radPx = rawRad.includes("%")
          ? (parseFloat(rawRad) / 100) * minSide
          : parseFloat(rawRad);
        if (!Number.isFinite(radPx) || radPx < minSide * 0.45) {
          badRadii.push(`${rawRad}(min=${minSide.toFixed(1)}) @ ${describe(av)}`);
        }
      }
      if (av.querySelectorAll("rect[data-avatar-frame]").length > 0) {
        badFrames.push(describe(av));
      }
    }
    out.r2.avatars = {
      present: true,
      count: r2AvatarEls.length,
      badShapes,
      badRadii,
      badFrames,
    };
  } else {
    out.r2.avatars = { present: false };
  }

  const r2TriggerEl = firstVisible('[data-testid="account-menu-trigger"]').el;
  const r2PopoverEl = firstVisible('[data-testid="account-menu-popover"]').el;
  if (r2TriggerEl && r2PopoverEl) {
    const tr = r2TriggerEl.getBoundingClientRect();
    const pr = r2PopoverEl.getBoundingClientRect();
    const placement = r2PopoverEl.getAttribute("data-popover-placement") || "";
    const gapPx = tr.top - pr.bottom;
    const expectedLeft = Math.max(8, Math.min(tr.left, window.innerWidth - pr.width - 8));
    const leftDeltaPx = Math.abs(pr.left - expectedLeft);
    const inViewport =
      pr.left >= -1 &&
      pr.top >= -1 &&
      pr.right <= window.innerWidth + 1 &&
      pr.bottom <= window.innerHeight + 1;
    out.r2.accountPopover = {
      present: true,
      placement,
      gapPx,
      leftDeltaPx,
      inViewport,
    };
  } else {
    out.r2.accountPopover = { present: false };
  }

  const r2SwitcherEl = firstVisible('[data-testid="project-switcher-trigger"]').el;
  const r2GlobalSurfaceEl = firstVisible(
    '[data-testid="col2-global-comm-panel"], [data-testid="col2-global-tasks-panel"], [data-testid="col2-global-docs-panel"], [data-testid="col2-global-preview-panel"], [data-testid="all-projects-comm-view"], [data-testid="all-projects-preview-stage"], [data-testid="all-projects-preview-view"], [data-testid="global-board-mode-switcher"]',
  ).el;
  if (r2SwitcherEl && r2GlobalSurfaceEl) {
    const scopeBefore = r2SwitcherEl.getAttribute("data-scope") || "";
    let scopeAfter = scopeBefore;
    const r2ProbeBtn = firstVisible("[data-r2-inline-trigger]").el;
    if (r2ProbeBtn) {
      r2ProbeBtn.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      );
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      scopeAfter = r2SwitcherEl.getAttribute("data-scope") || "";
    }
    const leakedSinglePanels = Array.from(
      document.querySelectorAll(
        '[data-testid="col2-chat-panel"], [data-testid="col2-work-panel"], [data-testid="col2-docs-panel"], [data-testid="col2-preview-panel"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const legacyScopeControls = Array.from(
      document.querySelectorAll(
        '[data-testid="v1-nav-all-projects"], [data-testid="inbox-scope-project"], [data-testid="inbox-scope-all"]',
      ),
    )
      .filter(visible)
      .map(describe);
    out.r2.allProjectsScope = {
      present: true,
      scopeBefore,
      scopeAfter,
      leakedSinglePanels,
      legacyScopeControls,
    };
  } else {
    out.r2.allProjectsScope = { present: false };
  }

  // ---- Trial Polish R3 conditional DOM collectors ----
  const isCircularEl = (el) => {
    const ar = el.getBoundingClientRect();
    const minSide = Math.min(ar.width, ar.height);
    if (minSide <= 0) return { ok: true, reason: "" };
    const rawRad = getComputedStyle(el).borderTopLeftRadius || "0";
    const radPx = rawRad.includes("%")
      ? (parseFloat(rawRad) / 100) * minSide
      : parseFloat(rawRad);
    if (!Number.isFinite(radPx) || radPx < minSide * 0.45) {
      return { ok: false, reason: `${rawRad}(min=${minSide.toFixed(1)})` };
    }
    if (el.querySelectorAll("rect[data-avatar-frame]").length > 0) {
      return { ok: false, reason: "rect[data-avatar-frame]" };
    }
    if (el.hasAttribute("data-avatar-shape") || el.hasAttribute("data-avatar-kind")) {
      const shape = el.getAttribute("data-avatar-shape") || "";
      if (shape !== "circle") {
        return { ok: false, reason: `shape=${shape || "missing"}` };
      }
    }
    return { ok: true, reason: "" };
  };

  const r3BadgeEls = Array.from(
    document.querySelectorAll(
      '[data-avatar-kind], [data-avatar-shape], .gs-v2-proj-badge, .gs-mob-proj-badge, [data-testid^="col2-chat-group-avatar-"], [data-testid^="mobile-comm-group-avatar-"]',
    ),
  ).filter(visible);
  if (r3BadgeEls.length > 0) {
    const badItems = [];
    for (const el of r3BadgeEls) {
      const res = isCircularEl(el);
      if (!res.ok) badItems.push(`${res.reason} @ ${describe(el)}`);
    }
    out.r3.circularAvatarsBadges = {
      present: true,
      count: r3BadgeEls.length,
      badItems,
    };
  } else {
    out.r3.circularAvatarsBadges = { present: false };
  }

  const r3GlobalBoardEl = firstVisible('[data-testid="col2-global-board-panel"]').el;
  if (r3GlobalBoardEl) {
    const forbiddenIds = Array.from(
      r3GlobalBoardEl.querySelectorAll(
        '[data-testid="col2-studio-tool-workflows"], [data-testid="col2-studio-tool-studio"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const txt = (r3GlobalBoardEl.textContent || "").replace(/\s+/g, " ");
    const forbiddenCopy = [];
    for (const word of ["工作流编排", "创意工作室", "创作工作室"]) {
      if (txt.includes(word)) forbiddenCopy.push(word);
    }
    out.r3.globalBoardIa = {
      present: true,
      forbiddenIds,
      forbiddenCopy,
    };
  } else {
    out.r3.globalBoardIa = { present: false };
  }

  const r3GlobalTeamEl = firstVisible('[data-testid="col2-global-team-panel"]').el;
  if (r3GlobalTeamEl) {
    const dupCollabVisible = Boolean(
      firstVisible('[data-testid="col2-global-team-panel"] [data-testid="col2-studio-group-collab"]').el,
    );
    const studioVisible = Boolean(
      firstVisible('[data-testid="col2-global-team-panel"] [data-testid="col2-studio-tool-studio"]').el,
    );
    const workflowsVisible = Boolean(
      firstVisible('[data-testid="col2-global-team-panel"] [data-testid="col2-studio-tool-workflows"]').el,
    );
    out.r3.globalTeamIa = {
      present: true,
      dupCollabVisible,
      studioVisible,
      workflowsVisible,
    };
  } else {
    out.r3.globalTeamIa = { present: false };
  }

  const r3SwitcherEl = firstVisible(
    '[data-testid="project-switcher-popover"], [data-testid="mobile-project-switcher-sheet"]',
  ).el;
  if (r3SwitcherEl) {
    const creatorBtn = Array.from(
      r3SwitcherEl.querySelectorAll(
        '[data-testid="project-switcher-creator-studio"], [data-testid="mobile-project-sheet-creator-studio"]',
      ),
    ).find(visible);
    const newProjBtn = Array.from(
      r3SwitcherEl.querySelectorAll(
        '[data-testid="project-switcher-create-project"], [data-testid="mobile-project-sheet-create-project"]',
      ),
    ).find(visible);
    const creatorText = (creatorBtn?.textContent || "").trim();
    const newProjText = (newProjBtn?.textContent || "").trim();
    const swBadges = Array.from(
      r3SwitcherEl.querySelectorAll(".gs-v2-proj-badge, .gs-mob-proj-badge"),
    ).filter(visible);
    const badBadges = [];
    for (const b of swBadges) {
      const res = isCircularEl(b);
      if (!res.ok) badBadges.push(`${res.reason} @ ${describe(b)}`);
    }
    out.r3.switcherFooter = {
      present: true,
      hasCreatorBtn: Boolean(creatorBtn),
      creatorText,
      hasNewProjBtn: Boolean(newProjBtn),
      newProjText,
      badgeCount: swBadges.length,
      badBadges,
    };
  } else {
    out.r3.switcherFooter = { present: false };
  }

  // ---- Trial Polish R5 conditional DOM collectors ----
  if (col1El) {
    const hasCollapseBtn = Array.from(
      col1El.querySelectorAll('[data-testid="rail-expand-toggle"]'),
    ).some(visible);
    const col1HandleEl = firstVisible('[data-testid="col1-resize-handle"]').el;
    out.r5.col1Drag = {
      present: true,
      hasCollapseBtn,
      hasResizeHandle: Boolean(col1HandleEl),
      handleCursor: col1HandleEl ? getComputedStyle(col1HandleEl).cursor : "",
    };
  } else {
    out.r5.col1Drag = { present: false };
  }

  if (col2El) {
    const collapseBtns = Array.from(
      document.querySelectorAll(
        '[data-testid="sidebar-collapse-button"], [data-testid="col2-collapse-btn"], [data-testid="col3-restore-col2-btn"], [data-testid="col2-restore-btn"], [data-3plus1-col="2"] button[aria-label*="收起列表栏"], [data-3plus1-col="2"] button[aria-label*="折叠"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const col2HandleEl = firstVisible('[data-testid="left-sidebar-resize-handle"]').el;
    out.r5.col2NonCollapsible = {
      present: true,
      collapseBtns,
      hasResizeHandle: Boolean(col2HandleEl),
      handleCursor: col2HandleEl ? getComputedStyle(col2HandleEl).cursor : "",
    };
  } else {
    out.r5.col2NonCollapsible = { present: false };
  }

  const r5CommHeaderEl = firstVisible(
    '.gs-unified-chat-header, [data-testid="unified-chat-header"], [data-testid="supervisor-report-view"] header, [data-testid="member-chat-view"] header, [data-testid="group-chat-view"] header',
  ).el;
  if (r5CommHeaderEl) {
    const forbiddenButtons = [];
    for (const btn of Array.from(r5CommHeaderEl.querySelectorAll("button")).filter(visible)) {
      const tid = btn.getAttribute("data-testid") || "";
      const txt = (btn.textContent || "").replace(/\s+/g, " ").trim();
      const aria = btn.getAttribute("aria-label") || "";
      if (
        tid === "supervisor-open-overview-dock" ||
        tid === "supervisor-open-director-profile" ||
        tid === "member-chat-open-profile-btn" ||
        txt.includes("简报详情") ||
        txt.includes("成员列表") ||
        aria.includes("简报详情") ||
        aria.includes("成员列表")
      ) {
        forbiddenButtons.push(tid || txt || aria);
      }
    }
    const rightSlotEl =
      r5CommHeaderEl.querySelector('[data-unified-chat-header-right="true"]') ||
      r5CommHeaderEl.querySelector('[data-testid="right-dock-utility-cluster"]')?.parentElement ||
      null;
    const rightButtons = rightSlotEl
      ? Array.from(rightSlotEl.querySelectorAll("button")).filter(visible)
      : [];
    const rightButtonIds = rightButtons.map(
      (b) => b.getAttribute("data-testid") || (b.getAttribute("aria-label") || b.textContent || "").trim(),
    );
    out.r5.commHeaderClean = {
      present: true,
      col4Open,
      forbiddenButtons,
      rightButtonIds,
    };
  } else {
    out.r5.commHeaderClean = { present: false };
  }

  const r5GlobalCommTargets = Array.from(
    document.querySelectorAll(
      '[data-testid="col2-global-comm-panel"], [data-testid="all-projects-comm-view"], [data-testid="mobile-studio-pages-list"]',
    ),
  ).filter(visible);
  if (r5GlobalCommTargets.length > 0) {
    const forbiddenEls = Array.from(
      document.querySelectorAll(
        '[data-testid="col2-studio-tool-discussions"], [data-testid="mobile-studio-page-discussions"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const hasForbiddenCopy = r5GlobalCommTargets.some((el) =>
      (el.textContent || "").includes("方案讨论室"),
    );
    const globalCommCol2Visible = Boolean(firstVisible('[data-testid="col2-global-comm-panel"]').el);
    const hasGlobalDispatch = Boolean(firstVisible('[data-testid="col2-studio-tool-global_chat"]').el);
    out.r5.globalCommNoDiscussions = {
      present: true,
      forbiddenEls,
      hasForbiddenCopy,
      globalCommCol2Visible,
      hasGlobalDispatch,
    };
  } else {
    out.r5.globalCommNoDiscussions = { present: false };
  }
}
