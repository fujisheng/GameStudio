/**
 * Visual QA compare.html report writer, output path resolution, and check printer.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./constants.mjs";
import { summarizeChecks } from "./evaluators/index.mjs";

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function writeCompareHtml(outDir, title, entries) {
  const rel = (p) => (p ? path.relative(outDir, p).split(path.sep).join("/") : null);
  const cards = entries
    .map((e) => {
      const s = summarizeChecks(e.checks ?? []);
      const svg = rel(e.svgPath);
      const png = rel(e.screenshotPath);
      const rows = (e.checks ?? [])
        .map((c) => `<tr class="${c.status}"><td>${escapeHtml(c.status)}</td><td>${escapeHtml(c.id)}</td><td>${escapeHtml(c.detail)}</td></tr>`)
        .join("");
      return `<section class="card" id="${escapeHtml(e.id)}">
  <header><h2>${escapeHtml(e.id)}</h2><span>${escapeHtml(e.title ?? "")}</span>
    <span class="sum">PASS ${s.PASS} · FAIL ${s.FAIL} · SKIP ${s.SKIP} · WARN ${s.WARN}</span>
    <label><input type="checkbox" class="ovl"> 50% 叠加</label></header>
  <div class="pair" style="--w:${e.width ?? 1440}px">
    <figure class="ref">${svg ? `<img src="${escapeHtml(svg)}" alt="design">` : `<div class="na">无设计稿（演示页）</div>`}<figcaption>设计稿 SVG</figcaption></figure>
    <figure class="shot">${png ? `<img src="${escapeHtml(png)}" alt="screenshot">` : `<div class="na">无截图</div>`}<figcaption>实现截图</figcaption></figure>
  </div>
  <details><summary>断言明细</summary><table>${rows}</table></details>
</section>`;
    })
    .join("\n");
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
body{margin:0;padding:24px;background:#16171a;color:#e6e7ea;font:13px/1.5 -apple-system,"PingFang SC",sans-serif}
h1{font-size:18px;margin:0 0 16px} .card{border:1px solid #2c2e33;border-radius:10px;padding:12px;margin:0 0 20px;background:#1c1d21}
header{display:flex;gap:12px;align-items:baseline;flex-wrap:wrap} h2{font-size:14px;margin:0} .sum{color:#9aa0aa}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:10px;position:relative}
figure{margin:0} figure img{width:100%;display:block;border:1px solid #2c2e33;border-radius:6px} figcaption{color:#8a909b;font-size:11px}
.na{height:160px;display:flex;align-items:center;justify-content:center;border:1px dashed #3a3d44;border-radius:6px;color:#8a909b}
.card.overlay .pair{grid-template-columns:1fr} .card.overlay .shot{position:absolute;inset:0;opacity:.5;pointer-events:none}
table{border-collapse:collapse;width:100%;margin-top:6px} td{border-top:1px solid #2c2e33;padding:3px 6px;vertical-align:top}
tr.FAIL td:first-child{color:#c96767} tr.PASS td:first-child{color:#52a878} tr.SKIP td:first-child,tr.WARN td:first-child{color:#cfa14a}
</style></head><body><h1>${escapeHtml(title)}</h1>
${cards}
<script>document.querySelectorAll('.ovl').forEach(function(cb){cb.addEventListener('change',function(){cb.closest('.card').classList.toggle('overlay',cb.checked);});});</script>
</body></html>`;
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, "compare.html");
  fs.writeFileSync(file, html);
  return file;
}

function mainWorktreeRoot() {
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (common && path.basename(common) === ".git") return path.dirname(common);
  } catch {
    /* not a git checkout */
  }
  return REPO_ROOT;
}

export function resolveOutDir(explicit) {
  if (explicit) return path.resolve(explicit);
  if (process.env.GS_UI_V3_QA_DIR) return path.resolve(process.env.GS_UI_V3_QA_DIR);
  return path.join(mainWorktreeRoot(), "artifacts", "ui-v3-qa");
}

export function resolveDesignDir(explicit) {
  const candidates = [
    explicit,
    process.env.GS_UI_V3_DESIGN_DIR,
    path.join(REPO_ROOT, "artifacts", "ui-full-review-v3"),
    path.join(mainWorktreeRoot(), "artifacts", "ui-full-review-v3"),
  ].filter(Boolean);
  return candidates.find((d) => fs.existsSync(path.join(d, "core"))) ?? null;
}

export function printChecks(label, checks) {
  const s = summarizeChecks(checks);
  console.log(`\n▸ ${label}  (PASS ${s.PASS} · FAIL ${s.FAIL} · SKIP ${s.SKIP} · WARN ${s.WARN})`);
  for (const c of checks) console.log(`   ${c.status.padEnd(4)} ${c.id.padEnd(30)} ${c.detail}`);
}
