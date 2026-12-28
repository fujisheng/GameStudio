/**
 * Self-test HTML fixtures for v8.0 and Trial Polish R1 variants.
 */
export function buildR1SelfTestPage(variant, theme, vars) {
    const isBadR1 = variant === "r1-bad-desktop";
    const r1Css = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:52px;flex:none;height:100%;display:flex;flex-direction:column;align-items:center;padding:8px 0 12px;gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border)}
.gs-zone{display:flex;flex-direction:column;align-items:center;gap:4px}
.gs-rail-btn{width:36px;height:36px;flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:flex;align-items:center;justify-content:center}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.gs-rail-div{width:24px;height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1}
.inbox-badge{position:absolute;top:0;right:-2px;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1}
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:8px;display:flex;flex-direction:column;gap:8px;overflow:visible}
.gs-col2-sec{padding:6px;border-radius:8px;background:var(--surface);display:flex;flex-direction:column;gap:4px}
.gs-col2-sec input{width:100%;height:26px;border:1px solid var(--input-border);border-radius:6px;background:var(--muted-fill);color:var(--foreground);padding:0 8px;font-size:12px}
.gs-mini-btn{height:24px;border:0;border-radius:6px;background:transparent;color:var(--foreground);font-size:12px;text-align:left;padding:0 6px;display:inline-flex;align-items:center;gap:4px}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-board{flex:1;padding:12px;display:flex;gap:12px}
.gs-col-card{width:240px;border-radius:12px;padding:10px;background:var(--surface);display:flex;flex-direction:column;gap:6px}
.gs-chat-row{position:relative;display:flex;align-items:center;gap:8px;padding:6px;border-radius:8px;background:var(--surface)}
.gs-av-wrap{position:relative;display:inline-flex;flex:none}
.gs-av{width:${isBadR1 ? "28px" : "40px"};height:${isBadR1 ? "28px" : "40px"};border-radius:${isBadR1 ? "8px" : "9999px"};background:var(--muted-fill);display:inline-flex;align-items:center;justify-content:center;font-size:12px}
.gs-bot-badge{position:absolute;left:-5px;bottom:-4px;width:16px;height:16px;border-radius:9999px;background:var(--surface-raised);display:inline-flex;align-items:center;justify-content:center}
.gs-comm-row-expand{width:22px;height:22px;border:0;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center;opacity:${isBadR1 ? "1" : "0"}}
`;
    const rIcon = (label, active, badge, tid) =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const r1Script = `<script>
