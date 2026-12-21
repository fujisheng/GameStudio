---
status: canonical
version: 3.1
---

# GameStudio UI 设计规范与基准参考（v3.1 · Flat Multi-Theme System）

本文档定义 GameStudio 桌面端与 Web 端唯一现行 UI 视觉与布局约束。v3.1 在保留既有三栏布局、设置架构、极简页脚与所有功能测试契约的前提下，升级为 **32 套 Orca 灵感预设主题体系（默认 VS Code Dark Modern）** 与 **无框扁平化设计语言（Flat / No-Box）**——通过微弱色阶对比与留白而非显眼框线/分割线组织层级（仅借鉴配色思路与名称，不使用 Orca 品牌/Logo/资产）。历史基准图保留于 `docs/art/ui-reference/`（v3.1 实机截图归档于 `artifacts/item17-themes-qa/`）。

## 1. 核心三栏几何、Shell Card 框架与防遮挡硬约束

1. **桌面三栏 flex 布局与 Shell Card 浮岛框架（`AppShell.tsx`）**：
   - **桌面外框（`.gs-page`）**：桌面端（`>=1024px`）使用 `--gs-shell-frame` 作为统一外框底色（与左侧导航栏无缝融合，无竖向 `border-r` 割裂线）。
   - **左侧项目树导航栏**：桌面端默认宽度 `252px`（`DEFAULT_LEFT_SIDEBAR_WIDTH = 252`），支持鼠标拖拽句柄（`data-testid="left-sidebar-resize-handle"`）在 `200px .. 420px` 区间内调整宽度（跨会话持久化于 `localStorage` `gamestudio_left_sidebar_width`，双击句柄重置回 `252px`，支持键盘 `ArrowLeft`/`ArrowRight`/`Home`/`End`/`Enter`）；设置中心不再冗余暴露「侧栏默认宽度」滑块；激活态仅使用单一柔和填充（`--gs-sidebar-active`），移除左侧竖条、暗色内嵌描边与双色图标堆叠，图标保持冷静不透明度（空闲 `0.55` → 悬停 `0.85` → 激活 `1`）。
   - **中间主工作区 Shell Card（`.gs-shell-card`）**：桌面端包裹在 `--gs-shell-inset: 6px` 内边距与 `--gs-shell-radius: 8px` 圆角、`border: none` 卡片内（侧栏展开时左内距为 `0`，收起时恢复 `6px`），完全依赖 `--gs-shell-frame` 与 `--gs-bg` 的柔和色阶区分区域，**不再绘制显眼外框线**；保留至少 `340px` 最小可读宽度（`MIN_MAIN_CANVAS_WIDTH = 340`）。顶部栏紧凑收束至 `36px`（`h-9`；macOS Tauri Overlay 为 `40px` / `h-10` 并保留 `pl-[78px]` 红绿灯避让区），移除底部分割线 `border-b`，工具触发按钮改为无边框幽灵图标按钮（`weight="regular"`）。
   - **右侧伴生停靠栏与极窄工具栏（`components/right-dock/RightDockHost.tsx`、`RightDockUtilityRail` 与 `lib/right-dock/` 注册表；旧 `ExecutionInspectorDrawer.tsx`、`TaskInspectorDrawer.tsx`、`PluginDockDrawerHost.tsx` 保留为兼容包装）**：桌面端**必须采用文档流内并排停靠（non-overlay flex dock）**，统一通过 `registerRightDockPane` / `useRightDockPanes` / `rightDockReducer` 驱动多标签页（支持横向滚动、单项关闭、中键关闭、全部关闭、加宽切换、`Cmd+.` / `Esc` 折叠与跨视图/项目保留标签，`browser` 面板 `keepAlive` 保活；游戏试玩预览仍固定留在左/中主画布）。使用与主工作区对称的伴生无框 Shell Card 几何（`6px` 外/上/下间距、`8px` 圆角、`border: none`、`background-color: var(--gs-surface)`、`box-shadow: none`），将 `overflow-hidden rounded-[inherit]` 置于内层容器以避免裁切 `PanelResizeHandle`。默认宽度 `420px`（`DEFAULT_RIGHT_PANEL_WIDTH = 420`），拖拽调节范围 `340px .. 680px`（持久化于 `gamestudio_right_panel_width`），浏览器式标签栏头部与主顶部条齐平（`h-10 lg:h-9 px-1.5`，无底部分割线，激活标签使用柔和底色填充而非 1px 描边）；最右侧常驻 `w-10` 无边框工具栏（融入 `--gs-shell-frame` 外框）仅暴露「内置浏览器」与「连接器」两个入口（`nav-builtin-browser` 不再置于左侧栏）。
