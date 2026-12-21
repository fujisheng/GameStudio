/**
 * Clean-room TypeScript helper utilities inspired by MIT-licensed browser SDK patterns:
 * - Semantic locator syntax (`@ref`, `role=`, `text=`, `href=`, `css=`, `xpath=`, bare CSS fallback)
 * - Accessibility tree `@e1..@eN` compact snapshot generation
 * - Playwright-compatible `storageState.json` cookie normalization for CDP
 * - Agent CDP security allow/deny guardrails preventing profile-wide destructive clears
 *   and raw cookie-jar exfiltration from AI agent CLI calls.
 *
 * Notice: No proprietary browser binaries, Mach IPC services, or system CLI are used.
 * Copyright attribution for MIT SDK locator/snapshot concepts: Citro Labs (MIT).
 */
import type {
  BuiltinBrowserCookie,
  BuiltinBrowserSnapshotNode,
} from "@gamestudio/protocol";
import { ServiceError } from "../../services/json-helpers.js";

export const INTERACTIVE_AX_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "option",
  "slider",
  "spinbutton",
]);

export type ParsedBrowserLocator =
  | { kind: "ref"; ref: string }
  | { kind: "role"; role: string; name?: string }
  | { kind: "text"; text: string }
  | { kind: "href"; href: string }
  | { kind: "xpath"; expression: string }
  | { kind: "css"; selector: string };

/** Parse `@ref` or `loc=` / `role=` / `text=` / `href=` / `xpath=` / `css=` locator strings into structured form. */
export function parseBrowserLocator(rawTarget: string): ParsedBrowserLocator {
  let target = rawTarget.trim();
  if (target.startsWith("loc=")) {
    target = target.slice(4).trim();
  }
  if (target.startsWith("@")) {
    return { kind: "ref", ref: target };
  }
  if (target.startsWith("css=")) {
    return { kind: "css", selector: target.slice(4).trim() };
  }
  if (target.startsWith("xpath=")) {
    return { kind: "xpath", expression: target.slice(6).trim() };
  }
  if (target.startsWith("text=")) {
    const rawText = target.slice(5).trim();
    return { kind: "text", text: stripSurroundingQuotes(rawText) };
  }
  if (target.startsWith("href=")) {
    const rawHref = target.slice(5).trim();
    return { kind: "href", href: stripSurroundingQuotes(rawHref) };
  }
  if (target.startsWith("role=")) {
    const body = target.slice(5).trim();
    const bracketMatch = /^([a-zA-Z0-9_-]+)\s*\[\s*name\s*=\s*(.+?)\s*\]$/.exec(body);
    if (bracketMatch) {
      return {
        kind: "role",
        role: bracketMatch[1]!.toLowerCase(),
        name: stripSurroundingQuotes(bracketMatch[2]!.trim()),
      };
    }
    const commaMatch = /^([a-zA-Z0-9_-]+)\s*,\s*name\s*=\s*(.+)$/.exec(body);
    if (commaMatch) {
      return {
        kind: "role",
        role: commaMatch[1]!.toLowerCase(),
        name: stripSurroundingQuotes(commaMatch[2]!.trim()),
      };
    }
    return { kind: "role", role: body.toLowerCase() };
  }
  return { kind: "css", selector: target };
}

function stripSurroundingQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