(function(){
  var btn = document.querySelector('[data-testid="header-tool-launcher"]');
  var layer = document.getElementById('tool-menu-layer');
  if (btn && layer) {
    var open = false;
    btn.addEventListener('click', function(){
      open = !open;
      layer.innerHTML = open ? '<div role="menu" data-testid="tool-launcher-menu" style="position:fixed;top:52px;right:12px;background:var(--surface-raised);padding:6px;border-radius:10px"><button type="button" role="menuitem">运行中控台</button></div>' : '';
    });
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && open) { open = false; layer.innerHTML = ''; } });
  }
})();
</script>`;
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r1 self-test ${variant}</title><style>${r1Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div class="gs-zone" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false, "", "project-switcher-trigger")}
      ${rIcon("全局搜索", false, "", "v1-sidebar-search-trigger")}
    </div>
    <div class="gs-rail-div"></div>
    ${rIcon("收件箱", false, "1", "v1-nav-inbox")}
    ${rIcon("会话", true, "", "rail-nav-comm")}
    ${rIcon("任务", false, "", "rail-nav-tasks")}
    ${rIcon("看板", false, "", "project-view-tab-board")}
    ${rIcon("文档", false, "", "rail-nav-docs")}
    ${rIcon("团队与治理", false, "", "project-view-tab-team")}
    ${rIcon("游戏预览", false, "", "rail-nav-preview")}
    <div class="gs-rail-spacer"></div>
    <div class="gs-zone" data-testid="primary-rail-zone-c">
      ${isBadR1 ? `${rIcon("内置浏览器", false, "", "rail-tool-browser")}${rIcon("设置", false, "", "v1-footer-settings-btn")}${rIcon("展开文字轨", false, "", "rail-expand-toggle")}` : ""}
      ${rIcon("账户菜单", false, "", "account-menu-trigger")}
    </div>
    <div data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
    <div class="gs-col2-sec" data-testid="col2-docs-panel">
      <input type="text" aria-label="搜索文档" value="" placeholder="搜索文档">
      ${isBadR1 ? `<button type="button" class="gs-mini-btn" data-testid="col2-docs-filter-toggle">全部现行</button>` : ""}
      <div data-testid="col2-docs-group-ledgers"><button type="button" class="gs-mini-btn" data-testid="col2-docs-group-ledgers-toggle" aria-expanded="${isBadR1 ? "true" : "false"}">核心三账本</button></div>
      <div data-testid="col2-docs-group-design"><button type="button" class="gs-mini-btn" data-testid="col2-docs-group-design-toggle" aria-expanded="true">策划文档</button></div>
    </div>
    <div class="gs-col2-sec" data-testid="col2-preview-panel">
      ${isBadR1 ? `<button type="button" class="gs-mini-btn" data-testid="col2-preview-source-web">Web</button><div data-testid="col2-preview-group-controls">控制</div>` : `<div data-testid="col2-preview-group-screenshots">验收截图</div><div data-testid="col2-preview-group-reports">构建报告</div>`}
    </div>
    <div class="gs-col2-sec" data-testid="col2-inbox-panel">
      <div data-testid="col2-inbox-group-needs-me"><div data-testid="col2-inbox-row-d1">待确认</div></div>
      ${isBadR1 ? `<div data-testid="col2-inbox-group-working"><div data-testid="col2-inbox-row-w1">推进中</div></div><div data-testid="col2-inbox-group-alerts"></div>` : ""}
    </div>
    <div class="gs-col2-sec" data-testid="col2-chat-panel">
      <section data-testid="col2-chat-group-bots">
        ${isBadR1 ? `<h4>机器人 1</h4>` : ""}
        <div class="gs-chat-row" data-testid="comm-member-row-m1">
          ${isBadR1 ? `<button type="button" class="gs-comm-row-expand" data-testid="comm-member-expand-m1" aria-label="展开"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor"/></svg></button>` : ""}
          <span class="gs-av-wrap">
            <span class="gs-av" data-avatar-kind="bot" data-avatar-shape="${isBadR1 ? "rounded-square" : "circle"}">B</span>
            ${isBadR1 ? "" : `<span class="gs-bot-badge" data-avatar-identity-badge="bot"></span>`}
          </span>
          <span style="flex:1;min-width:0">程序</span>
          ${isBadR1 ? "" : `<button type="button" class="gs-comm-row-expand" data-testid="comm-member-expand-m1" aria-label="展开"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor"/></svg></button>`}
        </div>
      </section>
    </div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header" data-testid="col3-header" data-v2-page-header="true">
      <span>R1 Self Test</span>
      <div class="gs-c3-right" data-testid="right-dock-utility-cluster">
        <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
      </div>
    </header>
    <div class="gs-board" data-testid="project-task-kanban-board">
      <div class="gs-col-card" data-testid="kanban-column-executing"><div data-testid="kanban-job-card-run-1">运行中</div></div>
      <div class="gs-col-card" data-testid="kanban-column-completed">
        ${isBadR1 ? `<button type="button" class="gs-mini-btn" data-testid="kanban-done-collapse-toggle">折叠</button>` : `<div data-testid="kanban-job-card-done-1">已完成</div>`}
      </div>
    </div>
  </main>
