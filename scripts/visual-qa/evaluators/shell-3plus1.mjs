/**
 * Pure audit evaluator for v7.0 3+1 spatial & Scheme A dock gates.
 */
import { within } from "./core-and-style.mjs";

export function evaluateThreePlusOne(audit, opts, push) {
  const { platform, geometry = true } = opts;
  // ---- v7.0 3+1 spatial & dock gates (desktop only; graceful SKIP on bare/pre-3+1) ----
  if (platform === "desktop") {
    const tpo = audit.threePlusOne ?? {};

    // 1. col1:rail-width
    if (!geometry || !tpo.col1?.present) {
      push("col1:rail-width", "SKIP", !geometry ? "geometry disabled by recipe" : "3+1 col1 rail not present");
    } else {
      const autoCollapseRequired = Boolean(tpo.col1.col4Open && audit.innerWidth <= 1680);
      const expectWidth = autoCollapseRequired ? 52 : tpo.col1.expanded ? 180 : 52;
      const actualWidth = tpo.col1.rect?.width ?? 0;
      const okWidth = within(actualWidth, expectWidth, 1);
      const okOverflow = !tpo.col1.overflowY;
      const autoCollapseViolation = autoCollapseRequired && tpo.col1.expanded;
      push(
        "col1:rail-width",
        okWidth && okOverflow && !autoCollapseViolation ? "PASS" : "FAIL",
        `width=${actualWidth.toFixed(1)} (expect ${expectWidth}, mode=${tpo.col1.mode}, scrollH=${tpo.col1.scrollHeight}/${tpo.col1.clientHeight}, overflow=${Boolean(tpo.col1.overflowY)}, col4Open=${Boolean(tpo.col1.col4Open)}, vw=${audit.innerWidth}${autoCollapseViolation ? ", autoCollapseRequired=true" : ""})`,
      );
    }

    // 2. col2:unified-no-nested-sidebar
    if (!geometry || !tpo.col2?.shellPresent) {
      push("col2:unified-no-nested-sidebar", "SKIP", !geometry ? "geometry disabled by recipe" : "3+1 shell not present");
    } else {
      const nested = tpo.col2.nestedSidebars ?? [];
      const w = tpo.col2.col2Width;
      const okCol2Width = !tpo.col2.col2Visible || (typeof w === "number" && w >= 219 && w <= 321);
      const ok = nested.length === 0 && okCol2Width;
      push(
        "col2:unified-no-nested-sidebar",
        ok ? "PASS" : "FAIL",
        ok
          ? `0 nested sidebars${tpo.col2.col2Visible ? `, col2=${w.toFixed(1)}px` : ", col2 collapsed"}`
          : `${nested.length ? `nested=[${nested.slice(0, 4).join(" | ")}]` : "0 nested"}${!okCol2Width ? ` col2Width=${w} (expect 220..320)` : ""}`,
      );
    }

    // 3. col3:canvas-ratio
    if (!geometry || !tpo.col3?.present) {
      push("col3:canvas-ratio", "SKIP", !geometry ? "geometry disabled by recipe" : "3+1 col3 canvas not present");
    } else {
      const w = tpo.col3.rect?.width ?? 0;
      const ratio = audit.innerWidth > 0 ? w / audit.innerWidth : 0;
      let ok;
      let ruleDetail;
      if (tpo.col3.col4Open) {
        ok = w >= 519;
        ruleDetail = "min=520px with col4 open";
      } else if (audit.innerWidth >= 1440 && !tpo.col3.col1Expanded) {
        ok = ratio >= 0.7795 && w >= 1119;
        ruleDetail = "min=78% / 1120px default";
      } else {
        ok = w >= 519;
        ruleDetail = "min=520px";
      }
      push(
        "col3:canvas-ratio",
        ok ? "PASS" : "FAIL",
        `width=${w.toFixed(1)} (${(ratio * 100).toFixed(1)}%, ${ruleDetail}, col4Open=${Boolean(tpo.col3.col4Open)}, col1Expanded=${Boolean(tpo.col3.col1Expanded)})`,
      );
    }

    // 4. dock:scheme-a-single-toggle-and-rail
    if (!geometry || !tpo.dockSchemeA?.present) {
      push("dock:scheme-a-single-toggle-and-rail", "SKIP", !geometry ? "geometry disabled by recipe" : "3+1 shell not present");
    } else {
      const ds = tpo.dockSchemeA;
      const issues = [];
      if ((ds.legacyHeaderBtns ?? []).length > 0) {
        issues.push(`legacy=[${ds.legacyHeaderBtns.slice(0, 4).join(",")}]`);
      }
      if ((ds.directionalHits ?? []).length > 0) {
        issues.push(`directional=[${ds.directionalHits.slice(0, 3).join(" | ")}]`);
      }
      if (!ds.col4Open) {
        if (ds.col3ToggleCount !== 1) issues.push(`collapsed toggleCount=${ds.col3ToggleCount} (expect 1)`);
        if (ds.col3ToggleHasDigits) issues.push("toggle contains numeric badge");
        if (ds.railVisible) issues.push("tool rail leaked while collapsed");
      } else {
        if (ds.col3ToggleCount !== 0) issues.push(`expanded duplicate col3ToggleCount=${ds.col3ToggleCount}`);
        if (ds.col4HdrHasLauncher) issues.push("col4 header has duplicate + launcher");
        if (!ds.railVisible) {
          issues.push("missing right-dock-tool-rail");
        } else {
          if (ds.railWidth === null || Math.abs(ds.railWidth - 36) > 2) {
            issues.push(`railW=${ds.railWidth} (expect 36±2)`);
          }
          if (!ds.railTopBelowHeader) issues.push("rail not below 48px col4 header");
          if (!ds.railFlushRight) issues.push("rail not flush to col4 right edge");
          if ((ds.railBadKinds ?? []).length > 0) {
            issues.push(`railBadKinds=[${ds.railBadKinds.map((k) => k.kind || k.label).join(",")}]`);
          }
        }
        if ((ds.emptyBadCards ?? []).length > 0) {
          issues.push(`emptyBadCards=[${ds.emptyBadCards.join(",")}]`);
        }
      }
      push(
        "dock:scheme-a-single-toggle-and-rail",
        issues.length === 0 ? "PASS" : "FAIL",
        issues.length === 0
          ? ds.col4Open
            ? `expanded rail=${ds.railWidth}px (${ds.railCount} A-class tools), below header, 0 legacy/directional`
            : "collapsed single toggle, 0 legacy/digits/rail/directional"
          : issues.join(" | "),
      );
    }

    // 5. win:dynamic-138px-inset
    if (!geometry || !tpo.winInset?.applicable) {
      push("win:dynamic-138px-inset", "SKIP", !geometry ? "geometry disabled by recipe" : "non-macOS Electron frameless shell inactive");
    } else {
      const wi = tpo.winInset;
      const varOk = (wi.insetVarPx ?? 0) >= 136;
      const rightLimit = audit.innerWidth - 138 + 2;
      if (!wi.col4Open) {
        const col3HasInset = wi.col3PaddingRight !== null && wi.col3PaddingRight >= 138;
        const col3Clear = wi.col3MaxBtnRight === null || wi.col3MaxBtnRight <= rightLimit;
        const ok = varOk && col3HasInset && col3Clear;
        push(
          "win:dynamic-138px-inset",
          ok ? "PASS" : "FAIL",
          `col4Open=false var=${wi.insetVarPx}px col3Pr=${wi.col3PaddingRight ?? "n/a"}px col3BtnMaxR=${wi.col3MaxBtnRight?.toFixed(1) ?? "n/a"}/${rightLimit.toFixed(1)}`,
        );
      } else {
        const col3Dropped = wi.col3PaddingRight !== null && wi.col3PaddingRight < 80;
        const col4HasInset = wi.col4PaddingRight !== null && wi.col4PaddingRight >= 138;
        const col4Clear = wi.col4MaxBtnRight === null || wi.col4MaxBtnRight <= rightLimit;
        const col4MinW = wi.col4Width === null || wi.col4Width >= 339;
        const ok = varOk && col3Dropped && col4HasInset && col4Clear && col4MinW;
        push(
          "win:dynamic-138px-inset",
          ok ? "PASS" : "FAIL",
          `col4Open=true var=${wi.insetVarPx}px col3Pr=${wi.col3PaddingRight ?? "n/a"}px col4Pr=${wi.col4PaddingRight ?? "n/a"}px col4W=${wi.col4Width?.toFixed(1) ?? "n/a"} col4BtnMaxR=${wi.col4MaxBtnRight?.toFixed(1) ?? "n/a"}/${rightLimit.toFixed(1)}`,
        );
      }
    }
  }
}
