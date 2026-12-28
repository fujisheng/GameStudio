/**
 * Self-test HTML fixtures for Trial Polish R2, R3, and R5 variants.
 */
export function buildR5SelfTestPage(variant, theme, vars) {
    const isBadR5 = variant === "r5-bad-desktop";
    const r5Css = `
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
.gs-resize-handle{position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20}
.inbox-badge{position:absolute;top:0;right:-2px;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1}
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:8px;display:flex;flex-direction:column;gap:8px;overflow:visible}
.gs-row-btn{width:100%;border:0;border-radius:8px;background:transparent;color:var(--foreground);font-family:inherit;font-size:13px;line-height:1.4;padding:6px 8px;display:flex;align-items:center;gap:8px;text-align:left;cursor:pointer}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-unified-chat-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-av-sm{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:9999px;background:var(--muted-fill)}
`;
    const rIcon = (label, active, badge, tid, extra = "") =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""}${extra} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r5 self-test ${variant}</title><style>${r5Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div class="gs-zone" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false, "", "project-switcher-trigger", ' data-scope="all"')}
      ${isBadR5 ? rIcon("展开文字轨", false, "", "rail-expand-toggle") : ""}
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
      <button type="button" class="gs-rail-btn" data-testid="account-menu-trigger" aria-label="账户与设置">
        <span class="gs-av-sm" data-avatar-kind="preset" data-avatar-shape="circle"><svg width="28" height="28" viewBox="0 0 40 40"><circle data-avatar-frame="human" cx="20" cy="20" r="19.5" fill="none" stroke="currentColor" stroke-width="1"/></svg></span>
      </button>
    </div>
    ${isBadR5 ? "" : `<div class="gs-resize-handle" data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏"></div>`}
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    ${isBadR5 ? `<button type="button" class="gs-icon-btn" data-testid="sidebar-collapse-button" aria-label="收起列表栏">×</button>` : ""}
    <div data-testid="col2-global-comm-panel">
      ${isBadR5 ? `<button type="button" class="gs-row-btn" data-testid="col2-studio-tool-discussions">方案讨论室</button>` : `<button type="button" class="gs-row-btn" data-testid="col2-studio-tool-global_chat">全局调度</button>`}
    </div>
    ${isBadR5 ? "" : `<div class="gs-resize-handle" data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度"></div>`}
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-unified-chat-header" data-testid="unified-chat-header" data-v2-page-header="true">
      <div style="display:flex;align-items:center;gap:6px">
        ${isBadR5 ? `<button type="button" class="gs-icon-btn" data-testid="col3-restore-col2-btn" aria-label="恢复列表栏">◧</button>` : ""}
        <span>全部项目 · 会话</span>
      </div>
      <div class="gs-c3-right" data-unified-chat-header-right="true">
        ${isBadR5 ? `<button type="button" data-testid="supervisor-open-overview-dock">简报详情</button><button type="button">成员列表</button>` : ""}
        <div data-testid="right-dock-utility-cluster">
          <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
        </div>
      </div>
    </header>
    <div style="padding:16px" data-testid="all-projects-comm-view">R5 夹具</div>
  </main>
</div>
</body></html>`;
}

export function buildR3SelfTestPage(variant, theme, vars) {
    const isBadR3 = variant === "r3-bad-desktop";
    const r3Css = `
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
.gs-sec{display:flex;flex-direction:column;gap:4px;padding:6px;border-radius:8px;background:var(--surface)}
.gs-row-btn{width:100%;border:0;border-radius:8px;background:transparent;color:var(--foreground);font-family:inherit;font-size:13px;line-height:1.4;padding:6px 8px;display:flex;align-items:center;gap:8px;text-align:left;cursor:pointer}
.gs-v2-proj-badge{width:24px;height:24px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:${isBadR3 ? "6px" : "9999px"};background:var(--muted-fill);font-size:11px;font-weight:600}
.gs-av-sm{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:9999px;background:var(--muted-fill)}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-popover{position:fixed;left:60px;top:12px;width:260px;border-radius:12px;background:var(--surface-raised);padding:8px;z-index:75;display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--foreground)}
`;
    const rIcon = (label, active, badge, tid, extra = "") =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""}${extra} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const r3Script = `<script>