/** Build a compact semantic AXTree snapshot with stable `@e1..@eN` interactive refs. */
export function buildSemanticSnapshotFromAxTree(
  nodesRaw: Array<Record<string, unknown>>,
  options: {
    scope?: "viewport" | "full_page" | "interactive" | "interactive_only" | "subtree";
    maxNodes?: number;
    visibleBackendNodeIds?: ReadonlySet<number>;
  } = {},
): { text: string; nodes: BuiltinBrowserSnapshotNode[] } {
  const scope = options.scope ?? "full_page";
  const interactiveOnly = scope === "interactive" || scope === "interactive_only";
  const filterVisible = options.visibleBackendNodeIds;
  const maxNodes = options.maxNodes ?? 240;
  const nodes: BuiltinBrowserSnapshotNode[] = [];
  const lines: string[] = [];
  let seq = 0;

  for (const raw of nodesRaw) {
    if (raw.ignored === true) continue;
    const role = String((raw.role as { value?: string } | undefined)?.value ?? "").trim();
    const name = String((raw.name as { value?: string } | undefined)?.value ?? "").trim();
    const valRaw = (raw.value as { value?: unknown } | undefined)?.value;
    const value = valRaw !== undefined && valRaw !== null ? String(valRaw) : undefined;
    const backendDOMNodeId =
      typeof raw.backendDOMNodeId === "number" ? raw.backendDOMNodeId : undefined;

    if (!role || role === "none" || role === "generic" || role === "InlineTextBox") {
      continue;
    }
    const interactive = INTERACTIVE_AX_ROLES.has(role.toLowerCase());
    if (interactiveOnly && !interactive) continue;
    if (filterVisible && backendDOMNodeId !== undefined && !filterVisible.has(backendDOMNodeId)) {
      continue;
    }
    if (!interactive && !name && !value) continue;
    if (nodes.length >= maxNodes) break;

    seq += 1;
    const ref = `@e${seq}`;
    nodes.push({
      ref,
      role,
      name: name.slice(0, 160),
      ...(value !== undefined ? { value: value.slice(0, 160) } : {}),
      ...(backendDOMNodeId !== undefined ? { backendDOMNodeId } : {}),
      interactive,
    });

    const suffix = value ? ` value=${JSON.stringify(value.slice(0, 80))}` : "";
    const tag = interactive ? `[${ref}] ` : "";
    lines.push(`${tag}${role}${name ? ` "${name.slice(0, 120)}"` : ""}${suffix}`);
  }

  return {
    text: lines.join("\n") || "(页面暂无可提取的语义节点)",
    nodes,
  };
}

/** Generate a self-contained browser JS expression resolving a parsed locator to `{ x, y }` center or focusing it. */
export function buildLocatorResolveExpression(
  locator: Exclude<ParsedBrowserLocator, { kind: "ref" }>,
  mode: "center" | "focus" = "center",
): string {
  const finder = buildElementFinderSnippet(locator);
  if (mode === "focus") {
    return `(() => {
      ${finder}
      if (!el) throw new Error("Element not found");
      el.scrollIntoView({ block: "center", inline: "center" });
      if (typeof el.focus === "function") el.focus();
      if ("value" in el) el.value = "";
      return true;
    })()`;
  }
  return `(() => {
    ${finder}
    if (!el) return null;
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`;
}

/** Generate a JS expression checking waitForSelector state (`visible` / `attached` / `hidden`). */
export function buildWaitForSelectorStateExpression(
  locator: Exclude<ParsedBrowserLocator, { kind: "ref" }>,
  state: "visible" | "attached" | "hidden" = "visible",
): string {
  const finder = buildElementFinderSnippet(locator);
  if (state === "hidden") {
    return `(() => {
      ${finder}
      if (!el) return { matched: true };
      const style = window.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const hidden = style.display === "none" || style.visibility === "hidden" || r.width === 0 || r.height === 0;
      return hidden ? { matched: true } : null;
    })()`;
  }
  if (state === "attached") {
    return `(() => {
      ${finder}
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { matched: true, x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`;
  }
  return `(() => {
    ${finder}
    if (!el) return null;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return { matched: true, x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`;
}

/** Generate a JS expression selecting option(s) on a `<select>` element by value or label. */
export function buildSelectOptionExpression(
  locator: Exclude<ParsedBrowserLocator, { kind: "ref" }>,
  values: ReadonlyArray<string>,
): string {
  const finder = buildElementFinderSnippet(locator);
  return `(() => {
    ${finder}
    if (!el) return { ok: false, error: "Element not found" };
    if (!(el instanceof HTMLSelectElement)) return { ok: false, error: "Target element is not a <select>" };
    const wanted = ${JSON.stringify(values)};
    const selected = [];
    if (!el.multiple) {
      const target = wanted[0];
      const opt = Array.from(el.options).find((o) => o.value === target || (o.textContent || "").trim() === target);
      if (!opt) return { ok: false, error: "Option not found: " + String(target) };
      el.value = opt.value;
      selected.push(opt.value);
    } else {
      for (const opt of Array.from(el.options)) {
        const hit = wanted.includes(opt.value) || wanted.includes((opt.textContent || "").trim());
        opt.selected = hit;
        if (hit) selected.push(opt.value);
      }
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true, selected };
  })()`;
}

