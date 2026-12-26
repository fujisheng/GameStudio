---
status: draft
version: 3.0
date: 2026-12-26
branch: fujisheng/synthesize-unified-redesign-v3
base_commit: 40acace
supersedes: docs/superpowers/specs/2026-12-25-gamestudio-multica-ui-blueprint.md
scope: unified-ui-v3-master-spec
sources:
  - /Volumes/FData/MacStorage/Temporary/gamestudio/redesign-v3/01-3col-navigation-contract.md
  - /Volumes/FData/MacStorage/Temporary/gamestudio/redesign-v3/02-unified-icon-first-design-system.md
  - /Volumes/FData/MacStorage/Temporary/gamestudio/redesign-v3/03-board-reports-wiki-redesign.md
  - /Volumes/FData/MacStorage/Temporary/gamestudio/redesign-v3/04-team-dock-legacy-mobile-redesign.md
  - /Volumes/FData/MacStorage/Temporary/gamestudio/redesign-v3/05-unified-chat-composer-and-browser-entry.md
---

# GameStudio 统一 UI v3 重构总设计蓝图（Master Spec）

> **定位与红线**：本文档综合 5 路并发只读源码审计与实拍截图审查（基线 `fujisheng/feat-multica-ui-integration` @ `40acace`，共计 ~330 KB 源码级诊断），消解全部跨报告命名与路由差异，形成唯一可直接拍板、按 6 路文件互斥并发落地的 UI v3 总设计规范。当前阶段严格不改 `apps/`、`packages/`、`scripts/` 任何产品代码，不触碰 `main`、`:3900` 或 `/Applications/GameStudio.app`。

---

## 第 0 章 · 执行摘要与跨报告消解账本

### 0.1 核心量化基线与重构目标

| 审计维度 | 现行基线（`40acace` 实测） | v3 统一目标 | 改善幅度 | 审计来源 |
| :--- | :--- | :--- | :---: | :--- |
| **12 域单屏常态可见方框 + 药丸/槽项** | **`206`** 处（带框 `138` + 药丸/槽 `68`） | **`11`** 处（仅限 L4 主 CTA 与决策/弹窗） | **`-94.7%`** | Audit 2/4 |
| **全仓带边框 / 实底方框按钮** | **`970`** / `1,434`（占比 `67.6%`） | **`~145`** 处（其余转 L1 / L2 / L3 / `⋯`） | **`~-85%`** | Audit 2/4 |
| **全仓 `>4` 汉字长文案方框** | **`235`** 处 | **`0`** 处（L4 硬上限 ≤ 4 字） | **`-100%`** | Audit 2/4 |
| **按钮高度档位** | **9 档混用**（`22/24/26/28/30/32/34/36/38px`） | **2 档常规**（`28px` 标准 / `24px` 紧凑；弹窗 `32px`） | 收口 78% | Audit 2/4 |
| **全仓非整数字号与 `<11px` 中文** | **`715`** 处非整数（`103` 文件）+ **`460`** 处 `9/10px` | **`0`** 处（全归入 10 级整数 `.gs-type-*`） | **`-100%`** | Audit 2/4 |
| **三栏超链接导航违例** | **`32`** 项（High `20` / Med `9` / Low `3`） | **`0`** 项（严格遵守 `C1`–`C8`） | **`-100%`** | Audit 1/4 |
| **分裂主会话输入框 / 顶栏高度** | **`8`** 套主框（+3 次级框）/ **4 档顶栏**（`44/48/54`/不定高） | **`1`** 套 `<UnifiedChatComposer>` + **`1`** 套 `48px` `<UnifiedChatHeader>` | **`-87.5%`** | Audit 5/5 |
| **桌面端隐藏/孤儿核心工具** | **`4`** 类（通知中心、内置浏览器、连接器、协作轨迹）+ 右栏开关 | **`0`** 孤儿（页眉 `RightDockUtilityCluster` + 底脚铃铛 + 移动 `更多`） | **`-100%`** | Audit 1/4 & 5/5 |
| **核心业务功能删减** | — | **`0`**（所有筛选、管理、编辑、预览、回放 100% 保留） | **`0` 损失** | 全部 5 份 |

> **核心判断**：Multica UI v2 已经解决了外壳明度与侧栏简洁度，当前视觉「拥挤廉价」与「跳转错乱」的真正根源是：① 页面内大量操作套上带边框长文字方框形成双排/三排按钮墙；② 左/中/右三栏职责失守，缺少 `knowledge_doc` 右栏面板且切项目不清旧 Tab；③ 同一沟通区分裂出 8 套互不一致的输入框；④ 移除旧 `RightDockUtilityRail` / `BottomStatusBar` 后遗失了浏览器、通知中心、连接器和协作轨迹的显性常驻入口。

### 0.2 跨报告冲突权威消解（6 项强制锁定裁决）

5 份原始报告在命名、工具落点与子 Tab 归属上存在细微差异，本总蓝图自即日起按以下唯一规范消解，后续代码实施与测试断言均以此表为准：

| # | 冲突议题 | 各报告原始表述差异 | **唯一权威裁决（本蓝图锁定）** |
| :-: | :--- | :--- | :--- |
| 1 | **右栏知识文档 Pane 键名** | 报告 01 写作 `wiki_doc`；报告 03 写作 `knowledge_doc` | 统一采用 **`knowledge_doc`**（`scope: "project"`，`singletonKey: kdoc:${projectId}:${path}`），废除别名 `wiki_doc`。 |
| 2 | **桌面端高频右栏工具常驻入口** | 报告 01 提议「`layout-grid` 下拉 + `panel-right-open` 两枚微胶囊」；报告 05 提议「3 枚 `28×28` 无框图标 `[🌐] [▶] [◧]`」；报告 03 看板/报告页眉各自含 `[▶]` | 主画布统一 `48px` `PageHeader` 最右端（与页面自身动作间以 `14px × var(--gs-ring-w)` `var(--border)` 细竖线分隔）常驻 **`<RightDockUtilityCluster />`**（总宽 `92px`），固定 3 枚 `28×28` 无框 L1 图标：**`[🌐 内置浏览器]`**（`globe`，`⌘⇧B / Ctrl+Shift+B`）、**`[▶ 游戏预览]`**（`play`）、**`[⊞ 工具]`**（`layout-grid` / `panel-right-open`，`⌘. / Ctrl+.`，展开工具快选 Popover 含 `内置浏览器 / 游戏预览 / 连接器 / 协作轨迹 / 执行概览 / 全局队列 / 待我拍板` + 动态第三方 `rightDockUtility` 插件）。看板与报告页眉自身不再重复放「预览」按钮。 |
| 3 | **通知中心常驻入口** | 报告 01 提议放 `V1Sidebar` 搜索行右侧；报告 05 提议放 `V1Sidebar` Zone 4 底脚设置旁 | 统一落在 **`V1Sidebar` Zone 4（`44px` 底脚，设置图标旁）** 的 **`[🔔 通知中心]`**（`28×28` 无框 L1，有未读仅亮 `6px` `var(--brand)` 圆点，**绝不新增数字角标**以保护 `v1-nav-inbox-badge` 唯一数字角标规范）；折叠 `52px` 图标轨保留该铃铛；同步注册 `⌘K`；移动端收入 `MobileMorePopover` 工具组。 |
| 4 | **左栏「游戏预览」行为与高亮** | 现行代码左栏点击「游戏预览」弹右栏并双高亮；移动端切中栏 | 严格执行 **`Left → Center` 零双高亮**：左栏 `工作区 ▾ → 游戏预览` 严格切换中栏 `<ProjectPreviewView variant="page" />`（绝不弹右栏、绝不同时出现 `data-active` 与 `data-dock-open`）；右栏 `game_preview` 仅由页眉 `[▶]` 或正文超链接触发，不双高亮左栏。 |
| 5 | **Wiki 正文内相对 `.md` 引用** | 报告 01 表格倾向中栏原地切文档；报告 03 建议默认开右栏 `knowledge_doc` 并支持 `⌘/Ctrl` 切中栏 | 统一采用报告 03：**Wiki 左树行点击严格只切中栏正文**（绝不触碰右栏）；**Wiki 正文内相对 `.md` 引用默认在右栏打开 `knowledge_doc` Tab** 实现并排对照，`⌘/Ctrl+Click` 或右栏 `↗ 在主区打开` 切入中栏编辑态。 |
| 6 | **团队页 `skills` 子 Tab 去重** | 报告 02 写团队 `7-Tab`；报告 01/04 指出 `skills` 与左栏独立项状态失步且叠出三层头 | **桌面端** `ProjectTeamPanel` 收敛为 **6 个无框下划线子 Tab（`成员 | 架构 | 提议 | 成本 | 自动化 | 渠道`）**，`项目能力` 保持为 `V1Sidebar` 同级入口（团队页 `⋯` 提供直达调用 `openProjectView(pid, "skills")` 同步左栏高亮），彻底消灭 `V-14` 状态失步；**移动端** `更多 → 团队与能力` 统一通过单行下拉切换全部 7 分区。 |

---

## 第 1 章 · L1–L4 去方框图标优先设计系统

严格遵循 `docs/_ledger/CONSTRAINTS.md` v5.0 与 `apps/web/src/styles/multica-tokens.css`（精确 Multica Light/Dark OKLCH、零硬编码 hex、零 `BANNED_HEXES`、零 `backdrop-filter`、`.gs-ring-hairline*` Retina `0.5px` 细线、`.gs-squircle` 渐进超椭圆、CJK `font-synthesis: style` 与 `text-autospace: ideograph-alpha ideograph-numeric`）。

### 1.1 四级统一控件阶梯（严禁越级）

所有交互动作必须从 **L1** 开始评估，仅当低一级无法零歧义传达时才允许上抬一级：

