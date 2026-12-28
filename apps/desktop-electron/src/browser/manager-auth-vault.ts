import crypto from "node:crypto";
import type { ElectronBrowserUiEvent } from "../contracts.js";
import {
  normalizeExactOrigin,
  type PasswordVaultService,
  type VaultOriginHint,
} from "../password-vault.js";
import type {
  ManagedTab,
  PendingHttpAuthEntry,
  PendingSaveOfferEntry,
  PreloadIpcListener,
  PreloadIpcMainLike,
} from "./manager-types.js";

export interface BrowserAuthVaultCallbacks {
  vault: PasswordVaultService | null;
  tabs: Map<string, ManagedTab>;
  tabByWebContents: WeakMap<object, ManagedTab>;
  getAttachedTabId: () => string | null;
  emitUiEvent: (event: ElectronBrowserUiEvent) => void;
}

/**
 * Manages HTTP Basic/Proxy Auth prompts, preload IPC vault listeners
 * (with idempotent unsubscribe and automatic teardown), save offers,
 * and exact-origin autofill gating.
 */
export class BrowserAuthVaultController {
  private pendingHttpAuth = new Map<string, PendingHttpAuthEntry>();
  private pendingSaveOffers = new Map<string, PendingSaveOfferEntry>();
  private handledLoginEvents = new WeakSet<object>();
  private preloadIpcUnsubscribe: (() => void) | null = null;

  constructor(private readonly ctx: BrowserAuthVaultCallbacks) {}

  emitOriginMatchesForTab(tab: ManagedTab, rawUrl?: string): VaultOriginHint[] {
    if (tab.spaceKind !== "user" || !this.ctx.vault) return [];
    const origin = normalizeExactOrigin(rawUrl ?? tab.url);
    const matches = origin ? this.ctx.vault.listOriginHints(origin) : [];
    this.ctx.emitUiEvent({
      kind: "vault_origin_matches",
      payload: {
        tabId: tab.id,
        origin,
        matches,
      },
    });
    return matches;
  }

  handleWebContentsLogin(
    wc: unknown,
    event: { preventDefault: () => void },
    request: { url?: string } | undefined,
    authInfo:
      | { isProxy?: boolean; scheme?: string; host?: string; port?: number; realm?: string }
      | undefined,
    callback: (username?: string, password?: string) => void,
    knownTab?: ManagedTab,
  ): boolean {
    if (event && typeof event === "object") {
      if (this.handledLoginEvents.has(event)) {
        return true;
      }
      this.handledLoginEvents.add(event);
    }
    const tab =
      knownTab ??
      (wc && typeof wc === "object" ? this.ctx.tabByWebContents.get(wc) : undefined);
    if (tab && tab.spaceKind === "agent") {
      event.preventDefault();
      callback();
      return true;
    }
    event.preventDefault();
    const requestId = `auth-${crypto.randomUUID().slice(0, 10)}`;
    const host = String(authInfo?.host ?? "");
    const port = Number(authInfo?.port ?? 0);
    const isProxy = Boolean(authInfo?.isProxy);
    const scheme = String(authInfo?.scheme ?? "basic");
    const realm = String(authInfo?.realm ?? "");
    const url = String(request?.url ?? tab?.url ?? "");
    const origin =
      normalizeExactOrigin(url) ??
      (host ? `${port === 443 ? "https" : "http"}://${host}${port && port !== 80 && port !== 443 ? `:${port}` : ""}` : "");
    const savedUsernames =
      origin && this.ctx.vault
        ? this.ctx.vault.listOriginHints(origin).map((h) => h.usernameHint)
        : [];

    const timer = setTimeout(() => {
      if (this.pendingHttpAuth.has(requestId)) {
        this.pendingHttpAuth.delete(requestId);
        callback();
        this.ctx.emitUiEvent({ kind: "http_auth_resolved", payload: { requestId } });
      }
    }, 120_000);
    timer.unref?.();

    this.pendingHttpAuth.set(requestId, {
      requestId,
      tabId: tab?.id ?? null,
      origin,
      url,
      realm,
      isProxy,
      scheme,
      host,
      port,
      callback,
      timer,
    });
    this.ctx.emitUiEvent({
      kind: "http_auth_required",
      payload: {
        requestId,
        tabId: tab?.id ?? null,
        origin,
        url,
        realm,
        isProxy,
        scheme,
        host,
        port,
        savedUsernames,
      },
    });
    return true;
  }