function buildElementFinderSnippet(
  locator: Exclude<ParsedBrowserLocator, { kind: "ref" }>,
): string {
  if (locator.kind === "css") {
    return `const el = document.querySelector(${JSON.stringify(locator.selector)});`;
  }
  if (locator.kind === "xpath") {
    return `const el = document.evaluate(${JSON.stringify(locator.expression)}, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue || null;`;
  }
  if (locator.kind === "href") {
    const needle = JSON.stringify(locator.href);
    return `const el = Array.from(document.querySelectorAll("a[href]")).find((node) => (node.getAttribute("href") || "").includes(${needle})) || null;`;
  }
  if (locator.kind === "text") {
    const needle = JSON.stringify(locator.text.toLowerCase());
    return `const el = Array.from(document.querySelectorAll("button, a, label, [role], h1, h2, h3, h4, p, span, div, li")).find((node) => {
      const txt = (node.innerText || node.textContent || "").trim().toLowerCase();
      if (!txt || !txt.includes(${needle})) return false;
      const r = node.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }) || null;`;
  }
  // role locator with implicit HTML role mapping
  const roleJson = JSON.stringify(locator.role);
  const nameJson = JSON.stringify((locator.name ?? "").toLowerCase());
  return `const implicitRole = (node) => {
    const explicit = (node.getAttribute("role") || "").trim().toLowerCase();
    if (explicit) return explicit;
    const tag = node.tagName.toLowerCase();
    if (tag === "button") return "button";
    if (tag === "a" && node.hasAttribute("href")) return "link";
    if (tag === "textarea") return "textbox";
    if (tag === "select") return "combobox";
    if (tag === "input") {
      const type = (node.getAttribute("type") || "text").toLowerCase();
      if (type === "submit" || type === "button" || type === "reset") return "button";
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "search") return "searchbox";
      return "textbox";
    }
    return "";
  };
  const accessibleName = (node) => (
    node.getAttribute("aria-label") ||
    node.getAttribute("title") ||
    node.getAttribute("placeholder") ||
    node.innerText ||
    node.textContent ||
    node.value ||
    ""
  ).trim().toLowerCase();
  const el = Array.from(document.querySelectorAll("*")).find((node) => {
    if (implicitRole(node) !== ${roleJson}) return false;
    if (${nameJson} && !accessibleName(node).includes(${nameJson})) return false;
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }) || null;`;
}

function normalizeSameSite(raw: unknown): BuiltinBrowserCookie["sameSite"] | undefined {
  if (raw === "Strict" || raw === "Lax" || raw === "None") return raw;
  return undefined;
}

/** Convert CDP `Network.getAllCookies` results to Playwright-compatible `storageState` cookies. */
export function normalizeCdpCookiesToStorageState(
  cdpCookies: ReadonlyArray<Record<string, unknown>>,
): BuiltinBrowserCookie[] {
  const out: BuiltinBrowserCookie[] = [];
  for (const raw of cdpCookies) {
    const name = typeof raw.name === "string" ? raw.name : "";
    if (!name) continue;
    const domain = typeof raw.domain === "string" ? raw.domain : undefined;
    const path = typeof raw.path === "string" && raw.path ? raw.path : "/";
    const expiresRaw = typeof raw.expires === "number" ? raw.expires : undefined;
    const expires =
      expiresRaw !== undefined && Number.isFinite(expiresRaw) && expiresRaw > 0
        ? expiresRaw
        : undefined;
    const sameSite = normalizeSameSite(raw.sameSite);
    out.push({
      name,
      value: typeof raw.value === "string" ? raw.value : "",
      ...(domain ? { domain } : {}),
      path,
      ...(expires !== undefined ? { expires } : {}),
      ...(typeof raw.httpOnly === "boolean" ? { httpOnly: raw.httpOnly } : {}),
      ...(typeof raw.secure === "boolean" ? { secure: raw.secure } : {}),
      ...(sameSite ? { sameSite } : {}),
    });
  }
  return out;
}

/** Convert Playwright-compatible `storageState` cookies to CDP `Network.setCookies` params. */
export function normalizeStorageStateCookiesForCdp(
  cookies: ReadonlyArray<BuiltinBrowserCookie>,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const cookie of cookies) {
    if (!cookie.name) continue;
    const param: Record<string, unknown> = {
      name: cookie.name,
      value: cookie.value ?? "",
      path: cookie.path || "/",
    };
    if (cookie.url) {
      param.url = cookie.url;
    } else if (cookie.domain) {
      param.domain = cookie.domain;
    } else {
      continue;
    }
    if (
      typeof cookie.expires === "number" &&
      Number.isFinite(cookie.expires) &&
      cookie.expires > 0
    ) {
      param.expires = cookie.expires;
    }
    if (typeof cookie.httpOnly === "boolean") param.httpOnly = cookie.httpOnly;
    if (typeof cookie.secure === "boolean") param.secure = cookie.secure;
    if (cookie.sameSite) param.sameSite = cookie.sameSite;
    out.push(param);
  }
  return out;
}