2. **macOS 原生窗口拖拽区预留（`apps/desktop/src-tauri/tauri.conf.json`）**：
   - 桌面窗体启用 `titleBarStyle: "Overlay"` 与 `hiddenTitle: true`（`trafficLightPosition: { x: 16, y: 24 }`），左侧栏顶部与主顶部条须保留 `data-tauri-drag-region` 且避开红绿灯点击区。

## 2. Codex 风格页脚收口与 3 组 9 分类设置中心

1. **极简页脚原则（`AppShell.tsx`）**：
   - 左侧栏左下角仅保留极简头像触发器（`data-testid="account-menu-trigger"`）及点击展开的悬浮菜单（`data-testid="account-menu-popover"`），以及经制作人拍板登记例外的「订阅额度使用范围指示器」（`data-testid="subscription-quota-trigger"`，点击一次展开紧凑浮动概览弹框 `subscription-quota-popover`）。
   - 禁止将主题切换、服务器连接状态、设置入口或登出按钮散落平铺在左下角侧栏底部。
2. **独立设置中心（`StudioSettingsView.tsx` & `lib/settings-catalog.ts`）**：
   - 通过头像菜单“设置”（`data-testid="nav-settings"`）进入统一设置中心，支持即时关键词搜索（`settings-search-input`）与按职责聚合的 **3 组 9 分类** 左侧导航（窄屏自动收敛为顶部胶囊横排）；全部设置项即时生效/自动防抖保存，不设手动「保存」按钮（仅保留轻量的「保存中… / 已自动保存 / 保存失败·重试」状态提示）：
     - **工作台**：
       1. `常规`（`general`：Agent 输出语言、发送消息快捷键、专业工程视图、待我拍板桌面提醒）
       2. `外观与排版`（`appearance`：32 套深浅主题可搜索下拉框与实时「切换预览」、三域真实名称字体与实时排版预览）
     - **AI 与调度**：
       3. `CLI 与模型`（`models`：策略预设、CLI 与模型能力目录与手工覆写、5 条能力档位有序梯队、8 类任务活动路由与调度模拟器）
       4. `调度与自动化`（`dispatch`：信任模式、快路径调度、最大并发/重试/卡死超时、跨 CLI 协作开关、代码合入策略、系统自进化）
       5. `额度与容灾`（`quotas`：订阅额度监控与上限覆写、限额冷却池与手动解除、每日预算控制、回退与容灾策略及跳转能力梯队）
     - **扩展与系统**：
       6. `插件与扩展`（`plugins`：插件 Store 与管理、Markdown 内容渲染插件）
       7. `多端与连接`（`network`：局域网与设备配对、外网中转 Relay、连接地址与客户端接入）
       8. `版本与更新`（`updates`：当前版本指纹、更新通道与检查、自有镜像/GitHub 同步与版本回滚）
       9. `账户与安全`（`account`：当前登录身份与口令修改、工作区刷新与退出登录）

## 3. 32 套主题体系与扁平无框 Design Tokens（`apps/web/src/lib/themes.ts` & `index.css`）

