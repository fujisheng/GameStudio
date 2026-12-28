/**
 * Composes browser-side DOM collectors into a single Runtime.evaluate expression.
 */
import {
  BANNED_COPY,
  COUNT_CHIP_PATTERN,
  GEOMETRY_SPEC,
  HEADER_CONTAINER_SELECTOR,
  MULTICA_COLOR_TOKENS,
  TITLE_ROW_BANNED_CHIPS,
  TITLE_ROW_SELECTOR,
} from "../constants.mjs";
import { collectCoreGeometryAndStyle } from "./core-geometry-style.mjs";
import { createDomHelpers } from "./helpers.mjs";
import { collectR2R3R5 } from "./r2-r3-r5.mjs";
import { collectR6R7 } from "./r6-r7.mjs";
import { collectDockSchemeA, collectThreePlusOneShell } from "./shell-3plus1.mjs";
import { collectV8AndR1 } from "./v8-and-r1.mjs";

export const DOM_COLLECTORS = Object.freeze([
  collectCoreGeometryAndStyle,
  collectThreePlusOneShell,
  collectV8AndR1,
  collectR2R3R5,
  collectR6R7,
  collectDockSchemeA,
]);

export function buildAuditConfig(platform) {
  return {
    geometry: GEOMETRY_SPEC[platform] ?? [],
    multicaColorTokens: [...MULTICA_COLOR_TOKENS],
    bannedCopy: [...BANNED_COPY],
    countChipPattern: COUNT_CHIP_PATTERN,
    titleRowSelector: TITLE_ROW_SELECTOR,
    titleRowBannedChips: [...TITLE_ROW_BANNED_CHIPS],
    headerContainerSelector: HEADER_CONTAINER_SELECTOR,
  };
}

export function buildPageAuditExpression(cfg) {
  const collectorCalls = DOM_COLLECTORS.map((fn) => "await (" + fn.toString() + ")(cfg, h, out);").join("\n    ");
  return "(async (cfg) => {\n  const h = (" + createDomHelpers.toString() + ")();\n  const out = h.createBaseAudit();\n  try {\n    " + collectorCalls + "\n  } finally {\n    h.cleanup();\n  }\n  return out;\n})(" + JSON.stringify(cfg) + ")";
}
