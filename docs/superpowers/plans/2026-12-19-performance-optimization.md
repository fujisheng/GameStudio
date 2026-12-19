---
status: draft
version: 1.0
doc_type: process_artifact
wiki: false
updated_at: 2026-12-19
---

# GameStudio 全栈零回退性能优化实施方案（基于 `main` `018f744` / `v0.4.17`）

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在严格保持当前 Node.js + SQLite + React + Tauri 技术栈与全部现有功能/协议/视觉设计零回退的前提下，消除后端事件循环同步阻塞、热接口全盘扫盘与 N+1、WS 广播 SQL 风暴、前端大 Context 级联重渲染、冗余 HTTP 轮询与 2.36 MB 单包加载等 P0/P1 性能瓶颈。

**Architecture:** 坚持“零协议破坏、零视觉回归、可增量回滚”原则，将优化拆为 8 个边界清晰、独立 TDD 可测的任务：服务端侧聚焦 SQLite 索引/PRAGMA 与语句缓存、鉴权与 WS 广播剪枝、门禁/Worktree 同步子进程异步化、`WorkerStreamStore` 与 `AcpClient` 流式降噪、知识库/任务报告/Diff/看板去重缓存与批查询；前端侧聚焦 WS 感知轮询降频 + 抽屉关闭早返回 + 局部 1s 计时器、批注 `O(N)` 索引共享与 `transitionend` 过滤，以及重视图 `React.lazy` + Vite `manualChunks` 代码分割。

**Tech Stack:** TypeScript 5.7, Fastify 5.2, `better-sqlite3` 11.9, React 19, Vite 7.3, Tailwind CSS 4, Vitest 3.0, Chromium CDP (`scripts/verify-web-real.mjs`).

**Spec / Audit Baseline:** 基于 `origin/main`（`018f744`, `v0.4.17`）的全栈性能审计与本机实测基线（空转桌面 WebKit ~28% CPU / ~500 MB RAM、前端单包 2.36 MB、`gamestudio.db` 91 MB 且 `worker_stream_entries` 占 89%）。

## Global Constraints

- 外置盘约束：所有构建、类型检查与测试命令必须显式注入 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`（禁止向系统盘 `/tmp` 写入重型缓存）。
- 协议与 API 兼容：所有 HTTP REST 与 WebSocket 事件 Schema（`@gamestudio/protocol`）保持 100% 向后兼容，不改变字段名与既有语义。
- UI 布局与视觉约束（`docs/_ledger/CONSTRAINTS.md` & `gamestudio-ui-design`）：保持左树 `lg:w-[252px]`、纯净主画布、右侧非遮挡停靠栏 `340..680px`、左下角头像菜单与 3 组 9 分类设置中心不变；不破坏探索模式 `@keyframes gsComposerExploreSheen` 现有 CSS 断言。
- SQLite 迁移约束：新增迁移必须保持前缀严格递增唯一（`031_performance_indexes.sql`），并通过 `node scripts/check-migrations.mjs` 校验。
- TDD 与门禁铁律：每个任务先写失败测试并观察 RED，再做最小实现转 GREEN；全部任务完成后必须跑通 `npm run build && npm run typecheck && npm test` 与 `npm run verify:ui-real`（0 console errors）。
- 本地工具链边界：本机未安装 `rustc`/`cargo`，本批次不修改 `apps/desktop/src-tauri/` Rust 代码，确保每一行修改均可在本地编译与单测验收。

## Review Focus

1. **外部直接写盘后的知识库实时性**：如果 Worker 或单元测试通过 `fs.writeFileSync` 直接修改 `docs/` 下文件内容（未经过 `writeKnowledgeTextFile` API），缓存不得返回过时的标题、Frontmatter 或内容摘要——必须基于 `(mtimeMs, size)` 验证单文件缓存，改动即刻失效。
2. **动态 Worktree 与不可变提交 Diff 的缓存边界**：已合并提交（`merge_commit` / `branch_diff`）的 Git SHA 不可变，可安全缓存；但 `live_worktree` 仍在持续写入，严禁命中提交缓存导致看到旧 Diff。
3. **测试直接操作 SQLite 表的 RBAC 实时性**：`AuthService` 只可永久缓存只增不减的 Schema 能力位（`hasUpgradedRbacColumns`），不可长时间缓存用户行/权限行，防止测试直接改表或权限即时吊销后出现越权放行。
4. **WS 断线与后台标签页恢复**：降低 WS 在线时的 HTTP 轮询频率后，一旦 WS 断开（`wsStatus !== "connected"`）必须立即恢复快速降级轮询，确保离线重连与状态同步不退化。
5. **`React.lazy` 与现有同步断言测试及首屏可用性**：对二级/设置/看板/报告等视图启用懒加载时，不得破坏任何既有 Vitest 渲染测试，且切换标签期间应保持稳定占位布局与可访问性，不产生布局跳动或白屏闪烁。

---

### Task 1: SQLite 性能 PRAGMA、`EffectsQueue` 到期时间索引与语句缓存

**Files:**
- Create: `apps/server/src/db/migrations/031_performance_indexes.sql`
- Modify: `apps/server/src/db/database.ts:74-86`
- Modify: `apps/server/src/scheduling/effects-queue.ts:100-140, 386-525`
- Test: `apps/server/tests/performance-db-and-queue.test.ts`

**Interfaces:**
- Consumes: `openDatabase(dataDir: string)`、`runMigrations(db)`、`EffectsQueue` 现有公开方法。
- Produces: 迁移 `031_performance_indexes.sql`（索引 `idx_scheduling_effects_due_at ON scheduling_effects(due_at ASC, seq ASC)`）；`openDatabase` 显式配置 `synchronous = NORMAL`、`temp_store = MEMORY`、`mmap_size = 134217728`；`EffectsQueue` 复用预编译语句对象。

- [ ] **Step 1: Write failing tests in `apps/server/tests/performance-db-and-queue.test.ts`**

```ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";