- **默认主题（`vs-code-dark-modern` / 浅色默认 `vs-code-light-modern`）**：
  - **Dark（`vs-code-dark-modern`）**：主画布 `--gs-bg: #1f1f1f`、外框/侧栏 `--gs-shell-frame / --gs-sidebar: #181818`、面板/右停靠栏 `--gs-surface / .gs-desktop-dock: #242424`、强调主色 `--gs-accent: #0078d4`。
  - **Light（`vs-code-light-modern`）**：主画布 `--gs-bg: #ffffff`、外框/侧栏 `--gs-shell-frame / --gs-sidebar: #f8f8f8`、面板/右停靠栏 `--gs-surface / .gs-desktop-dock: #ffffff`、强调主色 `--gs-accent: #005fb8`。
- **32 套内置主题（`STUDIO_THEMES`，21 深色 + 11 浅色，全部通过 WCAG 对比度门禁）**：
  - **VS Code 系列**：VS Code Dark Modern（默认）、VS Code Dark+、VS Code Light Modern、VS Code Light+
  - **GitHub 系列**：GitHub Dark Default / Dimmed / High Contrast、GitHub Light Default / High Contrast
  - **Ayu 系列**：Ayu Dark / Mirage / Light
  - **Catppuccin 系列**：Catppuccin Mocha / Macchiato / Frappé / Latte
  - **Classic 系列**：Tokyo Night、One Dark / One Light、Dracula、Nord、Night Owl、Rosé Pine / Rosé Pine Dawn、Gruvbox Dark / Light、Everforest Dark、Solarized Dark / Light、Synthwave '84
  - **Studio 系列**：Studio Neutral Dark / Light（保留原极简中性风格）
- **主题下拉选择器与实时「切换预览」（`ThemePickerSection.tsx`）**：
  - `外观与排版` 中采用可搜索、按深色/浅色分组的自定义 Portal 下拉框（`role="combobox"`，零原生 `<select>`），每个选项展示 3 点色块预览与家族标签。
  - 下拉框下方常驻「切换预览」微缩工作台卡片（使用作用域 CSS 变量渲染侧栏、会话气泡、代码芯片、状态胶囊、输入框与右侧伴生栏）；悬停或键盘方向键浏览时实时预览，点击/回车立即全站生效并按 `v3` schema 持久化至 `localStorage`（并分别记忆最近深色/浅色主题以便快速模式切换；旧 `v2` 6 调色板自动平滑迁移至对应新主题）。
- **扁平无框（Flat / No-Box）与极弱分割令牌**：
  - 常规深/浅主题大幅压低边框不透明度：`--gs-border-subtle: 2.5%`、`--gs-hairline: 4%–4.5%`、`--gs-border: 5.5%–6.5%`、`--gs-border-strong: 12%–13%`（高对比主题适度提升至无障碍可读区间）。
  - 主工作区 Shell Card、右停靠栏、侧栏、顶栏、标签栏、常规卡片（`.gs-card` / `.gs-starter-card` / `.gs-editorial-card` / `.gs-board-card`）、徽章（`.gs-badge`）、幽灵按钮（`.gs-btn-ghost`）及设置组容器（`.gs-settings-list`）静息态**零显眼框线与阴影**，仅以背景色阶、间距、排版字重区分层次；将视觉强调严格留给主操作按钮（`.gs-btn-primary`）、激活导航/标签、聚焦环（`--gs-ring`）与语义状态。
- **Shell Card 与实色浮层令牌**：保留 `--gs-shell-frame`、`--gs-shell-inset: 6px`、`--gs-shell-radius: 8px`、`--gs-sidebar-active`、`--gs-topbar-bg: var(--gs-bg)` 与 `--gs-glass-*` 兼容变量（`--gs-glass-blur: 0px` 归零），全站 CSS **零 `backdrop-filter`**。
- **语义变量前缀 `--gs-*`**：严禁在 TSX 组件中硬编码 Tailwind 色值、hex、`backdrop-blur*` 或 `shadow-(2xs..2xl)`；色块预览一律经 `getThemeSwatchStyle` 通过 CSS 变量透传。
- **子 Worker 会话详情展示**：`WorkerLiveChatPanel.tsx` 采用无框内联过程折叠行（`.gs-worker-disclosure`，末尾 `›` 箭头）、去重复说话人横幅的纯净正文流、冷灰蓝工具目标与居中圆形回到底部按钮，编辑卡片（`.gs-editorial-card`）采用 `2px` 细左导轨与克制底色混合（无外框描边），与全站会话质感同源统一。

