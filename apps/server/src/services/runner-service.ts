import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  RunnerArchSchema,
  RunnerOsSchema,
  RunnerSchema,
  RunnerStatusSchema,
  type Runner,
  type RunnerArch,
  type RunnerOs,
} from "@gamestudio/protocol";
import {
  ServiceError,
  assertFound,
  parseJson,
  parseWithSchema,
  stringifyJson,
} from "./json-helpers.js";

const RegisterRunnerPayloadSchema = RunnerSchema.omit({
  id: true,
  status: true,
  lastHeartbeatAt: true,
});

export interface RegisterRunnerPayload {
  name: string;
  os: RunnerOs;
  arch: RunnerArch;
  adapterType?: string;
  installedAgents: string[];
  capabilities?: string[];
  maxConcurrentRuns?: number;
  resourcePools?: Record<string, number>;
  artifactsRoot?: string | null;
  cacheRoot?: string | null;
}

export interface RunnerHeartbeatMetrics {
  cpuLoad?: number;
  freeMemoryBytes?: number;
  freeDiskBytes?: number;
  activeRunIds?: string[];
  heldLeaseTokens?: string[];
  ts?: number;
}

interface RunnerRow {
  id: string;
  name: string;
  os: string;
  arch: string;
  adapter_type: string;
  status: string;
  installed_agents_json: string;
  capabilities_json: string;
  max_concurrent_runs: number;
  resource_pools_json: string;
  artifacts_root: string | null;
  cache_root: string | null;
  last_heartbeat_at: number | null;
}

function mapRunnerRow(row: RunnerRow): Runner {
  return {
    id: row.id,
    name: row.name,
    os: RunnerOsSchema.parse(row.os),
    arch: RunnerArchSchema.parse(row.arch),
    adapterType: row.adapter_type,
    status: RunnerStatusSchema.parse(row.status),
    installedAgents: parseJson<string[]>(row.installed_agents_json, []),
    capabilities: parseJson<string[]>(row.capabilities_json, []),
    maxConcurrentRuns: row.max_concurrent_runs,
    resourcePools: parseJson<Record<string, number>>(row.resource_pools_json, {}),
    artifactsRoot: row.artifacts_root,
    cacheRoot: row.cache_root,
    lastHeartbeatAt: row.last_heartbeat_at,
  };
}

/** Runner 执行节点注册、心跳保活与离线超时检测服务 */
export class RunnerService {
  constructor(private readonly db: Database.Database) {}