  submitHttpAuth(input: {
    requestId: string;
    action: "submit" | "cancel";
    username?: string;
    password?: string;
    saveToVault?: boolean;
  }): { ok: boolean } {
    const entry = this.pendingHttpAuth.get(input.requestId);
    if (!entry) {
      return { ok: false };
    }
    this.pendingHttpAuth.delete(input.requestId);
    clearTimeout(entry.timer);
    if (input.action === "cancel") {
      entry.callback();
      this.ctx.emitUiEvent({
        kind: "http_auth_resolved",
        payload: { requestId: input.requestId },
      });
      return { ok: true };
    }
    const username = input.username ?? "";
    const password = input.password ?? "";
    if (
      input.saveToVault &&
      this.ctx.vault &&
      entry.origin &&
      username &&
      password &&
      !this.ctx.vault.isNeverSaveOrigin(entry.origin)
    ) {
      try {
        this.ctx.vault.saveOrUpdateCredential({
          origin: entry.origin,
          username,
          password,
          source: "http-auth",
        });
        this.ctx.emitUiEvent({ kind: "vault_state_changed" });
      } catch {
        // do not block HTTP auth submit if vault is locked or unavailable
      }
    }
    entry.callback(username, password);
    this.ctx.emitUiEvent({
      kind: "http_auth_resolved",
      payload: { requestId: input.requestId },
    });
    return { ok: true };
  }

  bindPreloadIpc(ipcMainLike: PreloadIpcMainLike): () => void {
    // Replace any existing binding cleanly so repeated bind calls never leak listeners.
    this.unbindPreloadIpc();

    const onFormSubmitted: PreloadIpcListener = (event, payload) => {
      if (payload && typeof payload === "object") {
        this.handlePreloadFormSubmitted(
          event.sender,
          payload as { origin?: unknown; username?: unknown; password?: unknown },
        );
      }
    };
    const onFieldFocus: PreloadIpcListener = (event, payload) => {
      if (payload && typeof payload === "object") {
        this.handlePreloadFieldFocus(event.sender, payload as { origin?: unknown });
      }
    };

    ipcMainLike.on("gs:browser-vault:form-submitted", onFormSubmitted);
    ipcMainLike.on("gs:browser-vault:field-focus", onFieldFocus);

    let removed = false;
    const unsubscribe = () => {
      if (removed) return;
      removed = true;
      const removeFn = ipcMainLike.removeListener ?? ipcMainLike.off;
      if (typeof removeFn === "function") {
        removeFn.call(ipcMainLike, "gs:browser-vault:form-submitted", onFormSubmitted);
        removeFn.call(ipcMainLike, "gs:browser-vault:field-focus", onFieldFocus);
      }
      if (this.preloadIpcUnsubscribe === unsubscribe) {
        this.preloadIpcUnsubscribe = null;
      }
    };
    this.preloadIpcUnsubscribe = unsubscribe;
    return unsubscribe;
  }

  unbindPreloadIpc(): void {
    if (this.preloadIpcUnsubscribe) {
      const fn = this.preloadIpcUnsubscribe;
      this.preloadIpcUnsubscribe = null;
      fn();
    }
  }