## 4. 视觉验收基准图清单（`docs/art/ui-reference/`）

| 基准截图 | 核心验证画面与关注点 |
| :--- | :--- |
| ![纯净会话浅色基准](ui-reference/01-chat-clean-light.png) | `01-chat-clean-light.png`：浅色主题下极简左侧项目树 + 中间纯净对话栏（无顶部冗余装饰） |
| ![右侧停靠栏浅色基准](ui-reference/02-docked-panel-light.png) | `02-docked-panel-light.png`：右侧停靠检查栏打开时与主会话并排挤压、零遮挡 |
| ![右侧停靠栏深色基准](ui-reference/03-docked-preview-dark.png) | `03-docked-preview-dark.png`：深色模式下右侧停靠栏与沙箱/详情渲染对比度正常 |
| ![极简页脚与头像菜单](ui-reference/05-clean-footer-avatar-menu.png) | `05-clean-footer-avatar-menu.png`：左下角仅留头像触发器，设置/账户收口到弹出菜单 |
| ![Codex 设置中心弹窗](ui-reference/06-codex-settings.png) | `06-codex-settings.png`：独立 5 分类设置中心模态框排版与调色板卡片效果 |

## 5. 扁平简洁组件统一基准（Unified Flat Controls）

全站以「扁平、简洁、高可读性」为视觉基调，禁用原生 OS 风格下拉框、重阴影、内发光高光与毛玻璃模糊遮罩：

1. **统一下拉选择器（`StudioSelect`，`apps/web/src/components/ui/StudioSelect.tsx`）**：
   - 全站所有组件禁用原生 `<select>`，统一复用 `<StudioSelect />`（触发器 `role="combobox"` + Portal 挂载 `role="listbox"` + `.gs-select-trigger` / `.gs-select-popover` / `.gs-select-option` / `.gs-select-group-label`）。
   - 支持纯文本筛选/分组展示、完整键盘导航（`ArrowUp` / `ArrowDown` / `Home` / `End` / `Enter` / `Escape` 阻断冒泡）、防越界视口自动翻转以及未知历史值回显保留。
2. **统一表单控件与语义按钮（`apps/web/src/index.css` & `lib/theme-tokens.ts`）**：
   - 输入框统一 `.gs-input`；复选框统一 `.gs-checkbox`（基于 `--gs-accent` / `--gs-accent-fg`）；滑动条统一 `.gs-range`；开关统一 `gs-switch-control`（`.gs-switch-track` + `.gs-switch-thumb`）。
   - 语义动作按钮统一 `.gs-btn-primary` / `.gs-btn-ghost` / `.gs-btn-danger` / `.gs-btn-warning` / `.gs-btn-success`，禁止直接使用 `emerald/amber/rose/cyan/indigo` 等硬编码 Tailwind 色值。
3. **无重阴影、无模糊遮罩与精致滚动条层级**：
   - 卡片、输入框、顶栏与移动底栏保持纯平 `1px` 边界分割（`--gs-shadow-card: none`、`--gs-shadow-composer: none`、`--gs-inner-highlight: transparent`），全站移除 `backdrop-filter` 模糊与卡片 hover 上浮位移；弹出菜单统一 `rounded-[12px]`、模态框统一 `rounded-xl` 实色 `--gs-surface-elevated` 底面，遮罩统一 `.gs-modal-scrim`（`var(--gs-scrim)`）。
   - 全局滚动条采用 Orca 风格 `12px` 透明轨道 + `padding-box` 胶囊滑块（`3px` 透明描边，闲置 `28%` / 悬停 `48%` `--gs-text-muted` 混合）；开关控件（`.gs-switch-track`）为无边框 `36×20` 轨道配 `14×14` 圆形滑块（开启位 `translateX(16px)`）；设置侧栏宽 `13.5rem`、分组列表 `rounded-[10px]` 配 `1px var(--gs-border)`。
