/**
 * Pure audit evaluator for v8.0 and Trial Polish R1 conditional DOM gates.
 */
export function evaluateV8AndR1(audit, opts, push) {
  const { platform } = opts;
  // ---- v8.0 automated DOM gates ----
  const v8 = audit.v8 ?? {};
  if (!v8.composer?.present) {
    push("composer:single-plus-trigger", "SKIP", "no chat composer visible");
  } else {
    const plusCount = v8.composer.plusTriggerCount ?? 0;
    const legacy = v8.composer.legacyControls ?? [];
    const extras = v8.composer.extraLeftButtons ?? [];
    const ok = plusCount === 1 && legacy.length === 0 && extras.length === 0;
    push(
      "composer:single-plus-trigger",
      ok ? "PASS" : "FAIL",
      ok
        ? "1 [+] trigger, 0 legacy/extra controls"
        : `plus=${plusCount} legacy=[${legacy.slice(0, 3).join(", ")}] extra=[${extras.slice(0, 3).join(", ")}]`,
    );
  }

  if (!v8.outline?.present) {
    push("outline:overlay-zero-layout-shift", "SKIP", "no minimap outline visible");
  } else {
    const ol = v8.outline;
    const railPosOk = ol.railPosition === "absolute" || ol.railPosition === "fixed";
    const railWidthOk = typeof ol.railWidth === "number" && ol.railWidth <= 24;
    const shiftOk = (ol.layoutShiftPx ?? 0) <= 0.5;
    const pop = ol.popover ?? {};
    const popPosOk = !pop.visible || pop.position === "absolute" || pop.position === "fixed";
    const popBlurOk = !pop.visible || (pop.backdropFilter || "none") === "none";
    const ok = railPosOk && railWidthOk && shiftOk && popPosOk && popBlurOk;
    push(
      "outline:overlay-zero-layout-shift",
      ok ? "PASS" : "FAIL",
      `railPos=${ol.railPosition} railW=${ol.railWidth}px shift=${ol.layoutShiftPx ?? 0}px popPos=${pop.position ?? "hidden"} popBlur=${pop.backdropFilter ?? "none"}`,
    );
  }

  if (platform === "mobile") {
    const leaks = v8.mobileDesktopDockLeak ?? [];
    push(
      "mobile:no-desktop-dock-cluster",
      leaks.length === 0 ? "PASS" : "FAIL",
      leaks.length === 0 ? "0 desktop dock controls on mobile" : leaks.slice(0, 4).join(" | "),
    );
  }

  const walls = v8.exposedChipWalls ?? [];
  push(
    "filters:no-exposed-chip-wall",
    walls.length === 0 ? "PASS" : "FAIL",
    walls.length === 0 ? "0 exposed chip walls" : walls.slice(0, 4).join(" | "),
  );

  // ---- Trial Polish R1 conditional DOM gates ----
  const r1 = audit.r1 ?? {};

  if (!r1.rail?.present) {
    push("rail:minimal-top-collapse-single-avatar", "SKIP", "Col 1 R1 zones not present");
  } else {
    const rr = r1.rail;
    const issues = [];
    if (rr.toggleInZoneA) issues.push("rail-expand-toggle still in zone A");
    if (rr.toggleInZoneC) issues.push("rail-expand-toggle still in zone C");
    const ids = rr.zoneCButtonIds ?? [];
    if (ids.length !== 1 || ids[0] !== "account-menu-trigger") {
      issues.push(`zoneC=[${ids.join(",")}] (expect [account-menu-trigger])`);
    }
    if ((rr.removedBottom ?? []).length > 0) {
      issues.push(`removed=[${rr.removedBottom.slice(0, 4).join(", ")}]`);
    }
    push(
      "rail:minimal-top-collapse-single-avatar",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 rail-expand-toggle buttons, single account-menu-trigger in Zone C" : issues.join(" | "),
    );
  }

  if (!r1.board?.present) {
    push("board:done-no-fold-bar-and-hide-empty", "SKIP", "kanban board not visible");
  } else {
    const rb = r1.board;
    const issues = [];
    if ((rb.foldBars ?? []).length > 0) issues.push(`foldBars=[${rb.foldBars.slice(0, 4).join(", ")}]`);
    if (rb.completedVisible && (rb.completedCardCount ?? 0) === 0) {
      issues.push("kanban-column-completed visible with 0 cards");
    }
    push(
      "board:done-no-fold-bar-and-hide-empty",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? `0 fold bars, completedVisible=${Boolean(rb.completedVisible)} cards=${rb.completedCardCount ?? 0}`
        : issues.join(" | "),
    );
  }

  if (!r1.docs?.present) {
    push("docs:single-filter-and-default-collapsed", "SKIP", "col2-docs-panel not visible");
  } else {
    const rd = r1.docs;
    const issues = [];
    if ((rd.legacyFilters ?? []).length > 0) issues.push(`legacyFilters=[${rd.legacyFilters.slice(0, 4).join(", ")}]`);
    if (!rd.hasSearchInput) issues.push("missing search input");
    if (!rd.hasLedgersToggle) issues.push("missing col2-docs-group-ledgers-toggle");
    if ((rd.missingAriaExpanded ?? []).length > 0) issues.push(`missing aria-expanded=[${rd.missingAriaExpanded.slice(0, 3).join(", ")}]`);
    if (!rd.searchValue && (rd.expandedCount ?? 0) > 1) {
      issues.push(`expandedCount=${rd.expandedCount} (expect <= 1 when search empty)`);
    }
    push(
      "docs:single-filter-and-default-collapsed",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `single search input, expanded=${rd.expandedCount ?? 0}/${rd.toggleCount ?? 0}` : issues.join(" | "),
    );
  }

  if (!r1.preview?.present) {
    push("preview:col2-artifacts-only", "SKIP", "col2-preview-panel not visible");
  } else {
    const rp = r1.preview;
    const issues = [];
    if ((rp.legacyControls ?? []).length > 0) issues.push(`legacyControls=[${rp.legacyControls.slice(0, 4).join(", ")}]`);
    if ((rp.invalidGroups ?? []).length > 0) issues.push(`invalidGroups=[${rp.invalidGroups.join(", ")}]`);
    if ((rp.groupCount ?? 0) === 0 && !rp.emptyVisible) issues.push("neither artifact groups nor empty state visible");
    push(
      "preview:col2-artifacts-only",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `groups=${rp.groupCount ?? 0}, empty=${Boolean(rp.emptyVisible)}` : issues.join(" | "),
    );
  }

  if (!r1.inbox?.present) {
    push("inbox:zero-working-and-empty-groups", "SKIP", "inbox not visible");
  } else {
    const ri = r1.inbox;
    const issues = [];
    if ((ri.forbidden ?? []).length > 0) issues.push(`forbidden=[${ri.forbidden.slice(0, 4).join(", ")}]`);
    if ((ri.emptyGroups ?? []).length > 0) issues.push(`emptyGroups=[${ri.emptyGroups.slice(0, 4).join(", ")}]`);
    push(
      "inbox:zero-working-and-empty-groups",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 working/waiting groups, 0 empty groups" : issues.join(" | "),
    );
  }

  if (!r1.chat?.present) {
    push("chat:40px-avatar-bot-badge-right-expand", "SKIP", "chat member list not visible");
  } else {
    const rc = r1.chat;
    const issues = [];
    if ((rc.memberHeadings ?? []).length > 0) issues.push(`headings=[${rc.memberHeadings.slice(0, 3).join(", ")}]`);
    if ((rc.badAvatarSizes ?? []).length > 0) issues.push(`avatarSizes=[${rc.badAvatarSizes.slice(0, 3).join(", ")}]`);
    if ((rc.badBotBadges ?? []).length > 0) issues.push(`botBadges=[${rc.badBotBadges.slice(0, 3).join(", ")}]`);
    if ((rc.badExpandPositions ?? []).length > 0) issues.push(`expandPos=[${rc.badExpandPositions.slice(0, 3).join(", ")}]`);
    if ((rc.visibleRestingExpand ?? []).length > 0) issues.push(`restingExpand=[${rc.visibleRestingExpand.slice(0, 3).join(", ")}]`);
    push(
      "chat:40px-avatar-bot-badge-right-expand",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `${rc.memberRowCount} member rows verified (40px, bot badge BL, right hover expand)` : issues.join(" | "),
    );
  }
}
