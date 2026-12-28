/**
 * Pure audit evaluator for Trial Polish R6 and R7 conditional DOM gates.
 */
export function evaluateR6R7(audit, _opts, push) {
  // ---- Trial Polish R6 conditional DOM gates ----
  const r6 = audit.r6 ?? {};

  if (!r6.topbarDrag?.present) {
    push("r6:topbar-drag-and-controls-nodrag", "SKIP", "no desktop R6 topbar headers visible");
  } else {
    const td = r6.topbarDrag;
    const issues = [];
    if ((td.nonDragHeaders ?? []).length > 0) issues.push(`nonDragHeaders=[${td.nonDragHeaders.slice(0, 3).join(", ")}]`);
    if ((td.nonNoDragControls ?? []).length > 0) issues.push(`nonNoDragControls=[${td.nonNoDragControls.slice(0, 3).join(", ")}]`);
    push(
      "r6:topbar-drag-and-controls-nodrag",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `${td.headerCount} headers drag, controls no-drag` : issues.join(" | "),
    );
  }

  if (!r6.autoHideScrollbar?.present) {
    push("r6:auto-hide-5px-scrollbar-mounted", "SKIP", "R6 scrollbar theme var not mounted");
  } else {
    const sb = r6.autoHideScrollbar;
    const issues = [];
    if (!sb.hasThumbVar) issues.push("missing --gs-scrollbar-thumb");
    if (!sb.has5pxRule) issues.push("missing 5px ::-webkit-scrollbar rule");
    if (!sb.hasScrollingStateRule) issues.push("missing [data-gs-scrolling] rule");
    push(
      "r6:auto-hide-5px-scrollbar-mounted",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "5px auto-hide scrollbar rules & token mounted" : issues.join(" | "),
    );
  }

  if (!r6.fixedHeightModal?.present) {
    push("r6:fixed-height-modal-stable", "SKIP", "no fixed-height modal visible");
  } else {
    const fm = r6.fixedHeightModal;
    const issues = [];
    if (!(fm.heightPx >= 400 && fm.heightPx <= fm.viewportH - 16)) {
      issues.push(`height=${fm.heightPx.toFixed(1)} (expect 400..${fm.viewportH - 16})`);
    }
    if (!fm.hasScrollBody) issues.push("missing internal overflow-y scroll body");
    if (fm.probedTabs && fm.heightDelta > 1) issues.push(`tab heightDelta=${fm.heightDelta.toFixed(1)}px`);
    push(
      "r6:fixed-height-modal-stable",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `height=${fm.heightPx.toFixed(0)}px stable, inner scroll present` : issues.join(" | "),
    );
  }

  if (!r6.unifiedAvatars?.present) {
    push("r6:unified-36-avatars-no-click-avatar", "SKIP", "no unified avatar grid or profile header visible");
  } else {
    const ua = r6.unifiedAvatars;
    const issues = [];
    if (ua.gridVisible && ua.presetTiles !== 36) issues.push(`tiles=${ua.presetTiles} (expect 36)`);
    if (ua.hasTonePalette) issues.push("legacy avatar-tone-palette visible");
    if (ua.hasLegacyCopy) issues.push("legacy 12/24 款 copy visible");
    if (ua.legacyToggleVisible) issues.push("legacy profile-avatar-toggle-btn visible");
    if (ua.profileVisible && ua.profileAvatarIsButton) issues.push("profile-header-avatar is clickable button");
    if (ua.profileVisible && !ua.hasExplicitSettingsBtn) issues.push("missing explicit profile-avatar-settings-btn");
    push(
      "r6:unified-36-avatars-no-click-avatar",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "36 Style A avatars unified, no click-avatar trigger" : issues.join(" | "),
    );
  }

  if (!r6.chatIdentityAndBrief?.present) {
    push("r6:chat-36px-real-identity-and-inline-brief", "SKIP", "no chat stream avatars or brief card visible");
  } else {
    const cb = r6.chatIdentityAndBrief;
    const issues = [];
    if ((cb.badAvatars ?? []).length > 0) issues.push(`badAvatars=[${cb.badAvatars.slice(0, 3).join(", ")}]`);
    if ((cb.producerAsName ?? []).length > 0) issues.push(`producerAsName=${cb.producerAsName.length}`);
    if ((cb.rawOwnerTitles ?? []).length > 0) issues.push(`rawOwnerTitles=${cb.rawOwnerTitles.length}`);
    if ((cb.pinnedBriefs ?? []).length > 0) issues.push(`pinnedBriefs=[${cb.pinnedBriefs.slice(0, 2).join(", ")}]`);
    if ((cb.nonInlineCards ?? []).length > 0) issues.push(`nonInlineCards=[${cb.nonInlineCards.slice(0, 2).join(", ")}]`);
    push(
      "r6:chat-36px-real-identity-and-inline-brief",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `${cb.avatarCount} 36px circular chat avatars, real identity, inline brief` : issues.join(" | "),
    );
  }

  // ---- Trial Polish R7 conditional DOM gates ----
  const r7 = audit.r7 ?? {};
  const R7_EXPECTED_GROUPS = ["preferences", "agents", "connections"];
  const R7_REQUIRED_ITEMS = ["models", "templates", "studio_members", "plugins"];
  const R7_BUILTIN_MD_PLUGIN_IDS = [
    "gs.diagram",
    "gs.media-player",
    "gs.callout",
    "gs.math",
    "gs.attachment-links",
    "gs.code-script",
  ];

  if (!r7.settingsNav?.present) {
    push("r7:settings-3groups-12items", "SKIP", "no R7 settings sidebar visible");
  } else {
    const sn = r7.settingsNav;
    const issues = [];
    const gIds = sn.groupIds ?? [];
    const iIds = sn.itemIds ?? [];
    if (gIds.length !== 3 || gIds.join(",") !== R7_EXPECTED_GROUPS.join(",")) {
      issues.push(`groups=[${gIds.join(",")}] (expect ${R7_EXPECTED_GROUPS.join(",")})`);
    }
    if (iIds.length !== 12) {
      issues.push(`items=${iIds.length} (expect 12)`);
    }
    const missingItems = R7_REQUIRED_ITEMS.filter((id) => !iIds.includes(id));
    if (missingItems.length > 0) {
      issues.push(`missingItems=[${missingItems.join(",")}]`);
    }
    push(
      "r7:settings-3groups-12items",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `3 groups (${gIds.join("/")}), 12 items incl. models/templates/studio_members/plugins` : issues.join(" | "),
    );
  }

  if (!r7.pluginsUnified?.present) {
    push("r7:plugins-unified-9-no-legacy-section", "SKIP", "no R7 plugin store section visible");
  } else {
    const pu = r7.pluginsUnified;
    const issues = [];
    if ((pu.legacyMarkdownEls ?? []).length > 0) {
      issues.push(`legacyMarkdownEls=[${pu.legacyMarkdownEls.slice(0, 3).join(", ")}]`);
    }
    if (pu.storeVisible && pu.isUnfiltered) {
      const pIds = pu.pluginItemIds ?? [];
      if (pIds.length < 9) {
        issues.push(`plugins=${pIds.length} (expect >=9)`);
      }
      const missingMd = R7_BUILTIN_MD_PLUGIN_IDS.filter((id) => !pIds.includes(id));
      if (missingMd.length > 0) {
        issues.push(`missingMdPlugins=[${missingMd.join(",")}]`);
      }
    }
    push(
      "r7:plugins-unified-9-no-legacy-section",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `${(pu.pluginItemIds ?? []).length} unified plugins, 6 markdown renderers present, 0 legacy section` : issues.join(" | "),
    );
  }

  if (!r7.settingsClean?.present) {
    push("r7:settings-no-promode-or-dead-switches", "SKIP", "no R7 settings content view visible");
  } else {
    const sc = r7.settingsClean;
    const issues = [];
    if ((sc.proModeEls ?? []).length > 0) {
      issues.push(`proModeEls=[${sc.proModeEls.slice(0, 3).join(", ")}]`);
    }
    if ((sc.deadSwitchEls ?? []).length > 0) {
      issues.push(`deadSwitchEls=[${sc.deadSwitchEls.slice(0, 3).join(", ")}]`);
    }
    if (sc.hasProModeCopy) {
      issues.push("forbidden copy 专业工程视图 visible");
    }
    push(
      "r7:settings-no-promode-or-dead-switches",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 proMode toggles/copy, 0 dead switches/budget stub" : issues.join(" | "),
    );
  }
}