describe("SQLite PRAGMAs and EffectsQueue due_at index", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  it("configures WAL, synchronous=NORMAL, and temp_store=MEMORY on openDatabase", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-db-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    try {
      expect(String(db.pragma("journal_mode", { simple: true })).toLowerCase()).toBe("wal");
      expect(Number(db.pragma("synchronous", { simple: true }))).toBe(1);
      expect(Number(db.pragma("temp_store", { simple: true }))).toBe(2);
    } finally {
      db.close();
    }
  });

  it("uses idx_scheduling_effects_due_at for due_at range queries without kind filter", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-idx-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    try {
      runMigrations(db);
      const planDue = db
        .prepare(
          "EXPLAIN QUERY PLAN SELECT kind, effect_key FROM scheduling_effects WHERE due_at <= ? ORDER BY seq ASC LIMIT 64",
        )
        .all(Date.now()) as Array<{ detail: string }>;
      const planNext = db
        .prepare(
          "EXPLAIN QUERY PLAN SELECT MIN(due_at) AS next_due FROM scheduling_effects WHERE due_at > ?",
        )
        .all(Date.now()) as Array<{ detail: string }>;
      expect(planDue.map((r) => r.detail).join(" ")).toContain("idx_scheduling_effects_due_at");
      expect(planNext.map((r) => r.detail).join(" ")).toContain("idx_scheduling_effects_due_at");
    } finally {
      db.close();
    }
  });

  it("drains immediate and deferred effects accurately with cached statements", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-eq-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    runMigrations(db);
    const queue = new EffectsQueue(db, { sweepIntervalMs: 5000 });
    const seen: string[] = [];
    queue.registerHandler("launch_assignment", async (rec) => {
      seen.push(rec.effectKey);
    });
    await queue.start();
    try {
      queue.enqueue("launch_assignment", "k1", { n: 1 });
      const deadline = Date.now() + 2000;
      while (seen.length === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(seen).toEqual(["k1"]);
      expect(queue.pendingCount("launch_assignment")).toBe(0);
    } finally {
      await queue.stop();
      db.close();
    }
  });
});
```

- [ ] **Step 2: Run test to verify RED**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/performance-db-and-queue.test.ts`
Expected: FAIL (`temp_store` 为 `0` 而非 `2`，且 `EXPLAIN QUERY PLAN` 未包含 `idx_scheduling_effects_due_at`).

- [ ] **Step 3: Implement migration `031`, PRAGMAs in `database.ts`, and cached statements in `effects-queue.ts`**

1. 新建 `apps/server/src/db/migrations/031_performance_indexes.sql`：创建 `idx_scheduling_effects_due_at ON scheduling_effects(due_at ASC, seq ASC)`。
2. 在 `apps/server/src/db/database.ts` 的 `openDatabase` 中追加 `db.pragma("synchronous = NORMAL")`、`db.pragma("temp_store = MEMORY")` 及 `try { db.pragma("mmap_size = 134217728"); } catch {}`。
3. 在 `apps/server/src/scheduling/effects-queue.ts` 中为热路径 SQL（`selectDueStmt`、`selectReadyStmt`、`selectNextDueStmt`、`deleteDoneStmt`）做按需懒初始化缓存，在 `stop()` 或 DB 关闭后不继续复用。

- [ ] **Step 4: Run tests and migration check to verify GREEN**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio node scripts/check-migrations.mjs && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/performance-db-and-queue.test.ts apps/server/tests/db-auth.test.ts`
Expected: PASS（迁移 001..031 唯一且单测全绿）。

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/db/migrations/031_performance_indexes.sql apps/server/src/db/database.ts apps/server/src/scheduling/effects-queue.ts apps/server/tests/performance-db-and-queue.test.ts
git commit -m "perf(server): add SQLite tuning PRAGMAs, effects due_at index, and prepared statement caching"
```

---

### Task 2: 消除 `AuthService` 高频 `PRAGMA table_info` 风暴并优化 `WsHub.broadcastToWeb` 过滤链

**Files:**
- Modify: `apps/server/src/auth/auth-service.ts:129-185, 427-446`
- Modify: `apps/server/src/realtime/ws-hub.ts:598-621`
- Test: `apps/server/tests/performance-auth-and-ws.test.ts`