4. **统一会话输入区（Unified Solid Chat Composer）**：
   - 所有会话视图（项目主对话 `ProjectDispatcherChatView`、Worker 实时会话画布与抽屉 `WorkerLiveChatPanel`、任务会话 `TaskChatPanel`、全局调度会话 `StudioGlobalDispatcherChatView`）必须统一采用实色 `rounded-xl` `.gs-composer` 卡片置于 `--gs-bg` 主画布之上（桌面画布 `max-w-[760px]`），内部嵌套无边框透明 `<textarea>` 与克制单色工具操作行；用户消息气泡统一 `rounded-2xl rounded-br-[4px]`，普通助手头像无边框无底色。
   - **探索模式边框契约**：移除动画流光 `gsComposerExploreSheen` / `::before` / `::after` 柔晕，改用克制实色 `--gs-info` 边框与 `1px` / `2px` 清晰聚焦环。
   - 所有会话视图统一复用 `ComposerAttachMenu`（`+` 聚合菜单，`rounded-[12px]` 实色弹层，抽屉等易裁切容器启用 `portal`）、`ComposerPendingImagesBar`、`ComposerPendingLinksBar`、`ComposerPendingQuotesBar`、`CapabilityCuiPalette` 与圆形向上箭头 `ComposerSendButton`；子 Worker 会话在 `worker-session-meta-footer` 首项内嵌 Codex 风格轻量 `ComposerModelSelector`。
   - 严禁在底部输入区外部再铺设全宽 `border-t bg-[var(--gs-composer)]` 分割底栏，严禁为内部 `<textarea>` 再叠加 `.gs-input` 嵌套边框，也严禁使用高饱和黄色/警示色胶囊渲染常驻发送模式切换按钮。

## 6. 克制的状态信号体系（Status Signal System）

1. **五类全站统一语义（`apps/web/src/lib/status-signals.ts` & `StatusSignalIndicator.tsx`）**：
   - `in_progress`（进行中）：`running` / `working` / `starting` / `planning` / `active` 使用绿点（`--gs-success`）配合 `.gs-dot-breathe`；过渡连接/重连（`connecting` / `reconnecting` / `auto_retrying`）使用琥珀点（`--gs-warning`）+ `.gs-dot-breathe`。**其余一切状态严禁呼吸动效**。
   - `unread_completion`（未读新成果）：仅用于后台项目、工单或报告刚完成且制作人尚未查看的场景；渲染**静态绿点**（`showDot: true, breathing: false`），不绑定任何呼吸/脉冲动画。
   - `attention`（待拍板 / 等待网络 / 降级）：静态琥珀点（`--gs-warning`）或对应文字徽章。
   - `blocked_error`（失败 / 受阻 / 断连）：静态危险红点（`--gs-danger`）。
   - `quiet`（默认安静态）：系统就绪（ACP/Relay/WebSocket/LAN `ready`/`connected`）、空闲、排队、已停止、已取消、**已读已完成**、Wiki 规范状态与能力可用状态一律 **0 绿点**，以柔和中性文本/徽章及静音图标（`check` / `check-circle` / `clock` / `pause`，`tone="muted"`）表达可读状态。
2. **「看过即归位 / 消解」契约**：
   - 按 `userId` 持久化至 `gamestudio_completion_seen_v1:<userId>`；冷启动与首次加载对当前已有完成态建立基线，**历史已完成项目与历史报告不亮绿点**。
   - 制作人点击对应项目行、任务卡片、报告项、右栏检查器或切入对应视图后，立即调用消解回调并永久归位为安静已读态，跨页面切换与刷新不再复燃。
3. **无障碍减动效与双主题对比度**：
   - 统一以 2.4s `@keyframes gsDotBreathe` / `.gs-dot-breathe` 替代离散 `animate-pulse`；在 `@media (prefers-reduced-motion: reduce)` 与 `html[data-reduced-motion="true"]` 下完全停止呼吸动效。
   - 全站状态指示器严格绑定 `--gs-success` / `--gs-warning` / `--gs-danger` / `--gs-muted` 与 `--gs-nav-unread-dot` 主题变量，在 6 套调色板（`neutral` / `warm` / `obsidian` / `slate` / `sage` / `amber`）的 Light / Dark 模式下均满足对比度要求。

