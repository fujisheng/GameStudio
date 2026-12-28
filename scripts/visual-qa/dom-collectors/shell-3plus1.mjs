/**
 * Browser-side collectors for 3+1 spatial shell layout and Scheme A dock rail.
 * Serialized verbatim into Runtime.evaluate; must not reference outer module scope.
 */
export function collectThreePlusOneShell(cfg, h, out) {
  const { visible, rectOf, firstVisible, describe, probe, rootCs } = h;
  // ---- v7.0 3+1 static DOM audits (before interactive [+] launcher probe) ----
  const shellEl = firstVisible('[data-testid="gs-shell"], [data-3plus1-shell="true"], [data-testid="spatial-shell-v5"]').el;
  const col1El = firstVisible(
    '[data-testid="col1-rail"], [data-3plus1-col="1"], [data-testid="primary-icon-rail"], [data-v5-col1="true"], [data-testid="desktop-sidebar"][data-3plus1-rail="true"]',
  ).el;
  const col2El = firstVisible('[data-testid="col2-list"], [data-3plus1-col="2"], [data-testid="col2-domain-host"], [data-v5-col2="true"]').el;
  const col3CanvasEl = firstVisible('[data-testid="col3-canvas"], [data-3plus1-col="3"]').el;
  const col3ScopeEl =
    col3CanvasEl ??
    firstVisible('[data-testid="gs-shell"] [data-testid="workspace-outlet"], [data-3plus1-shell="true"] [data-testid="workspace-outlet"]').el;
  const col4El = firstVisible(
    '[data-testid="col4-dock"], [data-testid="execution-inspector-drawer"][data-right-dock="true"], [data-testid="right-dock"], [data-right-dock="true"]',
  ).el;
  const col4OpenAttr = shellEl ? shellEl.getAttribute("data-col4-open") : null;
  const col4Open = col4OpenAttr === "true" || (col4OpenAttr === null && Boolean(col4El));
  const col1Expanded = Boolean(
    col1El &&
      (col1El.getAttribute("data-expanded") === "true" ||
        col1El.getAttribute("data-col1-mode") === "expanded"),
  );

  if (col1El) {
    const r = rectOf(col1El);
    const mode = col1El.getAttribute("data-col1-mode") || (col1Expanded ? "expanded" : "rail");
    const scrollHeight = col1El.scrollHeight;
    const clientHeight = col1El.clientHeight;
    out.threePlusOne.col1 = {
      present: true,
      rect: r,
      expanded: col1Expanded,
      mode,
      scrollHeight,
      clientHeight,
      overflowY: scrollHeight > clientHeight + 1,
      col4Open,
    };
  } else {
    out.threePlusOne.col1 = { present: false };
  }

  if (col3ScopeEl) {
    const col3Rect = rectOf(col3ScopeEl);
    const nestedEls = new Set();
    const explicitNestedSelector = [
      ".gs-wiki-sidebar",
      ".gs-v2-reports-aside",
      ".gs-v2-wiki-aside",
      ".gs-split-aside",
      ".gs-split-aside-wide",
      '[data-testid="v1-settings-sidebar"]',
      '[data-nested-sidebar="true"]',
      '[data-testid="nested-sidebar"]',
      '[data-testid="reports-inner-sidebar"]',
      '[data-testid="wiki-inner-sidebar"]',
      '[data-testid="capabilities-inner-sidebar"]',
      '[data-testid="discussions-inner-sidebar"]',
      ".gs-split-grid > aside",
      ".gs-discussions-grid > aside",
      ".gs-chats-grid > aside",
    ].join(", ");
    const allowedAsideSelector =
      '[data-testid="task-report-annotations-sidebar"], [data-testid="wiki-annotations-sidebar"], [data-col3-allowed-aside="true"]';
    for (const el of Array.from(col3ScopeEl.querySelectorAll(explicitNestedSelector))) {
      if (!visible(el)) continue;
      if (el.closest('[role="dialog"], [role="menu"]')) continue;
      if (el.closest('[data-testid="col4-dock"], [data-right-dock="true"]')) continue;
      nestedEls.add(el);
    }
    for (const el of Array.from(col3ScopeEl.querySelectorAll("aside, nav"))) {
      if (nestedEls.has(el) || !visible(el)) continue;
      if (el.closest('[role="dialog"], [role="menu"]')) continue;
      if (el.closest('[data-testid="col4-dock"], [data-right-dock="true"]')) continue;
      if (el.matches(allowedAsideSelector) || el.closest(allowedAsideSelector)) continue;
      const r = el.getBoundingClientRect();
      if (
        r.left <= col3Rect.left + 40 &&
        r.width >= 160 &&
        r.width <= 380 &&
        r.height >= 260 &&
        r.width < col3Rect.width * 0.55
      ) {
        nestedEls.add(el);
      }
    }
    const col2Rect = col2El ? rectOf(col2El) : null;
    out.threePlusOne.col2 = {
      shellPresent: true,
      col2Visible: Boolean(col2El),
      col2Width: col2Rect ? col2Rect.width : null,
      nestedSidebars: Array.from(nestedEls).map(describe),
    };
  } else {
    out.threePlusOne.col2 = { shellPresent: false, col2Visible: false, col2Width: null, nestedSidebars: [] };
  }

  if (col3CanvasEl) {
    out.threePlusOne.col3 = {
      present: true,
      rect: rectOf(col3CanvasEl),
      col4Open,
      col1Expanded,
    };
  } else {
    out.threePlusOne.col3 = { present: false };
  }

  const desktopShell = document.documentElement.getAttribute("data-desktop-shell") || "";
  const desktopPlatform = document.documentElement.getAttribute("data-desktop-platform") || "";
  const isNonMacElectron = desktopShell === "electron" && desktopPlatform !== "darwin";
  const col3HeaderEl = firstVisible(
    '[data-testid="col3-header"], .gs-col3-header, .gs-v5-col3-header, [data-testid="board-page-header"], [data-v2-page-header="true"], .gs-v2-page-header',
  ).el;
  const col4HeaderEl = firstVisible(
    '[data-testid="col4-header"], .gs-col4-header, .gs-v5-col4-header, [data-testid="right-dock-tab-bar"], .gs-v3-dock-header',
  ).el;
  if (isNonMacElectron && (col3HeaderEl || col4HeaderEl)) {
    const rawInset = rootCs.getPropertyValue("--gs-nonmac-electron-inset-r").trim();
    let insetVarPx = parseFloat(rawInset);
    if (!Number.isFinite(insetVarPx)) {
      probe.style.width = "";
      probe.style.width = rawInset;
      insetVarPx = parseFloat(getComputedStyle(probe).width) || 0;
    }
    const maxBtnRight = (hdr) => {
      if (!hdr) return null;
      const btns = Array.from(hdr.querySelectorAll('button, [role="button"]')).filter(
        (b) => visible(b) && !b.closest('[role="menu"], [role="dialog"]'),
      );
      if (btns.length === 0) return null;
      return Math.max(...btns.map((b) => b.getBoundingClientRect().right));
    };
    out.threePlusOne.winInset = {
      applicable: true,
      desktopShell,
      desktopPlatform,
      insetVarPx,
      col4Open,
      col3PaddingRight: col3HeaderEl ? parseFloat(getComputedStyle(col3HeaderEl).paddingRight) || 0 : null,
      col3MaxBtnRight: maxBtnRight(col3HeaderEl),
      col4PaddingRight: col4HeaderEl ? parseFloat(getComputedStyle(col4HeaderEl).paddingRight) || 0 : null,
      col4MaxBtnRight: maxBtnRight(col4HeaderEl),
      col4Width: col4El ? col4El.getBoundingClientRect().width : null,
    };
  } else {
    out.threePlusOne.winInset = { applicable: false };
  }
  h.shell = { shellEl, col1El, col2El, col3CanvasEl, col3ScopeEl, col4El, col4Open, col1Expanded };
}

