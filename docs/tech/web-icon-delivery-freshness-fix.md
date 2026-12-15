---
status: canonical
version: 1.0
---

# 网页端图标升级未生效根因排查与构建新鲜度闭环修复（tkt-f9a87e6d）

## 1. 问题与根因定位

`tkt-75d5ed4d` 已将 `apps/web/src` 30 个前端组件 100% 迁移至 `@phosphor-icons/react` + 12 枚 256×256 自研补绘图标的 `<StudioIcon />` 体系并移除 `lucide-react`，但制作人在网页端仍观察到旧图标，根因位于**网页构建分发、Service Worker 缓存失效与长驻 SPA 页签版本感知链路**：

1. **Service Worker 缓存名写死且壳资源缓存优先（`apps/web/public/sw.js`）**：
   - 原 `sw.js` 硬编码 `const CACHE_NAME = "gamestudio-shell-v2"`，构建期直接原样拷贝到 `apps/web/dist/sw.js`。前端升级重新构建后 `/sw.js` 字节完全不变，已安装 SW 的浏览器永远不触发 `install`/`activate` 清理旧缓存。
   - 原 `sw.js` 将 `SHELL_URLS = ["/", "/manifest.webmanifest", "/icon.svg"]` 与 `/assets/*` 一并走 `cache-first`，且 `navigate` 分支未传 `{ cache: "no-store" }`、未绕过 `/build-meta.json` 与 `/sw.js`，导致旧版 `index.html` 与旧 `/assets/index-*.js`（旧 Lucide 图标）滞留生效。
2. **长驻浏览器页签缺乏自身 `buildId` 感知与一键刷新闭环（`vite.config.ts` / `AppShell.tsx`）**：
   - `vite.config.ts` 仅在 `closeBundle` 写 `dist/build-meta.json`，未将同一 `buildId` 注入前端编译产物；`AppShell.tsx` 仅检测服务端 `/healthz.buildMismatch`（服务端启动态 vs 磁盘态），当服务端已重启（`buildMismatch: false`）但制作人网页标签页一直开着运行旧前端包时，页面零提示、不刷新，持续展示旧图标。
   - 即便出现版本滞后，旧提示隐藏在左下角头像菜单内且仅建议“重启服务端”，缺少清理 SW 缓存并刷新加载新版前端的动作。
3. **未哈希静态图标头缓存过长（`apps/server/src/app.ts`）**：
   - `/icon.svg` 未加入 `NO_CACHE_STATIC_FILES`，默认返回 `Cache-Control: public, max-age=3600`。

## 2. 修复方案（TDD 红 → 绿 → 重构）

1. **单一构建指纹贯通前端包、`build-meta.json` 与 `sw.js`**（`apps/web/vite.config.ts`、`apps/web/public/sw.js`、`apps/web/src/lib/web-build.ts`、`apps/web/src/main.tsx`）：
   - Vite 单次构建生成唯一 `buildId`，同时通过 `define.__GS_WEB_BUILD_ID__` 注入前端包（运行时同步写入 `html[data-web-build-id]`）、写入 `dist/build-meta.json`，并将 `dist/sw.js` 中的 `__GS_SW_CACHE_VERSION__` 替换为同一 `buildId`（`CACHE_NAME = gamestudio-shell-${buildId}`）。
   - 每次前端构建后 `/sw.js` 字节必变，浏览器注册（`{ updateViaCache: "none" }`，且页面回到前台时触发 `registration.update()`）即自动激活新版 SW 并清除所有历史 `gamestudio-shell-*`（含 `v1`/`v2`）缓存。
   - `sw.js` 严格绕过 `/build-meta.json` 与 `/sw.js`；对导航及未哈希壳资源（`/`、`/index.html`、`/manifest.webmanifest`、`/icon.svg`）统一改为 `fetch(request, { cache: "no-store" })` 网络优先，仅对带内容哈希的 `/assets/*` 使用缓存优先。
2. **长驻页签客户端版本漂移感知与一键清缓存刷新**（`apps/web/src/components/AppShell.tsx`、`apps/web/src/lib/web-build.ts`）：
   - `evaluateFrontendFreshness()` 将当前页签 `clientBuildId` 与 `/healthz.webBuildId` 直接比对（即便服务端已重启 `buildMismatch === false` 也能准确识别旧页签），并在窗口聚焦 / `visibilitychange` 时节流复检。
   - 检测到旧页签时，在右下角展示不遮挡三栏与主会话的非阻塞提示 `frontend-update-toast`，并在左下角头像菜单 `server-stale-warning` 内提供 `reload-latest-web-button`；点击后调用 `purgeCachesAndReloadLatestWeb()` 清空全部 `gamestudio-shell-*` 缓存、触发 SW 更新并刷新页面。页面为最新构建时不渲染任何额外提示，保持三栏极简骨架零干扰。
3. **服务端静态图标禁缓存与实机回归守卫**（`apps/server/src/app.ts`、`scripts/verify-web-real.mjs`、`apps/web/tests/web-icon-delivery-freshness.test.tsx`）：
   - `apps/server/src/app.ts` 将 `icon.svg` 纳入 `NO_CACHE_STATIC_FILES`（返回 `Cache-Control: no-cache`）。
   - `scripts/verify-web-real.mjs` 增加实机断言：校验 `/sw.js` 已写入与 `/build-meta.json` 一致的 `buildId`、`/icon.svg` 返回 `no-cache`、1360×860 真实 Chromium 中 `html[data-web-build-id]` 一致、页面渲染 256×256 `data-studio-icon` 且 `legacyLucide === 0`、零水平溢出与零重叠。

## 3. 验证记录

- **门禁**：`node scripts/check-migrations.mjs` 与 `npm run typecheck` 全绿。
- **全仓构建与测试**：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && npm run typecheck && npm test` **57/57 套件、378/378 用例**全部通过（含新增 `apps/web/tests/web-icon-delivery-freshness.test.tsx` 6 项及 `apps/server/tests/server-integration.test.ts` `/icon.svg` 缓存头断言）。
- **真实服务端与 1360×860 无头 Chromium 实机验收**：
  - `npm run verify:ui-real` 通过（`webBuildId=mxhpcztq-7ruui0`、`studioIcons=12`、`consoleErrors=0`、`exceptions=0`）。
  - 含右侧停靠检查栏展开实测（`1360×860` Light & Dark）：左栏 `252px` + 主画布 `688px`（`right=940`）+ 右侧停靠栏 `420px`（`left=940`），`dockOverlap=false`、`overflowX=0`、`studioIconCount=27`、`all256ViewBox=true`、`legacyLucide=0`、`consoleErrors=0`，截图归档于 `artifacts/icon-delivery-fix-qa/`。
  - 实时核验本机 `http://127.0.0.1:3900/build-meta.json`、`/sw.js` 与 `/healthz`，确认已实时吐出带最新 `buildId` 戳记的 `sw.js` 与新版前端包。
