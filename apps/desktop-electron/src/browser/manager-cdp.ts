import crypto from "node:crypto";
import { formatCdpRemoteObject, isAbortedNavigationError } from "./manager-helpers.js";
import type {
  BrowserBridgeEventPayload,
  BrowserConsoleEvent,
  BrowserViewportConfig,
  ManagedTab,
} from "./manager-types.js";

export interface BrowserCdpContext {
  getViewport: () => BrowserViewportConfig;
  getAttachedTabId: () => string | null;
  getTabOrThrow: (tabId: string) => ManagedTab;
  getFallbackTab: () => ManagedTab | undefined;
  emitBridgeEvent: (event: BrowserBridgeEventPayload) => void;
}

export async function ensureTabPrewarmed(tab: ManagedTab): Promise<void> {
  if (tab.prewarmed) return;
  const currentUrl = tab.view.webContents.getURL();
  if (!currentUrl) {
    // CRITICAL (Electron 45 POC): Load about:blank before debugger.attach("1.3") + Page.enable
    // to prevent Page.enable from hanging indefinitely on fresh views.
    try {
      await tab.view.webContents.loadURL("about:blank");
    } catch (err) {
      if (!isAbortedNavigationError(err)) {
        throw err;
      }
    }
  }
  tab.prewarmed = true;
}

export async function applyViewportMetricsToTab(
  tab: ManagedTab,
  viewport: BrowserViewportConfig,
): Promise<void> {
  if (!tab.debuggerAttached) return;
  if (viewport.preset === "desktop") {
    // Clear override so Electron right-dock WebContentsView renders natively at Retina 2x DPR.
    await tab.view.webContents.debugger
      .sendCommand("Emulation.clearDeviceMetricsOverride")
      .catch(() => undefined);
    return;
  }
  await tab.view.webContents.debugger.sendCommand("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: viewport.deviceScaleFactor,
    mobile: viewport.preset === "mobile",
  });
}

export async function ensureDebuggerAttachedForTab(
  ctx: BrowserCdpContext,
  tab: ManagedTab,
): Promise<void> {
  const wc = tab.view.webContents;
  if (wc.isDestroyed()) {
    throw new Error(`Tab '${tab.id}' webContents is destroyed`);
  }
  await ensureTabPrewarmed(tab);
  if (!tab.debuggerListenersBound) {
    tab.debuggerListenersBound = true;
    wc.debugger.on("detach", () => {
      tab.debuggerAttached = false;
      tab.domainsEnabled = false;
    });
    wc.debugger.on("message", (_ev, methodRaw, paramsRaw) => {
      const method = String(methodRaw ?? "");
      const params = (paramsRaw ?? {}) as Record<string, unknown>;
      if (method === "Runtime.consoleAPICalled") {
        const rawType = String(params.type ?? "log");
        const level: BrowserConsoleEvent["level"] =
          rawType === "warning"
            ? "warn"
            : rawType === "error" || rawType === "assert"
              ? "error"
              : rawType === "info"
                ? "info"
                : rawType === "debug"
                  ? "debug"
                  : "log";
        const args = Array.isArray(params.args)
          ? (params.args as Array<Record<string, unknown>>)
          : [];
        const text = args.map(formatCdpRemoteObject).join(" ").trim();
        if (text) {
          ctx.emitBridgeEvent({
            type: "console",
            entry: {
              id: `con-${crypto.randomUUID().slice(0, 8)}`,
              tabId: tab.id,
              level,
              text: text.slice(0, 2000),
              source: "console",
              timestamp: Date.now(),
            },
          });
        }
        return;
      }
      if (method === "Runtime.exceptionThrown") {
        const details = (params.exceptionDetails ?? {}) as {
          text?: string;
          exception?: { description?: string };
        };
        const text =
          details.exception?.description ?? details.text ?? "Uncaught runtime exception";
        ctx.emitBridgeEvent({
          type: "console",
          entry: {
            id: `con-${crypto.randomUUID().slice(0, 8)}`,
            tabId: tab.id,
            level: "error",
            text: text.slice(0, 2000),
            source: "exception",
            timestamp: Date.now(),
          },
        });
        return;
      }
      if (method === "Page.javascriptDialogOpening") {
        ctx.emitBridgeEvent({
          type: "dialog_opened",
          tabId: tab.id,
          dialog: {
            type: String(params.type ?? "alert"),
            message: String(params.message ?? ""),
            ...(typeof params.defaultPrompt === "string"
              ? { defaultPrompt: params.defaultPrompt }
              : {}),
            ...(typeof params.url === "string" ? { url: params.url } : {}),
          },
        });
        return;
      }
      if (method === "Page.javascriptDialogClosed") {
        ctx.emitBridgeEvent({
          type: "dialog_closed",
          tabId: tab.id,
        });
      }
    });
  }

  if (!tab.debuggerAttached || !wc.debugger.isAttached()) {
    wc.debugger.attach("1.3");
    tab.debuggerAttached = true;
    tab.domainsEnabled = false;
  }

  if (!tab.domainsEnabled) {
    tab.domainsEnabled = true;
    await Promise.allSettled([
      wc.debugger.sendCommand("Page.enable"),
      wc.debugger.sendCommand("Runtime.enable"),
      wc.debugger.sendCommand("DOM.enable"),
      wc.debugger.sendCommand("Accessibility.enable"),
    ]);
    if (tab.readOnly && ctx.getAttachedTabId() === tab.id) {
      await wc.debugger
        .sendCommand("Input.setIgnoreInputEvents", { ignore: true })
        .catch(() => undefined);
    }
    await applyViewportMetricsToTab(tab, ctx.getViewport()).catch(() => undefined);
  }
}

