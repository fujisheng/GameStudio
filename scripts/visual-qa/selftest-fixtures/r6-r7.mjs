/**
 * Self-test HTML fixtures for Trial Polish R6 and R7 variants.
 */
export function buildR7SelfTestPage(variant, theme, vars) {
    const isBadR7 = variant === "r7-bad-desktop";
    const r7Css = `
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
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:8px;display:flex;flex-direction:column;gap:6px;overflow:hidden}
.gs-v5-master-header{height:44px;display:flex;align-items:center;justify-content:space-between;padding:0 8px}
.gs-v5-master-row{width:100%;height:28px;border:0;border-radius:6px;background:transparent;color:var(--foreground);font-family:inherit;font-size:12px;line-height:1.2;padding:0 8px;display:flex;align-items:center;gap:6px;text-align:left}
.gs-v5-master-row[data-active="true"]{background:var(--surface-selected);font-weight:600}
.gs-nav-group-label{font-size:11px;color:var(--faint-foreground);padding:4px 8px 2px}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-av-sm{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:9999px;background:var(--muted-fill);font-size:11px}
.gs-r7-content{flex:1;min-height:0;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px}
.gs-r7-card{border-radius:12px;background:var(--surface);padding:12px;display:flex;flex-direction:column;gap:8px}
.gs-r7-plugin-row{display:flex;align-items:center;justify-content:space-between;padding:6px 8px;border-radius:8px;background:var(--muted-fill);font-size:12px}
.gs-r7-input{height:28px;border:0;border-radius:6px;background:var(--muted-fill);color:var(--foreground);padding:0 8px;font-size:12px}
`;
    const rIcon = (label, active, badge, tid) =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const r7NavRow = (id, label, active = false) =>
      `<button type="button" class="gs-v5-master-row" data-testid="settings-nav-${id}" data-active="${active ? "true" : "false"}">${label}</button>`;
    const r7GroupsHtml = isBadR7
      ? `
        <div data-testid="settings-nav-group-preferences"><div class="gs-nav-group-label">偏好</div>${r7NavRow("general", "通用")}${r7NavRow("appearance", "外观与字体")}${r7NavRow("account", "账户与安全")}</div>
        <div data-testid="settings-nav-group-agents"><div class="gs-nav-group-label">智能体</div>${r7NavRow("dispatch", "调度与自动化")}${r7NavRow("quotas", "额度与订阅")}</div>
        <div data-testid="settings-nav-group-connections"><div class="gs-nav-group-label">连接</div>${r7NavRow("network", "网络与中转")}${r7NavRow("updates", "更新与分发")}${r7NavRow("plugins", "插件与扩展", true)}</div>
        <div data-testid="settings-nav-group-studio"><div class="gs-nav-group-label">工作室</div>${r7NavRow("templates", "成员模板")}${r7NavRow("studio_members", "工作室成员")}${r7NavRow("channels", "外部渠道与桥接")}</div>
      `
      : `
        <div data-testid="settings-nav-group-preferences"><div class="gs-nav-group-label">偏好</div>${r7NavRow("general", "通用")}${r7NavRow("appearance", "外观与字体")}${r7NavRow("account", "账户与安全")}</div>
        <div data-testid="settings-nav-group-agents"><div class="gs-nav-group-label">AI 与团队</div>${r7NavRow("models", "CLI 与模型")}${r7NavRow("dispatch", "调度与执行")}${r7NavRow("quotas", "额度与预算")}${r7NavRow("templates", "角色模板与协作")}${r7NavRow("studio_members", "工作室成员")}</div>
        <div data-testid="settings-nav-group-connections"><div class="gs-nav-group-label">扩展与系统</div>${r7NavRow("plugins", "插件与扩展", true)}${r7NavRow("channels", "外部渠道与桥接")}${r7NavRow("network", "网络与中转")}${r7NavRow("updates", "更新与维护")}</div>
      `;
    const r7PluginIds = isBadR7
      ? ["gs.browser", "gs.unity-game-preview", "gs.web-game-preview"]
      : [
          "gs.browser",
          "gs.unity-game-preview",
          "gs.web-game-preview",
          "gs.diagram",
          "gs.media-player",
          "gs.callout",
          "gs.math",
          "gs.attachment-links",
          "gs.code-script",
        ];
    const r7PluginsHtml = r7PluginIds
      .map((id) => `<div class="gs-r7-plugin-row" data-testid="plugin-store-item-${id}"><span>${id}</span><span>已启用</span></div>`)
      .join("");
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r7 self-test ${variant}</title><style>${r7Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div class="gs-zone" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false, "", "project-switcher-trigger")}
      ${rIcon("全局搜索", false, "", "v1-sidebar-search-trigger")}
    </div>
    <div class="gs-rail-div"></div>
    ${rIcon("收件箱", false, "1", "v1-nav-inbox")}
    ${rIcon("会话", false, "", "rail-nav-comm")}
    ${rIcon("任务", false, "", "rail-nav-tasks")}
    ${rIcon("看板", false, "", "project-view-tab-board")}
    ${rIcon("文档", false, "", "rail-nav-docs")}
    ${rIcon("团队与治理", false, "", "project-view-tab-team")}
    ${rIcon("游戏预览", false, "", "rail-nav-preview")}
    <div class="gs-rail-spacer"></div>
    <div class="gs-zone" data-testid="primary-rail-zone-c">
      <button type="button" class="gs-rail-btn" data-testid="account-menu-trigger" aria-label="账户与设置"><span class="gs-av-sm">叶</span></button>
    </div>
    <div class="gs-resize-handle" data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div data-testid="v1-settings-sidebar" data-collapsed="false" style="display:flex;flex-direction:column;gap:6px;flex:1;min-height:0">
      <div data-testid="col2-settings-panel" style="display:flex;flex-direction:column;gap:6px">
        <div class="gs-v5-master-header"><span>设置</span></div>
        <nav aria-label="设置分类" style="display:flex;flex-direction:column;gap:6px">${r7GroupsHtml}</nav>
      </div>
    </div>
    <div class="gs-resize-handle" data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度"></div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header" data-testid="settings-section-header" data-v2-page-header="true">
      <span>插件与扩展</span>
      <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
    </header>
    <div class="gs-r7-content" data-testid="studio-settings-view">
      <section id="plugin-store" data-testid="settings-plugin-store-card" class="gs-r7-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <input type="text" class="gs-r7-input" data-testid="plugin-store-search-input" aria-label="搜索插件" value="" />
          <span data-testid="plugin-store-kind-filter" style="font-size:12px;color:var(--muted-foreground)">全部</span>
        </div>
        ${r7PluginsHtml}
      </section>
      ${isBadR7 ? `
      <section id="settings-markdown-plugins-section" class="gs-r7-card"><span>旧内容渲染插件区块</span></section>
      <section id="settings-org-budget-link-section" data-testid="settings-org-budget-link-card" class="gs-r7-card"><span>预算跳转空壳</span></section>
      <button type="button" class="gs-v5-master-row" data-testid="pro-mode-toggle">专业工程视图</button>
      ` : ""}
    </div>
  </main>
