// Sandboxed isolated User-Space preload compiled to dist/browser-user-preload.cjs.
// SECURITY: ZERO contextBridge.exposeInMainWorld and ZERO window-exposed APIs.
// Attached strictly to spaceKind === "user" WebContentsViews, NEVER to Agent Spaces.
const { ipcRenderer } = require("electron") as typeof import("electron");

const CHANNEL_FORM_SUBMITTED = "gs:browser-vault:form-submitted";
const CHANNEL_FIELD_FOCUS = "gs:browser-vault:field-focus";
const CHANNEL_FILL = "gs:browser-vault:fill";

interface CredentialDraft {
  origin: string;
  username: string;
  password: string;
}

const nativeValueSetter = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  "value",
)?.set;

let lastDraft: CredentialDraft | null = null;
let lastSentSignature = "";
let lastSentAt = 0;

function isElementVisible(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getHttpOrigin(): string | null {
  try {
    const origin = window.location.origin;
    if (origin && (origin.startsWith("http://") || origin.startsWith("https://"))) {
      return origin;
    }
    return null;
  } catch {
    return null;
  }
}

function isUsernameCandidate(el: HTMLInputElement): boolean {
  const type = (el.type || "text").toLowerCase();
  if (type !== "text" && type !== "email" && type !== "tel" && type !== "url" && type !== "") {
    return false;
  }
  if (el.readOnly || el.disabled) return false;
  return isElementVisible(el);
}

function findBestUsernameInput(passwordInput: HTMLInputElement): HTMLInputElement | null {
  const scope: ParentNode = passwordInput.form ?? document;
  const inputs = Array.from(scope.querySelectorAll("input"));
  const pwdIndex = inputs.indexOf(passwordInput);

  // Prefer explicit autocomplete=username or email inputs before password field.
  for (let i = inputs.length - 1; i >= 0; i -= 1) {
    const candidate = inputs[i]!;
    if (candidate === passwordInput || !isUsernameCandidate(candidate)) continue;
    const ac = (candidate.autocomplete || "").toLowerCase();
    if (ac.includes("username") || ac.includes("email")) {
      return candidate;
    }
  }
  if (pwdIndex > 0) {
    for (let i = pwdIndex - 1; i >= 0; i -= 1) {
      const candidate = inputs[i]!;
      if (isUsernameCandidate(candidate)) {
        return candidate;
      }
    }
  }
  for (const candidate of inputs) {
    if (candidate !== passwordInput && isUsernameCandidate(candidate)) {
      return candidate;
    }
  }
  return null;
}

function collectCredentialFromScope(scope: ParentNode): CredentialDraft | null {
  const origin = getHttpOrigin();
  if (!origin) return null;
  const pwdInputs = Array.from(scope.querySelectorAll('input[type="password"]')).filter(
    (el): el is HTMLInputElement => el instanceof HTMLInputElement && el.value.length > 0,
  );
  if (pwdInputs.length === 0) return null;
  const pwdEl = pwdInputs[0]!;
  const userEl = findBestUsernameInput(pwdEl);
  return {
    origin,
    username: userEl?.value?.trim() ?? "",
    password: pwdEl.value,
  };
}

function emitDraft(draft: CredentialDraft | null): void {
  if (!draft || !draft.password) return;
  const sig = `${draft.origin}\n${draft.username}\n${draft.password.length}`;
  const now = Date.now();
  if (sig === lastSentSignature && now - lastSentAt < 2000) {
    return;
  }
  lastSentSignature = sig;
  lastSentAt = now;
  lastDraft = null;
  ipcRenderer.send(CHANNEL_FORM_SUBMITTED, {
    origin: draft.origin,
    username: draft.username,
    password: draft.password,
  });
}

function setInputValueNatively(el: HTMLInputElement, value: string): void {
  el.focus();
  if (nativeValueSetter) {
    nativeValueSetter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
}

function notifyFieldPresence(hasPasswordField: boolean): void {
  const origin = getHttpOrigin();
  if (!origin) return;
  ipcRenderer.send(CHANNEL_FIELD_FOCUS, { origin, hasPasswordField });
}

document.addEventListener(
  "DOMContentLoaded",
  () => {
    const hasPwd = document.querySelector('input[type="password"]') !== null;
    if (hasPwd) {
      notifyFieldPresence(true);
    }
  },
  true,
);

document.addEventListener(
  "focusin",
  (ev) => {
    const target = ev.target;
    if (!(target instanceof HTMLInputElement)) return;
    const type = (target.type || "text").toLowerCase();
    const ac = (target.autocomplete || "").toLowerCase();
    const isPwdOrLogin =
      type === "password" ||
      ac.includes("username") ||
      ac.includes("current-password") ||
      ac.includes("email") ||
      /user|login|email|account/i.test(target.name || target.id || "");
    if (isPwdOrLogin) {
      notifyFieldPresence(type === "password" || document.querySelector('input[type="password"]') !== null);
    }
  },
  true,
);

document.addEventListener(
  "input",
  (ev) => {
    const target = ev.target;
    if (!(target instanceof HTMLInputElement)) return;
    if ((target.type || "").toLowerCase() === "password") {
      if (target.value.length > 0) {
        const scope: ParentNode = target.form ?? document;
        lastDraft = collectCredentialFromScope(scope);
      } else {
        lastDraft = null;
      }
    }
  },
  true,
);

document.addEventListener(
  "submit",
  (ev) => {
    const form = ev.target;
    if (form instanceof HTMLFormElement) {
      const draft = collectCredentialFromScope(form) ?? lastDraft;
      emitDraft(draft);
    }
  },
  true,
);

document.addEventListener(
  "click",
  (ev) => {
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest('button[type="submit"], input[type="submit"], button:not([type])');
    if (!btn) return;
    const form = btn.closest("form");
    const draft = collectCredentialFromScope(form ?? document) ?? lastDraft;
    if (draft) {
      lastDraft = draft;
    }
  },
  true,
);

window.addEventListener("pagehide", () => {
  if (lastDraft) {
    emitDraft(lastDraft);
  }
});

window.addEventListener("beforeunload", () => {
  if (lastDraft) {
    emitDraft(lastDraft);
  }
});

ipcRenderer.on(
  CHANNEL_FILL,
  (
    _event: Electron.IpcRendererEvent,
    payload: { expectedOrigin?: string; username?: string; password?: string } | null,
  ) => {
    if (!payload || typeof payload !== "object") return;
    const currentOrigin = getHttpOrigin();
    if (!currentOrigin || currentOrigin !== payload.expectedOrigin) {
      return;
    }
    const pwdCandidates = Array.from(document.querySelectorAll('input[type="password"]')).filter(
      (el): el is HTMLInputElement =>
        el instanceof HTMLInputElement && !el.disabled && !el.readOnly && isElementVisible(el),
    );
    const pwdEl = pwdCandidates[0] ?? null;
    const userEl = pwdEl ? findBestUsernameInput(pwdEl) : null;

    const u = typeof payload.username === "string" ? payload.username : "";
    const p = typeof payload.password === "string" ? payload.password : "";
    if (userEl && u) {
      setInputValueNatively(userEl, u);
    }
    if (pwdEl && p) {
      setInputValueNatively(pwdEl, p);
    }
    lastDraft = null;
  },
);
