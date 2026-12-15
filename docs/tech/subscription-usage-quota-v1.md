---
status: canonical
version: 1.1
---

# 订阅额度与使用量常驻入口及概览弹框技术实现报告（v1.1）

- **关联工单**：`tkt-ef902a9c`（触发消息：`msg-ee3ec5dc-3`）、`tkt-54fdc205`（触发消息：`msg-db819654-8`）
- **定位**：在遵循 Codex 极简三栏骨架与 `--gs-*` 6 套调色板体系前提下，为制作人提供不进二级菜单的常驻「订阅额度使用范围指示器」与一次点击呼出的「额度概览小弹框」，并参考 Orca 实践打通真实多窗口订阅额度采集。

## 1. 数据源与聚合策略（真实采集 + 诚实降级）

服务端通过 `SubscriptionUsageService`（`apps/server/src/services/subscription-usage-service.ts`）与内置探针套件 `createBuiltinSubscriptionQuotaProbes`（`apps/server/src/services/subscription-quota-probes.ts`）聚合以下真实数据源：

1. **已启用订阅列表**：合并 `AcpProviderRegistry` 自动发现的可用 CLI（如 `opencode2`、`antigravity` 等）、`studio_settings` 当前指派的总控/Worker 提供方以及已配置上限的提供方，自动标注角色（`coordinator` / `worker`）与当前模型。
2. **内置实时订阅额度探针（对标 Orca，带 60s TTL 缓存、单飞去重与隐私脱敏）**：
   - **Antigravity (`antigravity`)**：执行 `agy usage --json`（旧版本回退 `agy -p /usage --output-format json --print-timeout 15s`），解析 `command.data.groups[].buckets[]` 分组多窗口剩余比例与重置时间（如 `Gemini Models`、`Claude and GPT models` 的 5 小时与周限额），过滤禁用桶并将 `1970-01-01T00:00:00Z` 归一化为 `null`。
   - **OpenCode Go (`opencode2`)**：按优先级只读读取 OpenCode v2 SQLite 凭据表（`opencode.db` `credential` 表 `opencode-go` / 控制台凭据）、v1 `auth.json` 或 `OPENCODE_API_KEY`，请求 `https://opencode.ai/zen/go/v1/usage` 获取 `rolling`（5 小时滚动）、`weekly`（每周）、`monthly`（每月）多窗口真实用量；凭据仅驻留单次请求内存，严禁写入日志、错误文本或响应。
   - **Codex (`codex`) 与 Claude Code (`claude`)**：作为按需探针（`onlyWhenEnabled: true`），分别对接 `https://chatgpt.com/backend-api/wham/usage` 与 `https://api.anthropic.com/api/oauth/usage`，仅在对应提供方已启用/发现时采集。
   - **受控快照与自定义探针扩展**：仍兼容可选 `STUDIO_SUBSCRIPTION_QUOTA_FILE` 与注入式 `SubscriptionQuotaProbe`；探针失败或文件损坏时经 `sanitizeQuotaErrorMessage` 脱敏后优雅降级，绝不阻断接口或泄露账号隐私。
3. **本机 SQLite 实时统计**：按提供方与重置周期窗口聚合 `orca_worker_jobs`（调用次数、运行中数、Input/Output Token、估算成本）与 `scheduling_assignments`（实际执行尝试次数与活跃状态），并结合 `studio_settings.daily_budget_usd`（大于 0 时生成「工作台每日预算」条目）和 `subscription_quota_configs`（迁移 `010_subscription_quotas.sql`，可在「设置中心 → 账户与安全」按需登记周期上限与重置周期）。
4. **多窗口瓶颈汇总与诚实降级**：每个订阅的多窗口明细（`quota.windows`）按最紧窗口（最高 `usedPercent`）汇总为条目主档位，并在弹框中逐窗口展示已用/剩余百分比、进度条与重置倒计时；未开放远端额度接口且未手动配置上限的订阅一律返回 `availability: "unavailable" | "partial"`、`level: "unknown"`、`levelLabel: "未知"`，绝不伪造百分比。

## 2. 协议与档位判定（`@gamestudio/protocol`）

新增 `packages/protocol/src/subscription-usage.ts` 并由 `@gamestudio/protocol` 导出，服务端路由与前端共享同一套 Zod Schema 与纯函数逻辑：

- **使用范围档位**（`classifyUsageRange`）：
  - `plenty`（充裕）：`ratio < 0.60` → 语义色 `--gs-success`（1–2 格）
  - `elevated`（偏高）：`0.60 <= ratio < 0.85` → 语义色 `--gs-warning`（3 格）
  - `critical`（接近上限 / 已达上限）：`ratio >= 0.85` → 语义色 `--gs-danger`（4 格）
  - `unknown`（未知）：缺少有效上限或数据非法 → 中性空心刻度（0 格）
- **整体汇总策略**（`aggregateOverallUsage`）：采用已启用可计量项的**最紧瓶颈（Peak Ratio）**决定外层整体档位，避免高负载订阅被低负载项均值掩盖；当全部项不可计量时诚实返回 `unknown`。
- **HTTP 路由**（`apps/server/src/http/routes/dispatch.routes.ts`）：
  - `GET /api/runtime/usage?refresh=0|1`（`GetSubscriptionUsageQuerySchema`）
  - `PUT /api/runtime/usage/providers/:providerId`（`UpdateSubscriptionQuotaConfigSchema`，需 `governance_manage` 权限）

## 3. UI 落点、美术与动效规范

- **常驻入口落点**（已登记至 `docs/_ledger/CONSTRAINTS.md` 第 1 节锁定例外规则）：
  - **桌面端**：位于左侧栏（`lg:w-[252px]`）左下角页脚内、`account-menu-trigger` 正上方（`data-testid="subscription-quota-trigger"`），与头像菜单互斥开合；未借此平铺任何主题/连接/设置/退出控件。
  - **移动端**：位于顶部栏头像按钮左侧的紧凑范围胶囊（`data-testid="mobile-subscription-quota-trigger"`）。
- **非纯图标范围指示**：4 格阶梯胶囊刻度条（`.gs-quota-meter`）+ 一眼可读的范围状态文字（如 `充裕 · 23%`、`偏高 · 72%`、`接近上限 · 90%`、`未知 · 2项`），数据刷新时平滑过渡颜色与进度宽度。
- **概览小弹框**：通过 `createPortal` 渲染为 `316px` 紧凑浮层（`role="dialog"`、`aria-modal="false"`），锚定于左下角触发器上方，不受侧栏 `overflow-hidden` 裁切且不遮挡主会话核心流；一次点击开/关、点外部与 `Esc` 关并归还焦点；完整覆盖加载、失败重试与空态。
- **令牌与动效**：100% 复用 `--gs-*` 令牌与 6 套调色板（`neutral / warm / obsidian / slate / sage / amber`），零硬编码颜色；弹层进出场 `130–160ms`、进度条 `180ms`（`var(--gs-ease-standard)`），完整遵循 `prefers-reduced-motion`。
- **设置中心 5 分类完整保留**：可选的各订阅周期上限配置卡片归入「账户与安全」分类（`settings-subscription-quotas-card`），不破坏 5 分类结构。
