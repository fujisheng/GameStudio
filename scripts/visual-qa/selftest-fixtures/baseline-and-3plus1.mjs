/**
 * Self-test HTML fixtures for v7.0 3+1 and baseline (good/bad/bare) variants.
 */
export function buildThreePlusOneSelfTestPage(variant, theme, vars) {
    const isOpen =
      variant === "3plus1-good-dock-open" ||
      variant === "3plus1-good-win-open" ||
      variant === "3plus1-bad-open";
    const isWin =
      variant === "3plus1-good-win-closed" ||
      variant === "3plus1-good-win-open" ||
      variant === "3plus1-bad-closed" ||
      variant === "3plus1-bad-open";
    const isBadClosed = variant === "3plus1-bad-closed";
    const isBadOpen = variant === "3plus1-bad-open";
    const isBadOverflow = variant === "3plus1-bad-overflow";
    const isExpanded180 = variant === "3plus1-good-rail-180" || isBadOpen;
    const col1Width = isBadClosed ? 96 : isExpanded180 ? 180 : 52;
    const col2Width = 260;
    const col4Width = isBadOpen ? 560 : 400;
    const htmlAttrs = isWin
      ? ` data-desktop-shell="electron" data-desktop-platform="win32"`
      : ` data-desktop-shell="web" data-desktop-platform="darwin"`;
    const col3PrCss = isBadClosed
      ? "padding-right:12px !important;"
      : isBadOpen
        ? "padding-right:calc(12px + var(--gs-nonmac-electron-inset-r)) !important;"
        : "";
    const col4PrCss = isBadOpen ? "padding-right:10px !important;" : "";
    const launcherMode = isBadClosed ? "broken" : isBadOpen ? "alt-only" : "ok";
    const tpoCss = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;color-scheme:${theme}}
