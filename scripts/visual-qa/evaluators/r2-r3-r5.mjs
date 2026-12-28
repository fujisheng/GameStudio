/**
 * Pure audit evaluator for Trial Polish R2, R3, and R5 conditional DOM gates.
 */
export function evaluateR2R3R5(audit, _opts, push) {
  // ---- Trial Polish R2 conditional DOM gates ----
  const r2 = audit.r2 ?? {};

  if (!r2.avatars?.present) {
    push("avatar:all-circular-frame", "SKIP", "no [data-avatar-kind] avatars visible");
  } else {
    const ra = r2.avatars;
    const issues = [];
    if ((ra.badShapes ?? []).length > 0) issues.push(`shapes=[${ra.badShapes.slice(0, 3).join(", ")}]`);
    if ((ra.badRadii ?? []).length > 0) issues.push(`radii=[${ra.badRadii.slice(0, 3).join(", ")}]`);
    if ((ra.badFrames ?? []).length > 0) issues.push(`rectFrames=[${ra.badFrames.slice(0, 3).join(", ")}]`);
    push(
      "avatar:all-circular-frame",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `${ra.count} avatars circular (rounded-full, 0 rect frames)` : issues.join(" | "),
    );
  }

  if (!r2.accountPopover?.present) {
    push("popover:account-menu-above-trigger", "SKIP", "account-menu-popover not open");
  } else {
    const rp = r2.accountPopover;
    const issues = [];
    if (rp.placement !== "top-start") issues.push(`placement=${rp.placement || "missing"} (expect top-start)`);
    if (!(typeof rp.gapPx === "number" && rp.gapPx >= -1 && rp.gapPx <= 24)) {
      issues.push(`gapPx=${typeof rp.gapPx === "number" ? rp.gapPx.toFixed(1) : "n/a"} (expect -1..24)`);
    }
    if (!(typeof rp.leftDeltaPx === "number" && rp.leftDeltaPx <= 16)) {
      issues.push(`leftDeltaPx=${typeof rp.leftDeltaPx === "number" ? rp.leftDeltaPx.toFixed(1) : "n/a"} (expect <=16)`);
    }
    if (!rp.inViewport) issues.push("popover clipped outside viewport");
    push(
      "popover:account-menu-above-trigger",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? `top-start gap=${rp.gapPx.toFixed(1)}px leftDelta=${rp.leftDeltaPx.toFixed(1)}px inViewport=true`
        : issues.join(" | "),
    );
  }

  if (!r2.allProjectsScope?.present) {
    push("scope:all-projects-inline-stay-global", "SKIP", "global all-projects surface not visible");
  } else {
    const rs = r2.allProjectsScope;
    const issues = [];
    if (rs.scopeBefore !== "all") issues.push(`scopeBefore=${rs.scopeBefore || "missing"} (expect all)`);
    if (rs.scopeAfter !== "all") issues.push(`scopeAfter=${rs.scopeAfter || "missing"} (expect all)`);
    if ((rs.leakedSinglePanels ?? []).length > 0) {
      issues.push(`leakedSinglePanels=[${rs.leakedSinglePanels.slice(0, 3).join(", ")}]`);
    }
    if ((rs.legacyScopeControls ?? []).length > 0) {
      issues.push(`legacyScopeControls=[${rs.legacyScopeControls.slice(0, 3).join(", ")}]`);
    }
    push(
      "scope:all-projects-inline-stay-global",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? "data-scope stayed 'all' inline with 0 leaked single-project panels"
        : issues.join(" | "),
    );
  }

  // ---- Trial Polish R3 conditional DOM gates ----
  const r3 = audit.r3 ?? {};

  if (!r3.circularAvatarsBadges?.present) {
    push("r3:all-avatars-badges-circular", "SKIP", "no avatars or project/group badges visible");
  } else {
    const rb = r3.circularAvatarsBadges;
    const issues = rb.badItems ?? [];
    push(
      "r3:all-avatars-badges-circular",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? `${rb.count} avatars/project/group badges circular`
        : issues.slice(0, 4).join(" | "),
    );
  }

  if (!r3.globalBoardIa?.present) {
    push("r3:global-board-no-workflow-or-studio", "SKIP", "col2-global-board-panel not visible");
  } else {
    const rg = r3.globalBoardIa;
    const issues = [];
    if ((rg.forbiddenIds ?? []).length > 0) issues.push(`ids=[${rg.forbiddenIds.slice(0, 3).join(", ")}]`);
    if ((rg.forbiddenCopy ?? []).length > 0) issues.push(`copy=[${rg.forbiddenCopy.join(", ")}]`);
    push(
      "r3:global-board-no-workflow-or-studio",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "global board excludes workflows & creator studio" : issues.join(" | "),
    );
  }

  if (!r3.globalTeamIa?.present) {
    push("r3:global-team-sole-workflow-no-dup-collab", "SKIP", "col2-global-team-panel not visible");
  } else {
    const rt = r3.globalTeamIa;
    const issues = [];
    if (rt.dupCollabVisible) issues.push("duplicate col2-studio-group-collab visible");
    if (rt.studioVisible) issues.push("col2-studio-tool-studio visible in team");
    if (!rt.workflowsVisible) issues.push("col2-studio-tool-workflows missing from team");
    push(
      "r3:global-team-sole-workflow-no-dup-collab",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "global team uniquely hosts workflows with 0 dup collab group" : issues.join(" | "),
    );
  }

  if (!r3.switcherFooter?.present) {
    push("r3:switcher-footer-creator-and-new-project", "SKIP", "project switcher popover/sheet not open");
  } else {
    const rs = r3.switcherFooter;
    const issues = [];
    if (!rs.hasCreatorBtn || !rs.creatorText.includes("创意工作室")) {
      issues.push(`creatorBtn=${rs.hasCreatorBtn ? rs.creatorText : "missing"}`);
    }
    if (!rs.hasNewProjBtn || !rs.newProjText.includes("新建项目")) {
      issues.push(`newProjBtn=${rs.hasNewProjBtn ? rs.newProjText : "missing"}`);
    }
    if ((rs.badBadges ?? []).length > 0) {
      issues.push(`badBadges=[${rs.badBadges.slice(0, 3).join(", ")}]`);
    }
    push(
      "r3:switcher-footer-creator-and-new-project",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? `switcher footer has 创意工作室 + 新建项目, ${rs.badgeCount} badges circular`
        : issues.join(" | "),
    );
  }

  // ---- Trial Polish R5 conditional DOM gates ----
  const r5 = audit.r5 ?? {};

  if (!r5.col1Drag?.present) {
    push("r5:col1-no-collapse-btn-has-resize-handle", "SKIP", "Col 1 rail not present");
  } else {
    const c1 = r5.col1Drag;
    const issues = [];
    if (c1.hasCollapseBtn) issues.push("rail-expand-toggle still visible");
    if (!c1.hasResizeHandle) issues.push("missing col1-resize-handle");
    else if (c1.handleCursor !== "col-resize") issues.push(`handle cursor=${c1.handleCursor} (expect col-resize)`);
    push(
      "r5:col1-no-collapse-btn-has-resize-handle",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 rail-expand-toggle, col1-resize-handle col-resize" : issues.join(" | "),
    );
  }

  if (!r5.col2NonCollapsible?.present) {
    push("r5:col2-non-collapsible-resizable", "SKIP", "Col 2 panel not visible");
  } else {
    const c2 = r5.col2NonCollapsible;
    const issues = [];
    if ((c2.collapseBtns ?? []).length > 0) issues.push(`collapseBtns=[${c2.collapseBtns.slice(0, 4).join(", ")}]`);
    if (!c2.hasResizeHandle) issues.push("missing left-sidebar-resize-handle");
    else if (c2.handleCursor !== "col-resize") issues.push(`handle cursor=${c2.handleCursor} (expect col-resize)`);
    push(
      "r5:col2-non-collapsible-resizable",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 collapse/restore buttons, left-sidebar-resize-handle col-resize" : issues.join(" | "),
    );
  }

  if (!r5.commHeaderClean?.present) {
    push("r5:comm-header-only-dock-toggle", "SKIP", "comm header not visible");
  } else {
    const ch = r5.commHeaderClean;
    const issues = [];
    if ((ch.forbiddenButtons ?? []).length > 0) {
      issues.push(`forbidden=[${ch.forbiddenButtons.slice(0, 4).join(", ")}]`);
    }
    const rightIds = ch.rightButtonIds ?? [];
    if (!ch.col4Open && (rightIds.length !== 1 || rightIds[0] !== "header-tool-dock-toggle")) {
      issues.push(`rightButtons=[${rightIds.join(",")}] (expect [header-tool-dock-toggle])`);
    }
    if (ch.col4Open && rightIds.length !== 0) {
      issues.push(`rightButtonsOpen=[${rightIds.join(",")}] (expect empty)`);
    }
    push(
      "r5:comm-header-only-dock-toggle",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? ch.col4Open ? "0 forbidden buttons, 0 duplicate toggles when open" : "0 forbidden buttons, strictly 1 [◫] toggle"
        : issues.join(" | "),
    );
  }

  if (!r5.globalCommNoDiscussions?.present) {
    push("r5:global-comm-no-discussions", "SKIP", "global comm / mobile studio pages not visible");
  } else {
    const gc = r5.globalCommNoDiscussions;
    const issues = [];
    if ((gc.forbiddenEls ?? []).length > 0) issues.push(`forbiddenEls=[${gc.forbiddenEls.slice(0, 4).join(", ")}]`);
    if (gc.hasForbiddenCopy) issues.push("forbidden copy 方案讨论室 visible");
    if (gc.globalCommCol2Visible && !gc.hasGlobalDispatch) issues.push("missing col2-studio-tool-global_chat");
    push(
      "r5:global-comm-no-discussions",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 方案讨论室, 全局调度 preserved" : issues.join(" | "),
    );
  }
}