| 等级 | 判定条件 | 唯一原语与默认形态 | 几何与状态硬标准 |
| :---: | :--- | :--- | :--- |
| **L1** | 通用图标 + 短 Tooltip 即可零歧义传达（刷新/搜索/复制/导出/编辑/批注/Diff/预览/全屏/收起/更多/关闭/删除/返回/设置/主题） | `<IconActionButton />`<br>无边框透明底图标 | 桌面标准 **`28×28px`**（图标 `15px`），紧凑内联 **`24×24px`**（图标 `14px`），光学线宽锁定 **`strokeWidth: 1.6`**，圆角 `6px`；移动热区 `::after` 扩至 `≥44×44px`。常态 `color: var(--muted-foreground)`；Hover `var(--surface-hover)`；Active `var(--surface-selected)` + 可选 `5px`微点（`--brand` / `--warning`）；危险动作常态中性灰，仅 Hover 显 `--destructive-soft` + `--destructive`。**强制包裹 `StudioTooltip`（`280ms` 延迟，平台感知 `<kbd>` 复用 `lib/platform-shortcuts.ts`）**。 |
| **L2** | 分类 / 状态 / 来源 / 类型 / 优先级 / 负责人 / 排序等筛选维度（**≥2 维度强制合并为 1 枚**） | `<FilterTrigger />`<br>无重框 `图标 + ≤4字 + ▾` | 高度 **`28px`**，圆角 `6px`，`padding: 0 8px`，`gap: 5px`，字号 **`12px / 16px`**（`.gs-type-caption`）。未筛选时零边框透明底；激活时浮现 `var(--brand-soft)` / `var(--surface-selected)` + `5px` `var(--brand)` 微点 + 计数（如 `筛选 · 2 ▾`）与一键清除 `×`。点击弹出 `240–312px` `.gs-ring-hairline-menu` 分组浮层（含开关、单选列表、底部汇总与「清空筛选」）。 |
| **L3** | 同页顶层主数据视角切换（看板 5 视图、团队 6 子 Tab、预览引擎、Mermaid 图表/源码） | `<QuietTabs />`<br>L3-A 无框下划线 Tab<br>L3-B 2 项无框柔底 | **L3-A**：零外框、零灰底槽，字号 **`13px / 18px`**（`.gs-type-label`），高齐平宿主栏（`48px` 页眉内高 `48px`，副栏 `36px`）；激活态 `font-semibold` + 贴底 **`2px`** `var(--foreground)` 实体下划线。**L3-B**：仅限 2 项互斥切换（如 `全部 | 当前`、`图表 | 源码`），高 `28px`，激活项浮极淡 `var(--surface-selected)`。单标签裁短为 **2–4 字**。 |
| **L4** | ① 页面唯一核心新建 CTA（**每屏 ≤ 1 枚**）；② 必须杜绝歧义的拍板/弹窗最终确认 | `<Button />`<br>短词实底/柔底按钮 | 工具区高 **`28px`**，确认弹窗底部 **`32px`**，圆角 **`7px`**（`--radius-cta: 7px`），`padding: 0 10px`，工具区 `12px` / 弹窗 `13px`，**文案硬上限 ≤ 4 汉字**（禁中英长句与括号备注）。Primary 使用 `var(--primary)` / `var(--primary-foreground)`；危险实底仅限**确认弹窗最后一步**。 |

### 1.2 全站统一图标语义词典（28 核心 + 3 高频增补 = 31 项）

> 标 `*` 的 3 项须在 Wave 1 补充至 `apps/web/src/components/icons/icon-registry.ts`（`icon-tokens.ts` 同步增加 `toolbar: 15` 语义档并锁定 `14–16px` 区间 `strokeWidth: 1.6`）。

| # | 语义动作 | 唯一 `StudioIconName` | Lucide 源图标 | 严禁混用图标 | 标准 Tooltip（平台感知） |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | 刷新 / 同步 | `refresh` | `RefreshCw` | `retry`, `sparkles` | `刷新` / `⌘R` |
| 2 | 搜索 | `search` | `Search` | `info` | `搜索` / `⌘K` |
| 3 | 筛选 | `filter` | `ListFilter` | `sliders` | `筛选` |
| 4 | 排序 | `arrow-up-down` | `ArrowUpDown` | `chevron-down` | `排序` |
| 5 | 新建 / 添加 | `plus` | `Plus` | `sparkles`, `folder-plus` | `新建` |
| 6 | 编辑正文/配置 | `edit` | `Pencil` | — | `编辑` |
| 7 | **批注 / 评论*** | **`annotate`** | **`MessageSquarePlus`** | **`edit`**（必须解耦！） | `批注` |
| 8 | **代码 Diff*** | **`file-diff`** | **`FileDiff`** | `file-code`, `table` | `Diff` |
| 9 | 试玩 / 运行预览 | `play` | `Play` | `eye`, `gamepad`, `maximize` | `预览` |
| 10 | 查看详情 / 只读 | `eye` | `Eye` | `play`, `arrow-up-right` | `查看` |
| 11 | 引用到会话 | `quote` | `Quote` | `message` | `引用到会话` |
| 12 | 复制（瞬态对勾） | `copy` → `check` | `Copy` → `Check` | `link` | `复制` / `已复制` |
| 13 | 导出 / 下载 | `download` | `Download` | `file-up` | `导出` |
| 14 | 展开主区 / 全宽 | `maximize` | `Maximize2` | `arrow-up-right` | `全宽展开` |
| 15 | 退出全宽 / 还原 | `minimize` | `Minimize2` | `close` | `还原` / `Esc` |
| 16 | 收起/展开左侧栏 | `panel-left-close` / `open` | `PanelLeftClose/Open` | `chevron-left/right` | `收起侧栏` / `⌘B` |
| 17 | 展开/收起右侧栏 | `panel-right-open` / `close` | `PanelRightOpen/Close` | `maximize`, `terminal` | `右侧栏` / `⌘.` |
| 18 | 更多次级操作 | `more-horizontal` | `Ellipsis` | `blocks`, `sparkles` | `更多` |
| 19 | 关闭 / 取消弹窗 | `close` | `X` | `trash` | `关闭` / `Esc` |
| 20 | 删除 / 移除 / 吊销 | `trash` | `Trash2` | `close` | `删除` |
| 21 | 归档 | `archive` | `Archive` | `trash` | `归档` |
| 22 | 恢复已归档/暂缓 | `archive-restore` | `ArchiveRestore` | `undo` | `恢复` |
| 23 | 返回上一页 | `arrow-left` | `ArrowLeft` | `chevron-left` | `返回` / `⌘[` |
| 24 | 设置 / 参数 | `settings` | `Settings` | `sliders`（专指高级参数） | `设置` |
| 25 | 明暗主题切换 | `sun` / `moon` | `Sun` / `Moon` | `palette`（专指 34 主题） | `切换主题` |
| 26 | 暂停 | `pause` | `Pause` | `stop` | `暂停` |
| 27 | 停止运行 | `stop` | `CircleStop` | `stop-alert`（仅紧急告警） | `停止` |
| 28 | 失败重试 / 回滚 | `retry` | `RotateCcw` | `refresh` | `重试` |
| 29 | 保存 | `save` | `Save` | `check` | `保存` / `⌘S` |
| 30 | 发送（表单） | `send` | `Send` | `arrow-up`（专指输入浮卡圆形发送钮） | `发送` / `⌘↵` |
| 31 | 合规体检 / 治理 | `shield-check` | `ShieldCheck` | `shield`（专指 RBAC） | `合规体检` |
| — | **提及成员/项目*** | **`at-sign`** | **`AtSign`** | 文字 `@` 钮 | `提及` |
| — | 内置浏览器 / 通知 / 工具 | `globe` / `bell` / `layout-grid` | `Globe` / `Bell` / `LayoutGrid` | — | `内置浏览器 ⌘⇧B` / `通知中心` / `工具` |

### 1.3 十条绝对禁止清单

1. **禁 2 排及以上按钮墙**：同一页眉、工具区或正文头栏操作区严禁折行。
2. **禁 `>4` 汉字长文案方框按钮**：超过 4 字一律改短或降级 L1 + Tooltip。
3. **禁卡片/列表行散落彩色红底按钮**：危险动作常态中性灰或收进 `⋯`，仅 Hover 显红或弹窗终确认显红。
4. **禁混用 9 档按钮高度**：全站仅允许 **`28px`**（紧凑 **`24px`**、弹窗 **`32px`**、内嵌 L3 Tab **`48px`**）。
5. **禁任何非整数字号与 `<11px` 中文**：全仓 `715` 处小数与 `460` 处 `9/10px` 必须归零。
6. **禁给 L1 纯图标套边框**：刷新、治理、更多、返回、预览、Diff、批注、工具组一律零边框透明底。
7. **禁平铺药丸筛选排 / 方块计数矩阵**：取消 `gs-wiki-pill` 墙、`2×3` 矩阵、双排灰槽，一律收敛为 L2 浮层。
8. **禁整卡可点击卡片内重复放跳转文字框**：如成员卡 `[档案与设置]`、项目脉冲卡 `[进入看板]`、看板卡常驻 `✓ 完成`。
9. **禁同屏双套重复语义筛选**：如看板顶栏与次栏双套状态筛选、移动端双颗放大镜。
10. **禁同义多图标与相邻撞车**：`批注`（`MessageSquarePlus`）与 `编辑`（`Pencil`）必须彻底解耦；`筛选` 锁定 `ListFilter`。

### 1.4 10 级整数字号阶梯与 `715` 处非整数清零映射

严格复用 `apps/web/src/styles/multica-tokens.css` 已定义的 `.gs-type-*`：