export async function sendCdpCommand(
  ctx: BrowserCdpContext,
  tabId: string | null,
  method: string,
  params?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const resolvedTab = tabId ? ctx.getTabOrThrow(tabId) : ctx.getFallbackTab();
  if (!resolvedTab) {
    throw new Error("当前没有可用的 Electron 浏览器标签页");
  }
  await ensureDebuggerAttachedForTab(ctx, resolvedTab);
  const shouldTempAllowInput =
    resolvedTab.readOnly &&
    ctx.getAttachedTabId() === resolvedTab.id &&
    (method === "Input.dispatchMouseEvent" ||
      method === "Input.dispatchKeyEvent" ||
      method === "Input.insertText");
  const runCommand = async () => {
    if (shouldTempAllowInput) {
      await resolvedTab.view.webContents.debugger
        .sendCommand("Input.setIgnoreInputEvents", { ignore: false })
        .catch(() => undefined);
    }
    try {
      const res = await resolvedTab.view.webContents.debugger.sendCommand(
        method,
        params ?? {},
      );
      return (res && typeof res === "object" ? res : {}) as Record<string, unknown>;
    } finally {
      if (
        shouldTempAllowInput &&
        resolvedTab.readOnly &&
        ctx.getAttachedTabId() === resolvedTab.id &&
        !resolvedTab.view.webContents.isDestroyed() &&
        resolvedTab.view.webContents.debugger.isAttached()
      ) {
        await resolvedTab.view.webContents.debugger
          .sendCommand("Input.setIgnoreInputEvents", { ignore: true })
          .catch(() => undefined);
      }
    }
  };
  try {
    return await runCommand();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/detached|not attached/i.test(msg)) {
      resolvedTab.debuggerAttached = false;
      resolvedTab.domainsEnabled = false;
      await ensureDebuggerAttachedForTab(ctx, resolvedTab);
      return await runCommand();
    }
    throw err;
  }
}

export async function evaluateInTab(
  ctx: BrowserCdpContext,
  input: {
    tabId: string;
    expression: string;
    awaitPromise?: boolean;
  },
): Promise<{ type: string; value: unknown; exception: string | null }> {
  const res = await sendCdpCommand(ctx, input.tabId, "Runtime.evaluate", {
    expression: input.expression,
    returnByValue: true,
    awaitPromise: input.awaitPromise ?? true,
  });
  const resultObj = (res.result ?? {}) as { type?: string; value?: unknown };
  const excObj = res.exceptionDetails as
    | { text?: string; exception?: { description?: string } }
    | undefined;
  return {
    type: String(resultObj.type ?? "undefined"),
    value: resultObj.value,
    exception: excObj ? (excObj.exception?.description ?? excObj.text ?? "Error") : null,
  };
}
