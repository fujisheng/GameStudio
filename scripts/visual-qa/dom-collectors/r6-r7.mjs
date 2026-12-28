/**
 * Browser-side collectors for Trial Polish R6 and R7 conditional DOM gates.
 * Serialized verbatim into Runtime.evaluate; must not reference outer module scope.
 */
export async function collectR6R7(cfg, h, out) {
  const { visible, firstVisible, describe } = h;
  // ---- Trial Polish R6 conditional DOM collectors ----
  const r6ScrollbarThumbVar = getComputedStyle(document.documentElement)
    .getPropertyValue("--gs-scrollbar-thumb")
    .trim();
  const hasR6Shell = Boolean(
    r6ScrollbarThumbVar || document.documentElement.hasAttribute("data-r6-audit"),
  );
  const readAppRegion = (el) => {
    const cs = getComputedStyle(el);
    return (cs.getPropertyValue("-webkit-app-region") || cs.webkitAppRegion || cs.appRegion || "")
      .trim()
      .toLowerCase();
  };

  if (window.innerWidth >= 1024 && hasR6Shell) {
    const hdrEls = Array.from(
      document.querySelectorAll(
        '.gs-v5-col3-header, .gs-v2-page-header, [data-v2-page-header="true"], .gs-unified-chat-header, .gs-v5-master-header, .gs-v3-dock-header, .gs-v5-col4-header',
      ),
    ).filter(visible);
    if (hdrEls.length > 0) {
      const nonDragHeaders = [];
      const nonNoDragControls = [];
      for (const hdr of hdrEls) {
        if (readAppRegion(hdr) !== "drag") {
          nonDragHeaders.push(describe(hdr));
        }
        const ctrls = Array.from(
          hdr.querySelectorAll(
            'button, a, input, textarea, select, [role="button"], [role="tab"], [role="separator"], [data-resize-handle], [data-testid*="resize-handle"]',
          ),
        ).filter(visible);
        for (const ctrl of ctrls) {
          if (readAppRegion(ctrl) !== "no-drag") {
            nonNoDragControls.push(describe(ctrl));
          }
        }
      }
      out.r6.topbarDrag = {
        present: true,
        headerCount: hdrEls.length,
        nonDragHeaders,
        nonNoDragControls,
      };
    } else {
      out.r6.topbarDrag = { present: false };
    }
  } else {
    out.r6.topbarDrag = { present: false };
  }

  if (hasR6Shell) {
    let has5pxRule = false;
    let hasScrollingStateRule = false;
    const walkRules = (rules) => {
      if (!rules) return;
      for (const rule of Array.from(rules)) {
        const text = rule.cssText || "";
        const sel = rule.selectorText || "";
        if (sel.includes("::-webkit-scrollbar") && !sel.includes("thumb") && !sel.includes("button") && !sel.includes("track") && !sel.includes("corner") && /5px/.test(text)) {
          has5pxRule = true;
        }
        if (sel.includes("data-gs-scrolling") || text.includes('data-gs-scrolling="true"')) {
          hasScrollingStateRule = true;
        }
        if (rule.cssRules) walkRules(rule.cssRules);
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        walkRules(sheet.cssRules);
      } catch {
        // Ignore inaccessible cross-origin sheets
      }
    }
    out.r6.autoHideScrollbar = {
      present: true,
      hasThumbVar: Boolean(r6ScrollbarThumbVar),
      has5pxRule,
      hasScrollingStateRule,
    };
  } else {
    out.r6.autoHideScrollbar = { present: false };
  }

  const r6ModalEl = firstVisible(".gs-modal-fixed-height, .gs-modal-fixed-height-wizard").el;
  if (r6ModalEl) {
    const r1 = r6ModalEl.getBoundingClientRect();
    let heightDelta = 0;
    const probeTabs = Array.from(r6ModalEl.querySelectorAll("[data-r6-modal-tab-probe]")).filter(visible);
    if (probeTabs.length >= 2) {
      probeTabs[1].click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r2 = r6ModalEl.getBoundingClientRect();
      heightDelta = Math.abs(r2.height - r1.height);
      probeTabs[0].click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    const hasScrollBody = Array.from(r6ModalEl.querySelectorAll("*")).some((node) => {
      if (!visible(node)) return false;
      const oy = getComputedStyle(node).overflowY;
      return oy === "auto" || oy === "scroll";
    });
    out.r6.fixedHeightModal = {
      present: true,
      heightPx: r1.height,
      viewportH: window.innerHeight,
      hasScrollBody,
      heightDelta,
      probedTabs: probeTabs.length >= 2,
    };
  } else {
    out.r6.fixedHeightModal = { present: false };
  }

  const r6GridEl = firstVisible('[data-testid="avatar-grid-unified"]').el;
  const r6ProfileAvEl = firstVisible('[data-testid="profile-header-avatar"]').el;
  const r6LegacyToggleEl = firstVisible('[data-testid="profile-avatar-toggle-btn"]').el;
  if (r6GridEl || r6ProfileAvEl || r6LegacyToggleEl) {
    const presetTiles = r6GridEl
      ? Array.from(r6GridEl.querySelectorAll('[data-testid^="avatar-modal-preset-studio-a-"]')).filter(visible).length
      : null;
    const hasTonePalette = Boolean(firstVisible('[data-testid="avatar-tone-palette"]').el);
    const gridScopeText = r6GridEl
      ? (r6GridEl.closest('[role="dialog"], [data-testid="avatar-picker-modal"]') || r6GridEl).textContent || ""
      : "";
    const hasLegacyCopy = /(12|24)\s*款/.test(gridScopeText);
    const profileAvatarIsButton = Boolean(
      r6ProfileAvEl &&
        (r6ProfileAvEl.tagName === "BUTTON" ||
          r6ProfileAvEl.getAttribute("role") === "button" ||
          r6ProfileAvEl.closest('button, [role="button"]')),
    );
    const hasExplicitSettingsBtn = r6ProfileAvEl
      ? Boolean(firstVisible('[data-testid="profile-avatar-settings-btn"], [data-testid="profile-avatar-settings-section"]').el)
      : true;
    out.r6.unifiedAvatars = {
      present: true,
      gridVisible: Boolean(r6GridEl),
      presetTiles,
      hasTonePalette,
      hasLegacyCopy,
      legacyToggleVisible: Boolean(r6LegacyToggleEl),
      profileVisible: Boolean(r6ProfileAvEl),
      profileAvatarIsButton,
      hasExplicitSettingsBtn,
    };
  } else {
    out.r6.unifiedAvatars = { present: false };
  }

  const r6ChatAvatars = Array.from(document.querySelectorAll('[data-chat-stream-avatar="true"]')).filter(visible);
  const r6BriefCards = Array.from(
    document.querySelectorAll('[data-testid="supervisor-brief-card"], [data-testid="supervisor-digest-bar"]'),
  ).filter(visible);
  if (r6ChatAvatars.length > 0 || r6BriefCards.length > 0) {
    const badAvatars = [];
    for (const av of r6ChatAvatars) {
      const ar = av.getBoundingClientRect();
      const rad = parseFloat(getComputedStyle(av).borderTopLeftRadius || "0");
      if (Math.abs(ar.width - 36) > 1.5 || Math.abs(ar.height - 36) > 1.5) {
        badAvatars.push(`size=${ar.width.toFixed(1)}x${ar.height.toFixed(1)}`);
      } else if (av.getAttribute("data-avatar-shape") !== "circle" || !(rad >= 16)) {
        badAvatars.push(`shape=${av.getAttribute("data-avatar-shape")} rad=${rad.toFixed(1)}`);
      }
    }
    const producerAsName = Array.from(document.querySelectorAll('[data-chat-sender-name="true"]'))
      .filter(visible)
      .filter((el) => (el.textContent || "").trim() === "制作人")
      .map(describe);
    const rawOwnerTitles = Array.from(document.querySelectorAll('[data-chat-sender-title="true"]'))
      .filter(visible)
      .filter((el) => /^owner$/i.test((el.textContent || "").trim()))
      .map(describe);
    const pinnedBriefs = [];
    const nonInlineCards = [];
    for (const bc of r6BriefCards) {
      if (bc.closest('header, [data-testid="supervisor-report-header"]')) {
        pinnedBriefs.push(describe(bc));
      }
      if (
        bc.getAttribute("data-testid") === "supervisor-brief-card" &&
        bc.getAttribute("data-brief-placement") !== "inline-message"
      ) {
        nonInlineCards.push(describe(bc));
      }
    }
    out.r6.chatIdentityAndBrief = {
      present: true,
      avatarCount: r6ChatAvatars.length,
      badAvatars,
      producerAsName,
      rawOwnerTitles,
      pinnedBriefs,
      nonInlineCards,
    };
  } else {
    out.r6.chatIdentityAndBrief = { present: false };
  }

  // ---- Trial Polish R7 settings reorg & unified plugins audit ----
  const r7SettingsSidebarEl = firstVisible('[data-testid="col2-settings-panel"], [data-testid="v1-settings-sidebar"]').el;
  const r7GroupEls = Array.from(document.querySelectorAll('[data-testid^="settings-nav-group-"]')).filter(visible);
  if (r7SettingsSidebarEl && r7GroupEls.length > 0) {
    const groupIds = r7GroupEls.map((el) => (el.getAttribute("data-testid") || "").replace("settings-nav-group-", ""));
    const itemIds = Array.from(
      document.querySelectorAll('[data-testid^="settings-nav-"]:not([data-testid^="settings-nav-group-"])'),
    )
      .filter(visible)
      .map((el) => (el.getAttribute("data-testid") || "").replace("settings-nav-", ""));
    out.r7.settingsNav = { present: true, groupIds, itemIds };
  } else {
    out.r7.settingsNav = { present: false };
  }

  const r7PluginStoreEl = firstVisible('[data-testid="settings-plugin-store-card"], #plugin-store').el;
  const r7LegacyMdTriggerEl = firstVisible('#settings-markdown-plugins-section, [data-testid="settings-markdown-plugins-section"]').el;
  if (r7PluginStoreEl || r7LegacyMdTriggerEl) {
    const legacyMarkdownEls = Array.from(
      document.querySelectorAll(
        '#settings-markdown-plugins-section, [data-testid="settings-markdown-plugins-section"], [data-testid="settings-markdown-plugins-card"], [data-testid^="settings-plugin-toggle-"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const searchInput = firstVisible('[data-testid="plugin-store-search-input"]').el;
    const kindFilterEl = firstVisible('[data-testid="plugin-store-kind-filter"]').el;
    const isUnfiltered =
      !((searchInput?.value ?? "").trim()) &&
      (!kindFilterEl || /全部/.test((kindFilterEl.textContent ?? "").trim()));
    const pluginItemIds = Array.from(document.querySelectorAll('[data-testid^="plugin-store-item-"]'))
      .filter(visible)
      .map((el) => (el.getAttribute("data-testid") || "").replace("plugin-store-item-", ""));
    out.r7.pluginsUnified = {
      present: true,
      storeVisible: Boolean(r7PluginStoreEl),
      isUnfiltered,
      legacyMarkdownEls,
      pluginItemIds,
    };
  } else {
    out.r7.pluginsUnified = { present: false };
  }

  const r7SettingsViewEl = firstVisible('[data-testid="studio-settings-view"]').el;
  const r7ProModeTriggerEl = firstVisible('[data-testid="pro-mode-toggle"]').el;
  const r7BudgetTriggerEl = firstVisible('#settings-org-budget-link-section, [data-testid="settings-org-budget-link-card"]').el;
  if (r7SettingsViewEl || r7ProModeTriggerEl || r7BudgetTriggerEl) {
    const proModeEls = Array.from(
      document.querySelectorAll('[data-testid="pro-mode-toggle"], [data-testid="settings-pro-mode-toggle"]'),
    )
      .filter(visible)
      .map(describe);
    const deadSwitchEls = Array.from(
      document.querySelectorAll(
        '#settings-org-budget-link-section, [data-testid="settings-org-budget-link-card"], [data-testid^="org-feature-flag-"], [data-testid="settings-templates-manage-jump-btn"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const hasProModeCopy = Boolean(r7SettingsViewEl && /专业工程视图/.test(r7SettingsViewEl.textContent || ""));
    out.r7.settingsClean = {
      present: true,
      proModeEls,
      deadSwitchEls,
      hasProModeCopy,
    };
  } else {
    out.r7.settingsClean = { present: false };
  }
}