(function(){
  var launcher = document.querySelector('[data-testid="header-tool-launcher"]');
  var layer = document.getElementById('tool-menu-layer');
  if (launcher && layer) {
    var open = false;
    launcher.addEventListener('click', function(){
      open = !open;
      layer.innerHTML = open ? '<div role="menu" data-testid="tool-launcher-menu" style="position:fixed;top:52px;right:12px;background:var(--surface-raised);padding:6px;border-radius:10px"><button type="button" role="menuitem">运行中控台</button></div>' : '';
    });
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && open) { open = false; layer.innerHTML = ''; } });
  }
})();
</script>`;
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r3 self-test ${variant}</title><style>${r3Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div class="gs-zone" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false, "", "project-switcher-trigger", ' data-scope="all"')}
      ${rIcon("全局搜索", false, "", "v1-sidebar-search-trigger")}
    </div>
    <div class="gs-rail-div"></div>
    ${rIcon("收件箱", false, "1", "v1-nav-inbox")}
    ${rIcon("会话", false, "", "rail-nav-comm")}
    ${rIcon("任务", false, "", "rail-nav-tasks")}
    ${rIcon("看板", false, "", "project-view-tab-board")}
    ${rIcon("文档", false, "", "rail-nav-docs")}
    ${rIcon("团队与治理", true, "", "project-view-tab-team")}
    ${rIcon("游戏预览", false, "", "rail-nav-preview")}
    <div class="gs-rail-spacer"></div>
    <div class="gs-zone" data-testid="primary-rail-zone-c">
      <button type="button" class="gs-rail-btn" data-testid="account-menu-trigger" aria-label="账户与设置">
        <span class="gs-av-sm" data-avatar-kind="preset" data-avatar-shape="circle"><svg width="28" height="28" viewBox="0 0 40 40"><circle data-avatar-frame="human" cx="20" cy="20" r="19.5" fill="none" stroke="currentColor" stroke-width="1"/></svg></span>
      </button>
    </div>
    <div data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
    <div class="gs-sec" data-testid="col2-global-board-panel">
      <button type="button" class="gs-row-btn" data-testid="col2-studio-tool-overview">全部项目总览</button>
      <button type="button" class="gs-row-btn" data-testid="col2-studio-tool-cross_board">跨项目看板</button>
      ${isBadR3 ? `<button type="button" class="gs-row-btn" data-testid="col2-studio-tool-workflows">工作流编排</button><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-studio">创意工作室</button>` : ""}
    </div>
    <div class="gs-sec" data-testid="col2-global-team-panel">
      ${isBadR3 ? `<div data-testid="col2-studio-group-collab"><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-studio">创作工作室</button></div>` : `<button type="button" class="gs-row-btn" data-testid="col2-studio-tool-member_templates">角色模板库</button><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-capabilities">通用能力库</button><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-workflows">工作流编排</button><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-nodes">节点与治理</button><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-users">用户与权限</button>`}
    </div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header" data-testid="col3-header" data-v2-page-header="true">
      <span>全部项目 · 团队与治理</span>
      <div class="gs-c3-right" data-testid="right-dock-utility-cluster">
        <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
      </div>
    </header>
    <div style="padding:16px">R3 夹具</div>
  </main>
</div>
<div class="gs-popover" data-testid="project-switcher-popover" role="menu">
  <button type="button" class="gs-row-btn" role="menuitem"><span class="gs-v2-proj-badge" data-avatar-shape="${isBadR3 ? "rounded-square" : "circle"}">全</span><span>全部项目</span></button>
  <button type="button" class="gs-row-btn" role="menuitem"><span class="gs-v2-proj-badge" data-avatar-shape="${isBadR3 ? "rounded-square" : "circle"}">星</span><span>星际幸存者</span></button>
  ${isBadR3 ? "" : `<button type="button" class="gs-row-btn" role="menuitem" data-testid="project-switcher-creator-studio">创意工作室</button>`}
  <button type="button" class="gs-row-btn" role="menuitem" data-testid="project-switcher-create-project">新建项目</button>