| 令牌类 | 字号 / 行高 | 默认字重 | 允许场景 | 归并来源（清零目标） |
| :--- | :---: | :---: | :--- | :--- |
| `.gs-type-micro` | **`11px / 15px`** | 500 | Tooltip、角标、微标签、时间、分组弱标题 | 原 `9 / 9.2 / 9.5 / 9.6 / 9.8 / 10 / 10.2 / 10.4 / 10.5 / 10.6px`（`872` 处） |
| `.gs-type-caption` | **`12px / 16px`** | 500 | L2 下拉、L4 页眉 CTA、副元信息、表格次列 | 原 `11.4 / 11.5px` 按钮与标签（`213` 处）及 `12.5px` 次标 |
| `.gs-type-label` | **`13px / 18px`** | 500/600 | L3 视图 Tab、侧栏导航、卡片标题、L4 弹窗底钮 | 原 `12.5px` Tab/导航（`48` 处）与部分 `13.5px` |
| `.gs-type-body` | **`14px / 20px`** | 400/600 | `PageHeader` 当前标题（600）、对话/报告/Wiki 正文 | 原 `13.5px` 强调（`15` 处）与 `14.5px` 正文（`27` 处） |
| `.gs-type-body-lg` | **`15px / 22px`** | 500 | 章节标题、弹窗导语、空态主标题 | 部分长文导语 `14.5px` |
| `.gs-type-title-sm` | **`16px / 24px`** | 600 | 二级独立页标题、设置分组主标（含移动输入防缩放） | 原 `16.5px`（`1` 处） |
| `.gs-type-title` | **`18px / 28px`** | 600 | 文档/报告 H2（`-0.01em`） | — |
| `.gs-type-title-lg` | **`20px / 28px`** | 600 | KPI 主数（`tabular-nums`）、报告/Wiki 主标题 | — |
| `.gs-type-display-sm` | **`24px / 32px`** | 600 | 独立展示 H1（`-0.02em`） | — |
| `.gs-type-display` | **`36px / 40px`** | 600 | 登录页 / 引导页主视觉 | — |

**4 处必须优先切断的源头破口**：
1. `apps/web/src/components/ui/Button.tsx:17`（`sm` 变体 `text-[11.5px]` → `12px`）；
2. `apps/web/src/styles/v3/pages.css:59`（`.gs-v3-page-tab` `12.5px` → `13px`）；
3. `apps/web/src/styles/v3/settings.css:174`（`11.5px` → `12px`）；
4. `apps/web/src/index.css`（L1998/2439/3210/3773/3876/5224 共 6 处 `10.5px` → `11px` + L441 `calc(... - 1.5px)` → `-2px`）。

### 1.5 统一 `48px` 单行 `PageHeader` 标准模板（含最右常驻工具簇）