## 7. 克制的标签色彩语义规范（Tag & Badge Color Semantics）

全站 Tag / Pill / Badge 遵守「**默认中性、语义独占、同义同色**」三项铁律：

1. **默认中性原则（`gs-badge gs-badge-neutral`）**：
   - 凡仅表达分类、来源（`结构化提交` / `人工修订` / `自动合成` / `内置` / `本地同步`）、作用域（`项目专属` / `工作室通用`）、角色归属、CUI 指令、序号（`#N`）、五维完整度与数值指标、排序提示（`最新` / `最新在前`）、Git 文件变更字母（`A/M/D/R/C/T/!/·`）、常规/低优先级（`P2` / `P3`）、能力运行就绪基线（`已启用` / `开箱已就绪` / `平滑降级可用`）以及安静已完成态（`已完成` / `排队中` / `在线` / `已暂停` / `草案` / `已归档` / `已回滚` / `已确认`），一律使用中性标签 `gs-badge gs-badge-neutral` 或等价的 `--gs-surface-subtle` / `--gs-text-secondary` 令牌，严禁以彩色装点普通分类或定态文案。
2. **退场蓝色标签（零 `.gs-badge-info`）**：
   - `.gs-badge-info` 与 `getStatusBadgeClass("info")` 退出全站所有组件与辅助函数中的标签表达；CSS 层与 `StatusTone` 仅保留 `--gs-info` / `.gs-callout-info` 供提示横幅（如 Markdown `[!NOTE]`）向后兼容。
3. **保留三类语义色及跨视图一致性矩阵（禁同色多义、禁同义多色）**：
   - **绿色（`gs-badge-success` / `--gs-success`）**：仅用于**正在活跃运行中**的状态（`running` / `starting` / `working` / `planning` / `in_progress` / workflow `active`）与**显式通过判定结果**（门禁 `passed`、CLI `ok`、目录规范 `standard`、自进化校验 `passed`、心流区间 `flow`）。已完成/已合入/已确认等静止终态不再占用绿色。
   - **琥珀黄（`gs-badge-warning` / `--gs-warning`）**：仅用于**待人工裁决 / 需注意 / 异常退化 / 成本与安全风险**（`in_review`、`needs_input`、`needs_you`、`pending_decision`、`待拍板`/`待处理`/`待确认`计数、`P1`、`waiting_network` / `auto_retrying` / `自愈第 N 轮`、阻塞排队、`isStale` / `已过期`、`deprecated` / `已停用`、`superseded` / `已替代`、`missing_required`、`cost_estimate`、弱兜底警示、`degraded` / 忙碌池 / 资源锁占用 / 合入冲突风险、Trace `worker_question` / `worker_auto_heal` / `timeout`）。
   - **红色（`gs-badge-danger` / `--gs-danger`）**：仅用于**失败 / 错误 / 活跃阻塞 / 严重风险**（`failed`、`error`、`blocked`、`changes_requested`、`lost`、门禁 `failed`、CLI `!ok`、自进化 `failed`、规范 `unstandardized`、活跃 blocker、`已吊销`、`P0`、心流 `anxiety`、Trace `worker_failed`）。
4. **标签与动作按钮职责隔离**：
   - 可点击 `<button>` 严禁混用 `gs-badge-*` 类名，必须统一使用 `.gs-btn-primary` / `.gs-btn-ghost` / `.gs-btn-success` / `.gs-btn-warning` / `.gs-btn-danger`（配合 `tests/tag-color-semantics.test.tsx` 静态门禁约束与 12 套主题×调色板 WCAG AA 对比度校验）。

## 8. 三域字体体系与移动端光学排版规范（Typography System）

