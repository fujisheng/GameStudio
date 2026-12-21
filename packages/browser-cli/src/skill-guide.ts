import { BROWSER_CLI_VERSION } from "./types.js";

export function buildSkillGuide(): string {
  return `# gs-browser v${BROWSER_CLI_VERSION} — Built-in Browser CLI Guide

Operate GameStudio's built-in browser from shell with isolated AI background spaces (never touches user space \`space-user\`, password vault, or cookies export).

## Quick Commands
- \`gs-browser status [--json]\` — Show browser engine status and active spaces
- \`gs-browser spaces\` — List all spaces and page labels
- \`gs-browser open <url> [--space <name>] [--isolated]\` — Open/reuse an AI space and navigate
- \`gs-browser snapshot [--space <name>] [--page p1] [--scope viewport|full_page|interactive]\`
- \`gs-browser click <target> [--space <name>] [--page p1]\`
- \`gs-browser fill <target> <value> [--space <name>] [--page p1]\`
- \`gs-browser eval <js-expr> [--space <name>] [--page p1]\`
- \`gs-browser screenshot [--space <name>] [--page p1] [--out <path>] [--full-page]\`
- \`gs-browser handoff --space <name> --reason "<why user must act>"\`
- \`gs-browser finish --space <name> [--keep p1]\`

## Script Mode (Preferred — 1 turn per workflow)
Run async JS with injected browser helpers via \`-e\`, file path, or stdin heredoc:
\`\`\`sh
gs-browser run <<'EOF'
const space = await openSpace("qa-login");
const page = space.page("p1");
await page.goto("http://127.0.0.1:5173");
await page.waitForSelector('role=button[name="Start"]');
console.log(await page.snapshot({ scope: "interactive" }));
EOF
gs-browser run -e 'const s = await useSpace("qa-login"); await s.finish();'
gs-browser run ./verify.mjs --space qa-login --timeout 60000 --json
\`\`\`

## Injected Runtime API
- Top-level: \`listSpaces()\`, \`openSpace(name, { url?, isolated?, createNew? })\`, \`useSpace(nameOrId)\`, \`help(topic?)\`
- Space: \`space.page("p1")\`, \`space.pages()\`, \`space.tabs()\`, \`space.newPage(url?)\`, \`space.handOff(reason)\`, \`space.waitForControl({ timeoutMs? })\`, \`space.finish({ keep? })\`
- Page observe/wait: \`url()\`, \`title()\`, \`snapshot({ scope, root, maxNodes })\`, \`screenshot({ path, fullPage })\`, \`console({ limit, clear })\`, \`goto(url, { waitUntil, timeoutMs })\`, \`reload()\`, \`waitForSelector(target, { state, timeoutMs })\`, \`waitForURL(pattern, { timeoutMs })\`, \`waitForFunction(fn, arg, { timeoutMs })\`, \`waitForEvent("popup"|"download"|"dialog", { timeoutMs })\`
- Page interact: \`click(target)\`, \`fill(target, value)\`, \`press(key)\`, \`hover(target)\`, \`selectOption(target, val)\`, \`mouse.{move,click,down,up,wheel}\`, \`keyboard.{press,down,up,type,insertText}\`, \`acceptDialog(text?)\`, \`dismissDialog()\`
- Advanced: \`evaluate(fnOrExpr, arg?)\`, \`fetch(url, init?)\`, \`cdp(method, params?)\`
- Locators: \`@e1\` (from snapshot), \`role=button[name="Save"]\`, \`text=Submit\`, \`href=/docs\`, \`css=#id\`, \`xpath=//button\`

## Rules & Exit Codes
- Login/CAPTCHA/2FA: call \`await space.handOff("reason")\` then \`await space.waitForControl()\`. Never guess credentials.
- Cleanup: call \`await space.finish()\` when done (or pass \`{ keep: ["p1"] }\` to keep specific tabs).
- Exit codes: \`0\` ok, \`1\` script/page error, \`2\` arg error, \`3\` browser unavailable/disabled, \`4\` forbidden/security denial, \`5\` space delegated to user control.
- Security: \`Network.getAllCookies\`, \`Storage.getCookies\`, \`Browser.*\`, \`Target.*\`, user space mutations, and screenshots outside plugin/workspace dir are blocked.

[gs-browser:skill] end of guide`;
}

export function buildHelpTopic(topic?: string): string {
  const key = (topic ?? "").trim().toLowerCase();
  if (key === "space") {
    return "Space API: listSpaces(), openSpace(name, { url?, isolated?, createNew? }), useSpace(nameOrId), space.page(label), space.pages(), space.tabs(), space.newPage(url?), space.handOff(reason), space.waitForControl({ timeoutMs? }), space.finish({ keep? })";
  }
  if (key === "page") {
    return "Page API: goto, reload, url, title, snapshot, screenshot, console, click, fill, press, hover, selectOption, mouse.{move,click,down,up,wheel}, keyboard.{press,down,up,type,insertText}, acceptDialog, dismissDialog, evaluate, fetch, cdp, waitForSelector, waitForURL, waitForFunction, waitForEvent";
  }
  if (key === "locators") {
    return "Locators: @e1 (snapshot ref), role=button[name=\"...\"], text=..., href=..., css=..., xpath=..., or bare CSS selector.";
  }
  return "Topics: help(\"space\"), help(\"page\"), help(\"locators\"). Run `gs-browser skill` for the full guide.";
}