```text
┌──────────────────────────────────────────────────────────────────────────────────────────────────┐
│ [图标] 父级 / 当前标题    概览  看板  列表  甘特  依赖      [🔍] [⊟ 筛选 ▾] [⋯] [+ 新建] │ 🌐 ▶ ⊞ │
│        (13px) (14px 600)  (L3 · 13px · 底 2px 下划线)        (L1)  (L2 h:28) (L1) (L4 28) │  92px  │
│                                                                               48px 高 · hairline-b│
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **右端固定槽序**（`flex-shrink: 0; gap: 4px`）：`[页面 L2 下拉 0–1] [页面 L1 图标 0–3] [可选唯一 L4 主 CTA]` → **`14px × var(--gs-ring-w)` `var(--border)` 细竖线** → **`<RightDockUtilityCluster />`（`[🌐] [▶] [⊞]`，全站所有中栏页恒定同位）**。
- **二级栏硬上限**：看板 **0** 层常驻二级栏（筛选生效时仅可选 24px 透明摘要行，清空归 0）；报告 / Wiki 左侧独立目录栏顶行严格 **`48px`** 单行搜筛；仅允许主管 `36px` 折叠简报条或预览 Dock `32px` 轻模式条。

### 1.6 12 域单屏常态可见控件削减总表（`206 → 11`，`-94.7%`）

| # | 页面 / 域 | 改前：带框文字 | 改前：药丸/槽 | 改前合计 | 改后：L1 图标 | 改后：L2 下拉 | 改后：L3 切换 | 改后：L4 文字 | 削减率 |
| :-: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 1 | 任务看板（`ProjectBoardHome` + `Kanban`） | 12 | 12 | **24** | 8 | 2 | 5 | **1** | **-95.8%** |
| 2 | 任务报告（`ProjectTaskReportsView`） | 11 | 8 | **19** | 7 | 2 | 0 | **0** | **-100.0%** |
| 3 | Wiki 文档（`ProjectKnowledgeBaseView` 折叠态） | 9 | 11 *(展开28)* | **20** | 8 | 2 | 0 | **1** | **-95.0%** |
| 4 | 团队与能力（`ProjectTeamPanel` + `OrgGraph`） | 16 | 7 | **23** | 6 | 1 | 6 | **1** | **-95.7%** |
| 5 | 游戏预览（`ProjectPreviewView`） | 5 | 3 | **8** | 5 | 1 | 3 | **0** | **-100.0%** |
| 6 | 主管与会话（`SupervisorReportView`） | 7 | 1 | **8** | 5 | 0 | 0 | **0** | **-100.0%** |
| 7 | 四段收件箱（`TurnBasedInboxView` 含 2 决策卡） | 11 | 2 | **13** | 5 | 1 | 2 | **4** | **-69.2%** |
| 8 | 全局总览（`GlobalOverviewView` 4 项目卡） | 17 | 4 | **21** | 6 | 2 | 0 | **1** | **-95.2%** |
| 9 | 工作室老页（均值；源码 151 钮） | 18 | 4 | **22** | 8 | 2 | 3 | **1** | **-95.5%** |
| 10 | RightDock（Diff / 工单 / 档案典型态） | 14 | 2 | **16** | 9 | 1 | 3 | **1** | **-93.8%** |
| 11 | 设置中心（矩阵 + 子页均值） | 12 | 4 | **16** | 5 | 2 | 0 | **1** | **-93.8%** |
| 12 | 移动端（`390×844` 看板态，顶区 4→2 层） | 6 | 10 | **16** | 5 | 1 | 5 | **0** | **-100.0%** |
| — | **12 大域合计** | **138** | **68** | **206** | **77** | **17** | **27** | **11** | **`-94.7%`** |

*(注：因裁决 6 将桌面端团队子 Tab 从 7 项去重为 6 项，L3 合计由 28 收敛为 27，方框+药丸削减仍严格保持 `206 → 11` = **`-94.7%`**。)*

---

## 第 2 章 · 铁律级三栏超链接导航契约

### 2.1 八大不可违背公理（`C1`–`C8`）

- **`C1`（左常驻只切中）**：左侧栏与项目切换器严格只切**中栏主工作区**，绝不私自弹出右栏或产生双高亮；每个可达中栏页面在左栏/设置侧栏必须有明确激活态与返回路径。
- **`C2`（切项目右栏域对齐）**：切换 `selectedProjectId` 时派发 `reconcile_project_scope`——`project` 域 Tab 自动清理、`project_synced`（`game_preview`）更新 `projectId`、`global` / `utility` 保留；清空后若无剩余 Tab 则将 `open` 置为 `false`。
- **`C3`（中栏内部控件留中栏）**：中栏列表行高亮、分段/视图切换、搜索/筛选与折叠严格留在中栏，绝不弹右栏或跳离工作区。
- **`C4`（实体超链接严格进右栏）**：中栏内点击任何具名实体或交叉引用（任务卡/编号、报告、Diff、Wiki `.md`、成员/`@mention`、Worker 会话、协作轨迹、图片、外链），一律在**右栏打开/聚焦对应 Tab**，保留中栏上下文不丢。
- **`C5`（右栏 `Right → Right` 链式 + 显式 `↗ 在主区打开`）**：右栏内点击引用继续追加/复用右栏 Tab（记录 `parentTabId`），严禁反向劫持中栏；仅用户点击右栏外壳 `↗ 在主区打开` 时提升该单实体到中栏并仅关此 Tab。
- **`C6`（单一规范 `singletonKey` 与单一路由真相）**：由 reducer 强制计算 `resolveCanonicalSingletonKey(kind, payload)`；彻底废弃旧 `projectViewMode: "chat"` 及旧全局 `board` / `chats` / `dashboard` 死路由写入。
- **`C7`（常驻工具零孤儿与统一 `Esc` 堆栈）**：所有工作室工具具备显性 1-Click 入口；`Esc` 严格遵循 LIFO：`back-overlay-registry` → 输入框失焦 → 右栏链式子 Tab 出栈 → 收起右栏。
- **`C8`（移动端 1:1 映射与可回溯 Sheet 栈）**：桌面右栏多 Tab 栈无损映射为移动端全屏 `MobileHyperlinkSheet` LIFO 栈；所有入口完整覆盖无孤岛。

### 2.2 现有 32 项导航违例完整账本（`V-01`..`V-32`）

| ID | 严重度 | 违背 | 源码位置（`apps/web/src/`） | 核心违例摘要 | 精确修复动作 |
| :-: | :-: | :-: | :--- | :--- | :--- |
| `V-01` | High | C1, C8 | `V1Sidebar.tsx:432,503-511`; `AppShell.tsx:2172-2184` | 桌面左栏「游戏预览」越界弹右栏并双高亮；移动端却切中栏 | 统一改为 `openProjectView(pid, "preview", { navigationMode: "peer" })`，删双态高亮与拦截特判 |
| `V-02` | High | C2 | `store.tsx:1389-1424`; `V1Sidebar.tsx:474-487`; `right-dock/state.ts` | 切换项目不清旧项目右栏 Tab，严重串台 | Pane 定义增必填 `scope`，`applySelectedProjectIdOnly` 派发 `reconcile_project_scope` |
| `V-03` | High | C1, C2, C4 | `store.tsx:2230,2276,2326,2503-2538,2913,5800` | `fromDrawer` 等启发式逻辑秘密强关整个右栏并篡改 `drill` | 删除隐式 `set_open: false` 与 `fromDrawer`；仅进入 `settings` 时临时折叠右栏 |
| `V-04` | High | C6 | `AppShell.tsx:953-963`; `store.tsx:5632-5695` 等 12+ 处 | 旧 `projectViewMode: "chat"` 与新 `"comm"` 分裂，引用/返回打回旧壳 | `"chat"` 全面归一至 `<CommunicationHome />`，12 处调用改走 `enterProjectComm` |
| `V-05` | High | C1 | `V1Sidebar.tsx:419-441`; `GlobalOverviewView.tsx:149-205` | 8 个工作室工具页进入后左栏全灭且无返回键 | 入口传 `navigationMode: "drill"`，保持父级次级激活态，页眉内建 `←` |
| `V-06` | Med | C1, C8 | `V1Sidebar.tsx:474-487,826-983` | 切项目丢弃子视图模式；折叠 `52px` 漏渲染 `v1-nav-skills` | 抽离共用 `switchProjectPreservingView`，折叠态补齐 `v1-nav-skills` |
| `V-07` | Med | C5, C6 | `navigation-history.ts:8-43`; `store.tsx:1769-1935` | 历史快照序列化旧单面板 `executionDrawer` | 中栏历史与右栏多 Tab 栈解耦，跨项目后退交 `reconcile_project_scope` |
| `V-08` | High | C3 | `GlobalOverviewView.tsx:266-271` | 「待我拍板」筛选分段点击即偷弹右栏队列 | 删除 `handleOpenNeedsYou()` 副作用，仅留计数徽标/显式入口触发右栏 |
| `V-09` | High | C4, C5 | `right-dock/types.ts:24-43`; `store.tsx:2201-2241` 等 9 处 | 缺 `knowledge_doc` 右栏面板，所有 Wiki 引用劫持中栏并强关右栏 | 新增并注册 **`knowledge_doc`** Pane，9 处交叉引用全改开右栏 Tab |
| `V-10` | High | C4, C3 | `ProjectOverviewHome.tsx:260,293-300,354-416` | 「近期报告」跳走中栏且丢 `taskId`；动态行不可点；状态筛选丢参 | 近期报告改开右栏 `task_report`，透传状态筛选，成员/动态行接入右栏 |
| `V-11` | High | C4 | `ProjectDispatcherChatView.tsx:2045-2074,2953-2967`; `StudioGlobal*` | 对话引用块与批注转任务胶囊拆毁中栏并强关右栏 | 全部改开右栏 `task_report` / `knowledge_doc`，中栏原地不动 |
| `V-12` | High | C6, C1 | `InboxCardsView.tsx:324`; `WorkflowsView.tsx:97,652`; `GameCreatorStudioView.tsx:1592` | 仍跳已摘除的旧全局 `chats` / `board` | 改开右栏 `worker_session`/`work_item` 或 `enterProjectBoard(pid, { view: "kanban" })` |
| `V-13` | Med | C4, C5 | `ProjectTaskReportsView.tsx:2261-2276,2998-3032`; `ProjectWorkerLiveSessionView.tsx:693-702` | 报告主钮覆写中栏进会话；移动图标文案与动作错位 | 报告默认右栏开 `worker_session`（宽屏走 `↗`）；修正移动图标/标签 |
| `V-14` | Med | C1, C6 | `ProjectTeamPanel.tsx:293,303,315-330` | 团队页内嵌第 7 子 Tab `skills` 导致左栏仍高亮 `团队` | 移除内嵌 `skills`，保持 6 子 Tab；能力入口经 `openProjectView(pid, "skills")` |
| `V-15` | Med | C6 | `OrgThreadsPanel.tsx:158-165` | 「在沟通模式中打开」丢失当前 `selectedThreadId` | 透传 `commSelection`（`group`/`member`）无损切入 |
| `V-16` | Med | C4 | `MediaPlugin.tsx:270-289`; `MarkdownContent.tsx:384-392`; `InspectorTaskReportBody.tsx` 6 处 | 图片/外链路由按 surface 分裂；报告正文漏传 `onOpenKnowledgeDoc` | 全 surface 默认拦截外链进 `browser`、单击看图进 `image_viewer`；补传 `onOpenKnowledgeDoc` |
| `V-17` | Low | C4 | `GroupChatView.tsx:44-55,415-427`; `OrgCostAndGuardrailsPanel.tsx:198-219` | 群聊头像/`@mention`/成本按成员归因不可点击 | 统一绑定 `openRightDockPane({ kind: "member_profile", ... })` |
| `V-18` | High | C5, C6 | `execution-pane-shared.tsx:158-192`; `store.tsx:5688-5696` | `useDrawerQuoteToChat` 误判 `comm` 为非会话，反向劫持中栏至旧 `"chat"` | 兼容 `comm`，他页引用仅暂存并弹轻 Toast（不强跳） |
| `V-19` | High | C5, C6 | `GamePreviewRightDockPane.tsx:181-187` | 空态选项目反向劫持中栏跳旧 `"chat"` | 删除 `openProjectView`，仅在右栏 `updateTab` 就地加载 |
| `V-20` | High | C5 | `NeedsYouQueuePane.tsx:170`; `workspace-context.tsx:514-520` | 右栏队列点 `blocker` 强跳中栏看板 | 改在右栏追加 `work_item`/`worker_session`/`project_overview`，提升走 `↗` |
| `V-21` | High | C6 | `registerBuiltinPanes.tsx:229,274,349`; `TurnBasedInboxView.tsx:79,103,123` | `work_item` / `file_diff` / `org_thread` 键名全站分裂造成重复/覆写 | 由 reducer `resolveCanonicalSingletonKey` 强制唯一生成 |
| `V-22` | Med | C5 | `right-dock/types.ts:217`; `RightDockHost.tsx:718-721`; `registerBuiltinPanes.tsx` | `resolveHeaderActions` 0/18 接入，缺统一 `↗ 在主区打开` | 全量接入外壳钩子，删除各 Pane 正文内重复提升按钮 |
| `V-23` | Med | C7 | `AppShell.tsx:791-810` | 桌面 `Esc` 绕过 `back-overlay-registry` 且直接整栏收起 | 接入统一 LIFO 堆栈：覆盖层 → 输入框失焦 → 链式子 Tab 出栈 → 收起右栏 |
| `V-24` | High | C4, C6, C7 | `CommandPalette.tsx:323-475,648-733` | 本地推荐与远端 `/api/search` 路由矛盾；暴露死路由；缺通知中心 | 统一实体 `Enter` 开右栏 / `⌘Enter` 开中栏；删 `board`/`chats`/`dashboard`；补通知中心 |
| `V-25` | High | C7 | `AppShell.tsx:309,933,1262,2016`; `NotificationCenter.tsx` | 桌面端 `NotificationCenter` 100% 孤儿（连 `⌘K` 也无） | 补入 `V1Sidebar` Zone 4 底脚 `[🔔]` + `⌘K` + 移动 `更多` |
| `V-26` | High | C7 | `RightDockHost.tsx:68-335,544,1126`; `AppShell.tsx:732-752` | 内置浏览器 / 连接器 / 执行追踪 / 桌面右栏开关无常驻入口 | 主画布 `48px` 页眉最右常驻 `<RightDockUtilityCluster />`（`[🌐][▶][⊞]`），清理死代码 |
| `V-27` | High | C8 | `RightDockHost.tsx:650-693`; `MobileWorkItemPage.tsx:34`; `mobile-navigation.ts:352` | 移动链式浏览返回整层销毁 Sheet，`work_item` 双轨割裂 | 统一全 19 Pane 入 `MobileHyperlinkSheet` LIFO 栈，`←` 逐级出栈、`×` 关全部 |
| `V-28` | High | C7, C8 | `MobileTabBar.tsx:228-231`; `MobileMorePopover.tsx:21-32`; `AppShell.tsx:977` | `MobileSettingsHome` / `MobileStudioPagesList` / 通知 / 模板 100% 不可达 | 升级 `MobileMorePopover` 3 分组，恢复 `MobileSettingsHome` 与 `onBackToSettingsHome` |
| `V-29` | High | C6, C8 | `mobile-navigation.ts:362-369`; `AppShell.tsx:633-635` | 移动返回兜底退回已废弃 `"chat"` | 改为退回项目 `overview`（根退 `global_board`） |
| `V-30` | Med | C8 | `MobileTabBar.tsx:127-131`; `MobileCommPage.tsx:120-148`; `MobileShell.tsx:120-127` | `clearMeOverlayIfNeeded` 双跳脏历史；外部选中不入详情；顶栏 `+` 死代码 | 传独立 `onCloseMobileMeOverlay`；外部切 `commSelection` 同步 `inDetail=true`；接线 `+` |
| `V-31` | Low | C5 | `ThreadRepliesPane.tsx:248`; `NeedsYouQueuePane.tsx:118-130`; `WorkItemRightDockPane.tsx` | 关联 Diff / 成员徽章 / 描述 / 回合上下文不可点击 | 全部转为右栏超链芯片并统一 `<MarkdownContent />` |
| `V-32` | Low | C6, C7 | `RightDockEmptyState.tsx:146`; `AppShell.tsx:643,2144` | 残留旧工具栏过时文案；`global_home`/`global_board` 别名漂移 | 更新空态引导文案；统一写入 `global_board` |

### 2.3 左栏（`V1Sidebar`）路由契约与跨项目生命周期（`reconcile_project_scope`）

- **左栏点击严格只切中栏**：切换项目时抽离 `switchProjectPreservingView`，保留当前 `reports`/`knowledge`/`team`/`skills`/`preview`/`overview`/`board` 子视图（清空具体条目 ID），`comm` 则重置为 `{ kind: "supervisor" }`；`工作区 ▾ → 游戏预览` 切中栏 `preview`；`设置` 进入原地替换的 `V1SettingsSidebar`（临时折叠右栏，退出后恢复）。
- **跨项目 `P1 → P2` 右栏清理协议**：

| 作用域 (`scope`) | 覆盖 Pane `kind` | 切项目 `P1 → P2` 行为 |
| :--- | :--- | :--- |
| **`project`** | `work_item`, `task_report`, **`knowledge_doc`**, `worker_session`, `file_diff`, `dag_task`, `member_profile`, `bot_turn_replay`, `org_thread`, `creative_plan`, `trace`, `project_overview` | **自动移除**所有 `payload.projectId !== P2` 的 Tab；清空后若无剩余 Tab 则 `open = false` |
| **`project_synced`** | `game_preview` | **保留 Tab**，同步更新 `payload.projectId = P2` 与标题 |
| **`global`** | `needs_you_queue`, `global_queue` | **原样保留**（聚合跨项目数据） |
| **`utility`** | `browser`, `connectors`, `image_viewer`, `capability_run`, `plugin` | **原样保留**（查文档/调连接不受切项目打断） |

### 2.4 全 19 类 RightDock Pane 规范注册表（唯一 `singletonKey` & `↗ 在主区打开`）

| # | `kind` | `scope` | 规范 `singletonKey`（reducer 强生成） | 主要 `Right → Right` 链式跳转 | 统一 `↗ 在主区打开` 提升目标 |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `work_item` | `project` | `wi:${projectId}:${itemId}` | 依赖→`work_item`；工单→`worker_session`；人→`member_profile`；正文→`knowledge_doc`/`browser`/`image_viewer` | 看板视图并高亮聚焦 `itemId` |
| 2 | `task_report` | `project` | `report:${projectId}:${taskId}` | 改动→`file_diff`；关联→`task_report`；会话→`worker_session`；轨迹→`trace`；文档→`knowledge_doc`；图→`image_viewer`；预览→`game_preview` | `reports` 并选中 `taskId` |
| 3 | **`knowledge_doc`** *(新增)* | `project` | `kdoc:${projectId}:${path}` | 正文 `.md`→`knowledge_doc`；图→`image_viewer`；外链→`browser`；报告→`task_report` | `knowledge` 并打开编辑 `path` |
| 4 | `worker_session` | `project` | `worker:${projectId}:${jobId}` | 报告→`task_report`；轨迹→`trace`；文件→`file_diff`；能力→`capability_run`；预览→`game_preview`；外链→`browser` | 中栏宽屏 Worker 会话 |
| 5 | `file_diff` | `project` | `diff:${projectId}:${taskId}:${filePath}` | 返回→`task_report`；工单→`work_item`；会话→`worker_session` | `reports` 选中 `taskId` 展开双栏 Diff |
| 6 | `dag_task` | `project` | `dag:${projectId}:${taskId}` | 前后继→`dag_task`；人→`member_profile`；运行→`worker_session`/`task_report`；工单→`work_item` | 看板 `dependency` 视图聚焦节点 |
| 7 | `member_profile` | `project` | `member:${projectId}:${memberId}` | 任务→`work_item`；回合→`bot_turn_replay`；上级→`member_profile` | `comm` 与该成员 1v1 私聊（二级「团队定位」） |
| 8 | `bot_turn_replay` | `project` | `turn:${projectId}:${turnId}` | 执行人→`member_profile`；引用→`work_item`/`task_report`/`knowledge_doc`/`org_thread`/`file_diff` | `team`（`costs` 子 Tab） |
| 9 | `org_thread` | `project` | `thread:${projectId}:${threadId}:${rootMessageId\|\|"root"}` | Diff→`file_diff`；人/`@mention`→`member_profile`；卡片→`work_item`/`task_report`；外链→`browser` | `comm` 定位该线程 `threadId` |
| 10 | `creative_plan` | `project` | `plan:${projectId}:${planId}` | 产出→`work_item`/`task_report`；文档→`knowledge_doc`；图→`image_viewer`；Bot→`member_profile` | `reports` 选中该策划案 |
| 11 | `trace` | `project` | `trace:${projectId}:${jobId\|\|capsuleMessageId\|\|"latest"}` | 节点→`task_report`/`worker_session`/`bot_turn_replay`/`member_profile` | 隐藏（辅助检查器；有源时定位） |
| 12 | `project_overview` | `project` | `overview:${projectId}` | Worker→`worker_session`/`task_report`/`trace`；阻断→`work_item`；试玩→`game_preview` | `enterProjectBoard(projectId, { view: "kanban" })` |
| 13 | `game_preview` | `project_synced` | `game_preview` | QA 图→`image_viewer`；构建→`worker_session`/`task_report`；空态切项目仅 `updateTab` | `preview`（中栏全画幅试玩） |
| 14 | `needs_you_queue` | `global` | `needs_you_queue` | 任一条目→`work_item`/`task_report`/`worker_session`/`project_overview` | `triage`（四段收件箱全屏） |
| 15 | `global_queue` | `global` | `global_queue` | 工单→`worker_session`/`work_item`；项目→`project_overview` | `global_board`（全局总览运行视图） |
| 16 | `browser` | `utility` | `browser:${tabSlot\|\|"default"}` | 内部跳转留浏览器自身多 Tab；回传图→`image_viewer` | 外部系统浏览器打开当前 URL |
| 17 | `connectors` | `utility` | `connectors` | 接收 Bot→`member_profile`；线程→`org_thread` | `settings`（`connectors` 分类） |
| 18 | `image_viewer` | `utility` | `img:${src}` | 来源报告/工单/文档→`task_report`/`work_item`/`knowledge_doc` | 全屏 `MediaLightbox` 放大（不切中栏） |
| 19 | `capability_run` / `plugin` | `utility` | `cap_run:${slug}` / `plugin:${pluginId}` | 插件透传 `studioDockBridge.openEntity` | `skills` / `settings(plugins)` |

**Tab 复用、上限与 `Esc` 堆栈**：复用 `singletonKey` 绝不重复开 Tab；新 Tab 紧随当前激活 Tab 追加并记录 `parentTabId`；上限 **`8`** 个（超限按 LRU 淘汰非激活项目 Tab）。`↗` 提升仅关闭当前单一 Tab（若栈清空则收起右栏）。桌面 `Esc` 严格按 LIFO：`back-overlay-registry` → 输入框 `blur()` → 关闭有 `parentTabId` 的链式子 Tab → 收起右栏（保留快照可复原）。

---

## 第 3 章 · 全站唯一 `<UnifiedChatComposer>` + `<UnifiedChatHeader>` 架构

### 3.1 现状 8 套分裂主框与 3 类次级框诊断汇总

现行 `apps/web/src/components/` 并存 **8 套主输入框**（主管 `ProjectDispatcherChatView.tsx:4182`、群聊 `GroupChatView.tsx:502`、1v1 `MemberChatView.tsx:394`［独占 `max-w-[820px]` 异宽！］、Worker `WorkerLiveChatPanel.tsx:1967`、全局调度 `StudioGlobalDispatcherChatView.tsx:2015`、方案讨论室 `DiscussionsView.tsx:775`、任务会话 `TaskChatPanel.tsx:946`、团队线程 `OrgThreadsPanel.tsx:319`）与 **3 类次级框**（右栏话题回复 `ThreadRepliesPane.tsx:310` 纳入统一 `compact`；划词批注 `ChatInlineQuoteComposer.tsx` 与决策备注 `DecisionCardReplyControls.tsx` 对齐令牌保留表单定位）。造成「同一沟通页三副面孔」、4 种发送钮形态、停止钮位置漂移、移动端群聊/1v1 双层顶栏与重复「资料」钮、`12px/11px` 触发 iOS 自动缩放等严重割裂。

### 3.2 `apps/web/src/components/chat/` 目标结构与精确几何规格

| 新建 / 升级组件 | 职责 |
| :--- | :--- |
| `UnifiedChatComposer.tsx` | **全站唯一**输入外壳、挂件栈、自适应 `<textarea>` 与底部 `32px` 单行图标操作条，彻底取代全部 8+1 处分裂输入区 |
| `UnifiedChatHeader.tsx` | **全站唯一** 桌面 `48px` / 移动 `44px` 单行会话顶栏（右端默认挂载 `<RightDockUtilityCluster />`），移动传 `onBack` 消灭双层顶栏 |
| `UnifiedMessageStream.tsx` | 统一 **`max-w-[760px]`** 消息柱（消除 `820px` 异类）：己方无框柔和气泡 `--muted-fill`（`rounded-[14px] rounded-br-[4px]`）+ `<ChatAutolinkText />`；AI/他人无气泡 Markdown 流 + 外链直开内置浏览器 + hover `24×24` 操作图标 |
| `ComposerAttachmentBar.tsx` | 统一合并图片缩略图与通用文件附件胶囊条 |
| `ComposerPopoverAnchor.tsx` | Portal 上方锚定浮层定位器（防 `overflow-hidden` 裁切） |

**全成员 100% 像素级同构输入浮卡规格（主管 / 群聊 / Bot 1v1 / Worker 实时会话 几何误差 === 0px）**：
- **外壳**：`variant="canvas"` 锁定 `mx-auto w-full max-w-[760px]`，`rounded-[12px] gs-squircle bg-[var(--surface)]`，Retina `0.5px` `.gs-ring-hairline`（常态 `--input-border` + `--surface-shadow`；聚焦 `1px` `--brand` 55% + `3px` `--brand-soft`；探索态换 `--info`）。**彻底移除卡片内横向 `border-t` 分割线！**
- **文本域**：`rows={1}` + `useAutoResizeTextarea`（`canvas` `36..220px` / `dock` `32..140px` / `compact` `28..120px`）；桌面 `.gs-type-body` `14px/20px`；**`<640px` 强制 `16px/22px`** 防 iOS 缩放；统一遵循全局 `sendShortcut` 与 IME `isComposing`。
- **底部唯一一行操作条（高 `32px`）**：
  - 左侧图标组（统一 `28×28` 无框 L1，`StudioIcon size={15}`）：**`[📎]`**（附件/图片/链接）+ **`[@]`**（提及成员/项目）+ **`[/]`**（快捷指令/能力包）+ 可选单枚业务微开关（主管 `⚡/💡` · 群聊消息类型 · 讨论室只读/可编辑 · TaskChat 排队/中断）+ 无框 **`[cpu 模型短名 ▾]`**（`h-7 px-2 text-[12px]`）。
  - 右侧唯一主钮（**`28×28` 圆形** `bg-[var(--primary)] text-[var(--primary-foreground)]`）：常规 **`[↑]`** `arrow-up`；提交中旋转 `loader`；生成中且无草稿平滑切换 **`[■]` 停止**（支持运行中追发且已输入时，右侧 `[↑]` 左侧紧邻无框 `[■]`）。

### 3.3 八大场景 Slot 配置矩阵

| 会话场景 | `variant` | `📎` 附件 | `[@]` 提及 | `[/]` 指令 | `modeControl` | `[模型 ▾]` | `onStop` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 主管 / 总控对话 | `canvas` | 图片+链接 | `@成员` | `/` 能力 | `⚡/💡` 探索 | 可选 | 规划可停 |
| 群聊频道 | `canvas` | 图片+链接 | `@成员` | — | 消息类型微触发 | 可选 | — |
| 成员 / 机器人 1v1 私聊 | `canvas` | 图片+链接 | — | — | — | Bot 可选 | 生成可停 |
| Worker 实时会话（画布/停靠） | `canvas`/`drawer` | 图片+链接 | — | `/` 能力 | — | **开启**（含档位） | **开启**（可追发） |
| 全局调度 | `canvas` | 图片+链接 | `@项目` 多选 | — | — | 可选 | 规划可停 |
| 方案讨论室 | `canvas` | 图片+文件 | — | 能力包 | 只读/编辑 | 可选 | **开启** |
| 任务会话面板 (`TaskChatPanel`) | `drawer` | 后续补齐 | — | — | `⚡` 排队/中断 | — | **开启** |
| 话题线程 (`ThreadRepliesPane`) | `compact` | — | `@成员` | — | — | — | — |

> **关键 TypeScript Props 契约**：`UnifiedChatComposerProps`（`variant: "canvas" | "drawer" | "compact"`, `value`, `onChange`, `placeholder`, `action: { sending, isGenerating?, canSendWhileGenerating?, canSubmit, sendShortcut? }`, `onSend`, `onStop?`, `tone?`, `slots?: { attachments?, mention?, commands?, modeControl?, modelSelector?, statusHint?, aboveShell? }`, `testIdPrefix`）、`UnifiedChatHeaderProps`（`title`, `breadcrumbParent?`, `subtitle?`, `leading?`, `onBack?`, `actions?`, `showRightDockTools?`, `belowHeader?`）、`UnifiedMessageStreamProps`（统一滚动、划词引用与回底按钮）。所有既有 E2E `data-testid` 100% 保留（`dispatch-chat-input`、`group-chat-input`、`member-chat-input`、`drawer-steer-input`、`global-dispatch-chat-input`、`thread-reply-input` 及对应发送钮）。

---

## 第 4 章 · 内置浏览器显性常驻入口与 0 孤儿工具闭环

### 4.1 桌面端 `<RightDockUtilityCluster />` + 底脚铃铛

旧 v4.0 的 `RightDockUtilityRail` 与 `BottomStatusBar` 在 Multica UI v2 迁移（`e0b541c`）被摘除后，内置浏览器（仅埋在 `⌘K` 与死路空态）、通知中心（桌面 0 入口）、连接器（桌面 0 入口）、协作轨迹（主画布 0 一级直达）与右栏开关（仅隐藏快捷键 `⌘.`）沦为孤儿。

本蓝图在不恢复任何旧五件套、保持冷启动右栏默认关闭、保持 `1440×900` 主画布 **`1186px / 82.4% ≥ 78%`** 的前提下，通过 2 处极简微锚点 100% 清零孤儿：

1. **主画布 `48px` 页眉最右端常驻 `<RightDockUtilityCluster />`（`92px` 宽，3 枚 `28×28` 无框 L1 图标）**：
   - **`[🌐]` 内置浏览器**（`globe`，`header-tool-browser`，新增快捷键 **`⌘⇧B / Ctrl+Shift+B`**）：进程运行亮 `6px` `--success` 绿点，AI 空间待接管亮 `--warning` 琥珀点；点击切换/聚焦右栏 `browser` Tab。
   - **`[▶]` 游戏预览**（`play`，`header-tool-preview`）：推流运行亮 `6px` 绿点；点击切换/聚焦右栏 `game_preview` Tab（同步删去看板/报告页眉重复的预览按钮）。
   - **`[⊞]` 工具与右栏切换**（`layout-grid` / `panel-right-open`，`header-tool-dock-menu`，`⌘. / Ctrl+.`）：右栏为空时点击弹出「工具快选 Popover」（含 `内置浏览器 / 游戏预览 / 连接器 / 协作轨迹 / 执行概览 / 全局队列 / 待我拍板` + 动态 `resolveActiveRightDockUtilities()` 插件）；已有 Tab 时切换展开/收起（右键/悬停微箭头亦弹菜单）。
2. **`V1Sidebar` Zone 4 底脚（`44px`）**：
   - 设置按钮旁新增 **`[🔔]` 通知中心**（`bell`，`28×28`，未读仅亮 `6px` `--brand` 圆点，**绝不新增数字角标**）；折叠 `52px` 轨道保留该铃铛；同步补入 `⌘K`；现有额度脉搏弹层底部增加「查看连接器状态 →」。

### 4.2 全站外链默认 `createTab()` 新开右栏标签页

- `<UnifiedMessageStream>`（含群聊与 1v1）、报告、Wiki、`generic` 表面 `<MarkdownContent>` 默认全量接入 `rightDockActions.openExternalLink(url, surface)`（保留 `⌘/Ctrl+Click` 与中键穿透至系统浏览器）。
- 修复既有「覆盖当前标签页」缺陷：`lib/plugins/browser/index.tsx` 返回 `openInNewTab: true`，`BrowserWorkspace.tsx` 在浏览器已运行且当前激活标签非空白时改调已存在的协议接口 **`builtinBrowserApi.createTab({ url: cleanUrl, spaceId: BUILTIN_BROWSER_USER_SPACE_ID })`**（零服务端协议修改！）。

### 4.3 移动端 `390×844` 工具闭环 & 渲染引擎分级

- 解除 `lib/plugins/browser/index.tsx` 4 处一刀切 `desktopOnly: true`，改为渲染引擎级判断：Electron 用原生 `WebContentsView`，桌面 Web / 移动 Web / Capacitor 复用服务端 CDP 画面流（全屏 Sheet 配 `44px` 简洁顶栏），未启用时一键拉起系统浏览器。
- `MobileMorePopover` 升级为 **3 分组锚定菜单（宽 `224px`）**：① **当前项目**：`任务报告` / `Wiki 文档` / `团队与能力`；② **工具**：`内置浏览器` / `协作轨迹` / `连接器` / `通知中心`（`6px` 未读点）；③ **全局与账户**：`全部项目总览` / `工作室工具`（唤醒 `MobileStudioPagesList`）/ `我的与设置`（唤醒 `MobileSettingsHome` → 4 组 12 类 + 额度卡）。

### 4.4 全站工具 0 孤儿校验表

| 工具 | 桌面一等入口 | 辅助入口 | 移动端 `390×844` | 快捷键 / `⌘K` | 状态点（禁数字角标） |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 内置浏览器 (`browser`) | 页眉最右 **`[🌐]`** | 全站外链 `createTab()` 新开 | `更多 → 工具 → 内置浏览器` + 外链 Sheet | `⌘⇧B / Ctrl+Shift+B`, `⌘K` | 绿点运行 / 琥珀待接管 |
| 游戏预览 (`game_preview` / `preview`) | 左栏 `游戏预览`(中栏) / 页眉 **`[▶]`**(右栏) | `⌘K` | 底栏 Tab 4 `预览` | `⌘K` | 绿点推流中 |
| 连接器 (`connectors`) | 页眉 **`[⊞]`** 菜单 | 底脚额度弹层直链 | `更多 → 工具 → 连接器` | `⌘K` | 异常微点 |
| 协作轨迹 (`trace`) | 页眉 **`[⊞]`** 菜单 | 报告/概览/Worker 链接 | `更多 → 工具 → 协作轨迹` | `⌘K` | — |
| 通知中心 (`NotificationCenter`) | `V1Sidebar` 底脚 **`[🔔]`** | Toast 点击 | `更多 → 工具 → 通知中心` | `⌘K` | `6px` `--brand` 未读点 |
| 执行概览 / 全局队列 / 待拍板 | 页眉 **`[⊞]`** 菜单 | 总览/主管微点 | 顶栏检查器入口 | `⌘. / Ctrl+.`, `⌘K` | 运行脉搏点 |

---

## 第 5 章 · 核心页面、右栏、老工具页与移动端 0 功能丢失总蓝图

### 5.1 任务看板（`概览 / 看板 / 列表 / 甘特 / 依赖`）
- **单行 `48px` 页眉 + 0 第二排按钮条**：左侧无框 L3 下划线 5 视图切换（`概览 看板 列表 甘特 依赖`）；中右轻文字 `1/9 · 11%`（活跃 Worker 以 `6px` 呼吸点 + `N 运行中` 浮层替代占流面板）；右侧 `[🔍]`（点击或 `/` 展开 `200×28` 轻搜索框）+ **`[⊟ 筛选 ▾]`**（`312px` 单浮层收纳快捷聚焦 5 态 / 生命周期状态 / 优先级 / 负责人 / 阶段 / 仅里程碑 / 视图专属项：展开底层工单、关键路径、受阻链、甘特刻度与分组）+ `[⋯]`（刷新/15s 自动刷新/批量清理/已归档回收站）+ 唯一短主钮 **`[+ 新建]`** + 细竖线 + `[🌐] [▶] [⊞]`。
- **5 列网格与 `WorkItemCard` 4 行防截断证明**：
  - `≥1280px` 已完成列收纳态 `grid-template-columns: repeat(4, minmax(224px, 1fr)) minmax(176px, 200px)`（展开态 `repeat(5, minmax(220px, 1fr))`）。
  - 4 行卡片结构：L1 `信号条 + WI-# + ≤1 语义微字 + hover [⋯]`；L2 标题（≤2 行）；**L3 独立里程碑行**（彻底解救底行挤压！）；L4 左 `16px 头像 + 完整姓名` + 右单项日期/进度。极端 `220px` 列下内宽 `182px` − 右数 `36px` − 间距 `8px` = **`138px`** 执行人区（扣头像与间距后纯姓名净宽 **`116px`**，常态 `132px`，足够容纳 10 汉字，**彻底根治截断成 2px 细条缺陷**）。
  - 移除常驻 `[认领]` 框与 `✓ 完成` 按钮（收进悬停 `[⋯]` 与右栏）；点击整卡直接开右栏 `work_item` Tab 不离看板；概览移除重复 `↻ 刷新`，近期报告改开右栏 `task_report`。
