/**
 * Browser-side collector: geometry specs, theme tokens, colors, copy, and Gates 1..6.
 * Serialized verbatim into Runtime.evaluate; must not reference outer module scope.
 */
export function collectCoreGeometryAndStyle(cfg, h, out) {
  const { visible, rectOf, firstVisible, describe, probe, rootCs } = h;
  for (const spec of cfg.geometry) {
    if (spec.kind === "absent") {
      const scope = spec.scopeSelector ? firstVisible(spec.scopeSelector) : { found: true, el: document.body };
      if (!scope.el) {
        out.geometry[spec.id] = { found: false, visible: false, scopeVisible: false, matches: [] };
        continue;
      }
      const matches = Array.from(document.querySelectorAll(spec.selector)).filter(visible).map(describe);
      out.geometry[spec.id] = { found: matches.length > 0, visible: true, scopeVisible: true, matches };
      continue;
    }
    const { found, el } = firstVisible(spec.selector);
    const entry = { found, visible: Boolean(el) };
    if (el) {
      entry.rect = rectOf(el);
      if (spec.kind === "sidebar-v2") {
        entry.collapsed = el.getAttribute("data-collapsed") === "true";
        entry.isV2 = el.getAttribute("data-v2-sidebar") === "true";
      }
      if (spec.kind === "segments-equal") {
        entry.segments = Array.from(el.querySelectorAll('[role="tab"]')).map((t) => t.getBoundingClientRect().width);
      }
      if (spec.kind === "mobile-tabs-v2") {
        entry.items = Array.from(el.querySelectorAll('button[data-testid^="mobile-tab-"], a[data-testid^="mobile-tab-"], [role="tab"]'))
          .filter((item) => {
            const tid = item.getAttribute("data-testid") || "";
            if (tid === "mobile-tab-bar" || tid === "mobile-tab-bar-quota-strip" || tid.endsWith("-badge")) return false;
            return visible(item);
          })
          .map((item) => {
            const r = item.getBoundingClientRect();
            return { id: item.getAttribute("data-testid") || (item.textContent || "").trim(), width: r.width, height: r.height, left: r.left, right: r.right };
          });
      }
      if (spec.kind === "dock") {
        const main = firstVisible(spec.mainSelector).el;
        entry.main = main ? rectOf(main) : null;
      }
    }
    out.geometry[spec.id] = entry;
  }

  const toColor = (v) => {
    probe.style.color = "";
    probe.style.color = v;
    if (!probe.style.color) return null;
    return getComputedStyle(probe).color;
  };
  const allowedMultica = new Set(cfg.multicaColorTokens || []);
  const isTrackedToken = (name) => name.startsWith("--gs-") || allowedMultica.has(name);
  const names = new Set(allowedMultica);
  for (let i = 0; i < rootCs.length; i += 1) if (isTrackedToken(rootCs[i])) names.add(rootCs[i]);
  const inline = document.documentElement.style;
  for (let i = 0; i < inline.length; i += 1) if (isTrackedToken(inline[i])) names.add(inline[i]);
  const walk = (rules) => {
    for (const rule of Array.from(rules || [])) {
      if (rule.style) for (let i = 0; i < rule.style.length; i += 1) if (isTrackedToken(rule.style[i])) names.add(rule.style[i]);
      if (rule.cssRules) walk(rule.cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      walk(sheet.cssRules);
    } catch {
      /* cross-origin */
    }
  }
  for (const n of names) {
    const raw = rootCs.getPropertyValue(n).trim();
    if (!raw) continue;
    const c = toColor(raw);
    if (c) out.tokens[n] = c;
  }

  // ---- colors ----
  const colorMap = new Map();
  const add = (prop, color, el) => {
    if (!color) return;
    const k = `${prop}|${color}`;
    const e = colorMap.get(k);
    if (e) e.count += 1;
    else colorMap.set(k, { prop, color, count: 1, sample: describe(el) });
  };
  const all = Array.from(document.body.querySelectorAll("*"));
  for (const el of all) {
    if (el === probe || !visible(el)) continue;
    const cs = getComputedStyle(el);
    if (parseFloat(cs.opacity) === 0) continue;
    const hasOwnText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasOwnText) add("color", cs.color, el);
    add("background-color", cs.backgroundColor, el);
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      if (parseFloat(cs[`border${side}Width`]) > 0 && cs[`border${side}Style`] !== "none") {
        add("border-color", cs[`border${side}Color`], el);
      }
    }
  }
  add("background-color", getComputedStyle(document.body).backgroundColor, document.body);
  out.colors = Array.from(colorMap.values());

  // ---- copy ----
  const text = document.body.innerText || "";
  out.bannedCopyHits = cfg.bannedCopy.filter((s) => text.includes(s));
  const chipRe = new RegExp(cfg.countChipPattern);
  for (const el of all) {
    if (el.children.length > 0 || !visible(el)) continue;
    const t = (el.textContent || "").trim();
    if (chipRe.test(t)) out.countChips.push(describe(el));
  }
  const rows = new Set();
  for (const h of Array.from(document.querySelectorAll(cfg.titleRowSelector))) {
    const isSelfScoped = h.matches(
      '[data-testid="workspace-title-row"], [data-v3-title-row], .gs-badge',
    );
    const row = isSelfScoped ? h : h.parentElement;
    if (row) rows.add(row);
  }
  for (const row of rows) {
    const candidates =
      row.children.length === 0 ? [row] : [row, ...Array.from(row.querySelectorAll("*"))];
    for (const el of candidates) {
      if (el.children.length > 0 || !visible(el)) continue;
      const t = (el.textContent || "").trim();
      if (cfg.titleRowBannedChips.includes(t)) out.titleRowChips.push(describe(el));
    }
  }
  // ---- Gate 1..6 DOM checks ----
  const isTransparentColor = (v) => {
    if (!v) return true;
    const s = String(v).trim().toLowerCase();
    if (s === "transparent") return true;
    const m = /^rgba?\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/.exec(s);
    if (m) return parseFloat(m[1]) <= 0.02;
    const m2 = /\/\s*([\d.]+)(%?)\s*\)$/.exec(s);
    if (m2) return (m2[2] === "%" ? parseFloat(m2[1]) / 100 : parseFloat(m2[1])) <= 0.02;
    return false;
  };
  const parseColorChroma = (colorStr) => {
    if (!colorStr || colorStr === "transparent") return { alpha: 0, colorful: false };
    const ok = /oklch\(\s*([\d.]+)\s+([\d.]+)\s+[\d.]+(?:\s*\/\s*([\d.]+)(%?))?\s*\)/i.exec(colorStr);
    if (ok) {
      const alpha = ok[3] !== undefined ? (ok[4] === "%" ? Number(ok[3]) / 100 : Number(ok[3])) : 1;
      return { alpha, colorful: Number(ok[2]) > 0.04 && alpha > 0.2 };
    }
    const rgb = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)/i.exec(colorStr);
    if (rgb) {
      const [r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
      const alpha = rgb[4] !== undefined ? (rgb[5] === "%" ? Number(rgb[4]) / 100 : Number(rgb[4])) : 1;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      return { alpha, colorful: spread > 28 && alpha > 0.2 };
    }
    return { alpha: 1, colorful: false };
  };
  const hasVisibleBorder = (cs) => {
    let sides = 0;
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      const w = parseFloat(cs[`border${side}Width`]) || 0;
      const st = cs[`border${side}Style`];
      if (w >= 0.5 && st !== "none" && !isTransparentColor(cs[`border${side}Color`])) {
        sides += 1;
      }
    }
    return sides >= 3;
  };
  const hasVisibleRingShadow = (cs) => {
    const sh = cs.boxShadow || "";
    if (!sh || sh === "none") return false;
    const ringRe = /(oklch\([^)]+\)|rgba?\([^)]+\))\s+0px\s+0px\s+0px\s+([\d.]+)px(?:\s+inset)?/gi;
    let m;
    while ((m = ringRe.exec(sh)) !== null) {
      const spread = parseFloat(m[2]) || 0;
      if (spread >= 0.5 && !isTransparentColor(m[1])) return true;
    }
    return false;
  };
  const isPrimarySolidCta = (el, cs) => {
    if (el.getAttribute("data-variant") === "primary" || el.getAttribute("data-danger-solid") === "true") return true;
    if (el.matches(".gs-btn-primary, .gs-v2-btn-pri, .gs-v2-ib-btn-pri, .gs-v2-rw-header-btn-primary, .btn")) return true;
    return false;
  };
  const isConfirmDialogFinal = (el) => {
    const dlg = el.closest('[role="alertdialog"], [role="dialog"]');
    if (!dlg) return false;
    const tid = el.getAttribute("data-testid") || "";
    return (
      tid.endsWith("-confirm") ||
      el.getAttribute("data-danger-solid") === "true" ||
      el.getAttribute("data-variant") === "primary" ||
      el.getAttribute("data-variant") === "danger"
    );
  };
  const strayBoxedExclude = [
    "input",
    "select",
    "textarea",
    '[role="switch"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="combobox"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="option"]',
    '[aria-haspopup="listbox"]',
    ".gs-select-trigger",
    ".gs-switch-control",
    ".gs-switch-track",
  ].join(", ");
  const countHan = (s) => (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const hasReadableChar = (s) => /[A-Za-z0-9\u4e00-\u9fff]/.test(s);
  const longBtnExclude = [
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="option"]',
    ".gs-select-trigger",
    ".gs-v5-master-row",
    '[data-testid^="settings-nav-"]',
    '[data-testid="mobile-project-pill"]',
    '[data-testid="project-switcher-trigger"]',
    '[data-testid^="comm-"]',
    '[data-testid^="kanban-card-"]',
    '[data-testid^="mobile-project-sheet-item-"]',
    '[data-testid^="key-task-row-"]',
    '[data-testid^="mobile-studio-page-"]',
    '[data-testid^="mobile-me-settings-"]',
    '[data-testid^="mobile-tab-"]',
    '[data-testid^="mobile-more-item-"]',
  ].join(", ");

  for (const el of all) {
    if (el === probe || !visible(el)) continue;
    const cs = getComputedStyle(el);
    if (parseFloat(cs.opacity) === 0) continue;
    const hasOwnText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasOwnText) {
      const fsVal = parseFloat(cs.fontSize);
      if (Number.isFinite(fsVal)) {
        if (Math.abs(fsVal - Math.round(fsVal)) > 0.05) {
          out.fractionalFontSizes.push(`${fsVal}px @ ${describe(el)}`);
        }
        if (fsVal < 10.95) {
          out.subMinFontSizes.push(`${fsVal}px @ ${describe(el)}`);
        }
      }
    }
    const bf = (cs.backdropFilter || "none").trim().toLowerCase();
    const wbf = (cs.webkitBackdropFilter || "none").trim().toLowerCase();
    if (bf !== "none" || wbf !== "none") {
      out.backdropFilterHits.push(`${bf !== "none" ? bf : wbf} @ ${describe(el)}`);
    }

    const blw = parseFloat(cs.borderLeftWidth) || 0;
    const btw = parseFloat(cs.borderTopWidth) || 0;
    const brw = parseFloat(cs.borderRightWidth) || 0;
    const blColor = parseColorChroma(cs.borderLeftColor);
    const rad = parseFloat(cs.borderTopLeftRadius) || 0;
    if (
      blw >= 1.5 &&
      cs.borderLeftStyle !== "none" &&
      blw > btw + 0.4 &&
      blw > brw + 0.4 &&
      blColor.alpha > 0.15 &&
      !el.matches(".gs-checkbox")
    ) {
      out.leftAccentBars.push(`border-left ${blw}px r=${rad}px ${cs.borderLeftColor} @ ${describe(el)}`);
    }
    const shStr = cs.boxShadow || "";
    if (shStr && shStr !== "none") {
      const trailingInsetRe = /(oklch\([^)]+\)|rgba?\([^)]+\))\s+([\d.]+)px\s+0px\s+0px(?:\s+0px)?\s+inset/gi;
      let im;
      while ((im = trailingInsetRe.exec(shStr)) !== null) {
        const w = parseFloat(im[2]);
        const c = parseColorChroma(im[1]);
        if (w >= 1.5 && c.alpha > 0.15) {
          out.leftAccentBars.push(`inset-shadow ${w}px r=${rad}px ${im[1]} @ ${describe(el)}`);
        }
      }
      const leadingInsetRe = /inset\s+([\d.]+)px\s+0px\s+0px(?:\s+0px)?\s+(oklch\([^)]+\)|rgba?\([^)]+\))/gi;
      while ((im = leadingInsetRe.exec(shStr)) !== null) {
        const w = parseFloat(im[1]);
        const c = parseColorChroma(im[2]);
        if (w >= 1.5 && c.alpha > 0.15) {
          out.leftAccentBars.push(`inset-shadow ${w}px r=${rad}px ${im[2]} @ ${describe(el)}`);
        }
      }
    }

    if (el.matches('button, [role="button"]')) {
      const r = el.getBoundingClientRect();
      const rawText = (el.textContent || "").trim().replace(/\s+/g, " ");
      const isIconOnly = !hasReadableChar(rawText) && Boolean(el.querySelector("svg"));
      if (isIconOnly) {
        const ariaLabel = (el.getAttribute("aria-label") || "").trim();
        const labelledBy = (el.getAttribute("aria-labelledby") || "").trim();
        let hasLabel = Boolean(ariaLabel);
        if (!hasLabel && labelledBy) {
          hasLabel = labelledBy.split(/\s+/).some((id) => {
            const ref = document.getElementById(id);
            return Boolean(ref && (ref.textContent || "").trim());
          });
        }
        if (!hasLabel && !el.closest('[aria-hidden="true"]')) {
          out.unlabeledIconButtons.push(describe(el));
        }
      }
      if (
        rawText &&
        r.height <= 40 &&
        !el.matches(longBtnExclude) &&
        countHan(rawText) > 4 &&
        (hasVisibleBorder(cs) || !isTransparentColor(cs.backgroundColor))
      ) {
        out.longBoxedButtons.push(`${countHan(rawText)}字 @ ${describe(el)}`);
      }
      if (
        r.height >= 20 &&
        r.height <= 40 &&
        !el.matches(strayBoxedExclude) &&
        (hasVisibleBorder(cs) || hasVisibleRingShadow(cs)) &&
        !isPrimarySolidCta(el, cs) &&
        !isConfirmDialogFinal(el)
      ) {
        out.strayBoxedButtons.push(`${rawText.slice(0, 24) || "<icon>"} @ ${describe(el)}`);
      }
    }
  }

  // Gate 3: header button heights & center Y spread
  const headers = Array.from(document.querySelectorAll(cfg.headerContainerSelector)).filter(visible);
  for (const header of headers) {
    const btns = Array.from(header.querySelectorAll('button, [role="button"]')).filter((btn) => {
      if (!visible(btn)) return false;
      if (btn.closest('[role="menu"], [role="dialog"]')) return false;
      return true;
    });
    if (btns.length === 0) continue;
    out.headerButtons.push({
      header: describe(header),
      buttons: btns.map((btn) => {
        const r = btn.getBoundingClientRect();
        return {
          height: r.height,
          centerY: r.top + r.height / 2,
          sample: describe(btn),
        };
      }),
    });
  }

  // Gate 6a: unique numeric badge in navigation chrome
  const badgeScopes = Array.from(
    document.querySelectorAll(
      '[data-testid="desktop-sidebar"], [data-testid="col1-rail"], [data-testid="col3-header"], [data-v2-page-header="true"], [data-testid="board-page-header"], [data-testid="mobile-tab-bar"], [data-testid="mobile-more-popover"], [data-testid="mobile-project-header"]',
    ),
  ).filter(visible);
  const seenBadges = new Set();
  for (const scope of badgeScopes) {
    for (const el of Array.from(scope.querySelectorAll("*"))) {
      if (seenBadges.has(el) || !visible(el) || el.children.length > 0) continue;
      if (el.tagName === "BUTTON" || el.closest("button[data-testid='mobile-header-dock-stack-count']")) continue;
      const tid = el.getAttribute("data-testid") || "";
      if (tid === "mobile-header-dock-stack-count" || tid === "v1-sidebar-quota-summary") continue;
      const t = (el.textContent || "").trim();
      if (!/^(?:\d{1,3}|\d{2}\+)$/.test(t)) continue;
      if (el.tagName === "BUTTON") continue;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const looksLikeBadge =
        tid.endsWith("-badge") ||
        (!isTransparentColor(cs.backgroundColor) &&
          (parseFloat(cs.borderTopLeftRadius) || 0) >= 6 &&
          r.height <= 26 &&
          r.width <= 48);
      if (looksLikeBadge) {
        seenBadges.add(el);
        out.numericBadges.push({ testId: tid, text: t, sample: describe(el) });
      }
    }
  }

  // Gate 6b: cold-start right-dock open state
  const dockEl = firstVisible(
    '[data-testid="col4-dock"], [data-testid="execution-inspector-drawer"][data-right-dock="true"], [data-testid="mobile-hyperlink-sheet"][data-mobile-hyperlink-sheet="true"], [data-testid="right-dock"]',
  ).el;
  out.rightDockVisible = Boolean(dockEl);

  // Gate 6c: unified chat composer geometry hook
  const composerShell = firstVisible(
    '.gs-unified-composer, [data-testid="unified-chat-composer"], [data-testid$="-composer-shell"], .gs-unified-chat-composer',
  ).el;
  if (composerShell) {
    const sr = composerShell.getBoundingClientRect();
    const scs = getComputedStyle(composerShell);
    const bar = composerShell.querySelector('[data-testid="composer-action-bar"], [data-testid$="-composer-bar"], .gs-composer-action-bar');
    const sendBtn = composerShell.querySelector('button[data-testid$="-send"], button[data-testid$="-send-btn"], [data-testid="composer-send-btn"]');
    const ta = composerShell.querySelector("textarea");
    out.composerMetrics = {
      shellWidth: Math.round(sr.width),
      shellRadius: Math.round(parseFloat(scs.borderTopLeftRadius) || 0),
      actionBarHeight: bar ? Math.round(bar.getBoundingClientRect().height) : null,
      sendButtonSize: sendBtn ? Math.round(sendBtn.getBoundingClientRect().height) : null,
      textareaFontSize: ta ? Math.round(parseFloat(getComputedStyle(ta).fontSize) || 0) : null,
    };
  }
}