**Interfaces:**
- Consumes: `AuthService.getUserById(userId)`, `AuthService.canUserAccessProject(userOrId, projectId)`, `WsHub.broadcastToWeb(projectId, ev)`.
- Produces: 行为完全一致的 `AuthService`（仅缓存不可逆 Schema 列探测与预编译单行查询语句，绝不缓存易变权限数据）与 `WsHub.broadcastToWeb`（先过滤 `subscribedProjectId`，按 `userId` 单次广播去重鉴权，且仅在存在至少 1 个合法接收端时执行 `JSON.stringify`）。

- [ ] **Step 1: Write failing tests in `apps/server/tests/performance-auth-and-ws.test.ts`**

测试覆盖 3 项核心行为（含 Review Focus #3）：
1. 连续调用 20 次 `authService.canUserAccessProject(userId, projectId)` 时，`db.prepare("PRAGMA table_info(users)")` 最多执行 **1 次**；且当外部直接通过 SQL 更新 `users.is_active = 0` 后，下一次 `canUserAccessProject` 立即返回 `false`（证明无权限脏缓存）。
2. `WsHub.broadcastToWeb("proj-a", ev)` 存在 2 个仅订阅 `"proj-b"` 的连接与 3 个同用户订阅 `"proj-a"` 的连接时：`canUserAccessProject` 仅针对 `"proj-a"` 订阅用户调用 **1 次**（而非 5 次）；若所有连接均未订阅 `"proj-a"`，调用次数为 **0 次**且不向任何连接发送消息。

- [ ] **Step 2: Run test to verify RED**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/performance-auth-and-ws.test.ts`
Expected: FAIL（当前每次调用都跑 `PRAGMA table_info(users)` 且 `broadcastToWeb` 在检查 `subscribedProjectId` 前对每个 socket 调用 `canUserAccessProject`）。

- [ ] **Step 3: Implement Schema cache in `auth-service.ts` and filter-first dedup in `ws-hub.ts`**

1. `AuthService` 添加 `private upgradedRbacColumnsCached = false;`：当 `hasUpgradedRbacColumns()` 首次返回 `true` 时锁定缓存为 `true`；同时懒缓存单用户查询语句 `stmtGetUserById` 与单用户项目权限语句 `stmtGetProjectAccessByUserId`（单元素数组直接走缓存语句）。
2. `WsHub.broadcastToWeb(projectId, ev)`：
   - 循环中先判断 `ws.readyState !== WebSocket.OPEN`，紧接着判断 `state.subscribedProjectId !== null && projectId !== null && state.subscribedProjectId !== projectId` 直接 `continue`；
   - 再用单次调用局部 `accessCache = new Map<string, boolean>()` 去重调用 `canUserAccessProject(state.userId, projectId)`；
   - 将 `payload = JSON.stringify(ev)` 延迟到首个通过鉴权的 socket 时再序列化一次复用。

- [ ] **Step 4: Run tests to verify GREEN**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/performance-auth-and-ws.test.ts apps/server/tests/db-auth.test.ts apps/server/tests/rbac-security.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/auth/auth-service.ts apps/server/src/realtime/ws-hub.ts apps/server/tests/performance-auth-and-ws.test.ts
git commit -m "perf(server): cache RBAC schema check and prune WS broadcast auth/serialization"
```

---

### Task 3: 消除门禁与 Worktree 钩子中的事件循环同步阻塞（`execFileSync` → 异步 `execFile`）

**Files:**
- Modify: `apps/server/src/services/durable-execution-service.ts:276-543`
- Modify: `apps/server/src/scheduling/merge-queue-service.ts:8, 952-970, 1105-1170`
- Modify: `apps/server/src/scheduling/scheduling-orchestrator.ts:87, 8042-8054`
- Modify: `apps/server/src/scheduling/worktree-manager.ts:510-527, 582-688`
- Test: `apps/server/tests/performance-async-gate-and-worktree.test.ts`

**Interfaces:**
- Consumes: `execFile` (`node:child_process`)、`fs.promises`、`GateReport`。
- Produces: `export async function runDeterministicPostGateAsync(input: Parameters<typeof runDeterministicPostGate>[0]): Promise<GateReport>`（保留原有同步 `runDeterministicPostGate` 以兼容旧单测）；`WorktreeManager.runPrepareHooks` 改为异步 `async` 方法；`removeWorktreeInternal` 兜底删除改为 `await fs.promises.rm`。

- [ ] **Step 1: Write failing tests in `apps/server/tests/performance-async-gate-and-worktree.test.ts`**

1. 创建一个含 `.gamestudio/gate.json`（执行 `node -e "setTimeout(() => {}, 220)"`）的临时仓库，在运行 `runDeterministicPostGateAsync(...)` 期间并行启动 `setInterval(..., 25)` 计数——断言门禁返回 `status: "passed"` 且计时器在执行期间至少触发 **3 次**（证明未阻塞 Node 事件循环）；另测失败命令（`process.exit(1)`）返回 `status: "failed"` 及 `protectedPaths` 拦截结果与同步版一致。
2. 创建一个含 `.gamestudio/worktree-prepare.json`（执行 `node -e "setTimeout(() => {}, 220)"`）的临时 Git 仓库，调用 `worktreeManager.createWorktree(...)` 期间并行启动 `setInterval(..., 25)` 计数——断言 Worktree 创建成功、prepare 钩子已执行且事件循环计时器至少触发 **3 次**。

