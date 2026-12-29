---
status: superseded
version: 2.0
superseded_by: docs/art/ui-design-system.md
---

> **已废弃（superseded）**：本文档记录旧版移动端 5-Tab 重设计方案，现已被 **Mobile v9.0**（4-Tab `沟通 / 收件箱 / 项目 / 我` + `48px` 单顶栏 + 单页推入栈）取代。现行唯一权威规范见 [docs/art/ui-design-system.md §6](../art/ui-design-system.md#6-移动端规范mobile-v90--390844-4-tab--单页推入栈)。

# GameStudio 手机 APP 端全面重设计：去模式切换、原生交互架构与视觉质感升级（v2）

## 1. 改造背景与对标调研结论

针对制作人关于手机 APP 端「整体不像一个 APP、操作很不方便、界面看着太乱」及「去掉专业模式与简洁模式切换」的核心诉求，本次重设计结合市场主流移动端 AI 协作与研发工具（**Linear Mobile**、**Claude iOS**、**ChatGPT Mobile**、**Notion Mobile**）提炼了 4 项移动端设计准则并直接落地：

1. **单一无模式切换架构（Zero Mode Switching）**：
   - 彻底移除 APP 端底部 `专业` 按钮（`mobile-nav-pro`）、`proMobileTabs` 双态底部栏、`MobileProjectSheet` 中的 `全部游戏项目` 分支，以及移动端设置页中的桌面专属开关（`专业工程视图`、`发送消息快捷键`、`右侧详情栏默认宽度` 通过 `hidden lg:flex` 严格仅在桌面端展示）。
   - 即使 `localStorage` 中存有桌面端同步的 `gamestudio.proMode=true`，移动端依然锁定为唯一清晰稳定的体验，不再发生导航栏突变或入口丢失。
2. **消除双层导航割裂，回归拇指热区单轴导航（Linear / Notion Mobile）**：
   - 移除移动端顶部冗余的 3 项分段切换条（`mobile-segmented-control`），将原本高 96px 的双行拥挤顶栏压缩为 **55px 单行原生 AppBar**（`MobileAppHeader`），净释放 41px 垂直内容空间。
   - 底部统一收口为 **5-Tab 拇指热区原生导航栏**（`MobileBottomTabBar`）：`对话` · `看板` · `Wiki` · `拍板` · `设置`，高辨识度 Duotone 图标 + 胶囊选中态 + 活跃任务/待拍板角标，软键盘弹出自动隐藏，全面适配 `pb-safe-flush` 安全区。
3. **原生 AppBar 信息分层与底部 Sheet 交互（Claude iOS / Apple HIG）**：
   - `MobileAppHeader` 左侧采用原生双行标题栈（项目名 + 下拉箭头；第二行展示实时状态圆点 + 精简状态/进度 + `内网`/`中转` 连接徽章，不再在右侧平铺挤占标题空间）。
   - 右侧收口为 3 个克制操作项：紧凑执行详情入口（`mobile-open-inspector-button`）、遵循硬约束 #1 的紧凑订阅额度范围指示器（`mobile-subscription-quota-trigger`）与圆形头像按钮（`mobile-account-button`）。
   - 点击头像改为呼出原生 iOS/Android 风格分组底部抽屉 `MobileAccountSheet`（含用户资料与连接状态、一键深浅色切换开关、多端与连接管理、全部设置中心、账户与安全、同步刷新、退出登录），支持顶部拖拽条下滑手势、遮罩点击、Escape 与 Android 硬件返回键逐级收口。
4. **核心高频页面移动端人体工学升级**：
   - **总控对话（`ProjectDispatcherChatView.tsx`）**：移动端悬浮输入条（`gs-mobile-composer-shell`）去除桌面端 `Shift+Enter` 提示噪音，主发送按钮与大纲按钮提升至拇指友好的 `h-9`（36px）触控高度。
   - **任务看板（`ProjectTaskKanbanBoard.tsx`）**：新增移动端专属水平状态筛选胶囊条（`kanban-mobile-lane-filter`：`全部 / 执行中 / 待确认 / 待执行 / 已完成`），移动端空泳道自动折叠高度（`min-h-0 md:min-h-[220px]`），搜索框采用 `text-base sm:text-[11.5px]` 防止 iOS 自动缩放。
   - **项目切换抽屉（`MobileProjectSheet.tsx`）**：移除 `proMode` 分支，项目数 `>= 4` 时自动展示快速搜索框，快捷管理按钮下沉至拇指区底部操作栏。
   - **设置中心 / Wiki / 拍板（`StudioSettingsView.tsx`、`ProjectKnowledgeBaseView.tsx`、`QuickTriageView.tsx`）**：移动端水平胶囊分类导航、防缩放输入框与响应堆叠排版，同时 **100% 保持桌面端三栏（`lg:w-[252px]` 左树 + 纯净中区 + `340..680px` 非遮挡右停靠栏 + 左下角头像/额度指示器 + 5 分类设置中心）零回退**。

## 2. 模块与文件改动清单

| 类别 | 文件路径 | 核心职责 |
| :--- | :--- | :--- |
| 移动端导航状态机 | `apps/web/src/lib/mobile-navigation.ts` | 统一 5-Tab 定义、`resolveActiveMobileTab`、`selectMobileTab`、`getMobileHeaderContext`、Android 返回键优先级 `resolveMobileBackAction` |
| 移动端原生组件 | `apps/web/src/components/MobileAppHeader.tsx` | 55px 单行原生顶部栏（双行标题栈 + 紧凑执行/额度/头像操作簇） |
| 移动端原生组件 | `apps/web/src/components/MobileBottomTabBar.tsx` | 统一 5-Tab 底部导航栏（无模式切换、角标提示、键盘自动收起） |
| 移动端原生组件 | `apps/web/src/components/MobileAccountSheet.tsx` | 头像呼出的原生分组底部账户与快捷操作 Sheet（含一键深浅主题切换） |
| 移动端原生样式 | `apps/web/src/styles/mobile-app.css` | 全量基于 `--gs-*` 语义令牌的移动端原生质感样式（兼容 6 套调色板 × Light/Dark，零硬编码色值） |
| 移动端抽屉重构 | `apps/web/src/components/MobileProjectSheet.tsx` | 移除 `proMode` 与「全部游戏项目」，新增 >=4 项目快速搜索与底部拇指动作栏 |
| Shell 接线 | `apps/web/src/components/AppShell.tsx` | 替换内联移动端 `<header>`/`<nav>` 为独立组件并接入 `MobileAccountSheet`，桌面端零改动 |
| 视图移动适配 | `ProjectDispatcherChatView.tsx`、`ProjectTaskKanbanBoard.tsx`、`StudioSettingsView.tsx`、`QuickTriageView.tsx`、`ProjectKnowledgeBaseView.tsx` | 仅 `< lg` / `< md` / `< sm` 生效的移动端触控与排版增强，桌面端样式与功能完全保持 |
| Capacitor 配置 | `apps/mobile/capacitor.config.ts` | 同步 `StatusBar.backgroundColor` 至 `#f9f9fb`，对齐 `neutral` 浅色底色与 `manifest.webmanifest` |
| 自动化测试 | `apps/web/tests/mobile-app-redesign.test.tsx`、`web-app.test.tsx`、`motion-system.test.tsx` | 新增 10 项移动端重设计单测与集成测试，同步既有移动端导航断言 |

## 3. TDD 红绿闭环与全仓门禁验证结果

1. **TDD RED**：
   - 先编写 `apps/web/tests/mobile-app-redesign.test.tsx`（覆盖统一导航状态机、模式开关彻底移除、单行顶栏、额度指示器保留、`MobileAccountSheet`、`MobileProjectSheet`、`ProjectTaskKanbanBoard` 移动筛选条及 `--gs-*` 样式令牌约束）。
   - 执行 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/mobile-app-redesign.test.tsx` 观察红灯失败（模块尚未实现）。
2. **TDD GREEN & 全仓回归**：
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build`：全仓 `tsc -b` + `@gamestudio/server` + `@gamestudio/web` Vite 生产构建通过（`dist/assets/index-B0GWIAAd.css`、`dist/assets/index-7KCC2ns3.js`）。
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck` & `node scripts/check-migrations.mjs`（`.gamestudio/gate.json` 全部门禁）：**0 errors**，13 个迁移前缀唯一。
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx tsc --noEmit ... apps/mobile/capacitor.config.ts`：**0 errors**。
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test`：**59/59 测试文件、394/394 用例全部通过**（0 failed, 0 skipped）。
3. **Capacitor 多端同步与 Android APK 构建**：
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run sync -w @gamestudio/mobile`：Android + iOS 资源与 5 个原生插件同步成功（0.321s）。
   - 使用外置盘 JDK 21 + Android SDK + Gradle 缓存执行 `npm run build:android -w @gamestudio/mobile`：**BUILD SUCCESSFUL**，产出归档至 `artifacts/mobile-app-redesign/GameStudio-debug.apk`（4.6 MB）。

## 4. 真实服务端 + 无头 Chromium 双视口验收与留证

- **零 Mock 官方实机门禁**：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run verify:ui-real` -> **PASSED**（`consoleErrors=0, exceptions=0, studioIcons=14, 1360x860 horizontalOverflow=0`）。
- **移动端 `390x844` + 桌面端 `1360x860` 专项实机验收**（预置 `localStorage["gamestudio.proMode"] = "true"`、双项目 `GameStudio` + `FrostTD` 与真实任务数据）：
  - 移动端 `scrollWidth=390, scrollHeight=844`（零溢出）、单行顶栏高度 `55px`、无 `mobile-segmented-control`、无 `mobile-nav-pro`、无 `mobile-tab-*`、保留 `mobile-subscription-quota-trigger`。
  - 移动端设置页 `proToggleVisible=false`、`shortcutVisible=false`、`panelWidthVisible=false`。
  - 移动端 `MobileProjectSheet` `hasAllProjects=false`，切换项目与看板/Wiki 均即时渲染；`MobileAccountSheet` 一键深浅主题切换生效。
  - 桌面端 `1360x860` 严格回归：`sidebarWidth=252`、`mainLeft=252`、`mobileHeaderHidden=true`、`mobileNavHidden=true`、`horizontalOverflow=0`、`0 console errors`。
- **截图留证目录**：`/Volumes/FData/GameStudio/artifacts/mobile-app-redesign/`（共 11 张，覆盖 `01`–`10` 移动端全流程 Light/Dark 及 `11` 桌面端回归图）与 `GameStudio-debug.apk`。