1. **三域独立可控令牌（`apps/web/src/lib/typography.ts`、`apps/web/src/lib/font-catalog.ts` & `apps/web/src/index.css`）**：
   - **界面字体（`--gs-font-ui` / `--gs-ui-font-size`）**：作用于全局导航树、顶栏、设置、按钮、标签与卡片；默认真实字体名 `Geist` 及 3 档字号（`13px` / `14px` / `15px`），并桥接 Tailwind `--font-sans` 与 `--default-font-family`。
   - **对话字体（`--gs-font-chat` / `--gs-chat-font-size` / `--gs-chat-line-height`）**：通过 `.gs-chat-prose` / `.gs-chat-prose-compact` / `.gs-chat-input` 专用于总控与任务会话流、用户气泡、Markdown `surface="chat"` 与输入框；默认 `Geist`、`13..18px` 字号与 `1.55 / 1.72 / 1.88` 行高。
   - **代码字体（`--gs-font-mono` / `--gs-code-font-size` / `--gs-code-line-height`）**：通过 `code/pre/.font-mono/.gs-code-block-pre/.gs-diff-table` 作用于代码块、行内代码、Diff 对比与架构图等宽文本；默认 `JetBrains Mono`、`11..16px` 字号与 `1.48 / 1.62 / 1.78` 行高，并桥接 Tailwind `--font-mono`。
   - **零虚构别名**：UI 标签、存储值与 `@font-face` 一律使用字体真实族名（如 `Geist`、`Inter`、`JetBrains Mono`、`PingFang SC`、`Menlo`），严禁 `GS ...` 或 `Studio Sans` 等别名；内部仅自动拼接缺失字形与 CJK 回退栈，并兼容迁移历史存储 ID（`studio-sans` / `studio-reading` / `studio-mono` / `gs-*` 等）。
2. **38 款离线自托管 OFL 开源字体 + 运行时 OS 系统字体枚举**：
   - `apps/web/src/styles/fonts.css` 自托管 38 款 SIL OFL 开源字体（18 款无衬线 / 8 款衬线 / 1 款手写展示 / 11 款等宽），零外链 CDN、显式拉丁 `unicode-range` 与 `font-display: swap`，未选中的字体按需懒加载。
   - 服务端 `GET /api/system/fonts`（`SystemFontsService`，10 分钟内存缓存）按平台枚举本机已安装字体（macOS `osascript` AppKit + SF 系统字体、Windows PowerShell `InstalledFontCollection`/注册表、Linux `fc-list`），并在离线/异常时平滑降级至跨平台精选系统字体列表。
   - 前端 `FontPickerSelect.tsx` 提供可搜索、按「开源字体 / 系统字体」（代码域按「开源等宽字体 / 系统等宽字体 / 其他」）分组的扁平 Portal 下拉框，选项以自身字体实时预览、标注等宽徽章，并对大列表采用按组 60 项渐进展开。
3. **移动端（`< 640px`）光学放大与防缩放**：
   - 移动端自动将有效界面与对话字号提升 `+1px`（默认 `15px`）、代码下限 `12px`，输入框强制 `max(16px, var(--gs-chat-font-size-effective))` 防止 WebView 聚焦自动缩放，并配合 `.gs-chat-prose` 柔和字距提升手机端可读性。
4. **设置入口收口与持久化**：
   - 统一收口于 `StudioSettingsView.tsx` 的「`外观与排版` -> `字体与排版`」（含实时三域预览与 `恢复默认`），选择即刻生效并以真实字体名 JSON 持久化至 `localStorage` `gamestudio_typography_v1`，于 `main.tsx` 首屏挂载前同步注入，不向左下角页脚泄漏任何额外控件。

## 9. 图标体系规范（`lucide-react` + Studio Craft 定制图形）