  registerRunner(runnerTokenId: string, payload: RegisterRunnerPayload): Runner {
    const tokenRow = assertFound(
      this.db
        .prepare(
          "SELECT id, runner_id, revoked_at FROM runner_tokens WHERE id = ? LIMIT 1",
        )
        .get(runnerTokenId) as
        | { id: string; runner_id: string | null; revoked_at: number | null }
        | undefined,
      `Runner token '${runnerTokenId}' not found`,
      "RUNNER_TOKEN_NOT_FOUND",
    );

    if (tokenRow.revoked_at !== null) {
      throw new ServiceError(
        `Runner token '${runnerTokenId}' has been revoked`,
        403,
        "RUNNER_TOKEN_REVOKED",
      );
    }

    const data = parseWithSchema(
      RegisterRunnerPayloadSchema,
      payload,
      "INVALID_RUNNER_PAYLOAD",
    );
    const now = Date.now();

    const runnerId = this.db.transaction(() => {
      const existingRunner = tokenRow.runner_id
        ? (this.db
            .prepare("SELECT id FROM runners WHERE id = ? LIMIT 1")
            .get(tokenRow.runner_id) as { id: string } | undefined)
        : undefined;

      if (existingRunner) {
        this.db
          .prepare(
            `UPDATE runners SET
               name = ?, os = ?, arch = ?, adapter_type = ?, status = 'online',
               installed_agents_json = ?, capabilities_json = ?,
               max_concurrent_runs = ?, resource_pools_json = ?,
               artifacts_root = ?, cache_root = ?, last_heartbeat_at = ?
             WHERE id = ?`,
          )
          .run(
            data.name,
            data.os,
            data.arch,
            data.adapterType,
            stringifyJson(data.installedAgents),
            stringifyJson(data.capabilities),
            data.maxConcurrentRuns,
            stringifyJson(data.resourcePools),
            data.artifactsRoot,
            data.cacheRoot,
            now,
            existingRunner.id,
          );
        return existingRunner.id;
      }

      const newId = crypto.randomUUID();
      this.db
        .prepare(
          `INSERT INTO runners (
             id, name, os, arch, adapter_type, status,
             installed_agents_json, capabilities_json, max_concurrent_runs,
             resource_pools_json, artifacts_root, cache_root, last_heartbeat_at
           )
           VALUES (?, ?, ?, ?, ?, 'online', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          newId,
          data.name,
          data.os,
          data.arch,
          data.adapterType,
          stringifyJson(data.installedAgents),
          stringifyJson(data.capabilities),
          data.maxConcurrentRuns,
          stringifyJson(data.resourcePools),
          data.artifactsRoot,
          data.cacheRoot,
          now,
        );

      this.db
        .prepare("UPDATE runner_tokens SET runner_id = ? WHERE id = ?")
        .run(newId, runnerTokenId);

      return newId;
    })();

    return this.requireRunnerById(runnerId);
  }

  recordHeartbeat(
    runnerId: string,
    metrics: RunnerHeartbeatMetrics = {},
  ): Runner {
    this.requireRunnerById(runnerId);
    const heartbeatAt =
      typeof metrics.ts === "number" && Number.isFinite(metrics.ts)
        ? Math.trunc(metrics.ts)
        : Date.now();

    this.db
      .prepare(
        "UPDATE runners SET status = 'online', last_heartbeat_at = ? WHERE id = ?",
      )
      .run(heartbeatAt, runnerId);

    return this.requireRunnerById(runnerId);
  }

  /** 将超过宽限期未心跳的 Runner 标记为 offline，返回本次新离线 runnerId 列表 */
  markStaleRunnersOffline(graceMs: number, nowMs = Date.now()): string[] {
    if (!Number.isFinite(graceMs) || graceMs < 0) {
      throw new ServiceError(
        "graceMs must be a non-negative finite number",
        400,
        "INVALID_GRACE_MS",
      );
    }

    const cutoff = nowMs - graceMs;

    return this.db.transaction(() => {
      const staleRows = this.db
        .prepare(
          `SELECT id FROM runners
           WHERE status != 'offline'
             AND (last_heartbeat_at IS NULL OR last_heartbeat_at < ?)`,
        )
        .all(cutoff) as Array<{ id: string }>;

      if (staleRows.length === 0) {
        return [];
      }

      const updateStmt = this.db.prepare(
        "UPDATE runners SET status = 'offline' WHERE id = ?",
      );
      for (const row of staleRows) {
        updateStmt.run(row.id);
      }

      return staleRows.map((row) => row.id);
    })();
  }

  listRunners(): Runner[] {
    const rows = this.db
      .prepare("SELECT * FROM runners ORDER BY name ASC, id ASC")
      .all() as RunnerRow[];
    return rows.map(mapRunnerRow);
  }

  getRunnerById(id: string): Runner | null {
    const row = this.db
      .prepare("SELECT * FROM runners WHERE id = ? LIMIT 1")
      .get(id) as RunnerRow | undefined;
    return row ? mapRunnerRow(row) : null;
  }

  private requireRunnerById(id: string): Runner {
    const row = this.db
      .prepare("SELECT * FROM runners WHERE id = ? LIMIT 1")
      .get(id) as RunnerRow | undefined;
    return mapRunnerRow(
      assertFound(row, `Runner '${id}' not found`, "RUNNER_NOT_FOUND"),
    );
  }
}
