/**
 * Visual QA recipes for P5-A auth, onboarding, and settings center.
 */
export const P5A_AUTH_ONBOARDING_SETTINGS_RECIPES = {
  // P5-A：登录 / 首次引导 / 设置中心（补齐 ext-auth-server-error 与 ext-settings-error-loading dev-only gallery recipe）
  "ext-auth-server-error": {
    path: "/?uiv3_p6a_gallery=ext-auth-server-error",
    authenticated: false,
    ready: '[data-testid="login-server-error-diagnostics"]',
    geometry: false,
    settleMs: 450,
  },
  "ext-settings-error-loading": {
    path: "/?uiv3_p6a_gallery=ext-settings-error-loading",
    ready: '[data-testid="settings-loading-skeleton"]',
    geometry: false,
    settleMs: 450,
  },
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
    const openSettingsSteps = (sectionId, extra = []) => [
      { waitFor: '[data-testid="account-menu-trigger"]' },
      { click: '[data-testid="account-menu-trigger"]' },
      { waitFor: '[data-testid="nav-settings"]' },
      { click: '[data-testid="nav-settings"]' },
      { waitFor: '[data-testid="studio-settings-view"]' },
      { click: `[data-testid="settings-nav-${sectionId}"]` },
      { sleep: 350 },
      ...extra,
    ];
    const authBase = {
      path: "/",
      authenticated: false,
      ready: '[data-testid="login-view"]',
      geometry: false,
      settleMs: 500,
    };
    const onboardingBase = (stepId, extra = []) => ({
      path: "/",
      beforeCapture: reopenStep(stepId),
      afterCapture: closeOnboarding,
      ready: '[data-testid="onboarding-wizard"]',
      steps: [{ waitFor: `[data-testid="onboarding-step-${stepId}"]` }, { sleep: 250 }, ...extra],
      geometry: false,
      settleMs: 500,
    });
    const settingsBase = (sectionId, extra = []) => ({
      path: "/",
      beforeCapture: closeOnboarding,
      ready: '[data-testid="account-menu-trigger"]',
      steps: openSettingsSteps(sectionId, extra),
      settleMs: 600,
    });
    return {
      // Auth (4)
      "ext-auth-login-dark": authBase,
      "ext-auth-login-light": authBase,
      "ext-auth-login-pairing": {
        ...authBase,
        steps: [
          { click: '[data-testid="login-mode-pairing"]' },
          { waitFor: '[data-testid="lan-auto-discovery-card"]' },
          { waitFor: '[data-testid="login-pairing-qr-section"]' },
          { sleep: 400 },
        ],
      },
      "ext-auth-login-relay": {
        ...authBase,
        steps: [
          { click: '[data-testid="login-mode-relay"]' },
          { waitFor: '[data-testid="login-relay-url-input"]' },
          { sleep: 300 },
        ],
      },
      // Onboarding (7)
      "ext-onboarding-1-welcome": onboardingBase("welcome"),
      "ext-onboarding-2-account": onboardingBase("account"),
      "ext-onboarding-3-runtime": onboardingBase("runtime", [{ sleep: 500 }]),
      "ext-onboarding-4-appearance": onboardingBase("appearance"),
      "ext-onboarding-5-project": onboardingBase("project"),
      "ext-onboarding-6-finish": onboardingBase("finish"),
      "ext-onboarding-skip-confirm": onboardingBase("runtime", [
        { click: '[data-testid="onboarding-skip-button"]' },
        { waitFor: '[data-testid="onboarding-skip-confirm"]' },
      ]),
      // Settings (21)
      "ext-settings-general": settingsBase("general"),
      "ext-settings-appearance-dark": settingsBase("appearance"),
      "ext-settings-appearance-light": settingsBase("appearance"),
      "ext-settings-fonts-picker": settingsBase("appearance", [
        { eval: 'document.getElementById("settings-typography-section")?.scrollIntoView({block:"center"})' },
        { waitFor: '[data-testid="settings-ui-font-select"]' },
        { click: '[data-testid="settings-ui-font-select"]' },
        { waitFor: '[data-testid="settings-ui-font-select-listbox"]' },
        { sleep: 250 },
      ]),
      "ext-settings-models": settingsBase("models"),
      "ext-settings-models-light": settingsBase("models"),
      "ext-settings-dispatch": settingsBase("dispatch"),
      "ext-settings-dispatch-advanced": settingsBase("dispatch", [
        { eval: 'document.getElementById("settings-merge-section")?.scrollIntoView({block:"start"})' },
        { sleep: 250 },
      ]),
      "ext-settings-dispatch-simulator": settingsBase("dispatch", [
        { waitFor: '[data-testid="dispatch-open-simulator-button"]' },
        { click: '[data-testid="dispatch-open-simulator-button"]' },
        { waitFor: '[role="dialog"]' },
        { sleep: 300 },
      ]),
      "ext-settings-automations": settingsBase("dispatch", [
        { eval: 'document.getElementById("settings-org-automations-section")?.scrollIntoView({block:"start"})' },
        { sleep: 400 },
      ]),
      "ext-settings-quotas": settingsBase("quotas"),
      "ext-settings-network": settingsBase("network"),
      "ext-settings-updates": settingsBase("updates"),
      "ext-settings-plugins": settingsBase("plugins"),
      "ext-settings-member-templates": settingsBase("templates", [
        { waitFor: '[data-testid="member-templates-view"]' },
        { sleep: 400 },
      ]),
      "ext-settings-template-editor": settingsBase("templates", [
        { waitFor: '[data-testid="create-member-template-btn"]' },
        { click: '[data-testid="create-member-template-btn"]' },
        { waitFor: '[data-testid="member-template-editor-modal"]' },
        { sleep: 300 },
      ]),
      "ext-settings-account": settingsBase("account"),
      "ext-settings-security-modal": settingsBase("account", [
        { waitFor: '[data-testid="settings-open-account-modal-button"]' },
        { click: '[data-testid="settings-open-account-modal-button"]' },
        { waitFor: '[data-testid="account-security-modal"]' },
        { sleep: 300 },
      ]),
      "ext-settings-studio-members": settingsBase("studio_members", [
        { waitFor: '[data-testid="studio-members-panel"]' },
        { sleep: 400 },
      ]),
      "ext-settings-external-channels": settingsBase("channels", [
        { waitFor: '[data-testid="org-external-channels-panel"]' },
        { sleep: 400 },
      ]),
      "ext-settings-search": settingsBase("general", [
        { waitFor: '[data-testid="settings-search-input"]' },
        {
          eval: `(() => {
            const el = document.querySelector('[data-testid="settings-search-input"]');
            if (!el) return;
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(el, '模型');
            el.dispatchEvent(new Event('input', { bubbles: true }));
          })()`,
        },
        { waitFor: '[data-testid="settings-search-results"]' },
        { sleep: 250 },
      ]),
    };
  })(),
};