- **0 功能丢失**：5 视图、快捷聚焦、生命周期、搜索高亮、负责人/优先级/阶段/仅里程碑、展开底层工单、进度与活跃 Worker、实时预览、新建与列头 `+`、刷新与 15s 自动、批量清理与 8.5s 撤销、已归档回收站、拖拽流转、甘特（缩放/今日/分组/连线/级联/未排期）、依赖（关键路径/受阻链/环检测）、概览 KPI/动态（**18/18 100% 保留**）。

### 5.2 任务报告（左 `268px` + 中阅读 + 右自适应查看器）
- **左 `268px` 目录栏仅 1 行 `48px` 搜筛**：`[🔍 搜索报告…] [⊟ 筛选 ▾]`（**0 排按钮墙！**释放 **`+127px`** 列表高度）；单 `276px` 浮层完整收纳 4 状态 + 4 来源 + 8 分型及计数 + 结构化覆盖统计 + 清空。点击左列表行严格仅切中栏正文，绝不触碰右栏。
- **中栏 `48px` 页眉与正文去套盒**：左 `任务报告 / <标题>`；右 `28×28` 无框 L1 `[±]`（`file-diff` Diff）、`[💬]`（`annotate` 批注抽屉，待处理带微点）、`[⋯]`（引用到会话/编辑补充/复制&导出 MD/会话回看/右栏对比/刷新/提权纳入 Wiki）+ **仅当待处理批注 >0 时显唯一短主钮 `[转总控 N]`** + 细竖线 + `[🌐] [▶] [⊞]`。正文标题（`20px/28px`）下仅 **1 行圆点元信息**（删 4 框徽章、删双 `?`、隐藏原始 ID）；8 分型去三层套盒，改前/改后改用左 `2px` 竖线对照；改动文件→`file_diff`、关联 Wiki/`.md`→`knowledge_doc`、截图→`image_viewer`、外链→`browser`。
- **0 功能丢失**：搜索、4 状态、4 来源、8 分型、覆盖统计、Diff、预览、划词批注转总控、编辑补充、复制/导出 MD、引用、会话回看、自动轮询、关联过程文档与提权、创意报告 `ExplorePlanPanel`、视听画廊（**17/17 100% 保留**）。