export function collectDockSchemeA(cfg, h, out) {
  const { visible, rectOf, firstVisible, describe } = h;
  const { shellEl, col1El, col3CanvasEl, col4El, col4Open } = h.shell;
  // ---- R4 Scheme A static DOM audit (single toggle collapsed + 36px A-class tool rail expanded) ----
  const isThreePlusOneShell = Boolean(col1El || col3CanvasEl || shellEl);
  if (isThreePlusOneShell) {
    const legacyHeaderBtns = Array.from(
      document.querySelectorAll(
        '[data-testid="header-tool-browser"], [data-testid="header-tool-preview"], [data-testid="header-tool-add-pane"], [data-testid="header-tool-launcher"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const col3ToggleEls = Array.from(
      document.querySelectorAll('[data-testid="header-tool-dock-toggle"]'),
    ).filter(visible);
    const col3ToggleHasDigits = col3ToggleEls.some((el) => /\d/.test((el.textContent || "").trim()));
    const railEl = firstVisible('[data-testid="right-dock-tool-rail"]').el;
    const railRect = railEl ? rectOf(railEl) : null;
    const col4Rect = col4El ? rectOf(col4El) : null;
    const col4HdrEl = col4El
      ? firstVisible('[data-testid="right-dock-tab-bar"], [data-testid="col4-header"], .gs-v5-col4-header, .gs-col4-header').el
      : null;
    const col4HdrRect = col4HdrEl ? rectOf(col4HdrEl) : null;
    const col4HdrHasLauncher = Boolean(
      col4HdrEl &&
        Array.from(
          col4HdrEl.querySelectorAll(
            '[data-testid="header-tool-add-pane"], [data-testid="header-tool-launcher"], [data-testid="right-dock-tool-launcher"]',
          ),
        ).some(visible),
    );
    const ALLOWED_A_CLASS_KINDS = new Set(["browser", "game_preview", "connectors"]);
    const BANNED_B_CLASS_RE = /trace|project_overview|global_queue|needs_you_queue|执行轨迹|运行中控台|全局队列|待我拍板/i;
    const railButtons = railEl
      ? Array.from(railEl.querySelectorAll('button, [role="button"]')).filter(visible)
      : [];
    const railKinds = railButtons.map((btn) => ({
      kind: btn.getAttribute("data-tool-kind") || "",
      label: btn.getAttribute("aria-label") || (btn.textContent || "").trim(),
      testId: btn.getAttribute("data-testid") || "",
    }));
    const railBadKinds = railKinds.filter(
      (item) =>
        (item.kind && !ALLOWED_A_CLASS_KINDS.has(item.kind) && !item.testId.includes("-plugin-")) ||
        BANNED_B_CLASS_RE.test(`${item.kind} ${item.label} ${item.testId}`),
    );
    const emptyEl = firstVisible('[data-testid="right-dock-empty"]').el;
    const emptyBadCards = emptyEl
      ? Array.from(
          emptyEl.querySelectorAll(
            '[data-testid="right-dock-empty-open-trace"], [data-testid="right-dock-empty-open-overview"], [data-testid="right-dock-empty-open-queue"], [data-testid="right-dock-empty-open-needs-you"]',
          ),
        )
          .filter(visible)
          .map(describe)
      : [];
    const DIRECTIONAL_RE = /展开右侧|展开右侧栏|收起右侧栏|右侧栏|右栏/;
    const directionalHits = [];
    for (const el of [...col3ToggleEls, ...(col4El ? [col4El] : []), ...(railEl ? [railEl] : []), ...(emptyEl ? [emptyEl] : [])]) {
      const aria = el.getAttribute("aria-label") || "";
      if (DIRECTIONAL_RE.test(aria)) directionalHits.push(`aria="${aria}" @ ${describe(el)}`);
      for (const b of Array.from(el.querySelectorAll('button, [role="tablist"]')).filter(visible)) {
        const ba = b.getAttribute("aria-label") || "";
        const bt = b.getAttribute("title") || "";
        if (DIRECTIONAL_RE.test(ba) || DIRECTIONAL_RE.test(bt)) {
          directionalHits.push(`"${ba || bt}" @ ${describe(b)}`);
        }
      }
    }
    out.threePlusOne.dockSchemeA = {
      present: true,
      col4Open,
      legacyHeaderBtns,
      col3ToggleCount: col3ToggleEls.length,
      col3ToggleHasDigits,
      railVisible: Boolean(railEl),
      railWidth: railRect ? railRect.width : null,
      railTopBelowHeader: Boolean(railRect && col4HdrRect && railRect.top >= col4HdrRect.bottom - 1),
      railFlushRight: Boolean(railRect && col4Rect && Math.abs(railRect.right - col4Rect.right) <= 2),
      railCount: railButtons.length,
      railBadKinds,
      col4HdrHasLauncher,
      emptyBadCards,
      directionalHits,
    };
  } else {
    out.threePlusOne.dockSchemeA = { present: false };
  }
}