  handlePreloadFormSubmitted(
    sender: unknown,
    payload: { origin?: unknown; username?: unknown; password?: unknown },
  ): { offered: boolean; offerId?: string; reason?: string } {
    if (!this.ctx.vault || !sender || typeof sender !== "object") {
      return { offered: false, reason: "vault_unavailable" };
    }
    const tab = this.ctx.tabByWebContents.get(sender);
    if (!tab || tab.spaceKind !== "user") {
      return { offered: false, reason: "not_user_space" };
    }
    const senderOrigin = normalizeExactOrigin(tab.view.webContents.getURL());
    const reportedOrigin =
      typeof payload.origin === "string" ? normalizeExactOrigin(payload.origin) : null;
    if (!senderOrigin || !reportedOrigin || senderOrigin !== reportedOrigin) {
      return { offered: false, reason: "origin_mismatch" };
    }
    const password = typeof payload.password === "string" ? payload.password : "";
    const username = typeof payload.username === "string" ? payload.username.trim() : "";
    if (!password) {
      return { offered: false, reason: "empty_password" };
    }
    if (this.ctx.vault.isNeverSaveOrigin(senderOrigin)) {
      return { offered: false, reason: "never_save" };
    }
    let match: { status: "new" | "unchanged" | "updated"; existingId: string | null };
    try {
      match = this.ctx.vault.checkCredentialMatch(senderOrigin, username, password);
    } catch {
      return { offered: false, reason: "vault_unavailable" };
    }
    if (match.status === "unchanged") {
      return { offered: false, reason: "unchanged" };
    }

    for (const [oldId, existing] of this.pendingSaveOffers.entries()) {
      if (existing.tabId === tab.id) {
        clearTimeout(existing.timer);
        this.pendingSaveOffers.delete(oldId);
      }
    }

    const offerId = `offer-${crypto.randomUUID().slice(0, 10)}`;
    const host = new URL(senderOrigin).host;
    const timer = setTimeout(() => {
      const stale = this.pendingSaveOffers.get(offerId);
      if (stale) {
        this.pendingSaveOffers.delete(offerId);
        this.ctx.emitUiEvent({
          kind: "vault_save_offer",
          payload: { offerId, expired: true },
        });
      }
    }, 30_000);
    timer.unref?.();

    this.pendingSaveOffers.set(offerId, {
      offerId,
      tabId: tab.id,
      origin: senderOrigin,
      host,
      username,
      password,
      mode: match.status === "updated" ? "update" : "save",
      timer,
    });
    this.ctx.emitUiEvent({
      kind: "vault_save_offer",
      payload: {
        offerId,
        tabId: tab.id,
        origin: senderOrigin,
        host,
        usernameHint: username || "(未填写用户名)",
        mode: match.status === "updated" ? "update" : "save",
      },
    });
    return { offered: true, offerId };
  }

  handlePreloadFieldFocus(
    sender: unknown,
    payload: { origin?: unknown },
  ): { ok: boolean; matches: VaultOriginHint[] } {
    if (!this.ctx.vault || !sender || typeof sender !== "object") {
      return { ok: false, matches: [] };
    }
    const tab = this.ctx.tabByWebContents.get(sender);
    if (!tab || tab.spaceKind !== "user") {
      return { ok: false, matches: [] };
    }
    const senderOrigin = normalizeExactOrigin(tab.view.webContents.getURL());
    const reportedOrigin =
      typeof payload.origin === "string" ? normalizeExactOrigin(payload.origin) : null;
    if (!senderOrigin || !reportedOrigin || senderOrigin !== reportedOrigin) {
      return { ok: false, matches: [] };
    }
    const matches = this.emitOriginMatchesForTab(tab, senderOrigin);
    return { ok: true, matches };
  }