### 5.3 Wiki 文档（左 `248px` + 中阅读 + 右自适应查看器）
- **左 `248px` 树栏仅 1 行 `48px` 搜筛**：修复 `lg:w-[320px]` 与 `248px` 冲突，顶行仅 `[🔍 搜索… /] [⊟ 分类 ▾]`（**0 排药丸墙！**释放 **`+192px`** 树高度）；单 `276px` 浮层完整收纳 **6 领域分类 + 6 文档型（补齐 `WikiFilterState.docType`！）+ 生命周期与 `仅看现行` + 目录来源 + 文件格式 + 5 排序 + 清空**。下方为纯文本可折叠 `▾ 项目账本` 树行（`硬约束` / `活地图` / `状态摘要`，删 `.gs-wiki-ledger-bar` 方框条，悬停 `↻`）+ `现行基线与草案` + 默认折叠 `历史参考`。
- **中栏 `48px` 页眉与就地编辑**：右 `[✎]`（切就地 Markdown 编辑：`[👁 预览]` + `取消` + `[保存]` `⌘S`）、`[💬]`（批注抽屉）、`[⋯]`（引用/复制路径全文/查看产出报告/标已替代或恢复/移出 Wiki/目录标准化体检/刷新三账本/已隔离过程产物审计/安全删除保护三账本）+ 唯一 **`[+ 新建]`** + 细竖线 + `[🌐] [▶] [⊞]`。后端最小扩展 `PUT /api/projects/:id/knowledge/file` 与 `DELETE /api/projects/:id/knowledge/file`（禁删三账本）。删 `三账本已同步` 绿胶囊与正文操作条；强去重顶部双 H1；正文相对 `.md` 引用默认开右栏 **`knowledge_doc`** Tab。
- **0 功能丢失**：搜索`/`、6 分类、6 文档型（补齐）、生命周期、来源、格式、5 排序、持久化、三账本、新建、就地编辑&删除（补齐）、批注转总控、替代/恢复/移出、历史警示、标准化体检与回滚、隔离审计、引用/复制/报告、画廊/Mermaid/表格/代码块（**18/18 100% 保留/增强**）。