1. **统一 24×24 几何规范（`apps/web/src/components/icons/`）**：
   - 保留 `<StudioIcon name=... />` 语义 API 与 `data-studio-icon` 属性契约，全站 118 枚语义图标注册于 `STUDIO_ICON_REGISTRY`：其中 111 枚迁移至 `lucide-react`（`source: "lucide"`），仅保留 7 枚品牌/加载器/Provider 专属图标（`brand-mark`、`loader` 及 5 枚 `provider-*`）由 `custom-glyphs.tsx` 定制绘制（`source: "studio-craft"`）。
   - 全部图标统一 `viewBox="0 0 24 24"`、圆润端帽（`strokeLinecap="round"` / `strokeLinejoin="round"`），按语义划分为 `navigation` / `action` / `status` / `domain` / `brand` 五类，同步服务 Web 桌面端、Tauri 桌面应用及 Capacitor 移动端（`apps/mobile`）。
2. **光学字号自适应线宽引擎（`resolveOpticalStrokeWidth`）**：
   - 在 `24×24` 坐标系下按渲染尺寸动态校准描边宽度（`<=12px → 2.0`、`<=14px → 1.85`、`<=16px → 1.75`、`<=20px → 1.65`、`>20px → 1.5`），确保小字号清晰锐利、常规尺寸对齐 Orca 克制轮廓质感。
   - 尺寸严格对齐 4/8px 光学栅格（`xs=12 / sm=14 / md=16 / lg=20 / xl=24 / 2xl=32`），禁用非栅格奇数像素尺寸；侧栏导航与工具栏小图标统一使用 `md`（`16px`），移动端顶栏面板开关使用 `lg`（`20px`）。
- **主题色板联动与交互态（`--gs-icon-*`）**：
  - 禁止图标内硬编码任何 hex 颜色，统一通过 `currentColor` 与 `--gs-icon-*` 语义色令牌自适应 6 套调色板与双主题；覆盖 `hover` 态提亮、`active` 微缩反馈、`disabled` 降透明及 `prefers-reduced-motion` / `data-reduced-motion` 减弱动效守卫。

## 10. 顶部路径栏与跨端返回规范

1. **平级切换（`peer`）与上下文钻取（`drill`）语义分离**：
   - 桌面左侧栏或移动端抽屉点击项目、子视图与工作室通用模块均属于平级切换（`peer`），**桌面顶部路径栏绝不出现「返回 XXX」文字胶囊**，仅纯净呈现当前层级（如 `项目名 › 子视图`、`工作室通用 › 项目总览`、`设置中心 › 常规`）；项目非 `chat` 子视图的路径第一段（项目名）可点击回到该项目总控对话。
   - 仅当通过页内对象钻取进入（如进入设置中心、从报告/抽屉/看板跳 Wiki 文档、从 Wiki/抽屉/总览跳任务报告、跨项目进入 Worker 实时会话）时，桌面顶栏在窗口左侧控制区呈现一枚**极简无文字 `28×28` 的 `←` 图标按钮**（`topbar-back-button`，通过 `aria-label` 与 `title` 提示返回目标与快捷键），以极细竖线与路径栏分隔；退回来源或执行平级切换后该按钮自动隐退。
2. **完备状态快照与浏览器历史同步**：
   - 统一导航栈记录完整页面上下文（`activeTab` / `projectId` / `projectViewMode` / `focusedWorkerSessionJobId` / `selectedKnowledgePath` / `selectedTaskReportId` / `selectedCapabilityId` / 移动端双栏态 `mobilePane` / 抽屉快照），支持桌面端 `⌘[` / `⌘]`（`Alt+←` / `Alt+→`）与鼠标侧键前进后退，并与 `window.history.state`（不改写路径）及 `popstate` 游标幂等同步。
3. **移动端统一智能返回与 LIFO 浮层拦截**：
   - 移动端顶部栏 `mobile-header-back` 与 Android 物理返回键、左边缘右滑手势统一经由 `resolveMobileBackAction` 与模块级 `back-overlay-registry` 调度：优先按 LIFO 顺序关闭当前活跃浮层（大图灯箱、目录选择器、工作流启动弹窗、移动端大纲、CUI 面板、编辑态等），再逐级退回抽屉 Diff、检查抽屉、跨页历史来源或子视图列表，最后回到 `global_home`（根页双击 2 秒内确认退出/后台化）。
