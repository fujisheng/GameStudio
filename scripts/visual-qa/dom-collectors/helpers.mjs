/**
 * Browser-side DOM helpers for pageAudit.
 * Serialized verbatim into Runtime.evaluate; must not reference outer module scope.
 */
export function createDomHelpers() {
  const visible = (el) => {
    if (!el || !(el instanceof Element)) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  };
  const firstVisible = (selector) => {
    const list = Array.from(document.querySelectorAll(selector));
    return { found: list.length > 0, el: list.find(visible) ?? null };
  };
  const describe = (el) => {
    const tid = el.getAttribute("data-testid");
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
    const text = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 24);
    return `${el.tagName.toLowerCase()}${tid ? `[data-testid=${tid}]` : ""}${cls ? `.${cls}` : ""}${text ? ` "${text}"` : ""}`;
  };
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.appendChild(probe);
  const rootCs = getComputedStyle(document.documentElement);
  const createBaseAudit = () => {
  const se = document.scrollingElement || document.documentElement;
  const out = {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: se.scrollWidth,
    docScrollWidth: document.documentElement.scrollWidth,
    theme: document.documentElement.dataset.theme || null,
    studioTheme: document.documentElement.dataset.studioTheme || null,
    geometry: {},
    tokens: {},
    colors: [],
    bannedCopyHits: [],
    countChips: [],
    titleRowChips: [],
    fractionalFontSizes: [],
    subMinFontSizes: [],
    backdropFilterHits: [],
    leftAccentBars: [],
    headerButtons: [],
    longBoxedButtons: [],
    strayBoxedButtons: [],
    unlabeledIconButtons: [],
    numericBadges: [],
    rightDockVisible: false,
    composerMetrics: null,
    threePlusOne: {
      col1: null,
      col2: null,
      col3: null,
      dockSchemeA: null,
      winInset: null,
    },
    v8: {
      composer: null,
      outline: null,
      mobileDesktopDockLeak: [],
      exposedChipWalls: [],
    },
    r1: {
      rail: null,
      board: null,
      docs: null,
      preview: null,
      inbox: null,
      chat: null,
    },
    r2: {
      avatars: null,
      accountPopover: null,
      allProjectsScope: null,
    },
    r3: {
      circularAvatarsBadges: null,
      globalBoardIa: null,
      globalTeamIa: null,
      switcherFooter: null,
    },
    r5: {
      col1Drag: null,
      col2NonCollapsible: null,
      commHeaderClean: null,
      globalCommNoDiscussions: null,
    },
    r6: {
      topbarDrag: null,
      autoHideScrollbar: null,
      fixedHeightModal: null,
      unifiedAvatars: null,
      chatIdentityAndBrief: null,
    },
    r7: {
      settingsNav: null,
      pluginsUnified: null,
      settingsClean: null,
    },
  };
    return out;
  };
  return {
    visible,
    rectOf,
    firstVisible,
    describe,
    probe,
    rootCs,
    createBaseAudit,
    shell: null,
    cleanup: () => probe.remove(),
  };
}