  respondToSaveOffer(input: {
    offerId: string;
    decision: "save" | "dismiss" | "never";
  }): { ok: boolean; action: string } {
    const offer = this.pendingSaveOffers.get(input.offerId);
    if (!offer) {
      return { ok: false, action: "expired" };
    }
    this.pendingSaveOffers.delete(input.offerId);
    clearTimeout(offer.timer);
    if (input.decision === "dismiss") {
      return { ok: true, action: "dismissed" };
    }
    if (!this.ctx.vault) {
      return { ok: false, action: "vault_unavailable" };
    }
    if (input.decision === "never") {
      this.ctx.vault.addNeverSaveOrigin(offer.origin);
      this.ctx.emitUiEvent({ kind: "vault_state_changed" });
      return { ok: true, action: "never_saved" };
    }
    const saved = this.ctx.vault.saveOrUpdateCredential({
      origin: offer.origin,
      username: offer.username,
      password: offer.password,
      source: "capture",
    });
    const tab = this.ctx.tabs.get(offer.tabId);
    if (tab) {
      this.emitOriginMatchesForTab(tab, offer.origin);
    }
    this.ctx.emitUiEvent({ kind: "vault_state_changed" });
    return { ok: true, action: saved.action };
  }

  getOriginMatchesForTab(tabId?: string | null): { origin: string | null; matches: VaultOriginHint[] } {
    const attachedId = this.ctx.getAttachedTabId();
    const tab =
      (tabId ? this.ctx.tabs.get(tabId) : undefined) ??
      (attachedId ? this.ctx.tabs.get(attachedId) : undefined) ??
      Array.from(this.ctx.tabs.values()).find((t) => t.spaceKind === "user");
    if (!tab || tab.spaceKind !== "user" || !this.ctx.vault) {
      return { origin: null, matches: [] };
    }
    const origin = normalizeExactOrigin(tab.view.webContents.getURL() || tab.url);
    return {
      origin,
      matches: origin ? this.ctx.vault.listOriginHints(origin) : [],
    };
  }

  autofillCredential(input: { credentialId: string; tabId?: string | null }): { ok: boolean } {
    if (!this.ctx.vault) {
      throw new Error("密码库未初始化");
    }
    const attachedId = this.ctx.getAttachedTabId();
    const tab =
      (input.tabId ? this.ctx.tabs.get(input.tabId) : undefined) ??
      (attachedId ? this.ctx.tabs.get(attachedId) : undefined);
    if (!tab || tab.spaceKind !== "user") {
      const err = new Error("仅允许在用户空间标签页执行自动填充。") as Error & {
        code?: string;
        statusCode?: number;
      };
      err.code = "VAULT_USER_SPACE_ONLY";
      err.statusCode = 403;
      throw err;
    }
    const expectedOrigin = normalizeExactOrigin(tab.view.webContents.getURL() || tab.url);
    if (!expectedOrigin) {
      return { ok: false };
    }
    const cred = this.ctx.vault.getCredentialForAutofill(input.credentialId, expectedOrigin);
    if (!tab.view.webContents.isDestroyed()) {
      tab.view.webContents.send?.("gs:browser-vault:fill", {
        expectedOrigin: cred.origin,
        username: cred.username,
        password: cred.password,
      });
    }
    return { ok: true };
  }

  clearForTab(tabId: string): void {
    for (const [reqId, auth] of this.pendingHttpAuth.entries()) {
      if (auth.tabId === tabId) {
        this.pendingHttpAuth.delete(reqId);
        clearTimeout(auth.timer);
        auth.callback();
        this.ctx.emitUiEvent({ kind: "http_auth_resolved", payload: { requestId: reqId } });
      }
    }
    for (const [offerId, offer] of this.pendingSaveOffers.entries()) {
      if (offer.tabId === tabId) {
        this.pendingSaveOffers.delete(offerId);
        clearTimeout(offer.timer);
      }
    }
  }

  clearAll(): void {
    for (const [reqId, auth] of this.pendingHttpAuth.entries()) {
      this.pendingHttpAuth.delete(reqId);
      clearTimeout(auth.timer);
      auth.callback();
    }
    for (const [offerId, offer] of this.pendingSaveOffers.entries()) {
      this.pendingSaveOffers.delete(offerId);
      clearTimeout(offer.timer);
    }
    this.unbindPreloadIpc();
  }
}
