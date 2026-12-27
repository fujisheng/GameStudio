import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DAY_MS } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Phase 1A: board projection (zero duplicate cards), Gantt timeline, cascade reschedule & global board fusion", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-board-tl-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "board-tl-secret-0123456789abcdef",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      { runtimeDriver: new FakeAcpDriver(), deferBackgroundStart: true },
    );
    cleanups.push(() => server.close());
    const login = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: { slug: "board-proj", name: "看板时间线项目", engineType: "web" },
    });
    const projectId = projRes.json().project.id as string;
    return { server, cookie, projectId, ownerMemberId: login.json().memberId as string };
  }

  it("embeds linked tickets without duplicate cards, toggles expandLinkedTickets, and fuses global board", async () => {
    const { server, cookie, projectId, ownerMemberId } = await bootServer();
    const now = Date.now();

    const itemRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie },
      payload: {
        title: "重构背包 UI",
        itemType: "feature",
        ownerMemberId,
        startAt: now,
        dueAt: now + 2 * DAY_MS,
      },
    });
    const itemId = itemRes.json().item.id as string;

    // Seed 1 linked ticket + 1 standalone ticket in both scheduling_tickets & orca_worker_jobs
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status, workspace_mode,
           provider_id, item_id, owner_member_id, created_at, updated_at
         ) VALUES
           ('tkt-linked', ?, '背包子工单', '写组件', '开发', 'running', 'isolated_worktree', 'antigravity', ?, ?, ?, ?),
           ('tkt-solo', ?, '独立热修', '修崩溃', '开发', 'queued', 'isolated_worktree', 'antigravity', NULL, ?, ?, ?)`,
      )
      .run(projectId, itemId, ownerMemberId, now, now, projectId, ownerMemberId, now, now);
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, orca_environment, task_title, role_label, agent_id,
           worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status,
           item_id, owner_member_id, created_at, updated_at
         ) VALUES
           ('tkt-linked', ?, 'local', '背包子工单', '开发', 'antigravity', 'isolated_worktree', '写组件', '[]', 1, 'running', ?, ?, ?, ?),
           ('tkt-solo', ?, 'local', '独立热修', '开发', 'antigravity', 'isolated_worktree', '修崩溃', '[]', 1, 'queued', NULL, ?, ?, ?)`,
      )
      .run(projectId, itemId, ownerMemberId, now, now, projectId, ownerMemberId, now, now);

    // Default board projection: zero duplicates (1 work_item + 1 standalone_ticket)
    const boardRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/board`,
      headers: { cookie },
    });
    expect(boardRes.statusCode).toBe(200);
    const board = boardRes.json();
    expect(board.summary.workItemCount).toBe(1);
    expect(board.summary.standaloneTicketCount).toBe(1);
    expect(board.entries.find((e: { kind: string; id: string }) => e.id === "tkt-linked")?.kind).toBeUndefined();
    const wiEntry = board.entries.find((e: { kind: string; id: string }) => e.id === itemId);
    expect(wiEntry.linkedTickets.map((j: { id: string }) => j.id)).toEqual(["tkt-linked"]);

    // expandLinkedTickets=true shows linked ticket as extra standalone card
    const expandedRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/board?expandLinkedTickets=true`,
      headers: { cookie },
    });
    expect(expandedRes.json().summary.standaloneTicketCount).toBe(2);

    // Global board fuses work_item + standalone_ticket with zero duplicate for tkt-linked
    const globalRes = await server.app.inject({
      method: "GET",
      url: "/api/dispatch/global/board",
      headers: { cookie },
    });
    expect(globalRes.statusCode).toBe(200);
    const tasks = globalRes.json().tasks as Array<{ id: string; entryKind?: string }>;
    expect(tasks.some((t) => t.id === itemId && t.entryKind === "work_item")).toBe(true);
    expect(tasks.some((t) => t.id === "tkt-solo" && t.entryKind === "standalone_ticket")).toBe(true);
    expect(tasks.some((t) => t.id === "tkt-linked")).toBe(false);

    // memberFilter=unclaimed matches only our unclaimed work item
    const unclaimedRes = await server.app.inject({
      method: "GET",
      url: "/api/dispatch/global/board?memberFilter=unclaimed",
      headers: { cookie },
    });
    expect(unclaimedRes.json().tasks.map((t: { id: string }) => t.id)).toEqual([itemId]);
  });

  it("computes Gantt bars, unscheduled tray, link violations, and cascades batch rescheduling", async () => {
    const { server, cookie, projectId, ownerMemberId } = await bootServer();
    const base = Date.UTC(2026, 5, 1, 0, 0, 0);

    const i1 = (
      await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/work-items`,
        headers: { cookie },
        payload: { title: "设计", ownerMemberId, startAt: base, dueAt: base + 2 * DAY_MS },
      })
    ).json().item;
    const i2 = (
      await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/work-items`,
        headers: { cookie },
        payload: { title: "开发", ownerMemberId, startAt: base + 3 * DAY_MS, dueAt: base + 5 * DAY_MS },
      })
    ).json().item;
    const i3 = (
      await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/work-items`,
        headers: { cookie },
        payload: { title: "完全未排期", ownerMemberId },
      })
    ).json().item;

    await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${i2.id}/dependencies`,
      headers: { cookie },
      payload: { dependsOnItemId: i1.id, depType: "finish_to_start" },
    });

    const tlRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/board/timeline`,
      headers: { cookie },
    });
    expect(tlRes.statusCode).toBe(200);
    expect(tlRes.json().rows.map((r: { id: string }) => r.id).sort()).toEqual([i1.id, i2.id].sort());
    expect(tlRes.json().unscheduledRows.map((r: { id: string }) => r.id)).toEqual([i3.id]);
    expect(tlRes.json().links).toHaveLength(1);
    expect(tlRes.json().links[0].violated).toBe(false);

    // Move i1 forward by +2 days with cascadeDownstream=true -> i2 shifts +2 days too
    const shiftRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/board/timeline/batch`,
      headers: { cookie },
      payload: {
        cascadeDownstream: true,
        updates: [
          {
            itemId: i1.id,
            expectedVersion: i1.version,
            startAt: base + 2 * DAY_MS,
            dueAt: base + 4 * DAY_MS,
          },
        ],
      },
    });
    expect(shiftRes.statusCode).toBe(200);
    expect(shiftRes.json().cascadedCount).toBe(1);
    const updatedI2 = (shiftRes.json().updatedItems as Array<{ id: string; startAt: number }>).find(
      (x) => x.id === i2.id,
    );
    expect(updatedI2?.startAt).toBe(base + 5 * DAY_MS);

    // Stale expectedVersion -> 409
    const conflictRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/board/timeline/batch`,
      headers: { cookie },
      payload: {
        updates: [{ itemId: i1.id, expectedVersion: i1.version, startAt: base, dueAt: base + DAY_MS }],
      },
    });
    expect(conflictRes.statusCode).toBe(409);

    // Feature flag toggle persisted in studio settings
    const patchFlags = await server.app.inject({
      method: "PATCH",
      url: "/api/studio/settings",
      headers: { cookie },
      payload: {
        orgSettings: {
          featureFlags: { org_gantt_view_v1: false },
          autoCreateItemForL1Tickets: true,
        },
      },
    });
    expect(patchFlags.statusCode).toBe(200);
    expect(patchFlags.json().settings.orgSettings.featureFlags.org_gantt_view_v1).toBe(false);
    expect(patchFlags.json().settings.orgSettings.featureFlags.org_work_items_board_v1).toBe(true);
    expect(patchFlags.json().settings.orgSettings.autoCreateItemForL1Tickets).toBe(true);

    const flagsRes = await server.app.inject({
      method: "GET",
      url: "/api/org/feature-flags",
      headers: { cookie },
    });
    expect(flagsRes.json().featureFlags.org_gantt_view_v1).toBe(false);
  });

  it("hydrates lifecycle/report/plan summaries, persists lifecycleStage, syncs onTicketChanged, fixes goal_md and WI-N search, binds expanded plans, and deduplicates decisions", async () => {
    const { server, cookie, projectId, ownerMemberId } = await bootServer();
    const now = Date.now();

    // Create work item
    const wiRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie },
      payload: {
        title: "重构战斗反馈",
        ownerMemberId,
        progressMode: "auto_tickets",
      },
    });
    expect(wiRes.statusCode).toBe(201);
    const wi = wiRes.json().item as { id: string; number: number; version: number };

    // Bug #2: search matches both WI-N and #N
    const searchWiRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/work-items?q=WI-${wi.number}`,
      headers: { cookie },
    });
    expect(searchWiRes.json().items.map((x: { id: string }) => x.id)).toEqual([wi.id]);
    const searchHashRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/work-items?q=%23${wi.number}`,
      headers: { cookie },
    });
    expect(searchHashRes.json().items.map((x: { id: string }) => x.id)).toEqual([wi.id]);

    // Manual transition persists lifecycleStage='reviewing'
    const transRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${wi.id}/transition`,
      headers: { cookie },
      payload: {
        expectedVersion: wi.version,
        toStatus: "in_progress",
        lifecycleStage: "reviewing",
      },
    });
    expect(transRes.statusCode).toBe(200);
    expect(transRes.json().item.lifecycleStage).toBe("reviewing");

    // Seed explore_plan + ticket + report + open annotation + trace event
    const planId = "plan-wi-1";
    server.db
      .prepare(
        `INSERT INTO explore_plans (
           id, project_id, status, lane, title, summary, plan_json, expanded_ticket_ids_json, created_at, updated_at
         ) VALUES (?, ?, 'expanded', 'L3_tech_explore', '反馈方案', '顿帧参数方案', '{}', '["tkt-wi-1"]', ?, ?)`,
      )
      .run(planId, projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, item_id, explore_plan_id, branch_name, merge_commit_sha,
           title, mandate, role_label, status, workspace_mode, provider_id, created_at, updated_at
         ) VALUES ('tkt-wi-1', ?, ?, ?, 'feat/hit', 'abc1234', '反馈工单', '调优', '开发', 'ready_to_merge', 'isolated_worktree', 'antigravity', ?, ?)`,
      )
      .run(projectId, wi.id, planId, now, now);
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, orca_environment, task_title, role_label, agent_id,
           worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status,
           item_id, created_at, updated_at
         ) VALUES ('tkt-wi-1', ?, 'local', '反馈工单', '开发', 'antigravity', 'isolated_worktree', '调优', '[]', 1, 'running', ?, ?, ?)`,
      )
      .run(projectId, wi.id, now, now);
    server.db
      .prepare(
        `INSERT INTO task_reports (
           task_id, project_id, title, role_label, source, report_type,
           executive_summary, decisions_json, technical_choices_json,
           architecture_json, implementation_json, outcome_json, typed_data_json,
           process_artifacts_json, wiki_docs_updated_json, created_at, updated_at
         ) VALUES ('tkt-wi-1', ?, '反馈报告', '开发', 'structured', 'engineering_feature', '完成顿帧', '[]', '[]', '{}', '{}', '{}', '{}', '[]', '[]', ?, ?)`,
      )
      .run(projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO report_annotations (
           id, project_id, target_kind, target_key, target_title, kind, status, comment_md, created_at, updated_at
         ) VALUES ('ann-1', ?, 'task_report', 'tkt-wi-1', '反馈报告', 'issue', 'open', '补充对比', ?, ?)`,
      )
      .run(projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO dispatch_execution_events (
           id, project_id, job_id, kind, from_node_id, to_node_id, actor_role, title, detail_md, status, payload_json, created_at
         ) VALUES ('ev-wi-1', ?, 'tkt-wi-1', 'worker_started', 'coordinator', 'worker:tkt-wi-1', '开发', '启动调优工单', '', 'running', '{}', ?)`,
      )
      .run(projectId, now);

    // Trigger onTicketChanged when all tickets merged (default no auto-close -> reviewing + 95%)
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merged' WHERE id = 'tkt-wi-1'")
      .run();
    server.db
      .prepare("UPDATE orca_worker_jobs SET status = 'done' WHERE id = 'tkt-wi-1'")
      .run();
    server.ctx.workItemService.onTicketChanged("tkt-wi-1");

    const listRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie },
    });
    const hydrated = listRes.json().items.find((x: { id: string }) => x.id === wi.id);
    expect(hydrated.lifecycleStage).toBe("reviewing");
    expect(hydrated.progressPct).toBe(95);
    expect(hydrated.reportCount).toBe(1);
    expect(hydrated.latestReportId).toBe("tkt-wi-1");
    expect(hydrated.latestReportType).toBe("engineering_feature");
    expect(hydrated.hasPlan).toBe(true);
    expect(hydrated.explorePlanIds).toEqual([planId]);
    expect(hydrated.openAnnotationCount).toBe(1);
    expect(hydrated.linkedTickets[0]).toMatchObject({
      id: "tkt-wi-1",
      explorePlanId: planId,
      branchName: "feat/hit",
      mergeCommitSha: "abc1234",
      hasReport: true,
    });

    const detailRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/work-items/${wi.id}?includeDiff=true`,
      headers: { cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = detailRes.json();
    expect(detail.linkedReports).toHaveLength(1);
    expect(detail.linkedReports[0].taskId).toBe("tkt-wi-1");
    expect(detail.linkedExplorePlans).toHaveLength(1);
    expect(detail.linkedExplorePlans[0].id).toBe(planId);
    expect(detail.traceSummary).toMatchObject({
      totalEvents: 1,
      ticketCount: 1,
      latestEventTitle: "启动调优工单",
    });
    expect(Array.isArray(detail.diffSummaries)).toBe(true);

    // Bug #1: convertLegacyDagTaskToWorkItem uses tasks.description (no goal_md 500 error)
    server.db
      .prepare(
        `INSERT INTO tasks (id, project_id, title, description, task_type, priority, creator_member_id, status, created_at, updated_at)
         VALUES ('dag-fix-1', ?, '历史 DAG 任务', '来自 description 字段', 'code', 'p1', ?, 'backlog', ?, ?)`,
      )
      .run(projectId, ownerMemberId, now, now);
    const convRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/from-dag-task/dag-fix-1`,
      headers: { cookie },
    });
    expect(convRes.statusCode).toBe(201);
    expect(convRes.json().item.descriptionMd).toBe("来自 description 字段");

    // createExpandedPlanTickets links item_id & work_item_links(kind='explore_plan')
    const wi2Res = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie },
      payload: { title: "展开方案宿主", ownerMemberId },
    });
    const wi2 = wi2Res.json().item as { id: string; version: number };
    const plan2 = {
      id: "plan-expand-2",
      projectId,
      status: "ready" as const,
      lane: "L3_tech_explore" as const,
      title: "展开测试",
      summary: "摘要",
      proposalMd: "",
      goals: [],
      nonGoals: [],
      lockedDecisions: [],
      defaultAssumptions: [],
      openQuestions: [],
      acceptanceCriteria: [],
      visualAnchorRefs: [],
      tasks: [],
      revisions: [],
      expandedTicketIds: [],
      createdAt: now,
      updatedAt: now,
    };
    server.db
      .prepare(
        `INSERT INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
         VALUES ('wil-ep-test', ?, 'explore_plan', ?, '{}', ?)`,
      )
      .run(wi2.id, plan2.id, now);
    const createdTickets = server.schedulingOrchestrator.engine.createExpandedPlanTickets(
      projectId,
      plan2,
      [
        {
          primary: {
            key: "task-1",
            title: "子工单 1",
            goal: "完成实现",
            taskType: "coding",
            roleLabel: "开发",
            executionGranularity: "standard",
            selected: true,
            targetFiles: [],
            acceptanceCriteria: [],
            dependsOnKeys: [],
          },
          substeps: [],
          dependsOnKeys: [],
        },
      ],
      () => ({
        contractId: "sc-1",
        lane: "L3_tech_explore",
        verificationDomain: "objective",
        title: "子工单 1",
        text: "完成实现",
        goals: ["完成实现"],
        nonGoals: [],
        defaultAssumptions: [],
        targetFiles: [],
        visualAnchorRefs: [],
        acceptanceCriteria: [],
        sourcePlanId: plan2.id,
      }),
    );
    expect(createdTickets[0]?.itemId).toBe(wi2.id);

    // askHumanOnWorkItem backfills dispatchMessageId from pending decision card, and onDecisionResolved clears it
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES ('dm-wi-dedup', ?, 'dispatcher', 'decision_card', '请确认', ?, 'pending_decision', ?)`,
      )
      .run(
        projectId,
        JSON.stringify({ title: "确认方案", question: "用哪个？", workerJobId: createdTickets[0]!.id }),
        now,
      );
    const asked = server.ctx.workItemService.askHumanOnWorkItem(
      projectId,
      wi2.id,
      { expectedVersion: wi2.version, question: "确认方案？", options: [] },
      { memberId: ownerMemberId },
    );
    expect(asked.needsYouPayload?.dispatchMessageId).toBe("dm-wi-dedup");

    server.ctx.workItemService.onDecisionResolved({
      projectId,
      messageId: "dm-wi-dedup",
      choice: "确认",
      freeText: null,
      summary: "确认",
    });
    const afterResolve = server.ctx.workItemService.getWorkItem(projectId, wi2.id)!;
    expect(afterResolve.status).toBe("in_progress");
    expect(afterResolve.needsYouPayload).toBeNull();
  });
});