### 5.4 自适应右栏统一 `48px` 外壳（全 19 Pane 消除双头/三头）
- **唯一一层 `48px` 顶栏（与中栏 `PageHeader` 严丝合缝齐平）**：左区弹性单行 Tab 条（`84–148px`、图标 `14px` + 去冗余前缀短标题 ≤10 字、非激活隐藏 `×` 仅 hover 显、溢出收进 `[+N ▾]`）；右区固定 4 枚 `28×28` 无框 L1：**`[↗]` 主区打开 · `[↺]` 刷新 · `[⋯]` 更多（Pane 专属 + 加宽/还原/关其他/关全）· `[×]` 关闭右栏**。
- **接口升级**：`RightDockPaneDefinition` 强制接入 `resolveShortTitle` / `resolveIcon` / `resolveOpenInMain` / `resolveRefresh` / `resolveOverflowMenu`（将 0/18 接入提至 19/19）。全 19 Pane 画布统一 `--page-canvas`（消除成员/线程异色 `--gs-sidebar`），`FocusedTaskHeaderBanner` 12 按钮瘦身为 `32px` 元信息条，`ProjectOverviewRightDockPane` 去重复进度条与每卡 7 按钮，`GamePreviewRightDockPane` 去双层头，`ImageViewerPane` 去两行顶栏改悬浮底条，`BotTurnReplayRightDockPane` 折叠调试 ID，`WorkItemRightDockPane` 依赖去裸 UUID。更新 `RightDockEmptyState` 陈旧文案。

### 5.5 核心项目/全局/设置页精简对齐
- **团队（`ProjectTeamPanel`）**：桌面 **6** 无框下划线子 Tab（`成员 | 架构 | 提议 | 成本 | 自动化 | 渠道`，`项目能力` 经 `⋯` 或左栏同级直达消除 `V-14`）；删页眉 2 个 6 字长框，留 `[💬]` `[⋯]` `[+ 添加]`；**删成员卡重复 `[档案与设置]` 框及底部重复 `<OrgGraphPanel />`**；内联大表单迁 Dialog。
- **能力库（`ProjectCapabilitiesView` / `CapabilitiesView`）**：单行 `48px` 页眉 + `[筛选 ▾]` 收 15 药丸 + 详区 `✎`/`▶`/`⋯`；行点开右栏 `capability_run`。
- **游戏预览主区（`ProjectPreviewView`）**：`48px` 页眉无框 `[Unity | 真机包 | WebGL]` + `[📱▾] [>_] [↺] [⛶] [◧] [⋯]`；QA 截图桌面开右栏 `image_viewer`。
- **主管 / 群聊 / 1v1**：全走 `<UnifiedChatHeader>` + `<UnifiedMessageStream>` + `<UnifiedChatComposer>`，主管留 `36px` 折叠简报条（无框琥珀点），1v1 历史会话收顶栏下拉。
- **四段收件箱（`TurnBasedInboxView`）**：单下拉 `[全部项目 · 最新 ▾]`；`轮到你` 每卡降噪为 **1 柔和主动作 + 1 幽灵次动作 + `⋯`**（2.5s 撤销）；`新交付`/`稍后` 行尾改无框 `28×28` 图标；卡身点开右栏详情。
- **全局总览（`GlobalOverviewView`）**：去底部 7 个描边工具方框墙（改页眉 `[⊞ 工作室工具 ▾]`）；去每张项目卡 `[进入沟通]`/`[进入看板]` 双钮（整卡点进看板，右下留 `[💬]`/`[⋯]`，关键任务行开 `work_item`，待拍板徽标开 `needs_you_queue`）；4 张 KPI 卡点击联动筛选（删独立分段偷弹右栏 `V-08`）。
- **设置中心（`StudioSettingsView` + `V1SettingsSidebar`）**：右侧内容顶栏改 sticky `48px` `.gs-v2-page-header`；能力矩阵按钮统一 `28px`、提升 `↑ ↓ ⋯` 对比度；嵌入子页传 `embeddedInSettings={true}` 隐双头。

### 5.6 工作室 8 大老工具页脱胎换骨矩阵
统一开启 `hideOutletHeader = true` 并自渲染标准 `48px` `.gs-v2-page-header`（废 `WorkspaceOutlet 44px` 与旧 `.gs-v3-page-header` 双行副标题）：
1. **全局调度对话** (`StudioGlobalDispatcherChatView`)：接入 `<UnifiedChatComposer>` + `--page-canvas` + 右栏实体引用。
2. **全局调度看板** (`StudioGlobalBoardView`)：建议合入总览 `[总览 | 全局任务流]`，4 下拉合并为 1，删 v4 旧文案。
3. **方案讨论室** (`DiscussionsView`)：删平铺 Skill 胶囊墙改 `[⚡ 能力 ▾]`，3 全宽按钮合并 `[转为执行 ▾]`，接入统一输入框。
4. **工作流编排** (`WorkflowsView`)：删每卡实心 `一键启动` 与 4 框，改行尾 `▶` + `⋯`，运行行开右栏 `dag_task`/`trace`。
5. **创作工作室** (`GameCreatorStudioView`)：消双头、清零原生 Emoji、5 巨卡改单行步进条、技能墙改下拉、产物进右栏。
6. **用户与权限** (`UsersRbacView` / `StudioMembersPanel`)：内联大表单迁 Modal，改紧凑表格行 + `⋯`。
7. **节点与治理** (`NodesAndGovernanceView`)：去重复 `skills`/`roles` 内嵌 Tab（直链复用），内联 `<form>` 迁 Modal，红删钮进 `⋯` 弹窗。
8. **角色模板库** (`MemberTemplatesView`)：3 行筛选合并 1 下拉，删每卡 5–6 框与每卡主钮，留右上 `+` + `⋯`。