- [ ] **Step 2: Run test to verify RED**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/performance-async-gate-and-worktree.test.ts`
Expected: FAIL（`runDeterministicPostGateAsync` 未导出，且 `createWorktree` 因 `execFileSync` 阻塞导致 timer ticks 为 `0`）。

- [ ] **Step 3: Implement async post-gate and async worktree prepare/cleanup**

1. 在 `durable-execution-service.ts` 新增异步辅助 `execFileAsync` 与 `collectGitModifiedPathsAsync`，实现并导出 `runDeterministicPostGateAsync`，与 `runDeterministicPostGate` 保持 100% 一致的检查项、顺序、超时钳制（`1_000..30_000ms`）与受保护路径门禁逻辑。
2. 在 `merge-queue-service.ts` 将 `runWorktreeGate` 改为 `private async runWorktreeGate(...): Promise<GateReport>` 调用 `await runDeterministicPostGateAsync(...)`，并 `await` 其调用点。
3. 在 `scheduling-orchestrator.ts` 第 8043 行改为 `await runDeterministicPostGateAsync(...)`。
4. 在 `worktree-manager.ts` 将 `runPrepareHooks` 改为 `private async runPrepareHooks(...)` 使用异步 `execFile`（同样保持 `1_000..120_000ms` 超时与 `windowsHide: true`），在 `createWorktreeInternal` 中 `await this.runPrepareHooks(rootReal, wtReal)`；`removeWorktreeInternal` L671 改为 `await fs.promises.rm(resolvedWt, { recursive: true, force: true })`。

- [ ] **Step 4: Run tests to verify GREEN**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/performance-async-gate-and-worktree.test.ts apps/server/tests/durable-ledger-evolution.test.ts apps/server/tests/super-agent-harness-unit.test.ts apps/server/tests/scheduling-orchestrator-integration.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/durable-execution-service.ts apps/server/src/scheduling/merge-queue-service.ts apps/server/src/scheduling/scheduling-orchestrator.ts apps/server/src/scheduling/worktree-manager.ts apps/server/tests/performance-async-gate-and-worktree.test.ts
git commit -m "perf(server): make post-gate and worktree prepare hooks non-blocking async"
```

---

### Task 4: 优化 `WorkerStreamStore`（SQL `LIMIT`、语句缓存、分块缓冲与内存清理）与 `AcpClient` 流解析/定时器

**Files:**
- Modify: `apps/server/src/scheduling/worker-stream-store.ts:279-395, 560-650, 930-1065, 1270-1293`
- Modify: `apps/server/src/scheduling/acp-client.ts:130-165, 260-310, 365-400, 695-815`
- Test: `apps/server/tests/performance-stream-and-acp.test.ts`

**Interfaces:**
- Consumes: `WorkerStreamStore`、`AcpClient` 现有对外签名。
- Produces: 保持 100% 既有输出语义，但 `WorkerStreamStore.listEntries` 下推 `ORDER BY seq DESC LIMIT ?` 到 SQL、流式写入用 `pendingChunks: string[]` 仅在 flush 时合并、`clearInMemory` 同步清理 `seqCounters`；`AcpClient` 使用 `StringDecoder("utf8")` + 游标式换行扫描、基于时间戳的单次复用空闲检测定时器与静态路径 `realpathSync` 缓存。

- [ ] **Step 1: Write failing tests in `apps/server/tests/performance-stream-and-acp.test.ts`**

1. 向 `WorkerStreamStore` 写入 300 条记录，spy `db.prepare` 验证 `listEntries(ticketId, { limit: 20 })` 的 SQL 包含 `LIMIT ?`、仅返回最后 20 条且按 `seq ASC` 严格递增；同时存在未刷盘内存 buffer 时仍正确叠加；调用 `clearInMemory(ticketId)` 后再次写入新条目 `seq` 仍从 `301` 连续递增（无冲突且不残留内存 key）。
2. 向 `WorkerStreamStore.onAcpEvent` 连续推送 500 个小 `agent_message_chunk` 超过 `MAX_ASSISTANT_BODY_CHARS`，断言 flush 后正文与最大长度截断语义完全准确。
3. 针对 `AcpClient` 的行解析与 UTF-8 多字节拆包（例如一个中文字符的 3 字节 UTF-8 被拆到两个 `Buffer` chunk 里，及长行跨多 chunk），验证不产生乱码替换符 `\uFFFD` 且正确回调 JSON-RPC 通知；验证高频通知流期间不会为每条消息重建定时器（`setTimeout` 调用次数远小于通知数）且真实超时仍按 `idleTimeoutMs` 触发。