</div>
<div id="tool-menu-layer"></div>
${r1Script}
</body></html>`;
}

export function buildV8SelfTestPage(variant, theme, vars) {
    const isBadDesktop = variant === "v8-bad-desktop";
    const isBadMobile = variant === "v8-bad-mobile";
    const v8Css = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:52px;flex:none;height:100%;display:flex;flex-direction:column;align-items:center;padding:8px 0 12px;gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border)}
.gs-rail-btn{width:36px;height:36px;flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:flex;align-items:center;justify-content:center}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.gs-rail-div{width:24px;height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1}
.inbox-badge{position:absolute;top:2px;right:2px;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1}
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:12px}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-stream-wrap{position:relative;flex:1;display:flex;flex-direction:column;padding:16px}
.gs-unified-composer{margin-top:auto;border:1px solid var(--surface-border);border-radius:12px;background:var(--surface);padding:10px}
.gs-unified-composer textarea{width:100%;height:38px;border:0;background:transparent;color:var(--foreground);font:14px/1.4 inherit;resize:none}
.gs-composer-bar{display:flex;align-items:center;justify-content:space-between;height:32px}
.gs-composer-left{display:flex;align-items:center;gap:4px}
.gs-send{width:28px;height:28px;border:0;border-radius:9999px;background:var(--primary);color:var(--primary-foreground)}
.gs-chat-minimap-rail{${isBadDesktop ? "position:static;width:120px;height:120px;" : "position:absolute;right:8px;top:50%;transform:translateY(-50%);width:16px;"}display:flex;flex-direction:column;align-items:flex-end;gap:5px}
.gs-tick{width:12px;height:2px;border-radius:9999px;background:var(--muted-foreground)}
.gs-chat-minimap-popover{position:absolute;right:32px;top:80px;width:180px;padding:8px;border-radius:10px;background:var(--surface-raised);border:1px solid var(--surface-border);display:none}
.gs-filter-wall{display:flex;gap:4px;margin-bottom:8px}
.gs-chip{height:24px;border:0;border-radius:6px;padding:0 8px;background:var(--muted-fill);color:var(--foreground);font-size:12px}
.mob{display:none}
@media (max-width:1023px){
  .gs-shell{display:none}
  .mob{display:flex;flex-direction:column;height:100vh}
  [data-testid=mobile-project-header]{height:44px;flex:none;background:var(--app-shell);display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
  .mob-pill{height:32px;border:0;border-radius:9999px;background:var(--muted-fill);color:var(--foreground);padding:0 10px;font-size:13px}
  .mob .content{flex:1;background:var(--page-canvas);padding:16px}
  [data-testid=mobile-tab-bar]{position:fixed;left:0;right:0;bottom:0;height:52px;background:var(--sidebar);border-top:1px solid var(--sidebar-border);display:grid;grid-template-columns:repeat(5,minmax(0,1fr));align-items:stretch}
  [data-testid=mobile-tab-bar] button{position:relative;border:0;background:transparent;color:var(--muted-foreground);font:inherit;min-height:44px;padding:0}
}
`;
    const rIcon = (label, active, badge) =>
      `<button type="button" class="gs-rail-btn" data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const script = `<script>
