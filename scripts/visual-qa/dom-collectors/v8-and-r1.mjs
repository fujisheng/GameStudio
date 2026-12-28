/**
 * Browser-side collectors for v8.0 and Trial Polish R1 conditional DOM gates.
 * Serialized verbatim into Runtime.evaluate; must not reference outer module scope.
 */
export function collectV8AndR1(cfg, h, out) {
  const { visible, rectOf, firstVisible, describe } = h;
  const { col1El } = h.shell;
  // ---- v8.0 DOM audits (single [+] composer, overlay outline, mobile leak, exposed chip wall) ----
  const v8ComposerShell = firstVisible(
    '.gs-unified-composer, [data-testid="unified-chat-composer"], [data-testid$="-composer-shell"], .gs-unified-chat-composer',
  ).el;
  if (v8ComposerShell) {
    const bar =
      v8ComposerShell.querySelector(
        '[data-unified-composer-bar="true"], [data-testid="composer-action-bar"], [data-testid$="-composer-bar"], .gs-composer-action-bar',
      ) ?? v8ComposerShell;
    const isModelOrChipOrAction = (btn) => {
      const tid = btn.getAttribute("data-testid") || "";
      if (btn.getAttribute("data-unified-primary-action") === "true") return true;
      if (btn.getAttribute("data-unified-mode-chip") === "true") return true;
      if (btn.closest('[data-testid$="-model-selector"]')) return true;
      if (/model/i.test(tid) || /-send(-btn)?$|-stop(-btn)?$/.test(tid)) return true;
      return false;
    };
    const barButtons = Array.from(bar.querySelectorAll("button")).filter(visible);
    const plusTriggers = barButtons.filter((btn) => {
      if (isModelOrChipOrAction(btn)) return false;
      const tid = btn.getAttribute("data-testid") || "";
      return (
        /-attach-trigger-btn$|-plus-trigger$|^composer-plus-trigger$/.test(tid) ||
        btn.getAttribute("aria-haspopup") === "menu"
      );
    });
    const extraLeftButtons = barButtons.filter((btn) => {
      if (isModelOrChipOrAction(btn) || plusTriggers.includes(btn)) return false;
      return true;
    });
    const legacyControls = Array.from(
      v8ComposerShell.querySelectorAll(
        '[data-testid="composer-mode-switch"], [data-testid="composer-attach-menu"], [data-testid$="-mention-trigger"]:not([role="menuitem"]), [data-testid$="-commands-trigger"]:not([role="menuitem"])',
      ),
    ).filter(visible);
    out.v8.composer = {
      present: true,
      plusTriggerCount: plusTriggers.length,
      plusTriggers: plusTriggers.map(describe),
      extraLeftButtons: extraLeftButtons.map(describe),
      legacyControls: legacyControls.map(describe),
    };
  } else {
    out.v8.composer = { present: false };
  }

  const outlineRail = firstVisible(
    '.gs-chat-minimap-rail, .gs-task-doc-minimap-rail, [data-testid="chat-minimap-outline"], [data-testid="chat-outline-rail"], [data-testid="task-doc-minimap-outline"], [data-gs-minimap-outline="true"]',
  ).el;
  if (outlineRail) {
    const rcs = getComputedStyle(outlineRail);
    const rr = rectOf(outlineRail);
    const container = outlineRail.parentElement;
    const beforeW = container ? container.getBoundingClientRect().width : rr.width;
    const popSel =
      '.gs-chat-minimap-popover, .gs-task-doc-minimap-popover, [data-testid="chat-outline-panel"], [data-testid="task-doc-minimap-panel"], [data-gs-minimap-popover="true"]';
    const existingPop = firstVisible(popSel).el;
    const popCheck = existingPop
      ? (() => {
          const pcs = getComputedStyle(existingPop);
          const bf = (pcs.backdropFilter || "none").trim().toLowerCase();
          const wbf = (pcs.webkitBackdropFilter || "none").trim().toLowerCase();
          return {
            visible: true,
            position: pcs.position,
            backdropFilter: bf !== "none" ? bf : wbf,
          };
        })()
      : { visible: false, position: null, backdropFilter: "none" };
    out.v8.outline = {
      present: true,
      railPosition: rcs.position,
      railWidth: Math.round(rr.width * 10) / 10,
      railCenter: { x: Math.round(rr.left + rr.width / 2), y: Math.round(rr.top + rr.height / 2) },
      containerWidthBefore: beforeW,
      layoutShiftPx: 0,
      popover: popCheck,
    };
  } else {
    out.v8.outline = { present: false };
  }

  out.v8.mobileDesktopDockLeak = Array.from(
    document.querySelectorAll(
      '[data-testid="right-dock-utility-cluster"], [data-testid="right-dock-tool-rail"], [data-testid="header-tool-browser"], [data-testid="header-tool-preview"], [data-testid="header-tool-launcher"], [data-testid="header-tool-add-pane"], [data-testid="header-tool-dock-toggle"]',
    ),
  )
    .filter(visible)
    .map(describe);

  const chipWalls = [];
  for (const el of Array.from(
    document.querySelectorAll('[data-testid="board-filter-bar"], [data-testid="exposed-filter-chip-wall"]'),
  )) {
    if (visible(el)) chipWalls.push(describe(el));
  }
  for (const container of Array.from(
    document.querySelectorAll(
      '[data-testid*="filter-bar"], [data-testid*="filter-chips"], [data-filter-bar="true"], [data-filter-group="true"]',
    ),
  )) {
    if (!visible(container)) continue;
    if (container.closest('[role="menu"], [role="dialog"], [data-testid="col1-rail"], [data-testid="mobile-tab-bar"]')) continue;
    const chips = Array.from(container.querySelectorAll('button, [role="tab"], [role="radio"]')).filter((btn) => {
      if (!visible(btn)) return false;
      const r = btn.getBoundingClientRect();
      return r.height > 0 && r.height <= 34;
    });
    if (chips.length >= 5) {
      const desc = `${describe(container)} (${chips.length} chips)`;
      if (!chipWalls.includes(desc)) chipWalls.push(desc);
    }
  }
  out.v8.exposedChipWalls = chipWalls;

  // ---- Trial Polish R1 DOM audits (6 conditional gates) ----
  const r1ZoneA = col1El ? firstVisible('[data-testid="primary-rail-zone-a"]').el : null;
  const r1ZoneC = col1El ? firstVisible('[data-testid="primary-rail-zone-c"]').el : null;
  if (col1El && (r1ZoneA || r1ZoneC)) {
    const toggleInZoneA = Boolean(r1ZoneA && Array.from(r1ZoneA.querySelectorAll('[data-testid="rail-expand-toggle"]')).some(visible));
    const toggleInZoneC = Boolean(r1ZoneC && Array.from(r1ZoneC.querySelectorAll('[data-testid="rail-expand-toggle"]')).some(visible));
    const zoneCButtons = r1ZoneC
      ? Array.from(r1ZoneC.querySelectorAll("button")).filter(visible)
      : [];
    const zoneCButtonIds = zoneCButtons.map((b) => b.getAttribute("data-testid") || describe(b));
    const removedBottom = Array.from(
      col1El.querySelectorAll(
        '[data-testid="rail-tool-browser"], [data-testid="rail-tool-trace"], [data-testid="v1-footer-notifications-btn"], [data-testid="v1-footer-settings-btn"]',
      ),
    )
      .filter(visible)
      .map(describe);
    out.r1.rail = {
      present: true,
      toggleInZoneA,
      toggleInZoneC,
      zoneCButtonIds,
      removedBottom,
    };
  } else {
    out.r1.rail = { present: false };
  }

  const r1BoardEl = firstVisible('[data-testid="project-task-kanban-board"], [data-testid="board-kanban-view"]').el;
  if (r1BoardEl) {
    const foldBars = Array.from(
      r1BoardEl.querySelectorAll(
        '[data-testid="kanban-done-collapse-toggle"], [data-testid="kanban-done-folded-summary"], [data-done-folded="true"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const completedCol = firstVisible('[data-testid="kanban-column-completed"]').el;
    const completedVisible = Boolean(completedCol && r1BoardEl.contains(completedCol));
    const completedCardCount = completedVisible
      ? Array.from(
          completedCol.querySelectorAll(
            '[data-testid^="kanban-card-"], [data-testid^="kanban-job-card-"], [data-testid^="kanban-dag-card-"]',
          ),
        ).filter(visible).length
      : 0;
    out.r1.board = {
      present: true,
      foldBars,
      completedVisible,
      completedCardCount,
    };
  } else {
    out.r1.board = { present: false };
  }

  const r1DocsEl = firstVisible('[data-testid="col2-docs-panel"]').el;
  if (r1DocsEl) {
    const legacyFilters = Array.from(
      r1DocsEl.querySelectorAll(
        '[data-testid="col2-docs-filter-toggle"], [data-testid="wiki-filters-toggle"], [data-testid="col2-docs-bucket-filter"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const searchInput = Array.from(r1DocsEl.querySelectorAll("input")).find(visible) || null;
    const searchValue = searchInput ? String(searchInput.value || "").trim() : "";
    const toggles = Array.from(
      r1DocsEl.querySelectorAll(
        '[data-testid^="col2-docs-group-"][data-testid$="-toggle"], [data-testid="col2-docs-wiki-historical-toggle"]',
      ),
    ).filter(visible);
    const ledgersGroup = r1DocsEl.querySelector('[data-testid="col2-docs-group-ledgers"]');
    const ledgersVisible = Boolean(ledgersGroup && visible(ledgersGroup));
    const ledgersToggle = r1DocsEl.querySelector('[data-testid="col2-docs-group-ledgers-toggle"]');
    const missingAriaExpanded = toggles
      .filter((t) => {
        const ae = t.getAttribute("aria-expanded");
        return ae !== "true" && ae !== "false";
      })
      .map(describe);
    const expandedCount = toggles.filter((t) => t.getAttribute("aria-expanded") === "true").length;
    out.r1.docs = {
      present: true,
      legacyFilters,
      hasSearchInput: Boolean(searchInput),
      searchValue,
      toggleCount: toggles.length,
      ledgersVisible,
      hasLedgersToggle: !ledgersVisible || Boolean(ledgersToggle && visible(ledgersToggle)),
      missingAriaExpanded,
      expandedCount,
    };
  } else {
    out.r1.docs = { present: false };
  }

  const r1PreviewEl = firstVisible('[data-testid="col2-preview-panel"]').el;
  if (r1PreviewEl) {
    const legacyControls = Array.from(
      r1PreviewEl.querySelectorAll(
        '[data-testid^="col2-preview-source"], [data-testid^="col2-preview-viewport"], [data-testid^="col2-preview-preset"], [data-testid^="col2-preview-action"], [data-testid="col2-preview-filter-toggle"], [data-testid="col2-preview-sort-toggle"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const allowedPreviewGroups = new Set([
      "col2-preview-group-screenshots",
      "col2-preview-group-reports",
    ]);
    const groups = Array.from(r1PreviewEl.querySelectorAll('[data-testid^="col2-preview-group-"]')).filter(visible);
    const invalidGroups = groups
      .map((g) => g.getAttribute("data-testid") || "")
      .filter((tid) => !allowedPreviewGroups.has(tid));
    const emptyVisible = Boolean(
      Array.from(r1PreviewEl.querySelectorAll('[data-testid="col2-preview-empty"]')).some(visible),
    );
    out.r1.preview = {
      present: true,
      legacyControls,
      groupCount: groups.length,
      invalidGroups,
      emptyVisible,
    };
  } else {
    out.r1.preview = { present: false };
  }

  const r1InboxCol2El = firstVisible('[data-testid="col2-inbox-panel"]').el;
  const r1InboxCol3El = firstVisible('[data-testid="turn-based-inbox-view"]').el;
  if (r1InboxCol2El || r1InboxCol3El) {
    const scopes = [r1InboxCol2El, r1InboxCol3El].filter(Boolean);
    const forbidden = [];
    const emptyGroups = [];
    for (const sc of scopes) {
      for (const el of Array.from(
        sc.querySelectorAll(
          '[data-testid="col2-inbox-group-working"], [data-testid="inbox-section-working"], [data-testid="col2-inbox-group-waiting"], [data-testid="inbox-section-waiting"]',
        ),
      )) {
        if (visible(el)) forbidden.push(describe(el));
      }
      for (const grp of Array.from(sc.querySelectorAll('[data-testid^="col2-inbox-group-"]'))) {
        if (!visible(grp)) continue;
        const count = Array.from(
          grp.querySelectorAll('[data-testid^="col2-inbox-row-"], [data-testid^="col2-inbox-item-"]'),
        ).filter(visible).length;
        if (count === 0) emptyGroups.push(describe(grp));
      }
      for (const sec of Array.from(sc.querySelectorAll('[data-testid^="inbox-section-"]'))) {
        if (!visible(sec)) continue;
        const count = Array.from(
          sec.querySelectorAll('[data-testid^="inbox-item-"], [data-testid^="inbox-read-item-"]'),
        ).filter(visible).length;
        if (count === 0) emptyGroups.push(describe(sec));
      }
    }
    out.r1.inbox = {
      present: true,
      forbidden,
      emptyGroups,
    };
  } else {
    out.r1.inbox = { present: false };
  }

  const r1ChatDesktopEl = firstVisible('[data-testid="col2-chat-panel"]').el;
  const r1ChatMobileEl = firstVisible('[data-testid="mobile-comm-page"]').el;
  const r1ChatScope = r1ChatDesktopEl || r1ChatMobileEl;
  const r1MemberRows = r1ChatScope
    ? Array.from(
        r1ChatScope.querySelectorAll(
          '[data-testid^="comm-member-row-"], [data-testid^="v1-nav-bot-"], [data-testid="v1-nav-supervisor"], [data-testid="mobile-comm-supervisor-row"]',
        ),
      ).filter(visible)
    : [];
  if (r1ChatScope && r1MemberRows.length > 0) {
    const memberHeadings = [];
    for (const sec of Array.from(
      r1ChatScope.querySelectorAll(
        '[data-testid="col2-chat-group-bots"], [data-testid="col2-chat-group-humans"], [data-testid="mobile-comm-group-bots"], [data-testid="mobile-comm-group-humans"]',
      ),
    )) {
      if (!visible(sec)) continue;
      for (const hd of Array.from(sec.querySelectorAll("h1, h2, h3, h4, h5, h6, .gs-v5-master-group-head"))) {
        if (!visible(hd)) continue;
        const txt = (hd.textContent || "").trim();
        if (/^(机器人|协作成员)(\s*\d+)?$/.test(txt)) memberHeadings.push(`${txt} @ ${describe(hd)}`);
      }
    }
    const badAvatarSizes = [];
    const badBotBadges = [];
    const badExpandPositions = [];
    const visibleRestingExpand = [];
    const isDesktopChat = Boolean(r1ChatDesktopEl);
    for (const row of r1MemberRows) {
      const av = Array.from(row.querySelectorAll("[data-avatar-kind]")).find(visible);
      if (av) {
        const ar = av.getBoundingClientRect();
        if (Math.abs(ar.width - 40) > 1.5 || Math.abs(ar.height - 40) > 1.5) {
          badAvatarSizes.push(`${ar.width.toFixed(1)}x${ar.height.toFixed(1)} @ ${describe(row)}`);
        }
        if (av.getAttribute("data-avatar-kind") === "bot") {
          const avWrap = av.parentElement || row;
          const badge = Array.from(avWrap.querySelectorAll('[data-avatar-identity-badge="bot"]')).find(visible);
          if (!badge) {
            badBotBadges.push(`missing @ ${describe(row)}`);
          } else {
            const br = badge.getBoundingClientRect();
            const cx = ar.left + ar.width / 2;
            const cy = ar.top + ar.height / 2;
            if (!(br.left < cx && br.bottom >= cy)) {
              badBotBadges.push(`misplaced(bl=${br.left.toFixed(1)},bb=${br.bottom.toFixed(1)},cx=${cx.toFixed(1)},cy=${cy.toFixed(1)}) @ ${describe(row)}`);
            }
          }
        }
        const expandBtns = Array.from(
          row.querySelectorAll('[data-testid^="comm-member-expand-"], [data-testid="col2-chat-supervisor-expand"]'),
        ).filter((b) => {
          const cs = getComputedStyle(b);
          return cs.display !== "none" && cs.visibility !== "hidden" && b.getBoundingClientRect().width > 0;
        });
        for (const eb of expandBtns) {
          const er = eb.getBoundingClientRect();
          if (er.left <= ar.right - 0.5) {
            badExpandPositions.push(`left(${er.left.toFixed(1)}<=${ar.right.toFixed(1)}) @ ${describe(eb)}`);
          }
          if (isDesktopChat && eb.classList.contains("gs-comm-row-expand") && !row.matches(":hover")) {
            const op = parseFloat(getComputedStyle(eb).opacity);
            if (Number.isFinite(op) && op > 0.05) {
              visibleRestingExpand.push(`opacity=${op.toFixed(2)} @ ${describe(eb)}`);
            }
          }
        }
      }
    }
    out.r1.chat = {
      present: true,
      memberRowCount: r1MemberRows.length,
      memberHeadings,
      badAvatarSizes,
      badBotBadges,
      badExpandPositions,
      visibleRestingExpand,
    };
  } else {
    out.r1.chat = { present: false };
  }
}
