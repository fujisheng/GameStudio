---
status: superseded
version: 1.0
superseded_by: docs/art/ui-design-system.md
---

# GameStudio Phase 1 (Plan 3/3) — 服务端扩展、响应式 Mobile/Desktop PWA 与全栈验收计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement task-by-task on branch `feat/phase1-web-pwa-e2e`.

**Goal:** 为 `apps/server` 补充项目 DAG 边列表、全局对话聚合及静态 PWA 托管能力，构建响应式 `apps/web`（React 19 + Vite + Tailwind + PWA）同步支撑手机端 4-Tab 底部导航与桌面端三栏工作台，并通过覆盖 Spec §10.2 全部 5 大场景的端到端验收测试。

**Architecture:** `apps/web` 通过 Cookie 会话 API 与 `/ws/client` 实时事件流驱动全局多项目视图：收件箱（WebP 缩略图、点击放大、Markdown 报告、严格 `<iframe sandbox="allow-scripts allow-forms">` 无 `allow-same-origin` 隔离预览与 `postMessage` 回传）、看板与 SVG 任务 DAG、跨项目 Agent 实时对话（虚拟/窗口化长列表、折叠工具块、`queue` / `interrupt` 转向与强制强杀）以及 Runner 节点与两级锁监控面板；服务端安全托管 `apps/web/dist` 且严守 `/api/*` `/ws/*` `/sandbox/*` `/healthz` 边界隔离。

**Tech Stack:** React 19、Vite 6、TypeScript 5、Tailwind CSS、Vitest、`@testing-library/react`、`jsdom`、`@gamestudio/server`、`@gamestudio/runner`、`@gamestudio/studio-mcp`。

**Spec:** `/Volumes/FData/GameStudio/docs/superpowers/specs/2026-12-05-gamestudio-design.md` (§7, §8, §9.1, §10.2)

---

## Global Constraints

- 沙箱隔离红线：HTML 产物预览 `<iframe sandbox="allow-scripts allow-forms">` **严禁包含 `allow-same-origin`**；服务端静态托管不得为 `/sandbox/artifacts/:id/*` 注入 `Set-Cookie`，也不得用 SPA `index.html` 劫持 `/api/*`、`/ws/*`、`/sandbox/*` 或 `/healthz`。
- Service Worker（`sw.js`）仅缓存静态 App Shell，显式绕过 `/api/`、`/ws/`、`/sandbox/` 与 `/healthz`。
- 移动端与桌面端文案全中文，保持低带宽优化（列表优先加载 WebP 缩略图，长对话支持折叠工具块与增量渲染）。

---

## File Structure Map

```text
GameStudio/
├── package.json                                   # 串联 apps/web 构建与 typecheck
├── Dockerfile                                     # 编译并打包 apps/web/dist 进镜像
├── apps/server/src/
│   ├── config.ts                                  # webDistDir (STUDIO_WEB_DIST_DIR / 自动探测)
│   ├── app.ts                                     # 静态 SPA 托管 + multipart limits.files -> 200
│   └── http/routes/tasks.routes.ts                # GET /api/projects/:projectId/dag, GET /api/chats, <24h chat 接续
├── apps/web/
│   ├── package.json                               # @gamestudio/web
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── vitest.config.ts
│   ├── index.html
│   ├── public/
│   │   ├── manifest.webmanifest
│   │   ├── icon.svg
│   │   └── sw.js
│   ├── src/
│   │   ├── main.tsx
│   │   ├── App.tsx
│   │   ├── index.css
│   │   ├── lib/{api.ts, ws.ts, store.tsx}
│   │   └── components/
│   │       ├── LoginView.tsx
│   │       ├── AppShell.tsx                       # 手机 4-Tab + 桌面三栏工作台
│   │       ├── InboxView.tsx                      # 全局审批收件箱与安全 iframe 沙箱
│   │       ├── BoardView.tsx                      # 项目看板、建单弹窗与 SVG DAG
│   │       ├── DagGraph.tsx
│   │       ├── ChatsView.tsx
│   │       ├── TaskChatPanel.tsx                  # 实时流、折叠工具块、queue/interrupt 与强杀
│   │       ├── TaskInspectorDrawer.tsx
│   │       └── NodesAndGovernanceView.tsx         # Runner 配对、锁强释、项目/Skill/角色管理
│   └── tests/web-app.test.tsx
└── apps/runner/tests/fullstack-acceptance.test.ts # Spec §10.2 五大端到端验收场景
```

---

## Verification Acceptance

- `npm run build && npm run typecheck && npm test` 全仓所有包（`protocol`、`studio-mcp`、`server`、`runner`、`web`）全部编译、类型检查通过且 100% 测试绿灯；合并回 `main` 后再次验证并交付最终使用指南。