html[data-desktop-shell="electron"]:not([data-desktop-platform="darwin"]){--gs-nonmac-electron-inset-r:var(--gs-win-caption-w)}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:${col1Width}px;flex:none;height:100%;display:flex;flex-direction:column;align-items:${isExpanded180 ? "stretch" : "center"};padding:${isExpanded180 ? "8px 8px 12px" : "8px 0 12px"};gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border);overflow-y:auto}
.gs-rail-btn{width:${isExpanded180 ? "100%" : "36px"};height:${isExpanded180 ? "32px" : "36px"};flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);font-family:inherit;font-size:13px;display:flex;align-items:center;justify-content:${isExpanded180 ? "flex-start" : "center"};gap:8px;padding:${isExpanded180 ? "0 8px" : "0"}}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground);font-weight:600}
.gs-rail-div{width:${isExpanded180 ? "100%" : "24px"};height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1;min-height:8px}
.inbox-badge{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1;${isExpanded180 ? "margin-left:auto" : "position:absolute;top:2px;right:2px"}}
.gs-col2{position:relative;width:${col2Width}px;flex:none;height:100%;display:flex;flex-direction:column;background:var(--sidebar);border-right:1px solid var(--sidebar-border)}
.gs-col2-head{height:44px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border);font-weight:600;font-size:14px}
.gs-col2-body{flex:1;padding:8px;display:flex;flex-direction:column;gap:4px}
.gs-list-row{padding:8px 10px;border-radius:8px;color:var(--muted-foreground)}
.gs-list-row[data-active="true"]{background:var(--surface-selected);color:var(--foreground);font-weight:600}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 12px;border-bottom:1px solid var(--border);background:var(--page-canvas)}
.gs-shell[data-col4-open="false"] .gs-col3-header{padding-right:calc(12px + var(--gs-nonmac-electron-inset-r))}
.gs-shell[data-col4-open="true"] .gs-col3-header{padding-right:12px}
.gs-col3-header-override{${col3PrCss}}
.gs-c3-right{display:flex;align-items:center;gap:4px;flex:none}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.gs-cta{height:28px;border:0;border-radius:8px;padding:0 10px;background:var(--primary);color:var(--primary-foreground);font-size:12px;font-weight:600;cursor:pointer}
.gs-col3-body{flex:1;min-height:0;display:flex;overflow:hidden}
.gs-col3-main{flex:1;min-width:0;padding:16px;overflow-y:auto}
.gs-wiki-sidebar{width:268px;flex:none;height:100%;padding:12px;background:var(--sidebar);border-right:1px solid var(--border)}
.gs-col4{width:${col4Width}px;flex:none;height:100%;display:${isOpen ? "flex" : "none"};flex-direction:column;background:var(--page-canvas);border-left:1px solid var(--border)}
.gs-col4-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:0 10px;border-bottom:1px solid var(--border)}
.gs-shell[data-col4-open="true"] .gs-col4-header{padding-right:calc(10px + var(--gs-nonmac-electron-inset-r))}
.gs-col4-header-override{${col4PrCss}}
.gs-dock-tabs{display:flex;align-items:center;gap:4px;min-width:0;flex:1;overflow:hidden}
.gs-dock-tab{height:28px;padding:0 8px;border:0;border-radius:6px;background:var(--surface-selected);color:var(--foreground);font-size:12px;white-space:nowrap}
.gs-col4-stage{flex:1;min-height:0;min-width:0;display:flex;flex-direction:row;overflow:hidden}
.gs-col4-body{flex:1;min-width:0;padding:12px;font-size:13px;color:var(--muted-foreground)}
.gs-col4-rail{width:36px;flex:none;display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 0;background:var(--page-canvas);border-left:1px solid var(--border)}
.gs-popover{position:fixed;top:52px;right:16px;width:200px;background:var(--surface-raised);border:1px solid var(--surface-border);border-radius:12px;padding:6px;display:flex;flex-direction:column;gap:2px;z-index:50}
.gs-popover button{height:30px;border:0;border-radius:6px;background:transparent;color:var(--foreground);font-size:13px;text-align:left;padding:0 10px}
.mob{display:none}
@media (max-width:1023px){
  .gs-shell{display:none}
  .mob{display:flex;flex-direction:column;height:100vh}
  [data-testid=mobile-project-header]{height:44px;flex:none;background:var(--app-shell);display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
  .mob-pill{height:32px;border:0;border-radius:9999px;background:var(--muted-fill);color:var(--foreground);padding:0 10px;font-size:13px}
  .mob-icon{width:32px;height:32px;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
  .mob .content{flex:1;background:var(--page-canvas);padding:16px}
  [data-testid=mobile-tab-bar]{position:fixed;left:0;right:0;bottom:0;height:52px;background:var(--sidebar);border-top:1px solid var(--sidebar-border);display:grid;grid-template-columns:repeat(5,minmax(0,1fr));align-items:stretch}
  [data-testid=mobile-tab-bar] button{position:relative;border:0;background:transparent;color:var(--muted-foreground);font:inherit;min-height:44px;padding:0}
}
`;
    const railIcon = (label, active, badge) =>
      `<button type="button" class="gs-rail-btn" data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${isExpanded180 ? `<span>${label}</span>` : ""}${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const extraOverflowItems = isBadOverflow
      ? Array.from({ length: 14 }, (_, i) => railIcon(`扩展${i + 1}`, false)).join("")
      : "";
    const launcherScript = `<script>
(function(){
  var btn = document.querySelector('[data-testid="header-tool-launcher"]');
  var layer = document.getElementById('tool-menu-layer');
  if (!btn || !layer) return;
  var mode = ${JSON.stringify(launcherMode)};
  var open = false;
  function render(){
    layer.innerHTML = open
      ? '<div class="gs-popover" role="menu" data-testid="tool-launcher-menu">'
        + '<button type="button" role="menuitem">连接器</button>'
        + '<button type="button" role="menuitem">协作轨迹</button>'
        + '<button type="button" role="menuitem">运行中控台</button>'
        + '<button type="button" role="menuitem">全局队列</button>'
        + '<button type="button" role="menuitem">待我拍板队列</button>'
        + '<button type="button" role="menuitem">扩展插件</button>'
        + '</div>'
      : '';
  }
  btn.addEventListener('click', function(e){
    if (mode === 'broken') return;
    if (mode === 'alt-only' && !e.altKey) return;
    open = !open;
    render();
  });
  document.addEventListener('keydown', function(e){
    if (e.key === 'Escape' && open) { open = false; render(); }
  });
})();
</script>`;
    return `<!doctype html><html lang="zh-CN"${htmlAttrs}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>3plus1 self-test ${variant}</title><style>${tpoCss}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="${isOpen ? "true" : "false"}">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="${isExpanded180 ? "true" : "false"}" data-col1-mode="${isExpanded180 ? "expanded" : "rail"}">
    <div style="display:flex;flex-direction:column;align-items:${isExpanded180 ? "stretch" : "center"};gap:4px" data-testid="primary-rail-zone-a">
      ${railIcon("切换项目", false)}
      ${railIcon("全局搜索", false)}
    </div>
    <div class="gs-rail-div"></div>
    ${railIcon("收件箱", false, "3")}
    ${railIcon("会话", false)}
    ${railIcon("任务", true)}
    ${railIcon("看板", false)}
    ${railIcon("文档", false)}
    ${railIcon("团队与治理", false)}
    ${railIcon("游戏预览", false)}
    ${extraOverflowItems}
    <div class="gs-rail-spacer"></div>
    <div class="gs-rail-div"></div>
    <div style="display:flex;flex-direction:column;align-items:${isExpanded180 ? "stretch" : "center"};gap:4px" data-testid="primary-rail-zone-c">
      ${railIcon("账户菜单", false).replace('class="gs-rail-btn"', 'class="gs-rail-btn" data-testid="account-menu-trigger"')}
    </div>
    <div data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div class="gs-col2-head"><span>工作项 18</span></div>
    <div data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
    <div class="gs-col2-body">
      <div class="gs-list-row" data-active="true">气泡弹射物理轨迹回放校准</div>
      <div class="gs-list-row">气泡连消连锁结算性能优化</div>
    </div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header gs-col3-header-override" data-testid="col3-header" data-v2-page-header="true">
      <span>#1215 / 气泡弹射物理轨迹回放校准</span>
      <div class="gs-c3-right" data-testid="right-dock-utility-cluster">
        <button type="button" class="gs-cta" data-variant="primary">审阅</button>
        ${
          isBadClosed
            ? `<button type="button" class="gs-icon-btn" data-testid="header-tool-browser" aria-label="内置浏览器"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor"/></svg></button>
        <button type="button" class="gs-icon-btn" data-testid="header-tool-preview" aria-label="伴随预览"><svg width="14" height="14" viewBox="0 0 14 14"><polygon points="4,3 11,7 4,11" fill="currentColor"/></svg></button>
        <button type="button" class="gs-icon-btn" data-testid="header-tool-launcher" aria-label="添加工具面板" data-dock-tabs-count="0"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 2v10M2 7h10" stroke="currentColor" stroke-width="1.6"/></svg></button>
        <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="展开右侧栏"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>`
            : !isOpen || isBadOpen
              ? `<button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="${isBadOpen ? "展开右侧栏" : "打开辅助面板"}"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>`
              : ""
        }
      </div>
    </header>
    <div class="gs-col3-body">
      ${isBadClosed ? `<aside class="gs-wiki-sidebar" data-testid="wiki-inner-sidebar">假嵌套内层侧栏</aside>` : ""}
      <div class="gs-col3-main"><div data-v3-title-row><h1 style="font-size:16px;margin:0">3D 弹射反射线方案</h1></div><p style="color:var(--muted-foreground)">正文阅读区域</p></div>
    </div>
  </main>
  <aside class="gs-col4" data-testid="col4-dock" data-right-dock="true" data-open="${isOpen ? "true" : "false"}">
    <div class="gs-col4-header gs-col4-header-override" data-testid="col4-header">
      <div class="gs-dock-tabs">
        <button type="button" role="tab" class="gs-dock-tab" data-testid="right-dock-tab-diff">Physics.cs</button>
        <button type="button" role="tab" class="gs-dock-tab" data-testid="right-dock-tab-doc">spec.md</button>
      </div>
      ${isBadOpen ? `<button type="button" class="gs-icon-btn" data-testid="header-tool-launcher" aria-label="添加工具面板"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 2v10M2 7h10" stroke="currentColor"/></svg></button>` : ""}
      <button type="button" class="gs-icon-btn" aria-label="在主画布打开"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M4 10l6-6M6 4h4v4" fill="none" stroke="currentColor"/></svg></button>
      <button type="button" class="gs-icon-btn" aria-label="${isBadOpen ? "收起右侧栏" : "收起辅助面板"}"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor"/></svg></button>
    </div>
    <div class="gs-col4-stage">
      <div class="gs-col4-body">辅助面板（Diff / 文档 / 内置浏览器）</div>
      ${
        isBadOpen
          ? `<div class="gs-col4-rail" data-testid="right-dock-tool-rail" style="width:44px">
        <button type="button" class="gs-icon-btn" data-testid="right-dock-tool-rail-trace" data-tool-kind="trace" aria-label="执行轨迹"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor"/></svg></button>
      </div>`
          : `<div class="gs-col4-rail" data-testid="right-dock-tool-rail" role="toolbar" aria-orientation="vertical" aria-label="快捷工具">
        <button type="button" class="gs-icon-btn" data-testid="right-dock-tool-rail-browser" data-tool-kind="browser" aria-label="内置浏览器"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor"/></svg></button>
        <button type="button" class="gs-icon-btn" data-testid="right-dock-tool-rail-preview" data-tool-kind="game_preview" aria-label="游戏预览"><svg width="14" height="14" viewBox="0 0 14 14"><polygon points="4,3 11,7 4,11" fill="currentColor"/></svg></button>
        <button type="button" class="gs-icon-btn" data-testid="right-dock-tool-rail-connectors" data-tool-kind="connectors" aria-label="连接器"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M4 7h6" stroke="currentColor"/></svg></button>
      </div>`
      }
    </div>
  </aside>
</div>
<div id="tool-menu-layer"></div>
<div class="mob">
  <header data-testid="mobile-project-header">
    <button type="button" class="mob-pill" data-testid="mobile-project-pill">3DBubbleShoter ▾</button>
    <div class="gs-c3-right">
      <button type="button" class="mob-icon" aria-label="搜索"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="6" cy="6" r="4" fill="none" stroke="currentColor"/></svg></button>
      <button type="button" class="mob-icon" aria-label="新建"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 2v10M2 7h10" stroke="currentColor"/></svg></button>
    </div>
  </header>
  <div class="content">收件箱 · 轮到你</div>
  <nav data-testid="mobile-tab-bar">
    <button type="button" data-testid="mobile-tab-inbox">收件箱<span class="inbox-badge" data-testid="mobile-tab-inbox-badge" style="position:static;margin-left:4px">3</span></button>
    <button type="button" data-testid="mobile-tab-comm">会话</button>
    <button type="button" data-testid="mobile-tab-tasks">任务</button>
    <button type="button" data-testid="mobile-tab-preview">预览</button>
    <button type="button" data-testid="mobile-tab-more">更多</button>
  </nav>
</div>
${launcherScript}
</body></html>`;
}

export function buildBaselineSelfTestPage(variant, theme, vars) {
  const bad = variant === "bad";
  const bare = variant === "bare";
  const css = `
:root{${vars}color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif;overflow-x:auto}
.desk{display:flex;height:100vh;width:100%}
[data-testid=desktop-sidebar]{width:${bad ? 268 : 246}px;flex:none;display:flex;flex-direction:column;background:var(--app-shell);color:var(--foreground)}
.sb-body{flex:1;padding:10px 12px;display:flex;flex-direction:column;gap:4px}
.sb-item{height:30px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 8px;border-radius:8px;color:var(--muted-foreground)}
.sb-item.active{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.inbox-badge{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 5px;border-radius:9999px;background:var(--warning-soft);color:var(--warning);font-size:11px;font-weight:600;line-height:1}
[data-testid=v1-sidebar-footer]{height:${bad ? 30 : 44}px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 10px;border-top:1px solid var(--sidebar-border)}
[data-testid=app-shell-card]{flex:1;min-width:0;display:flex;margin:${bad ? "0 300px 0 0" : "8px 8px 8px 0"};border-radius:12px;overflow:hidden;background:var(--page-canvas)}
[data-testid=workspace-outlet]{flex:1;min-width:0;display:flex;flex-direction:column}
[data-testid=board-page-header]{height:${bad ? 60 : 48}px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 18px;border-bottom:1px solid var(--border);background:var(--page-canvas)}
.hdr-actions{display:flex;align-items:center;gap:6px}
.hdr-icon{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.hdr-bad-btn{height:35px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--foreground);padding:0 10px;font-size:12px;transform:translateY(8px)}
main{flex:1;min-width:0;background:var(--page-canvas);padding:16px}
.title{display:flex;align-items:baseline;gap:8px} .title h1{font-size:16px;margin:0} .title span{color:var(--muted-foreground)}
.card{background:var(--surface);border:1px solid var(--surface-border);border-radius:12px;padding:12px;margin-top:12px}
.dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--status-in-progress)}
.btn{background:var(--primary);color:var(--primary-foreground);border:0;border-radius:8px;height:28px;padding:0 10px;font-size:12px}
.bad-glass{backdrop-filter:blur(8px);background:var(--surface);padding:4px}
.bad-frac{font-size:11.5px}
.bad-tiny{font-size:10px}
.bad-left-bar{border-radius:6px;background:var(--surface-selected);box-shadow:inset 2px 0 0 var(--brand);padding:6px 10px;margin-top:8px}
.bad-left-border{border-left:2px solid var(--warning);padding-left:10px;margin-top:8px}
.bad-boxed-btn{height:28px;border:1px solid var(--gs-border-strong);border-radius:6px;background:var(--surface);color:var(--foreground);padding:0 10px;font-size:12px}
[data-testid=execution-inspector-drawer]{width:382px;flex:none;background:var(--sidebar);border-left:1px solid var(--sidebar-border)}
[data-testid=project-rail]{width:56px;flex:none;background:var(--sidebar)}
[data-testid=right-dock-utility-rail]{width:40px;flex:none;background:var(--sidebar)}
.mob{display:none}
@media (max-width:1023px){
  .desk{display:none}
  .mob{display:flex;flex-direction:column;height:100vh}
  [data-testid=mobile-project-header]{height:44px;flex:none;background:var(--app-shell);display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
  .mob-pill{height:32px;border:0;border-radius:9999px;background:var(--muted-fill);color:var(--foreground);padding:0 10px;font-size:13px}
  .mob-icon{width:32px;height:32px;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
  .mob .content{flex:1;background:var(--page-canvas);padding:16px}
  [data-testid=mobile-tab-bar]{position:fixed;left:0;right:0;bottom:0;height:52px;background:var(--sidebar);border-top:1px solid var(--sidebar-border);display:grid;grid-template-columns:repeat(5,minmax(0,1fr));align-items:stretch}
  [data-testid=mobile-tab-bar] button{position:relative;border:0;background:transparent;color:var(--muted-foreground);font:inherit;min-height:44px;padding:0}
}
.neon{background:#38bdf8;color:var(--foreground);padding:4px}
.offtoken{background:#7a4bd1;color:var(--foreground);padding:4px}
.wide{width:1700px;height:4px;background:var(--border)}
`;
  if (bare) {
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>bare</title><style>${css}</style></head>
<body><div style="padding:24px"><h1 style="font-size:16px">空白演示页</h1><p style="color:var(--muted-foreground)">无外壳元素：几何断言应全部 SKIP。</p></div></body></html>`;
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>multica-ui-v2 self-test ${variant}</title><style>${css}</style>
${bad ? "<script>console.error('self-test: intentional console error');</script>" : ""}</head>
<body>
<div class="desk">
  ${bad ? `<nav data-testid="project-rail"></nav>` : ""}
  <aside data-testid="desktop-sidebar" data-v2-sidebar="true" data-collapsed="false">
    <div class="sb-body">
      <div class="sb-item active" data-testid="project-switcher-trigger">星际幸存者 ▾</div>
      <div class="sb-item" data-testid="v1-nav-inbox"><span>收件箱</span><span class="inbox-badge" data-testid="v1-nav-inbox-badge">2</span></div>
      ${bad ? `<div class="sb-item" data-testid="v1-nav-all-projects"><span>全部项目</span><span class="inbox-badge" data-testid="bad-extra-badge">7</span></div>` : `<div class="sb-item" data-testid="v1-nav-tasks"><span>任务</span></div>`}
      ${bad ? `<div style="margin-top:8px">团队与机器人</div>` : ""}
    </div>
    <footer data-testid="v1-sidebar-footer"><span>68%</span><button type="button" class="hdr-icon" aria-label="设置"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="currentColor"/></svg></button></footer>
  </aside>
  <div data-testid="app-shell-card">
    <div data-testid="workspace-outlet">
      <header data-testid="board-page-header" data-v2-page-header="true" class="gs-v2-page-header">
        <span>星际幸存者 / 任务看板</span>
        <div class="hdr-actions">
          <button type="button" class="hdr-icon" aria-label="筛选"><svg width="14" height="14" viewBox="0 0 14 14"><rect width="12" height="2" x="1" y="3" fill="currentColor"/></svg></button>
          <button type="button" class="btn">新建任务</button>
          ${bad ? `<button type="button" class="hdr-bad-btn">立即同步所有远端任务</button><button type="button" class="hdr-icon"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="4" fill="currentColor"/></svg></button>` : ""}
        </div>
      </header>
      <main>
        <div class="title" data-v3-title-row><h1>任务看板</h1><span>M2 冲刺</span>${bad ? `<span>项目总管</span>` : ""}</div>
        <div class="card"><span class="dot"></span> 进行中 · WI-211 战斗手感调优</div>
        ${bad ? `<div class="card"><span>143/144</span></div><div class="neon">neon</div><div class="offtoken">off-token</div><div class="bad-glass">blur</div><div class="bad-frac">11.5px text</div><div class="bad-tiny">10px text</div><div class="bad-left-bar">left inset bar</div><div class="bad-left-border">left border bar</div><button type="button" class="bad-boxed-btn">刷新</button>` : ""}
      </main>
    </div>
    <section data-testid="execution-inspector-drawer" data-right-dock="true"></section>
  </div>
  ${bad ? `<div data-testid="right-dock-utility-rail"></div>` : ""}
</div>
${bad ? `<div class="wide"></div>` : ""}
<div class="mob">
  <header data-testid="mobile-project-header">
    <button type="button" class="mob-pill" data-testid="mobile-project-pill">星际幸存者 ▾</button>
    <div class="hdr-actions">
      <button type="button" class="mob-icon" aria-label="搜索"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="6" cy="6" r="4" fill="none" stroke="currentColor"/></svg></button>
      <button type="button" class="mob-icon" aria-label="新建任务"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 2v10M2 7h10" stroke="currentColor"/></svg></button>
    </div>
  </header>
  <div class="content"><div class="card">收件箱 · 轮到你</div></div>
  <nav data-testid="mobile-tab-bar">
    <button type="button" data-testid="mobile-tab-inbox">收件箱<span class="inbox-badge" data-testid="mobile-tab-inbox-badge">2</span></button>
    <button type="button" data-testid="mobile-tab-board">看板</button>
    <button type="button" data-testid="mobile-tab-comm">会话</button>
    <button type="button" data-testid="mobile-tab-preview">预览</button>
    <button type="button" data-testid="mobile-tab-more">更多</button>
  </nav>
</div>
</body></html>`;
}
