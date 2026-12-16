---
name: gamestudio-ui-design
description: GameStudio Codex 风格极简三栏 UI 设计规范与视觉验收技能（左树 252px + 纯净主对话区 + 右停靠栏 340..680px + 左下头像收口 + 3 组 9 分类设置中心 + Light/Dark 双主题）。修改前端样式或组件布局时必读。
---

# GameStudio UI 设计与视觉规范（UI Design）

## 1. 必读设计基线与参考截图
- 设计规范：[ui-design-system.md](docs/art/ui-design-system.md)
- 基准参考图：`docs/art/ui-reference/`（`01-chat-clean-light.png`、`02-docked-panel-light.png`、`03-docked-preview-dark.png`、`05-clean-footer-avatar-menu.png`、`06-codex-settings.png`）

## 2. 不可违背的三栏与极简规范
1. **左侧项目折叠树（`apps/web/src/components/AppShell.tsx`）**：桌面宽度固定 `lg:w-[252px]`，按项目展开 会话 / 任务看板 / 项目知识库 等条目，不在顶部堆叠全局横幅导航。
2. **中间纯净主画布（`ProjectDispatcherChatView.tsx`）**：保持简洁对话流与输入框，禁止在会话流上方额外叠加导航 Tab 栏。
3. **右侧非遮挡停靠栏（`ExecutionInspectorDrawer.tsx`）**：桌面端必须与中间内容并排占流停靠（默认 `420px`，`clampRightPanelWidth` 范围 `340..680px`），禁止做成覆盖主会话区的浮动抽屉。
4. **页脚头像收口与设置中心（`StudioSettingsView.tsx`）**：左下角仅留头像触发器（`account-menu-trigger`）与弹出菜单（`account-menu-popover`）；所有偏好与连接设置按职责收口到 3 组 9 分类设置中心（`general / appearance / models / dispatch / quotas / plugins / network / updates / account`）。

## 3. 配色令牌与视觉验收
- 统一使用 `apps/web/src/index.css` 中 `--gs-*` 变量与 `apps/web/src/lib/palettes.ts` 的 6 套调色板（`neutral / warm / obsidian / slate / sage / amber`）。
- 每次 UI 改动后执行 Light + Dark 双主题检查，确保对比度清晰、右侧栏打开后无水平滚动条及重叠遮挡，并将产出截图放至 `artifacts/` 或 `docs/art/`。