const AGENT_BLOCKED_CDP_METHODS = new Set([
  "Network.clearBrowserCookies",
  "Network.clearBrowserCache",
  "Browser.close",
  "Network.getAllCookies",
  "Network.getCookies",
  "Storage.getCookies",
  "Target.closeTarget",
  "Target.activateTarget",
  "Target.disposeBrowserContext",
  "Target.attachToTarget",
  "Page.startScreencast",
  "Page.stopScreencast",
]);

/**
 * Guardrail enforcing that AI Agent CLI calls cannot irreversibly clear the shared
 * plugin profile cookie jar/cache, shut down the browser, bypass Space tab isolation,
 * or exfiltrate raw cookies.
 */
export function assertAgentCdpMethodAllowed(
  method: string,
  params?: Record<string, unknown>,
  allowedBrowserContextId?: string | null,
): void {
  const trimmed = method.trim();
  if (
    AGENT_BLOCKED_CDP_METHODS.has(trimmed) ||
    trimmed.startsWith("Target.") ||
    trimmed.startsWith("Browser.")
  ) {
    throw new ServiceError(
      `CDP 方法 '${trimmed}' 在 AI Agent 通道被禁止（防止清空整份登录态、绕过空间隔离或导出原始凭证）。如需清理单个站点请使用 Storage.clearDataForOrigin，如需登录/导出请提示用户在设置面板操作。`,
      403,
      "AGENT_CDP_METHOD_BLOCKED",
    );
  }
  if (trimmed === "Storage.clearCookies") {
    const contextId = params?.browserContextId;
    if (typeof contextId !== "string" || !contextId.trim()) {
      throw new ServiceError(
        "Agent 禁止在不指定 browserContextId 的情况下调用 Storage.clearCookies（会清空整份独立 Profile 登录态）。",
        403,
        "AGENT_CDP_METHOD_BLOCKED",
      );
    }
    if (
      allowedBrowserContextId !== undefined &&
      (!allowedBrowserContextId || contextId.trim() !== allowedBrowserContextId)
    ) {
      throw new ServiceError(
        "Agent 仅允许在当前 AI 隔离空间自身的 browserContextId 内调用 Storage.clearCookies。",
        403,
        "AGENT_CDP_METHOD_BLOCKED",
      );
    }
  }
}

const SPECIAL_KEY_DEFINITIONS: Record<
  string,
  { code: string; keyCode: number; text?: string }
> = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Tab: { code: "Tab", keyCode: 9 },
  Escape: { code: "Escape", keyCode: 27 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Delete: { code: "Delete", keyCode: 46 },
  Space: { code: "Space", keyCode: 32, text: " " },
  " ": { code: "Space", keyCode: 32, text: " " },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  Home: { code: "Home", keyCode: 36 },
  End: { code: "End", keyCode: 35 },
  PageUp: { code: "PageUp", keyCode: 33 },
  PageDown: { code: "PageDown", keyCode: 34 },
};

/** Resolve CDP `Input.dispatchKeyEvent` parameters for named control keys and printable characters. */
export function resolveCdpKeyEventParams(
  rawKey: string,
  eventType: "keyDown" | "keyUp",
): Record<string, unknown> {
  const key = rawKey === "Space" ? " " : rawKey;
  const special = SPECIAL_KEY_DEFINITIONS[rawKey] ?? SPECIAL_KEY_DEFINITIONS[key];
  if (special) {
    return {
      type: eventType,
      key,
      code: special.code,
      windowsVirtualKeyCode: special.keyCode,
      nativeVirtualKeyCode: special.keyCode,
      ...(eventType === "keyDown" && special.text !== undefined
        ? { text: special.text, unmodifiedText: special.text }
        : {}),
    };
  }
  const singleChar = key.length === 1;
  const charCode = singleChar ? key.toUpperCase().charCodeAt(0) : undefined;
  return {
    type: eventType,
    key,
    ...(charCode !== undefined
      ? { windowsVirtualKeyCode: charCode, nativeVirtualKeyCode: charCode }
      : {}),
    ...(eventType === "keyDown" && singleChar ? { text: key, unmodifiedText: key } : {}),
  };
}
