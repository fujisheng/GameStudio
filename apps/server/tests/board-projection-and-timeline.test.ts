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
});