(function(){
  var btn = document.querySelector('[data-testid="header-tool-launcher"]');
  var layer = document.getElementById('tool-menu-layer');
  if (btn && layer) {
    var open = false;
    btn.addEventListener('click', function(){
      open = !open;
      layer.innerHTML = open ? '<div role="menu" data-testid="tool-launcher-menu" style="position:fixed;top:52px;right:12px;background:var(--surface-raised);padding:6px;border-radius:10px"><button type="button" role="menuitem">运行中控台</button></div>' : '';
    });
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && open) { open = false; layer.innerHTML = ''; } });
  }
  var rail = document.querySelector('.gs-chat-minimap-rail');
  var pop = document.querySelector('.gs-chat-minimap-popover');
  if (rail && pop) {
    rail.addEventListener('mousemove', function(){ pop.style.display = 'block'; });
    rail.addEventListener('mouseenter', function(){ pop.style.display = 'block'; });
  }
})();
</script>`;
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>v8 self-test ${variant}</title><style>${v8Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div style="display:flex;flex-direction:column;align-items:center;gap:4px" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false)}
      ${rIcon("全局搜索", false)}
    </div>
    <div class="gs-rail-div"></div>
    ${rIcon("收件箱", false, "2")}
    ${rIcon("会话", true)}
    ${rIcon("任务", false)}
    ${rIcon("看板", false)}
    ${rIcon("文档", false)}
    ${rIcon("团队与治理", false)}
    ${rIcon("游戏预览", false)}
    <div class="gs-rail-spacer"></div>
    ${isBadDesktop ? `<div data-testid="v1-nav-all-projects">旧底部全部项目</div>` : ""}
    <div style="display:flex;flex-direction:column;align-items:center;gap:4px" data-testid="primary-rail-zone-c">
      ${rIcon("账户菜单", false).replace('class="gs-rail-btn"', 'class="gs-rail-btn" data-testid="account-menu-trigger"')}
    </div>
    <div data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">会话列表<div data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div></aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header" data-testid="col3-header" data-v2-page-header="true">
      <span>项目主管</span>
      <div class="gs-c3-right" data-testid="right-dock-utility-cluster">
        <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
      </div>
    </header>
    <div class="gs-stream-wrap">
      ${isBadDesktop ? `<div data-testid="project-needs-you-strip">旧待确认条</div><div data-testid="board-filter-bar" class="gs-filter-wall">${Array.from({ length: 6 }, (_, i) => `<button type="button" class="gs-chip">筛选${i + 1}</button>`).join("")}</div>` : ""}
      <div class="gs-chat-minimap-rail" data-testid="chat-outline-rail"><span class="gs-tick"></span><span class="gs-tick"></span></div>
      <div class="gs-chat-minimap-popover" data-testid="chat-outline-panel">大纲浮层</div>
      <div class="gs-unified-composer" data-testid="dispatch-composer-shell">
        <textarea aria-label="消息输入框" placeholder="输入消息"></textarea>
        <div class="gs-composer-bar" data-unified-composer-bar="true" data-testid="dispatch-composer-bar">
          <div class="gs-composer-left">
            <button type="button" class="gs-icon-btn" data-testid="dispatch-attach-trigger-btn" aria-haspopup="menu" aria-label="添加内容"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 2v10M2 7h10" stroke="currentColor"/></svg></button>
            ${isBadDesktop ? `<button type="button" class="gs-icon-btn" data-testid="composer-mode-switch" aria-label="模式">模式</button><button type="button" class="gs-icon-btn" data-testid="dispatch-mention-trigger" aria-label="提及">@</button>` : ""}
          </div>
          <button type="button" class="gs-send" data-unified-primary-action="true" data-testid="dispatch-send-btn" aria-label="发送"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M6 10V2M3 5l3-3 3 3" fill="none" stroke="currentColor"/></svg></button>
        </div>
      </div>
    </div>
  </main>
</div>
<div id="tool-menu-layer"></div>
<div class="mob">
  <header data-testid="mobile-project-header">
    <button type="button" class="mob-pill" data-testid="mobile-project-pill">星际幸存者 ▾</button>
    ${isBadMobile ? `<div data-testid="right-dock-utility-cluster"><button type="button" class="gs-icon-btn" data-testid="header-tool-browser" aria-label="内置浏览器"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor"/></svg></button></div>` : ""}
  </header>
  <div class="content">v8 移动端视图</div>
  <nav data-testid="mobile-tab-bar">
    <button type="button" data-testid="mobile-tab-inbox">收件箱<span class="inbox-badge" data-testid="mobile-tab-inbox-badge" style="position:static;margin-left:4px">2</span></button>
    <button type="button" data-testid="mobile-tab-comm">会话</button>
    <button type="button" data-testid="mobile-tab-tasks">任务</button>
    <button type="button" data-testid="mobile-tab-preview">预览</button>
    <button type="button" data-testid="mobile-tab-more">更多</button>
  </nav>
</div>
${script}
</body></html>`;
}
