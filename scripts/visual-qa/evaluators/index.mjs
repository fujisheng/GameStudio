/**
 * Registry of pure audit evaluators, check summarizer, and composer parity evaluator.
 */
import { evaluateCoreAndStyle } from "./core-and-style.mjs";
import { evaluateR2R3R5 } from "./r2-r3-r5.mjs";
import { evaluateR6R7 } from "./r6-r7.mjs";
import { evaluateThreePlusOne } from "./shell-3plus1.mjs";
import { evaluateV8AndR1 } from "./v8-and-r1.mjs";

export const AUDIT_EVALUATORS = Object.freeze([
  evaluateCoreAndStyle,
  evaluateThreePlusOne,
  evaluateV8AndR1,
  evaluateR2R3R5,
  evaluateR6R7,
]);

/** 把页面审计结果转换为断言列表：[{ id, status: PASS|FAIL|SKIP|WARN, detail }]。 */
export function evaluateAudit(
  audit,
  {
    platform,
    consoleErrors = [],
    exceptions = [],
    geometry = true,
    expectColdStartDockClosed = false,
  } = {},
) {
  const checks = [];
  const push = (id, status, detail = "") => checks.push({ id, status, detail });
  const opts = { platform, consoleErrors, exceptions, geometry, expectColdStartDockClosed };
  for (const evaluator of AUDIT_EVALUATORS) {
    evaluator(audit, opts, push);
  }
  return checks;
}

export function summarizeChecks(checks) {
  const s = { PASS: 0, FAIL: 0, SKIP: 0, WARN: 0 };
  for (const c of checks) s[c.status] = (s[c.status] ?? 0) + 1;
  return s;
}

/** Asserts 0px geometric variance across the 4 chat composer scenes (Gate 6). */
export function evaluateChatComposerParity(samples = []) {
  const fields = ["shellWidth", "shellRadius", "actionBarHeight", "sendButtonSize", "textareaFontSize"];
  if (samples.length < 2) {
    return { status: "SKIP", detail: `samples=${samples.length} (need >= 2 for parity)`, diffs: {} };
  }
  const diffs = {};
  const bad = [];
  for (const field of fields) {
    const vals = samples.map((s) => s.metrics?.[field]).filter((v) => typeof v === "number" && Number.isFinite(v));
    if (vals.length < 2) continue;
    const diff = Math.max(...vals) - Math.min(...vals);
    diffs[field] = diff;
    if (diff !== 0) {
      bad.push(`${field}: diff=${diff}px (${samples.map((s) => `${s.scene}=${s.metrics?.[field] ?? "n/a"}`).join(", ")})`);
    }
  }
  return {
    status: bad.length === 0 ? "PASS" : "FAIL",
    detail: bad.length === 0 ? `${samples.length} scenes identical (0px diff)` : bad.join(" | "),
    diffs,
  };
}