</div>
<div id="tool-menu-layer"></div>
</body></html>`;
}

export function buildR2SelfTestPage(variant, theme, vars) {
    const isBadR2 = variant === "r2-bad-desktop";
    const r2Css = `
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
.gs-row-btn{width:100%;border:0;border-radius:8px;background:transparent;color:var(--foreground);font-family:inherit;font-size:13px;line-height:1.4;padding:8px;display:flex;align-items:center;gap:8px;text-align:left;cursor:pointer}
.gs-av{width:40px;height:40px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:${isBadR2 ? "8px" : "9999px"};background:var(--muted-fill)}
.gs-av-sm{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:9999px;background:var(--muted-fill)}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-popover{position:fixed;left:${isBadR2 ? "60px" : "8px"};bottom:${isBadR2 ? "12px" : "56px"};width:256px;height:180px;border-radius:12px;background:var(--surface-raised);padding:8px;z-index:75;font-size:12px;color:var(--foreground)}
.gs-leaked{display:none;padding:6px;border-radius:8px;background:var(--surface)}
`;
    const rIcon = (label, active, badge, tid, extra = "") =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""}${extra} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const r2Script = `<script>
(function(){
  var launcher = document.querySelector('[data-testid="header-tool-launcher"]');
  var layer = document.getElementById('tool-menu-layer');
  if (launcher && layer) {
    var open = false;
    launcher.addEventListener('click', function(){
      open = !open;
      layer.innerHTML = open ? '<div role="menu" data-testid="tool-launcher-menu" style="position:fixed;top:52px;right:12px;background:var(--surface-raised);padding:6px;border-radius:10px"><button type="button" role="menuitem">运行中控台</button></div>' : '';
    });
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && open) { open = false; layer.innerHTML = ''; } });
  }
  var rowBtn = document.querySelector('[data-r2-inline-trigger]');
  var sw = document.querySelector('[data-testid="project-switcher-trigger"]');
  var stage = document.querySelector('[data-testid="all-projects-comm-view"]');
  var leaked = document.querySelector('[data-testid="col2-chat-panel"]');
  if (rowBtn && sw && stage) {
    rowBtn.addEventListener('click', function(){
      if (${isBadR2 ? "true" : "false"}) {
        sw.setAttribute('data-scope', 'project');
        if (leaked) leaked.style.display = 'block';
      } else {
        stage.textContent = '全局态原地已打开 · 项目主管';
      }
    });
  }
})();
</script>`;
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r2 self-test ${variant}</title><style>${r2Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div class="gs-zone" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false, "", "project-switcher-trigger", ' data-scope="all"')}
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
      <div class="gs-popover" data-testid="account-menu-popover"${isBadR2 ? "" : ' data-popover-placement="top-start"'} role="menu" aria-label="账户与设置菜单">账户与设置菜单</div>
      <button type="button" class="gs-rail-btn" data-testid="account-menu-trigger" aria-label="账户与设置">
        <span class="gs-av-sm" data-avatar-kind="preset" data-avatar-shape="circle"><svg width="28" height="28" viewBox="0 0 40 40"><circle data-avatar-frame="human" cx="20" cy="20" r="19.5" fill="none" stroke="currentColor" stroke-width="1"/></svg></span>
      </button>
    </div>
    <div data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
    <div data-testid="col2-global-comm-panel">
      <button type="button" class="gs-row-btn" data-testid="col2-studio-tool-global_chat">全局调度</button>
      <button type="button" class="gs-row-btn" data-r2-inline-trigger="true">
        <span class="gs-av" data-avatar-kind="bot" data-avatar-shape="${isBadR2 ? "rounded-square" : "circle"}"><svg width="40" height="40" viewBox="0 0 40 40">${isBadR2 ? '<rect data-avatar-frame="bot" x="0.5" y="0.5" width="39" height="39" rx="10" fill="none" stroke="currentColor" stroke-width="1"/>' : '<circle data-avatar-frame="bot" cx="20" cy="20" r="19.5" fill="none" stroke="currentColor" stroke-width="1"/>'}</svg></span>
        <span>星际幸存者</span>
      </button>
      <div class="gs-leaked" data-testid="col2-chat-panel">泄漏的单项目面板</div>
    </div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header" data-testid="col3-header" data-v2-page-header="true">
      <span>全部项目 · 会话</span>
      <div class="gs-c3-right" data-testid="right-dock-utility-cluster">
        <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
      </div>
    </header>
    <div style="padding:16px" data-testid="all-projects-comm-view">全局态会话视图</div>
  </main>
</div>
<div id="tool-menu-layer"></div>
${r2Script}
</body></html>`;
}
