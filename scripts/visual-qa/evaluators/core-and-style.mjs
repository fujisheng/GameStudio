/**
 * Pure audit evaluator for console, horizontal scroll, base geometry, colors, copy, and Gates 1..6.
 */
import { isBannedColor, matchesTokenSet, parseCssColor } from "../color-math.mjs";
import {
  ALLOWED_HEADER_BUTTON_HEIGHTS,
  GEOMETRY_SPEC,
  HEADER_CENTER_Y_MAX_SPREAD,
} from "../constants.mjs";

export function within(actual, expected, tol = 1) {
  return Math.abs(actual - expected) <= tol;
}

export function evaluateCoreAndStyle(audit, opts, push) {
  const {
    platform,
    consoleErrors = [],
    exceptions = [],
    geometry = true,
    expectColdStartDockClosed = false,
  } = opts;
  const errs = [...exceptions.map((e) => `exception: ${e}`), ...consoleErrors];
  push("console", errs.length === 0 ? "PASS" : "FAIL", errs.length ? errs.slice(0, 5).join(" | ") : "0 errors");

  const sw = Math.max(audit.scrollWidth, audit.docScrollWidth);
  push(
    "no-horizontal-scroll",
    sw <= audit.innerWidth ? "PASS" : "FAIL",
    `scrollWidth=${sw} innerWidth=${audit.innerWidth}`,
  );

  for (const spec of GEOMETRY_SPEC[platform] ?? []) {
    if (!geometry) {
      push(spec.id, "SKIP", "geometry disabled by recipe");
      continue;
    }
    const g = audit.geometry?.[spec.id];
    if (spec.kind === "absent") {
      if (!g || !g.visible) {
        push(spec.id, "SKIP", "shell scope not present");
        continue;
      }
      const hits = g.matches ?? [];
      push(
        spec.id,
        hits.length === 0 ? "PASS" : "FAIL",
        hits.length === 0 ? "legacy elements absent" : hits.slice(0, 6).join(" | "),
      );
      continue;
    }
    if (!g || !g.visible) {
      push(spec.id, "SKIP", g?.found ? "element hidden / not open" : "element not present");
      continue;
    }
    const r = g.rect;
    if (spec.kind === "sidebar-v2") {
      const expectWidth = g.collapsed ? spec.expectCollapsed : spec.expectExpanded;
      const ok = within(r.width, expectWidth, spec.tol ?? 1);
      push(
        spec.id,
        ok ? "PASS" : "FAIL",
        `width=${r.width.toFixed(1)} (expect ${expectWidth}, collapsed=${Boolean(g.collapsed)})`,
      );
    } else if (spec.kind === "shell-card") {
      const ratioMin = Math.floor(audit.innerWidth * (spec.minRatio ?? 0.78));
      const minWidth = audit.innerWidth >= 1440 ? Math.max(spec.minWidthAt1440 ?? 1120, ratioMin) : ratioMin;
      const ratio = audit.innerWidth > 0 ? (r.width / audit.innerWidth) * 100 : 0;
      push(
        spec.id,
        r.width >= minWidth - 1 ? "PASS" : "FAIL",
        `width=${r.width.toFixed(1)} (${ratio.toFixed(1)}%, min=${minWidth})`,
      );
    } else if (spec.kind === "mobile-tabs-v2") {
      const items = g.items ?? [];
      if (items.length !== spec.expectCount) {
        push(spec.id, "FAIL", `count=${items.length} (expect ${spec.expectCount})`);
        continue;
      }
      const widths = items.map((item) => item.width);
      const minH = Math.min(...items.map((item) => item.height));
      const diff = Math.max(...widths) - Math.min(...widths);
      const overflow = items.some((item) => item.left < -1 || item.right > audit.innerWidth + 1);
      const ok = diff <= (spec.maxWidthDiff ?? 4) && minH >= (spec.minHeight ?? 44) - 1 && !overflow;
      push(
        spec.id,
        ok ? "PASS" : "FAIL",
        `count=${items.length} widths=${widths.map((w) => w.toFixed(1)).join("/")} diff=${diff.toFixed(1)} minH=${minH.toFixed(1)} overflow=${overflow}`,
      );
    } else if (spec.kind === "segments-equal") {
      const segs = g.segments ?? [];
      if (segs.length < 2) {
        push(spec.id, "SKIP", `segments=${segs.length}`);
        continue;
      }
      const diff = Math.max(...segs) - Math.min(...segs);
      push(spec.id, diff <= 1 ? "PASS" : "FAIL", `segments=${segs.map((w) => w.toFixed(1)).join("/")} diff=${diff.toFixed(2)}`);
    } else if (spec.kind === "dock") {
      const okWidth = r.width >= spec.min - 1 && r.width <= spec.max + 1;
      const okOverlap = !g.main || g.main.right <= r.left + 1;
      push(
        spec.id,
        okWidth && okOverlap ? "PASS" : "FAIL",
        `width=${r.width.toFixed(1)} (340..680) mainRight=${g.main ? g.main.right.toFixed(1) : "n/a"} dockLeft=${r.left.toFixed(1)}`,
      );
    } else if (spec.kind === "bottom-anchored") {
      const ok = within(r.bottom, audit.innerHeight) && within(r.left, 0) && within(r.width, audit.innerWidth);
      push(spec.id, ok ? "PASS" : "FAIL", `bottom=${r.bottom.toFixed(1)}/${audit.innerHeight} left=${r.left.toFixed(1)} width=${r.width.toFixed(1)}`);
    } else if (spec.kind === "size") {
      const ok = within(r.width, spec.width) && within(r.height, spec.height);
      push(spec.id, ok ? "PASS" : "FAIL", `${r.width.toFixed(1)}×${r.height.toFixed(1)} (expect ${spec.width}×${spec.height})`);
    } else {
      const actual = r[spec.prop];
      push(spec.id, within(actual, spec.expect, spec.tol ?? 1) ? "PASS" : "FAIL", `${spec.prop}=${actual.toFixed(1)} (expect ${spec.expect})`);
    }
  }

  const parsed = (audit.colors ?? []).map((c) => ({ ...c, rgba: parseCssColor(c.color) }));
  const banned = parsed
    .map((c) => ({ ...c, hex: isBannedColor(c.rgba) }))
    .filter((c) => c.hex);
  push(
    "color:banned",
    banned.length === 0 ? "PASS" : "FAIL",
    banned.length ? banned.slice(0, 6).map((c) => `${c.prop} ${c.hex} @ ${c.sample}`).join(" | ") : `${parsed.length} colors audited`,
  );

  const tokenRgbs = Object.values(audit.tokens ?? {})
    .map(parseCssColor)
    .filter((c) => c && c[3] > 0)
    .map((c) => [c[0], c[1], c[2]]);
  if (tokenRgbs.length === 0) {
    push("color:token-background", "SKIP", "no Multica / --gs-* color tokens found on :root");
    push("color:token-text", "SKIP", "no Multica / --gs-* color tokens found on :root");
  } else {
    const offBg = parsed.filter(
      (c) => c.prop === "background-color" && c.rgba && c.rgba[3] > 0 && !matchesTokenSet(c.rgba, tokenRgbs),
    );
    push(
      "color:token-background",
      offBg.length === 0 ? "PASS" : "FAIL",
      offBg.length
        ? offBg.slice(0, 6).map((c) => `${c.color} ×${c.count} @ ${c.sample}`).join(" | ")
        : `${tokenRgbs.length} tokens`,
    );
    const offText = parsed.filter(
      (c) => c.prop === "color" && c.rgba && c.rgba[3] > 0 && !matchesTokenSet(c.rgba, tokenRgbs),
    );
    push(
      "color:token-text",
      offText.length === 0 ? "PASS" : "WARN",
      offText.length ? offText.slice(0, 4).map((c) => `${c.color} @ ${c.sample}`).join(" | ") : "all text colors on token set",
    );
  }

  push(
    "copy:banned-text",
    audit.bannedCopyHits.length === 0 ? "PASS" : "FAIL",
    audit.bannedCopyHits.join(", ") || "none",
  );
  push("copy:count-chip", audit.countChips.length === 0 ? "PASS" : "FAIL", audit.countChips.slice(0, 4).join(" | ") || "none");
  push(
    "copy:title-row-chip",
    audit.titleRowChips.length === 0 ? "PASS" : "FAIL",
    audit.titleRowChips.slice(0, 4).join(" | ") || "none",
  );

  // ---- Gate 1: zero fractional / <11px font sizes ----
  const fracFs = audit.fractionalFontSizes ?? [];
  push(
    "typography:no-fractional-font-size",
    fracFs.length === 0 ? "PASS" : "FAIL",
    fracFs.length ? fracFs.slice(0, 6).join(" | ") : "0 fractional font sizes",
  );
  const subMinFs = audit.subMinFontSizes ?? [];
  push(
    "typography:min-font-size",
    subMinFs.length === 0 ? "PASS" : "FAIL",
    subMinFs.length ? subMinFs.slice(0, 6).join(" | ") : "all >= 11px",
  );

  // ---- Gate 2: zero backdrop-filter ----
  const bfHits = audit.backdropFilterHits ?? [];
  push(
    "style:no-backdrop-filter",
    bfHits.length === 0 ? "PASS" : "FAIL",
    bfHits.length ? bfHits.slice(0, 6).join(" | ") : "0 backdrop-filter",
  );

  // ---- Gate 3: header button height ∈ {24,28,32,48} & center Y spread <= 4px ----
  const headerGroups = audit.headerButtons ?? [];
  if (!geometry || headerGroups.length === 0) {
    push("header:button-heights", "SKIP", !geometry ? "geometry disabled by recipe" : "no header buttons visible");
    push("header:button-center-y-spread", "SKIP", !geometry ? "geometry disabled by recipe" : "no header buttons visible");
  } else {
    const badHeights = [];
    const badSpreads = [];
    let maxSpread = 0;
    for (const grp of headerGroups) {
      const centers = [];
      for (const b of grp.buttons ?? []) {
        centers.push(b.centerY);
        const okH = ALLOWED_HEADER_BUTTON_HEIGHTS.some((h) => within(b.height, h, 0.5));
        if (!okH) badHeights.push(`${b.height.toFixed(1)}px @ ${b.sample}`);
      }
      if (centers.length >= 2) {
        const spread = Math.max(...centers) - Math.min(...centers);
        maxSpread = Math.max(maxSpread, spread);
        if (spread > HEADER_CENTER_Y_MAX_SPREAD) {
          badSpreads.push(`spread=${spread.toFixed(1)}px @ ${grp.header}`);
        }
      }
    }
    push(
      "header:button-heights",
      badHeights.length === 0 ? "PASS" : "FAIL",
      badHeights.length ? badHeights.slice(0, 6).join(" | ") : `allowed={${ALLOWED_HEADER_BUTTON_HEIGHTS.join(",")}}`,
    );
    push(
      "header:button-center-y-spread",
      badSpreads.length === 0 ? "PASS" : "FAIL",
      badSpreads.length ? badSpreads.slice(0, 4).join(" | ") : `maxSpread=${maxSpread.toFixed(1)}px <= ${HEADER_CENTER_Y_MAX_SPREAD}px`,
    );
  }

  // ---- Gate 4: zero >4 Han-char boxed L4 buttons ----
  const longBtns = audit.longBoxedButtons ?? [];
  push(
    "button:no-long-boxed-l4",
    longBtns.length === 0 ? "PASS" : "FAIL",
    longBtns.length ? longBtns.slice(0, 6).join(" | ") : "0 long boxed buttons",
  );

  // ---- Gate 5: all icon-only buttons have aria-label ----
  const unlabeled = audit.unlabeledIconButtons ?? [];
  push(
    "a11y:icon-button-aria-label",
    unlabeled.length === 0 ? "PASS" : "FAIL",
    unlabeled.length ? unlabeled.slice(0, 6).join(" | ") : "all icon buttons labeled",
  );

  // ---- Gate 6: unique numeric inbox badge + optional cold-start right-dock closed ----
  const allowedBadgeId = platform === "mobile" ? "mobile-tab-inbox-badge" : "v1-nav-inbox-badge";
  const badges = audit.numericBadges ?? [];
  const illegalBadges = badges.filter((b) => b.testId !== allowedBadgeId);
  const badgeOk = illegalBadges.length === 0 && badges.length <= 1;
  push(
    "badge:unique-numeric-inbox",
    badgeOk ? "PASS" : "FAIL",
    badgeOk
      ? `${badges.length} numeric badge (allowed=${allowedBadgeId})`
      : badges.slice(0, 6).map((b) => `${b.testId || "<no-testid>"}=${b.text} @ ${b.sample}`).join(" | "),
  );

  const leftBars = audit.leftAccentBars ?? [];
  push(
    "style:no-left-accent-bar",
    leftBars.length === 0 ? "PASS" : "FAIL",
    leftBars.length ? leftBars.slice(0, 6).join(" | ") : "0 left accent bars",
  );

  const strayBtns = audit.strayBoxedButtons ?? [];
  push(
    "button:no-stray-boxed-controls",
    strayBtns.length === 0 ? "PASS" : "FAIL",
    strayBtns.length ? strayBtns.slice(0, 6).join(" | ") : "0 stray boxed buttons",
  );

  if (expectColdStartDockClosed) {
    push(
      "dock:cold-start-closed",
      !audit.rightDockVisible ? "PASS" : "FAIL",
      audit.rightDockVisible ? "right dock open on cold start" : "right dock closed on cold start",
    );
  }
}