- [ ] **Step 2: Run test to verify RED**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/performance-stream-and-acp.test.ts`
Expected: FAIL（`listEntries` SQL 不含 `LIMIT ?`，`AcpClient` 多字节拆包产出 `\uFFFD` 或高频通知每次重建 `setTimeout`）。

- [ ] **Step 3: Implement `WorkerStreamStore` and `AcpClient` streaming optimizations**

1. `WorkerStreamStore`：
   - 缓存 `stmtMaxSeq`、`stmtUpsertEntry`、`stmtListByTicketLimited`、`stmtListByTicketAssignmentLimited`；
   - `listEntries` 先用 `SELECT * FROM (SELECT * FROM worker_stream_entries WHERE ... ORDER BY seq DESC LIMIT ?) ORDER BY seq ASC` 拉取最后 `limit` 条（叠加内存 buffer 后再 `.slice(-limit)`）；
   - 在 `ActiveStreamBuffer` 上增加 `pendingChunks: string[]` 与 `totalChars: number`，仅在达到 `CHUNK_EMIT_THROTTLE_MS` / `flushBuffer` / `listEntries` / `scheduleTrailingFlush` 需要读取时合并进 `entry.body`；
   - `clearInMemory(ticketId)` 增加 `this.seqCounters.delete(ticketId)`。
2. `AcpClient`：
   - 为 `stdout` 流引入 `StringDecoder("utf8")` 与 `stdoutSearchOffset`，仅从上次扫描终点向后找 `\n`，解析完成后切片剩余尾巴并重置偏移；
   - `request()` 中 `idleTimeoutMs > 0` 时改为维护 `lastActivityAt = Date.now()`，定时器触发时检查 `elapsed = Date.now() - lastActivityAt`，若未到期则按剩余时间重设一次，流式通知仅更新 `lastActivityAt = Date.now()`（零 `clearTimeout`/`setTimeout` 抖动）；
   - 缓存 `allowedWorkspaceRoot` 与 `allowedReadOnlyPaths` 的 `realpathSync` 结果，避免单次会话内反复对静态根目录做同步 `stat/realpath`。

- [ ] **Step 4: Run tests to verify GREEN**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/performance-stream-and-acp.test.ts apps/server/tests/worker-live-chat.test.ts apps/server/tests/acp-driver-and-mcp.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/scheduling/worker-stream-store.ts apps/server/src/scheduling/acp-client.ts apps/server/tests/performance-stream-and-acp.test.ts
git commit -m "perf(server): optimize WorkerStreamStore SQL limit/buffering and AcpClient streaming"
```

---

### Task 5: 消除 `ProjectKnowledgeService`、`DispatcherService`、`TaskReportService`、`TaskReportDiffService` 与 `GlobalBoardService` 的磁盘重读与 N+1

**Files:**
- Modify: `apps/server/src/services/project-knowledge-service.ts:690-795, 983-1074, 1075-1275, 1590-1745`
- Modify: `apps/server/src/services/dispatcher-service.ts:2270-2315, 3650-3685`
- Modify: `apps/server/src/services/task-report-service.ts:1381-1580`
- Modify: `apps/server/src/services/task-report-diff-service.ts:530-600, 1052-1160`
- Modify: `apps/server/src/services/global-board-service.ts:190-390`
- Test: `apps/server/tests/performance-hot-endpoints.test.ts`

**Interfaces:**
- Consumes: 现有 `scanProjectKnowledge`, `linkJobsToKnowledge`, `DispatcherService.getThreadState`, `TaskReportService.getTaskReport`, `TaskReportDiffService.listChangedFiles/getFileDiff`, `GlobalBoardService.getGlobalBoard`。
- Produces:
  - `project-knowledge-service.ts`：单文件 `(realPath, mtimeMs, size)` 精确元信息缓存（上限 2000 条 LRU）+ `invalidateKnowledgeFileCache(filePath?)`，外部写盘零陈旧；`linkJobsToKnowledge` 将 `summaryText` 归一化提到内循环之外；
  - `dispatcher-service.ts`：`getThreadState` 不重复调用第二次 `linkJobsToKnowledge`，预批量查询 `tickets`/`assignments` 传入 `enrichJobWithTicketFidelity`，用 SQL `COUNT(*)` 替代全表加载 `.length`；
  - `task-report-service.ts`：`getTaskReport(projectId, taskId, workspaceRoot)` 走单任务直查路径，返回结构与 `listProjectTaskReports` 中对应条目 1:1 一致；
  - `task-report-diff-service.ts`：对不可变提交区间（`merge_commit` / `branch_diff`）的 `gitEntries` 做有界 LRU 缓存（上限 64 条），`live_worktree` 永不缓存；
  - `global-board-service.ts`：复用已有 JOIN 数据消除循环内重复 `getTicket`，先应用过滤条件再做依赖进度与重型富化。

- [ ] **Step 1: Write failing tests in `apps/server/tests/performance-hot-endpoints.test.ts`**

