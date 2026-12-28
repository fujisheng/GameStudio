/**
 * Visual QA recipes for P6-B extended mobile screens (390×844).
 */
export const P6B_MOBILE_EXTENDED_RECIPES = {
  // P6-B：Extended 移动端（66 屏，390×844）
  ...(() => {
    const patchOnboarding = async ({ baseUrl, sessionValue }, body) => {
      if (!sessionValue) return;
      await fetch(new URL("/api/onboarding", baseUrl).href, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `studio_session=${sessionValue}`,
        },
        body: JSON.stringify(body),
      }).catch(() => {});
    };
    const closeOnboarding = (ctx) =>
      patchOnboarding(ctx, { action: "complete", currentStep: "finish" });
    const reopenStep = (stepId) => (ctx) =>
      patchOnboarding(ctx, { action: "reopen", currentStep: stepId });
    const mAuth = (extra = []) => ({
      path: "/",
      authenticated: false,
      ready: '[data-testid="login-view"]',
      steps: extra,
      geometry: false,
      settleMs: 500,
    });
    const mOnboarding = (stepId, extra = []) => ({
      path: "/",
      beforeCapture: reopenStep(stepId),
      afterCapture: closeOnboarding,
      ready: '[data-testid="onboarding-wizard"]',
      steps: [{ waitFor: `[data-testid="onboarding-step-${stepId}"]` }, { sleep: 250 }, ...extra],
      geometry: false,
      settleMs: 500,
    });
    const mSettingsHome = {
      path: "/",
      beforeCapture: closeOnboarding,
      localStorage: { gamestudio_v3_startup: "global_overview" },
      ready: '[data-testid="mobile-tab-more"]',
      steps: [
        { click: '[data-testid="mobile-tab-more"]' },
        { waitFor: '[data-testid="mobile-more-popover"]' },
        { click: '[data-testid="mobile-more-item-settings"]' },
        { waitFor: '[data-testid="mobile-settings-home"]' },
        { sleep: 350 },
      ],
      geometry: true,
      settleMs: 500,
    };
    const mSettings = (sectionId, extra = []) => ({
      path: "/",
      beforeCapture: closeOnboarding,
      localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_settings_section: sectionId },
      ready: '[data-testid="mobile-tab-more"]',
      steps: [
        { click: '[data-testid="mobile-tab-more"]' },
        { waitFor: '[data-testid="mobile-more-popover"]' },
        { click: '[data-testid="mobile-more-item-settings"]' },
        { waitFor: '[data-testid="mobile-settings-home"]' },
        { click: `[data-testid="mobile-me-settings-${sectionId}"]` },
        { waitFor: '[data-testid="studio-settings-view"]' },
        { sleep: 400 },
        ...extra,
      ],
      geometry: false,
      settleMs: 600,
    });
    const mProjectView = (ctx, view, ready, extra = []) => {
      const pid = ctx.projectIdBySlug?.["uiv3-star-survivor"];
      return {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: {
          gamestudio_v3_startup: "last_location",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: view,
          ...(pid ? { gamestudio_selected_project_id: pid } : {}),
        },
        ready,
        steps: [{ sleep: 400 }, ...extra],
        geometry: false,
        settleMs: 600,
      };
    };
    const mGallery = (id) => ({
      path: `/?uiv3_p6b_gallery=${id}`,
      authenticated: false,
      ready: "#root > *",
      steps: [{ sleep: 350 }],
      geometry: false,
      settleMs: 500,
    });
    return {
      // Login (4)
      "ext-m-login-dark": mAuth(),
      "ext-m-login-light": mAuth(),
      "ext-m-login-pairing": mAuth([
        { click: '[data-testid="login-mode-pairing"]' },
        { waitFor: '[data-testid="login-pairing-qr-section"]' },
        { sleep: 350 },
      ]),
      "ext-m-server-error": mGallery("ext-m-server-error"),
      // Onboarding (7)
      "ext-m-onboarding-welcome": mOnboarding("welcome"),
      "ext-m-onboarding-account": mOnboarding("account"),
      "ext-m-onboarding-runtime": mOnboarding("runtime", [{ sleep: 450 }]),
      "ext-m-onboarding-appearance": mOnboarding("appearance"),
      "ext-m-onboarding-project": mOnboarding("project"),
      "ext-m-onboarding-finish": mOnboarding("finish"),
      "ext-m-onboarding-skip": mOnboarding("runtime", [
        { click: '[data-testid="onboarding-skip-button"]' },
        { waitFor: '[data-testid="onboarding-skip-confirm"]' },
        { sleep: 250 },
      ]),
      // Settings Home (2)
      "ext-m-settings-home": mSettingsHome,
      "ext-m-settings-home-light": mSettingsHome,
      // Settings Categories & Pickers (15)
      "ext-m-settings-general": mSettings("general"),
      "ext-m-settings-appearance": mSettings("appearance"),
      "ext-m-settings-appearance-light": mSettings("appearance"),
      "ext-m-settings-fonts": mSettings("appearance", [
        { eval: 'document.getElementById("settings-typography-section")?.scrollIntoView({block:"center"})' },
        { waitFor: '[data-testid="settings-ui-font-select"]' },
        { click: '[data-testid="settings-ui-font-select"]' },
        { waitFor: '[data-testid="settings-ui-font-select-listbox"]' },
        { sleep: 250 },
      ]),
      "ext-m-settings-models": mSettings("models"),
      "ext-m-settings-dispatch": mSettings("dispatch"),
      "ext-m-settings-quotas": mSettings("quotas"),
      "ext-m-settings-network": mSettings("network"),
      "ext-m-settings-network-light": mSettings("network"),
      "ext-m-settings-updates": mSettings("updates"),
      "ext-m-settings-plugins": mSettings("plugins"),
      "ext-m-settings-account-avatar": {
        ...mSettingsHome,
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { click: '[data-testid="mobile-more-item-settings"]' },
          { waitFor: '[data-testid="mobile-settings-home"]' },
          { click: '[data-testid="mobile-me-settings-account"]' },
          { waitFor: '[data-testid="studio-settings-view"]' },
          { sleep: 350 },
        ],
        geometry: false,
      },
      "ext-m-settings-studio-members": mSettings("studio_members", [
        { waitFor: '[data-testid="studio-members-panel"]' },
        { sleep: 400 },
      ]),
      "ext-m-settings-external-channels": mSettings("channels", [
        { waitFor: '[data-testid="org-external-channels-panel"]' },
        { sleep: 400 },
      ]),
      "ext-m-settings-templates": mSettings("templates", [
        { waitFor: '[data-testid="member-templates-view"]' },
        { sleep: 400 },
      ]),
      // Project Secondary & Studio (20)
      "ext-m-triage": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-bar"]',
        steps: [
          { click: '[data-testid="mobile-tab-inbox"]' },
          { waitFor: '[data-testid="turn-based-inbox-view"]' },
          { waitFor: '[data-testid="mobile-needs-you-page"]' },
          { sleep: 400 },
        ],
        geometry: true,
        settleMs: 500,
      },
      "ext-m-triage-light": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-bar"]',
        steps: [
          { click: '[data-testid="mobile-tab-inbox"]' },
          { waitFor: '[data-testid="turn-based-inbox-view"]' },
          { waitFor: '[data-testid="mobile-needs-you-page"]' },
          { sleep: 400 },
        ],
        geometry: true,
        settleMs: 500,
      },
      "ext-m-triage-empty": mGallery("ext-m-triage-empty"),
      "ext-m-wiki-list": (ctx) =>
        mProjectView(ctx, "knowledge", '[data-testid="project-knowledge-base-view"]'),
      "ext-m-wiki-doc": (ctx) =>
        mProjectView(ctx, "knowledge", '[data-testid="project-knowledge-base-view"]', [
          { waitFor: '[data-testid="kb-doc-item"]', timeoutMs: 8000 },
          { click: '[data-testid="kb-doc-item"]' },
          { sleep: 450 },
        ]),
      "ext-m-wiki-doc-light": (ctx) =>
        mProjectView(ctx, "knowledge", '[data-testid="project-knowledge-base-view"]', [
          { waitFor: '[data-testid="kb-doc-item"]', timeoutMs: 8000 },
          { click: '[data-testid="kb-doc-item"]' },
          { sleep: 450 },
        ]),
      "ext-m-reports-list": (ctx) =>
        mProjectView(ctx, "reports", '[data-testid="project-task-reports-view"]'),
      "ext-m-report-detail": (ctx) =>
        mProjectView(ctx, "reports", '[data-testid="project-task-reports-view"]', [
          { waitFor: '[data-testid="task-report-item"]', timeoutMs: 8000 },
          { click: '[data-testid="task-report-item"]' },
          { waitFor: '[data-testid="task-report-detail-view"]', timeoutMs: 8000 },
          { sleep: 450 },
        ]),
      "ext-m-report-detail-light": (ctx) =>
        mProjectView(ctx, "reports", '[data-testid="project-task-reports-view"]', [
          { waitFor: '[data-testid="task-report-item"]', timeoutMs: 8000 },
          { click: '[data-testid="task-report-item"]' },
          { waitFor: '[data-testid="task-report-detail-view"]', timeoutMs: 8000 },
          { sleep: 450 },
        ]),
      "ext-m-report-annotation": (ctx) =>
        mProjectView(ctx, "reports", '[data-testid="project-task-reports-view"]', [
          { waitFor: '[data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]', timeoutMs: 8000 },
          { click: '[data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]' },
          { waitFor: '[data-testid="reports-mobile-annotations-btn"]', timeoutMs: 8000 },
          { click: '[data-testid="reports-mobile-annotations-btn"]' },
          { waitFor: '[data-testid="report-annotations-panel"]', timeoutMs: 8000 },
          { sleep: 400 },
        ]),
      "ext-m-capabilities": (ctx) =>
        mProjectView(ctx, "skills", '[data-testid="project-capabilities-view"]'),
      "ext-m-team": (ctx) =>
        mProjectView(ctx, "team", '[data-testid="project-team-panel"]'),
      "ext-m-member-proposals": (ctx) =>
        mProjectView(ctx, "team", '[data-testid="team-tab-proposals"]', [
          { click: '[data-testid="team-tab-proposals"]' },
          { sleep: 400 },
        ]),
      "ext-m-org-graph": (ctx) =>
        mProjectView(ctx, "team", '[data-testid="team-tab-org-graph"]', [
          { click: '[data-testid="team-tab-org-graph"]' },
          { waitFor: '[data-testid="org-graph-panel"]' },
          { sleep: 400 },
        ]),
      "ext-m-turns-cost": (ctx) =>
        mProjectView(ctx, "team", '[data-testid="team-tab-costs"]', [
          { click: '[data-testid="team-tab-costs"]' },
          { waitFor: '[data-testid="turns-cost-trend-panel"]' },
          { sleep: 400 },
        ]),
      "ext-m-create-project": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-project-pill"]',
        steps: [
          { click: '[data-testid="mobile-project-pill"]' },
          { waitFor: '[data-testid="mobile-project-sheet-create-project"]' },
          { click: '[data-testid="mobile-project-sheet-create-project"]' },
          { waitFor: '[data-testid="create-project-modal"]' },
          { sleep: 350 },
        ],
        geometry: false,
        settleMs: 500,
      },
      "ext-m-import-project-error": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-project-pill"]',
        steps: [
          { click: '[data-testid="mobile-project-pill"]' },
          { waitFor: '[data-testid="mobile-project-sheet-create-project"]' },
          { click: '[data-testid="mobile-project-sheet-create-project"]' },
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
        geometry: false,
        settleMs: 500,
      },
      "ext-m-global-dispatch": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "last_location", gamestudio_active_tab: "global_chat" },
        ready: '[data-testid="studio-global-dispatcher-chat"]',
        steps: [{ sleep: 400 }],
        geometry: false,
        settleMs: 600,
      },
      "ext-m-global-workspace": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { sleep: 350 },
        ],
        geometry: true,
        settleMs: 500,
      },
      "ext-m-empty-error-states": mGallery("ext-m-empty-error-states"),
      // Viewers & Overlays (18)
      "ext-m-browser": mGallery("ext-m-browser"),
      "ext-m-preview-start": mGallery("ext-m-preview-start"),
      "ext-m-preview-live": mGallery("ext-m-preview-live"),
      "ext-m-preview-live-light": mGallery("ext-m-preview-live-light"),
      "ext-m-preview-error": mGallery("ext-m-preview-error"),
      "ext-m-image-viewer": mGallery("ext-m-image-viewer"),
      "ext-m-file-diff": mGallery("ext-m-file-diff"),
      "ext-m-worker-session": mGallery("ext-m-worker-session"),
      "ext-m-trace": mGallery("ext-m-trace"),
      "ext-m-model-selector": {
        ...mGallery("ext-m-model-selector"),
        ready: '[data-testid="worker-model-switcher-trigger"]',
        steps: [
          { click: '[data-testid="worker-model-switcher-trigger"]' },
          { sleep: 300 },
        ],
      },
      "ext-m-search": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-header-search-btn"]',
        steps: [
          { click: '[data-testid="mobile-header-search-btn"]' },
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
        geometry: false,
        settleMs: 500,
      },
      "ext-m-update-toast": mGallery("ext-m-update-toast"),
      "ext-m-notifications": mGallery("ext-m-notifications"),
      "ext-m-confirm-delete": mGallery("ext-m-confirm-delete"),
      "ext-m-connection-lost": mGallery("ext-m-connection-lost"),
      "ext-m-slash-palette": mGallery("ext-m-slash-palette"),
      "ext-m-creative-plan": mGallery("ext-m-creative-plan"),
      "ext-m-connectors": mGallery("ext-m-connectors"),
    };
  })(),
};