</div>
</body></html>`;
}

export function buildR6SelfTestPage(variant, theme, vars) {
    const isBadR6 = variant === "r6-bad-desktop";
    const avatarDataUri = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='36' height='36'%3E%3Ccircle cx='18' cy='18' r='18' fill='%238899aa'/%3E%3C/svg%3E";
    const r6Tiles = Array.from({ length: isBadR6 ? 12 : 36 }, (_, i) => {
      const idx = String(i + 1).padStart(2, "0");
      return `<button type="button" data-testid="avatar-modal-preset-studio-a-t${idx}" style="width:24px;height:24px;border:0;padding:0;border-radius:9999px;background:transparent" aria-label="头像${idx}"><img src="${avatarDataUri}" alt="头像${idx}" width="24" height="24" style="border-radius:9999px;display:block"/></button>`;
    }).join("");
    const r6Css = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;${isBadR6 ? "" : "--gs-scrollbar-thumb:color-mix(in oklab,var(--foreground) 24%,transparent);"}color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
${isBadR6 ? "" : `@supports selector(::-webkit-scrollbar){:where(:not(.gs-v3-no-scrollbar))::-webkit-scrollbar{width:5px;height:5px}[data-gs-scrolling="true"]::-webkit-scrollbar-thumb{background:var(--gs-scrollbar-thumb)}}`}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:52px;flex:none;height:100%;display:flex;flex-direction:column;align-items:center;padding:8px 0 12px;gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border)}
.gs-zone{display:flex;flex-direction:column;align-items:center;gap:4px}
.gs-rail-btn{width:36px;height:36px;flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:flex;align-items:center;justify-content:center}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.gs-rail-div{width:24px;height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1}
.gs-resize-handle{position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20;-webkit-app-region:no-drag}
.inbox-badge{position:absolute;top:0;right:-2px;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1}
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:8px;display:flex;flex-direction:column;gap:8px;overflow:hidden}
.gs-v5-master-header{height:44px;display:flex;align-items:center;justify-content:space-between;padding:0 8px;-webkit-app-region:${isBadR6 ? "no-drag" : "drag"}}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-unified-chat-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border);-webkit-app-region:${isBadR6 ? "no-drag" : "drag"}}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center;-webkit-app-region:${isBadR6 ? "drag" : "no-drag"}}
.gs-av-sm{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:9999px;background:var(--muted-fill)}
.gs-chat-stream-avatar{width:${isBadR6 ? 28 : 36}px;height:${isBadR6 ? 28 : 36}px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:${isBadR6 ? "6px" : "9999px"};overflow:hidden}
.gs-modal-fixed-height{position:fixed;right:24px;top:64px;width:360px;height:${isBadR6 ? 280 : 440}px;border-radius:12px;background:var(--surface-raised);display:flex;flex-direction:column;padding:12px;gap:8px;z-index:40}
.gs-r6-modal-body{flex:1;min-height:0;overflow-y:${isBadR6 ? "visible" : "auto"};display:flex;flex-direction:column;gap:8px}
.gs-r6-grid{display:grid;grid-template-columns:repeat(6,24px);gap:4px}
.gs-tab-btn{border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);height:28px;padding:0 8px;font-size:12px}
`;
    const rIcon = (label, active, badge, tid, extra = "") =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""}${extra} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const r6Script = `<script>
(function(){
  var modal = document.querySelector('.gs-modal-fixed-height');
  var tabs = document.querySelectorAll('[data-r6-modal-tab-probe]');
  var alt = document.getElementById('r6-tab-alt');
  if (modal && tabs.length >= 2 && alt) {
    tabs[1].addEventListener('click', function(){ alt.style.display='block'; ${isBadR6 ? "modal.style.height='360px';" : ""} });
    tabs[0].addEventListener('click', function(){ alt.style.display='none'; ${isBadR6 ? "modal.style.height='280px';" : ""} });
  }
})();
</script>`;
    return `<!doctype html><html lang="zh-CN" data-r6-audit="true"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r6 self-test ${variant}</title><style>${r6Css}</style></head>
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
      <button type="button" class="gs-rail-btn" data-testid="account-menu-trigger" aria-label="账户与设置">
        <span class="gs-av-sm" data-avatar-kind="human" data-avatar-shape="circle"><img src="${avatarDataUri}" alt="账户" width="28" height="28" style="border-radius:9999px;display:block"/></span>
      </button>
    </div>
    <div class="gs-resize-handle" data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div class="gs-v5-master-header"><span>会话</span></div>
    <div class="gs-resize-handle" data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度"></div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-unified-chat-header" data-testid="supervisor-report-header" data-v2-page-header="true">
      <div style="display:flex;align-items:center;gap:6px"><span>主管汇报</span>${isBadR6 ? `<section data-testid="supervisor-digest-bar">顶置简报</section>` : ""}</div>
      <div class="gs-c3-right" data-unified-chat-header-right="true">
        <div data-testid="right-dock-utility-cluster">
          <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
        </div>
      </div>
    </header>
    <div style="padding:16px;display:flex;flex-direction:column;gap:12px" data-testid="dispatch-chat-stream">
      <div style="display:flex;align-items:flex-start;gap:10px">
        <span class="gs-chat-stream-avatar" data-chat-stream-avatar="true" data-avatar-shape="${isBadR6 ? "rounded-square" : "circle"}"><img src="${avatarDataUri}" alt="叶凡" width="36" height="36" style="display:block;width:100%;height:100%"/></span>
        <div>
          <span data-chat-sender-name="true" style="font-weight:600">${isBadR6 ? "制作人" : "叶凡"}</span>
          <span data-chat-sender-title="true" style="color:var(--muted-foreground);font-size:11px;margin-left:6px">${isBadR6 ? "Owner" : "游戏制作人"}</span>
        </div>
      </div>
      <div data-testid="supervisor-brief-card" data-brief-placement="${isBadR6 ? "pinned-top" : "inline-message"}" style="padding:10px;border-radius:10px;background:var(--muted-fill)">内嵌简报卡</div>
      <div style="display:flex;align-items:center;gap:8px">
        ${isBadR6 ? `<button type="button" data-testid="profile-avatar-toggle-btn" class="gs-tab-btn" aria-label="改头像">改头像</button><button type="button" data-testid="profile-header-avatar" class="gs-tab-btn" aria-label="头部头像">头像</button>` : `<div data-testid="profile-header-avatar" style="width:36px;height:36px;border-radius:9999px;overflow:hidden"><img src="${avatarDataUri}" alt="星领" width="36" height="36" style="display:block"/></div><button type="button" data-testid="profile-avatar-settings-btn" class="gs-tab-btn">头像设置</button>`}
      </div>
    </div>
  </main>
</div>
<div class="gs-modal-fixed-height" role="dialog" data-testid="avatar-picker-modal">
  <div style="display:flex;gap:4px">
    <button type="button" class="gs-tab-btn" data-r6-modal-tab-probe="a">页签一</button>
    <button type="button" class="gs-tab-btn" data-r6-modal-tab-probe="b">页签二</button>
  </div>
  ${isBadR6 ? `<div data-testid="avatar-tone-palette">12 款预设</div>` : ""}
  <div class="gs-r6-modal-body">
    <div class="gs-r6-grid" data-testid="avatar-grid-unified">${r6Tiles}</div>
    <div id="r6-tab-alt" style="display:none">页签二内容</div>
  </div>
</div>
${r6Script}
</body></html>`;
}