覆盖 4 项核心断言（含 Review Focus #1 和 #2）：
1. 同一工作区连续两次调用 `scanProjectKnowledge` 时，第 2 次对未改动文件不重复 `fs.readFileSync`；但只要用 `fs.writeFileSync` 改写其中一个 Markdown 文件的标题/Frontmatter，紧接着的第 3 次扫描**立即**反映最新标题与状态（零陈旧）。
2. `TaskReportService.getTaskReport(projectId, targetTaskId, workspaceRoot)` 在存在 10 个任务时返回结果与 `listProjectTaskReports` 找到的目标对象深相等（`toEqual`），且不再全量加载其它 9 个任务的 `scheduling_inputs` / `task_reports`。
3. `TaskReportDiffService`：对已合入提交（`merge_commit`）连续调用 `listChangedFiles` + `getFileDiff` 时命中提交区间缓存，显著减少 `git` 子进程次数；但对 `live_worktree` 修改工作区文件后再次调用 `listChangedFiles` 立即看到最新改动（绝不误命中缓存）。
4. `DispatcherService.getThreadState` 在含多个工单的项目下不再重复触发 `linkJobsToKnowledge` 两次，且返回数据结构（`deliverables`、`referencedDocs`、`compactionsCount`、`pendingEvolutionsCount`、`workerSessions`）与优化前 100% 一致。

- [ ] **Step 2: Run test to verify RED**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/performance-hot-endpoints.test.ts`
Expected: FAIL（无 `(mtimeMs, size)` 缓存导致重复 `readFileSync`，无不可变提交缓存，且 `getTaskReport` 触发全表扫描）。

- [ ] **Step 3: Implement surgical caches and N+1 elimination across the 5 services**

按上述 Interfaces 逐项最小实现，严格保留全部字段、排序、边界处理和错误码不变。

- [ ] **Step 4: Run tests to verify GREEN**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/performance-hot-endpoints.test.ts apps/server/tests/wiki-admission-and-task-reports.test.ts apps/server/tests/task-report-diff-service.test.ts apps/server/tests/global-coordinator-tools-and-recovery.test.ts apps/server/tests/mandate-fidelity.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/project-knowledge-service.ts apps/server/src/services/dispatcher-service.ts apps/server/src/services/task-report-service.ts apps/server/src/services/task-report-diff-service.ts apps/server/src/services/global-board-service.ts apps/server/tests/performance-hot-endpoints.test.ts
git commit -m "perf(server): add mtime-validated knowledge cache, immutable diff cache, and eliminate hot-path N+1"
```

---

### Task 6: 前端轮询 WS 感知降频、关闭抽屉早返回、流态更新节流与局部 1s 计时器

**Files:**
- Modify: `apps/web/src/lib/store.tsx:2248-2285, 3262-3320, 3517-3529`
- Modify: `apps/web/src/components/ExecutionInspectorDrawer.tsx:166-280, 1200-1245`
- Modify: `apps/web/src/components/ProjectDispatcherChatView.tsx:355-365, 820-848, 1713-1745`
- Modify: `apps/web/src/components/StudioGlobalDispatcherChatView.tsx:205-215, 795-820`
- Modify: `apps/web/src/components/TurnExecutionStatusCard.tsx`（在卡片内部自持活态 1s 计时显示，不驱动数千行父组件重渲染）
- Modify: `apps/web/src/components/ProjectTaskKanbanBoard.tsx:270-285, 320-395, 2285-2298`
- Test: `apps/web/tests/performance-frontend-rendering.test.tsx`

**Interfaces:**
- Consumes: `useStudio()`, `subscribeWorkerStream`, `useDelayedPresence`, `deriveTurnExecutionStatus`。
- Produces:
  - `store.tsx`：WS 已连接时全局兜底轮询从 `10_000ms` 放宽至 `45_000ms`（断线立即恢复 `10_000ms`，满足 Review Focus #4）；`refreshRuntimeAndDispatch` 仅在数据变化时替换引用与写 `localStorage`；`worker.stream` 立即派发 `workerStreamListenersRef`，但对全局 `liveWorkerActivityByTicketId` 按内容变化 + 500ms 节流合并，避免每 chunk 全应用 27 组件重渲染。
  - `ExecutionInspectorDrawer`：拆分为轻壳 `ExecutionInspectorDrawer()`（仅读取开关态与 `useDelayedPresence`，未挂载时立刻 `return null`）与主体 `ExecutionInspectorDrawerBody()`，关闭时 0 hooks、0 轮询；开启且 WS 已连接时降频抽屉兜底轮询。
  - `ProjectDispatcherChatView`：WS 已连接时将 `refreshIntervalMs` 放宽（活跃 `12_000ms` / 看板 `15_000ms` / 空闲 `30_000ms`，断线保持原 `3s/5s/8s`），且在 `knowledge`/`skills`/`preview` 子视图下暂停无关 `dispatch` 后台轮询；移除根级 1s `setNowMs` 轮询，由 `TurnExecutionStatusCard` 局部自驱 1s 已用时显示（父级仅在 `planning` 阶段设单次超时 `setTimeout`）。
  - `StudioGlobalDispatcherChatView` & `ProjectTaskKanbanBoard`：同样将 1s 秒级跳动局部化，看板根时钟仅 30s 刷新过期/时间分组，运行中卡片通过轻量 `<LiveElapsedLabel />` 单独跳秒。

- [ ] **Step 1: Write failing tests in `apps/web/tests/performance-frontend-rendering.test.tsx`**

