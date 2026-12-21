import type { BrowserRpcClient } from "./rpc-client.js";
import { buildHelpTopic } from "./skill-guide.js";

export interface OpenSpaceOptions {
  url?: string;
  isolated?: boolean;
  createNew?: boolean;
}

export interface SnapshotOptions {
  scope?: "viewport" | "full_page" | "interactive" | "interactive_only" | "subtree";
  root?: string;
  maxNodes?: number;
}

export interface WaitForSelectorOptions {
  state?: "visible" | "attached" | "hidden";
  timeoutMs?: number;
  timeout?: number;
}

export interface WaitOptions {
  timeoutMs?: number;
  timeout?: number;
  pollingMs?: number;
}

function serializeFnOrExpr(
  fnOrExpr: string | ((...args: unknown[]) => unknown),
  arg?: unknown,
): { expression: string; argJson?: string } {
  if (typeof fnOrExpr === "function") {
    const source = fnOrExpr.toString();
    return arg !== undefined
      ? { expression: source, argJson: JSON.stringify(arg) }
      : { expression: `(${source})()` };
  }
  return {
    expression: fnOrExpr,
    ...(arg !== undefined ? { argJson: JSON.stringify(arg) } : {}),
  };
}

export interface PageHandle {
  readonly id: string;
  readonly label: string;
  readonly spaceId: string;
  url(): Promise<string>;
  title(): Promise<string>;
  snapshot(opts?: SnapshotOptions): Promise<Record<string, unknown>>;
  screenshot(opts?: { path?: string; fullPage?: boolean }): Promise<Record<string, unknown>>;
  console(opts?: { limit?: number; clear?: boolean }): Promise<Record<string, unknown>>;
  goto(url: string, opts?: { waitUntil?: "load" | "domcontentloaded" | "commit"; timeoutMs?: number; timeout?: number }): Promise<Record<string, unknown>>;
  reload(): Promise<Record<string, unknown>>;
  waitForSelector(target: string, opts?: WaitForSelectorOptions): Promise<Record<string, unknown>>;
  waitForURL(pattern: string | RegExp, opts?: WaitOptions): Promise<Record<string, unknown>>;
  waitForFunction(fnOrExpr: string | ((...args: unknown[]) => unknown), arg?: unknown, opts?: WaitOptions): Promise<Record<string, unknown>>;
  waitForEvent(event: "popup" | "download" | "dialog", opts?: WaitOptions): Promise<unknown>;
  click(target: string): Promise<Record<string, unknown>>;
  fill(target: string, value: string): Promise<Record<string, unknown>>;
  press(key: string): Promise<Record<string, unknown>>;
  hover(target: string): Promise<Record<string, unknown>>;
  selectOption(target: string, value: string | string[]): Promise<Record<string, unknown>>;
  readonly mouse: {
    move(x: number, y: number): Promise<Record<string, unknown>>;
    click(x: number, y: number, opts?: { button?: "left" | "right" | "middle"; clickCount?: number }): Promise<Record<string, unknown>>;
    down(x: number, y: number, opts?: { button?: "left" | "right" | "middle" }): Promise<Record<string, unknown>>;
    up(x: number, y: number, opts?: { button?: "left" | "right" | "middle" }): Promise<Record<string, unknown>>;
    wheel(deltaX: number, deltaY: number, opts?: { x?: number; y?: number }): Promise<Record<string, unknown>>;
  };
  readonly keyboard: {
    press(key: string): Promise<Record<string, unknown>>;
    down(key: string): Promise<Record<string, unknown>>;
    up(key: string): Promise<Record<string, unknown>>;
    type(text: string): Promise<Record<string, unknown>>;
    insertText(text: string): Promise<Record<string, unknown>>;
  };
  acceptDialog(promptText?: string): Promise<Record<string, unknown>>;
  dismissDialog(): Promise<Record<string, unknown>>;
  evaluate(fnOrExpr: string | ((...args: unknown[]) => unknown), arg?: unknown): Promise<unknown>;
  fetch(url: string, init?: Record<string, unknown>): Promise<Record<string, unknown>>;
  cdp(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface SpaceHandle {
  readonly id: string;
  readonly name: string;
  page(labelOrTabId?: string): PageHandle;
  pages(): Promise<PageHandle[]>;
  tabs(): Promise<Array<Record<string, unknown>>>;
  newPage(url?: string): Promise<PageHandle>;
  handOff(reason: string): Promise<Record<string, unknown>>;
  waitForControl(opts?: { timeoutMs?: number; timeout?: number }): Promise<Record<string, unknown>>;
  finish(opts?: { keep?: string[] }): Promise<Record<string, unknown>>;
}

export function createPageHandle(
  client: BrowserRpcClient,
  spaceId: string,
  pageId: string,
): PageHandle {
  const target = { spaceId, pageId };

  const handle: PageHandle = {
    id: pageId,
    label: pageId,
    spaceId,

    async url(): Promise<string> {
      const info = await client.call<{ url: string }>("page.info", target);
      return info.url;
    },

    async title(): Promise<string> {
      const info = await client.call<{ title: string }>("page.info", target);
      return info.title;
    },

    snapshot(opts?: SnapshotOptions) {
      return client.call("page.snapshot", { ...target, ...(opts ?? {}) });
    },

    screenshot(opts?: { path?: string; fullPage?: boolean }) {
      return client.call("page.screenshot", {
        ...target,
        ...(opts?.path ? { path: opts.path } : {}),
        ...(opts?.fullPage !== undefined ? { fullPage: opts.fullPage } : {}),
      });
    },

    console(opts?: { limit?: number; clear?: boolean }) {
      return client.call("page.console", { ...target, ...(opts ?? {}) });
    },

    goto(url: string, opts?: { waitUntil?: "load" | "domcontentloaded" | "commit"; timeoutMs?: number; timeout?: number }) {
      const timeoutMs = opts?.timeoutMs ?? opts?.timeout;
      return client.call(
        "page.goto",
        {
          ...target,
          url,
          ...(opts?.waitUntil ? { waitUntil: opts.waitUntil } : {}),
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        },
        timeoutMs ? { timeoutMs: timeoutMs + 5_000 } : undefined,
      );
    },

    reload() {
      return client.call("page.reload", target);
    },

    waitForSelector(selector: string, opts?: WaitForSelectorOptions) {
      const timeoutMs = opts?.timeoutMs ?? opts?.timeout ?? 5_000;
      return client.call(
        "page.waitForSelector",
        {
          ...target,
          target: selector,
          ...(opts?.state ? { state: opts.state } : {}),
          timeoutMs,
        },
        { timeoutMs: timeoutMs + 5_000 },
      );
    },

    waitForURL(pattern: string | RegExp, opts?: WaitOptions) {
      const timeoutMs = opts?.timeoutMs ?? opts?.timeout ?? 10_000;
      const isRegex = pattern instanceof RegExp;
      return client.call(
        "page.waitForURL",
        {
          ...target,
          pattern: isRegex ? pattern.source : pattern,
          isRegex,
          ...(isRegex && pattern.flags ? { regexFlags: pattern.flags } : {}),
          timeoutMs,
        },
        { timeoutMs: timeoutMs + 5_000 },
      );
    },

    waitForFunction(fnOrExpr, arg, opts) {
      const timeoutMs = opts?.timeoutMs ?? opts?.timeout ?? 10_000;
      const serialized = serializeFnOrExpr(fnOrExpr, arg);
      return client.call(
        "page.waitForFunction",
        {
          ...target,
          ...serialized,
          timeoutMs,
          ...(opts?.pollingMs ? { pollingMs: opts.pollingMs } : {}),
        },
        { timeoutMs: timeoutMs + 5_000 },
      );
    },

    async waitForEvent(event, opts) {
      const timeoutMs = opts?.timeoutMs ?? opts?.timeout ?? 10_000;
      const res = await client.call<Record<string, unknown>>(
        "page.waitForEvent",
        { ...target, event, timeoutMs },
        { timeoutMs: timeoutMs + 5_000 },
      );
      if (event === "popup" && typeof res.label === "string") {
        return createPageHandle(client, spaceId, res.label);
      }
      return res;
    },

    click(selector: string) {
      return client.call("page.click", { ...target, target: selector });
    },

    fill(selector: string, value: string) {
      return client.call("page.fill", { ...target, target: selector, value });
    },

    press(key: string) {
      return client.call("page.press", { ...target, key });
    },

    hover(selector: string) {
      return client.call("page.hover", { ...target, target: selector });
    },

    selectOption(selector: string, value: string | string[]) {
      return client.call("page.selectOption", {
        ...target,
        target: selector,
        ...(Array.isArray(value) ? { values: value } : { value }),
      });
    },

    mouse: {
      move: (x, y) => client.call("page.mouse", { ...target, action: "move", x, y }),
      click: (x, y, opts) =>
        client.call("page.mouse", { ...target, action: "click", x, y, ...(opts ?? {}) }),
      down: (x, y, opts) =>
        client.call("page.mouse", { ...target, action: "down", x, y, ...(opts ?? {}) }),
      up: (x, y, opts) =>
        client.call("page.mouse", { ...target, action: "up", x, y, ...(opts ?? {}) }),
      wheel: (deltaX, deltaY, opts) =>
        client.call("page.mouse", { ...target, action: "wheel", x: opts?.x ?? 0, y: opts?.y ?? 0, deltaX, deltaY }),
    },

    keyboard: {
      press: (key) => client.call("page.keyboard", { ...target, action: "press", key }),
      down: (key) => client.call("page.keyboard", { ...target, action: "down", key }),
      up: (key) => client.call("page.keyboard", { ...target, action: "up", key }),
      type: (text) => client.call("page.keyboard", { ...target, action: "type", text }),
      insertText: (text) => client.call("page.keyboard", { ...target, action: "insertText", text }),
    },

    acceptDialog(promptText?: string) {
      return client.call("page.dialog", {
        ...target,
        accept: true,
        ...(promptText !== undefined ? { promptText } : {}),
      });
    },

    dismissDialog() {
      return client.call("page.dialog", { ...target, accept: false });
    },

    async evaluate(fnOrExpr, arg) {
      const serialized = serializeFnOrExpr(fnOrExpr, arg);
      const res = await client.call<{ value: unknown; exception: string | null }>(
        "page.evaluate",
        { ...target, ...serialized, awaitPromise: true },
      );
      if (res.exception) {
        throw new Error(res.exception);
      }
      return res.value;
    },

    fetch(url: string, init?: Record<string, unknown>) {
      return client.call("page.fetch", { ...target, url, ...(init ? { init } : {}) });
    },

    cdp(method: string, params?: Record<string, unknown>) {
      return client.call("page.cdp", { ...target, method, ...(params ? { params } : {}) });
    },
  };

  return handle;
}

export function createSpaceHandle(
  client: BrowserRpcClient,
  spaceId: string,
  spaceName: string,
): SpaceHandle {
  return {
    id: spaceId,
    name: spaceName,

    page(labelOrTabId = "p1"): PageHandle {
      return createPageHandle(client, spaceId, labelOrTabId);
    },

    async pages(): Promise<PageHandle[]> {
      const res = await client.call<{ tabs: Array<{ id: string; label?: string }> }>(
        "pages.list",
        { spaceId },
      );
      return (res.tabs ?? []).map((t) => createPageHandle(client, spaceId, t.label ?? t.id));
    },

    async tabs(): Promise<Array<Record<string, unknown>>> {
      const res = await client.call<{ tabs: Array<Record<string, unknown>> }>(
        "pages.list",
        { spaceId },
      );
      return res.tabs ?? [];
    },

    async newPage(url?: string): Promise<PageHandle> {
      const res = await client.call<{ tabId: string; label?: string }>(
        "pages.create",
        { spaceId, ...(url ? { url } : {}) },
      );
      return createPageHandle(client, spaceId, res.label ?? res.tabId);
    },

    handOff(reason: string) {
      return client.call("spaces.handoff", { spaceId, reason });
    },

    waitForControl(opts) {
      const timeoutMs = opts?.timeoutMs ?? opts?.timeout ?? 60_000;
      return client.call(
        "spaces.waitForControl",
        { spaceId, timeoutMs },
        { timeoutMs: timeoutMs + 5_000 },
      );
    },

    finish(opts) {
      return client.call("spaces.finish", {
        spaceId,
        ...(opts?.keep ? { keep: opts.keep } : {}),
      });
    },
  };
}

export function createScriptRuntimeApi(client: BrowserRpcClient) {
  return {
    async listSpaces() {
      return client.call("spaces.list", {});
    },
    async openSpace(nameOrOpts?: string | OpenSpaceOptions, maybeOpts?: OpenSpaceOptions) {
      const name = typeof nameOrOpts === "string" ? nameOrOpts : undefined;
      const opts =
        typeof nameOrOpts === "object" && nameOrOpts !== null
          ? nameOrOpts
          : (maybeOpts ?? {});
      const res = await client.call<{
        spaceId: string;
        space: { id: string; name: string };
      }>("spaces.open", {
        ...(name ? { name } : {}),
        ...(opts.url ? { url: opts.url } : {}),
        ...(opts.isolated !== undefined ? { isolated: opts.isolated } : {}),
        ...(opts.createNew !== undefined ? { createNew: opts.createNew } : {}),
      });
      return createSpaceHandle(client, res.spaceId, res.space?.name ?? name ?? res.spaceId);
    },
    async useSpace(nameOrId: string) {
      const res = await client.call<{
        spaceId: string;
        space: { id: string; name: string };
      }>("spaces.use", { nameOrId });
      return createSpaceHandle(client, res.spaceId, res.space?.name ?? nameOrId);
    },
    help(topic?: string) {
      return buildHelpTopic(topic);
    },
  };
}