### 5.7 移动端 `390×844` 一致性方案（顶部 `≤2` 层 + 统一全屏栈式 Sheet）
- **顶栏与控制带**：`44px` `MobileProjectHeader`（项目胶囊弹 Bottom-Sheet 切换器 + `[🔍]` + 修复接线的上下文 `[+]` + 右栏栈深度 `[◧N]`）→ 下方 **至多 1 行 `40px` 控制带**（看板 4 层压至 2 层释放 `~96px`；删团队/能力/设置顶部横向多胶囊滚动条）。
- **底栏与 3 组 `更多` 浮层**：贴底 5 等分 `MobileTabBar`（`收件箱`［唯一数字角标］/ `看板` / `会话` / `预览` / `更多`，单项高 `≥44px` 零溢出）；`更多` 浮层收口工作区 / 工具（内置浏览器、协作轨迹、连接器、通知中心）/ 全局与设置（唤醒 `MobileSettingsHome` 与 `MobileStudioPagesList`）。
- **统一 `MobileHyperlinkSheet`（LIFO 栈）**：全 19 Pane 废除 `work_item` 双轨特判与桌面横向 Tab 条，统一映射为 `100dvh` 堆叠全屏 Sheet（`←` 逐级出栈、`×` 关全部、`(2/2)` 胶囊查栈、`↗`/`↺`/`⋯` 100% 同源，接入 `useBackOverlay`）。
- **0 功能丢失**：项目切换、快捷新建、四段收件箱、看板 5 视图、主管/群聊/1v1（消双顶栏）、预览、报告/Wiki、团队与能力 7 分区、全 19 Pane 堆叠查看、4 全局动作、总览、7 大老工具页、4 组 12 类设置与能力矩阵、通知与额度、连接器与桥接（**15/15 100% 保留/唤醒**）。

---

## 第 6 章 · 6 路严格互斥并发代码实施矩阵（Wave 1 → 2 → 3）

Owner 拍板后，按 **Wave 1（Track 1 底座解锁）→ Wave 2（Tracks 2–6 严格文件互斥并发）→ Wave 3（集成合入与视觉/回归门禁）** 执行，零文件碰撞、零返工：

| 轨道 | 波次 | 核心交付目标 | **独占文件所有权（严格互斥）** | 关键 `data-testid` 兼容与门禁 |
| :---: | :-: | :--- | :--- | :--- |
| **Track 1** | **Wave 1** | **底座原语 + 令牌源头清零 + 三栏路由内核 + 工具簇骨架** | `styles/multica-tokens.css`, `index.css`, `styles/v3/pages.css`（仅 `:59`）, `styles/v3/settings.css`（仅 `:174`）, `components/icons/{icon-registry,icon-tokens}.ts`, `components/ui/{Button,IconActionButton,FilterTrigger,QuietTabs,StudioTooltip,HighlightedText}.tsx`, `components/right-dock/RightDockUtilityCluster.tsx`, `lib/{platform-shortcuts,navigation-history}.ts`, `lib/right-dock/{types,state}.ts`, `lib/{store.tsx,v3/workspace-context.tsx}`, `components/AppShell.tsx`, `components/v3/shell/{V1Sidebar,WorkspaceOutlet}.tsx`, `components/v3/overlays/CommandPalette.tsx`, `components/MarkdownContent.tsx`, `lib/markdown-plugins/builtin/{MediaPlugin,AttachmentLinkPlugin}.tsx` | 补充 `annotate` / `file-diff` / `at-sign`；注册 `knowledge_doc` 类型；实现 `reconcile_project_scope` / `resolveCanonicalSingletonKey` / `parentTabId`；删 `"chat"` 与隐式强关右栏；底脚 `[🔔]` + `⌘⇧B`。单测：`store`/`right-dock`/`navigation-history` 全绿 |
| **Track 2** | **Wave 2** | **全站唯一统一会话体系 + 内置浏览器 `createTab` 与移动分级** | `components/chat/{UnifiedChatComposer,UnifiedChatHeader,UnifiedMessageStream,ComposerAttachmentBar,ComposerPopoverAnchor}.tsx`, `components/ComposerModelSelector.tsx`, `components/v3/comm/{CommunicationHome,SupervisorReportView,SupervisorBriefCard,GroupChatView,MemberChatView,ThreadRepliesPane}.tsx`, `styles/v3/comm.css`, `components/{ProjectDispatcherChatView,WorkerLiveChatPanel,ProjectWorkerLiveSessionView,TaskChatPanel,StudioGlobalDispatcherChatView,DiscussionsView}.tsx`, `components/team/OrgThreadsPanel.tsx`, `lib/plugins/browser/{index,BrowserWorkspace}.tsx` | 保留全部 `*-chat-input` / `*-send*` testId；Playwright 断言 4 类会话输入框几何误差 **`=== 0px`**；外链调 `createTab()` 新开 Tab；单测覆盖 IME/`sendShortcut`/发送停止切换 |
| **Track 3** | **Wave 2** | **任务看板 5 视图极简重构 + 卡片防截断** | `components/v3/board/{ProjectBoardHome,ProjectOverviewHome,BoardFilterPopover}.tsx`, `components/board/{WorkItemCard,BoardFilterBar,BoardHeader}.tsx`, `components/{ProjectTaskKanbanBoard,ProjectBoardListView,ProjectBoardGanttView,BoardDependencyView}.tsx`, `lib/use-project-overview-data.ts`, `styles/v3/board.css` | 保留 `board-page-header` / `board-view-switcher-*` / `kanban-*`；常态顶栏 `===48px` 无次排；右栏打开态执行人宽 `>=72px`；卡内 0 `认领`/`✓ 完成` 按钮 |
| **Track 4** | **Wave 2** | **任务报告 + Wiki 文档极简重构 + 就地编辑 API** | `components/{ProjectTaskReportsView,TaskReportTypedBody,TaskReportChangedFilesList,InspectorTaskReportBody,ReportAnnotationsPanel,ExplorePlanPanel,ReportsFilterPopover,ProjectKnowledgeBaseView,ProjectStructureStandardizationPanel,WikiFilterPopover}.tsx`, `lib/{wiki-filters,api}.ts`, `styles/v3/reports-wiki-v2.css`, `apps/server/src/http/routes/dispatch.routes.ts`（+ 对应单测） | 保留 `reports-page-header` / `wiki-page-header` / `kb-*` / `task-report-*`；左栏搜筛 `===48px`；补 `docType` 与 `PUT/DELETE knowledge/file`（禁删三账本）；点左行不扰右栏 |
| **Track 5** | **Wave 2** | **自适应右栏 19 Pane 外壳 + 团队/能力/预览/收件箱/总览/设置/6 老工具页** | `components/right-dock/*`（排除 `RightDockUtilityCluster.tsx`，新增 `KnowledgeDocRightDockPane.tsx`）, `components/TaskReportFileDiffPanel.tsx`, `components/v3/dock/RightDockEmptyState.tsx`, `components/v3/global/{NeedsYouQueuePane,GlobalOverviewView,ProjectPulseCard}.tsx`, `components/team/*`（排除 `OrgThreadsPanel.tsx`）, `components/{ProjectCapabilitiesView,CapabilitiesView,CapabilityResultViewer,ProjectPreviewView,StudioSettingsView,CapabilityMatrixPanel,StudioGlobalBoardView,WorkflowsView,GameCreatorStudioView,UsersRbacView,NodesAndGovernanceView}.tsx`, `components/v3/inbox/TurnBasedInboxView.tsx`, `components/v3/pages/{InboxCardsView,PageHeader}.tsx`, `components/v3/shell/V1SettingsSidebar.tsx`, `components/settings/ThemePickerSection.tsx`, `styles/v3/{shell,inbox,preview-team-v2,pages,settings}.css`（避开 Track 1 已改 2 行） | 全 19 Pane 接入 5 个外壳钩子；删 `团队与机器人` / 双头 / 7 胶囊底栏 / 每卡重复框钮；团队桌面 6 Tab 去 `skills`；清零全部老工具页 Emoji 与内联大表单 |
| **Track 6** | **Wave 2–3** | **移动端 `390×844` 一致性 + `MobileHyperlinkSheet` + 验收门禁** | `lib/mobile-navigation.ts`, `components/v3/mobile/*`（新增 `MobileHyperlinkSheet.tsx`）, `components/v3/shell/MobileShell.tsx`, `styles/mobile-app.css`, `scripts/verify-ui-v3-visual.mjs` + 相关 Vitest | 顶部 `≤2` 层、5 等分底栏 `≥44px`、`更多` 3 组 8 项；LIFO 逐级 `←` 出栈；`verify-ui-v3-visual.mjs` 增设 6 大自动化静态/DOM 门禁 |

### 合入前统一零逃逸门禁（Wave 3）
1. **静态正则**：`(?:text-\[|font-size\s*:\s*)\d+\.\d+px` === **`0`**；`text-\[(?:[0-9]|10)px\]|font-size:\s*(?:[0-9]|10)px` === **`0`**；`backdrop-filter` === **`0`**；硬编码 `BANNED_HEXES` === **`0`**。
2. **全仓构建/类型/单测**：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && npm run typecheck && npm test` 全绿。
3. **Playwright 实机视觉门禁**：`node scripts/verify-ui-v3-visual.mjs` + `npm run verify:ui-real`（Desktop `1440×900` Light/Dark + Mobile `390×844` Light/Dark）：`0 console errors`、`0` 横向溢出、顶栏按钮高度 `⊆ {24,28,32,48}`、中心 Y 极差 `≤4px`、无 `>4` 汉字 L4 带框钮、所有裸图标有 `aria-label` + Tooltip、4 类会话输入框几何误差 `===0px`、冷启动右栏关闭、`AppShellCard ≥78%`、`v1-nav-inbox-badge` 为全站唯一数字角标。
4. **交付说明**：在主干合并前将相关文档与三账本（`docs/_ledger/*`、`docs/art/ui-design-system.md`、`docs/qa/`）同步至最终状态。