1. 关闭状态渲染 `<ExecutionInspectorDrawer />`：断言不触发 `getProjectDispatch` / `getDispatchWorkerLogs` / `getProjectExecutionTrace` 等 HTTP 请求。
2. 在 `StudioProvider` 处于 `wsStatus === "connected"` 且注入连续 10 条同一阶段同一摘要的 `worker.stream` 帧时：`subscribeWorkerStream` 回调收到全部 10 帧，但仅订阅 `projects` 的无关组件重渲染次数 `<= 2`（远小于 10 次）。
3. 处于 `planning` / `working` 态的 `<TurnExecutionStatusCard />` 推进 fake timers 5 秒时，展示的已用时文本正常每秒递增，但父容器不发生每秒重渲染。
4. 切到 `wsStatus === "reconnecting"` 时，项目/全局兜底轮询恢复快速周期（验证 Review Focus #4）。

- [ ] **Step 2: Run test to verify RED**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/performance-frontend-rendering.test.tsx`
Expected: FAIL（`worker.stream` 触发 10 次全树重渲染、关闭抽屉仍执行内部 hook 等）。

- [ ] **Step 3: Implement frontend polling backoff, drawer early-return split, and localized clocks**

按上述 Interfaces 精准修改，确保所有 `data-testid`、文案、抽屉开合动画与 `CONSTRAINTS.md` 几何规范 100% 保持一致。

- [ ] **Step 4: Run tests to verify GREEN**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/performance-frontend-rendering.test.tsx apps/web/tests/execution-drawer-state.test.tsx apps/web/tests/execution-inspector-current-task.test.tsx apps/web/tests/message-feedback-status.test.tsx apps/web/tests/worker-live-chat-ui.test.tsx apps/web/tests/task-report-live-refresh-stability.test.tsx`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/store.tsx apps/web/src/components/ExecutionInspectorDrawer.tsx apps/web/src/components/ProjectDispatcherChatView.tsx apps/web/src/components/StudioGlobalDispatcherChatView.tsx apps/web/src/components/TurnExecutionStatusCard.tsx apps/web/src/components/ProjectTaskKanbanBoard.tsx apps/web/tests/performance-frontend-rendering.test.tsx
git commit -m "perf(web): throttle WS-connected polling, isolate 1s clocks, and early-return closed drawer"
```

---

### Task 7: 批注层 DOM 扫描从 `O(A×N)` 降至 `O(N)` 并收敛 `transitionend` 全局监听

**Files:**
- Modify: `apps/web/src/lib/report-annotation-dom.ts:310-445, 548-618`
- Modify: `apps/web/src/components/ReportInlineAnnotationLayer.tsx:171-220`
- Test: `apps/web/tests/performance-annotation-layout.test.tsx`

**Interfaces:**
- Consumes: `buildAnnotatableTextIndex`, `findQuoteRangeInContainer`, `resolveAnnotationLayouts`, `ReportInlineAnnotationLayer`.
- Produces: `findQuoteRangeInContainer(container, anchor, precomputedIndex?)` 支持复用单次构建的 `AnnotatableTextIndex`；`resolveAnnotationLayouts` 单次遍历构建索引供所有批注共享；`ReportInlineAnnotationLayer` 忽略纯配色/透明度（`color`, `background-color`, `border-color`, `opacity`, `box-shadow`, `fill`, `stroke`）的 `transitionend` 事件，且仅响应命中容器/祖先/后代的布局类过渡结束事件。

- [ ] **Step 1: Write failing tests in `apps/web/tests/performance-annotation-layout.test.tsx`**

1. 在含 20 个文本节点与 8 条批注的 DOM 容器上 spy `document.createTreeWalker`，调用 `resolveAnnotationLayouts(container, annotations)`：断言所有 8 条批注全部正确命中且 `document.createTreeWalker` 仅被调用 **1 次**（而不是 8 次）。
2. 挂载 `<ReportInlineAnnotationLayer active={true} ... />`，在外部无关按钮上派发 `propertyName: "color"` 和 `propertyName: "opacity"` 的 `transitionend` 事件，断言不触发额外 `getBoundingClientRect` / `createTreeWalker` 重算；在容器祖先上派发 `propertyName: "width"` 的 `transitionend` 事件，断言正常触发重算。

- [ ] **Step 2: Run test to verify RED**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/performance-annotation-layout.test.tsx`
Expected: FAIL（`createTreeWalker` 被调用 8 次，且无关按钮 `color` `transitionend` 触发了重算）。

- [ ] **Step 3: Implement shared index in `report-annotation-dom.ts` and filtered `transitionend` in `ReportInlineAnnotationLayer.tsx`**

1. 在 `report-annotation-dom.ts` 中为 `findBestMatchInRoot` 和 `findQuoteRangeInContainer` 增加可选参数 `precomputedRootIndex?: AnnotatableTextIndex`，当搜索根节点与容器一致时直接复用；在 `resolveAnnotationLayouts` 顶部只调用一次 `buildAnnotatableTextIndex(container)`（当存在需要 quote 匹配的批注时）并传入每个批注查找。
2. 在 `ReportInlineAnnotationLayer.tsx` 中添加布局过渡过滤：跳过 `COSMETIC_TRANSITION_PROPERTIES`（`color`, `background-color`, `border-color`, `outline-color`, `opacity`, `box-shadow`, `fill`, `stroke`, `text-decoration-color`），且跳过与 `container` 无祖先/后代关系的无关节点事件。

- [ ] **Step 4: Run tests to verify GREEN**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/performance-annotation-layout.test.tsx apps/web/tests/report-annotations-ui.test.tsx`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/report-annotation-dom.ts apps/web/src/components/ReportInlineAnnotationLayer.tsx apps/web/tests/performance-annotation-layout.test.tsx
git commit -m "perf(web): share annotation text index across quotes and filter cosmetic transitionend"
```

---

### Task 8: 前端代码分割（Vite `manualChunks` + 重型二级视图 `React.lazy` 按需加载）

**Files:**
- Modify: `apps/web/vite.config.ts:61-96`
- Modify: `apps/web/src/components/AppShell.tsx:55-82, 2750-2785`
- Modify: `apps/web/src/components/ProjectDispatcherChatView.tsx:130-150, 2730-2860`
- Test: `apps/web/tests/performance-bundle-splitting.test.ts`

**Interfaces:**
- Consumes: `AppShell`、`ProjectDispatcherChatView`、Vite Rollup 构建。
- Produces: 拆分后的生产构建产物（`vendor-react`、`vendor-markdown` 独立 chunk，以及设置中心/创作台/治理节点/任务报告/项目知识库/看板/能力库/预览视图按需分包），主入口 chunk 显著瘦身，且全套 Web 单元/集成测试与实机验收零回归。

- [ ] **Step 1: Write failing test in `apps/web/tests/performance-bundle-splitting.test.ts`**

校验两项不依赖在 Vitest 内重复构建的静态与产物断言：
1. 读取 `apps/web/vite.config.ts`、`apps/web/src/components/AppShell.tsx`、`apps/web/src/components/ProjectDispatcherChatView.tsx`，断言已配置 `manualChunks` 且非首屏重视图使用 `lazy(() => import(...))`；
2. 若 `apps/web/dist/assets` 已存在（构建后），断言存在 `>= 4` 个 `.js` chunk 且主入口 `index-*.js` 体积 `< 1.6 MB`（基线为单包 `2.36 MB`）。

- [ ] **Step 2: Run test to verify RED**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/performance-bundle-splitting.test.ts`
Expected: FAIL（当前 `vite.config.ts` 无 `manualChunks` 且 `dist/assets` 仅 1 个 2.36 MB `.js` 文件）。

- [ ] **Step 3: Configure `manualChunks` in `vite.config.ts` and `React.lazy` + `<Suspense>` in `AppShell.tsx` / `ProjectDispatcherChatView.tsx`**

1. 在 `apps/web/vite.config.ts` 配置 `build.rollupOptions.output.manualChunks` 拆分 `vendor-react`、`vendor-markdown`、`vendor-fonts`。
2. 对重型非首屏视图使用 `React.lazy` 并包裹极简零布局跳动 `<Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>`：
   - `AppShell.tsx`：`StudioSettingsView`、`GameCreatorStudioView`、`NodesAndGovernanceView`、`CapabilitiesView`、`UsersRbacView`、`WorkflowsView`、`DiscussionsView`、`DashboardView`、`BoardView`、`ChatsView`、`QuickTriageView`；
   - `ProjectDispatcherChatView.tsx`：`ProjectTaskReportsView`、`ProjectKnowledgeBaseView`、`ProjectTaskKanbanBoard`、`ProjectCapabilitiesView`、`ProjectPreviewView`、`ProjectWorkerLiveSessionView`。
3. 跑全套 `apps/web/tests/`，确认所有同步/异步渲染测试 100% 通过（若个别既有测试对某视图存在同步 DOM 断言且无法异步等待，再评估调整或保留该视图同步加载，确保 0 回归）。

- [ ] **Step 4: Run full Web test suite + build to verify GREEN**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build -w @gamestudio/web && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/`
Expected: PASS（全量前端测试 0 失败，且 `dist/assets` 拆出多个按需 chunk、首屏主包体积显著下降）。

- [ ] **Step 5: Commit**

```bash
git add apps/web/vite.config.ts apps/web/src/components/AppShell.tsx apps/web/src/components/ProjectDispatcherChatView.tsx apps/web/tests/performance-bundle-splitting.test.ts
git commit -m "perf(web): add Vite manualChunks and React.lazy splitting for secondary views"
```

---

### Final Verification Gate（全仓终验与前后实测对比）

- [ ] **Step 1: 全仓构建、类型检查与全量自动化测试**

```bash
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio node scripts/check-migrations.mjs && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio node scripts/sync-versions.mjs --check && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test
```
Expected: 全仓 0 error、0 failed tests。

- [ ] **Step 2: 零 Mock 真实服务端 + 无头 Chromium UI 几何与控制台验收**

```bash
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run verify:ui-real
```
Expected: 0 console errors、桌面三栏几何与 Light/Dark 视觉无回归。

- [ ] **Step 3: 对比前后实测指标**

汇总并对比：首屏主 JS 包体积变化（基线 `2.36 MB`）、`EXPLAIN QUERY PLAN` 命中索引、异步门禁事件循环响应、以及重启本地服务后的空转 CPU/内存变化（如需重启本地守护进程，先征得确认或按需同步）。
