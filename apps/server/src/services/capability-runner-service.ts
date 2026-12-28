import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  CapabilityDoctorReportSchema,
  CapabilityInspectorViewerSchema,
  CapabilityRunRequestSchema,
  CapabilityRunResultSchema,
  type CapabilityDoctorReport,
  type CapabilityRunArtifact,
  type CapabilityRunRequest,
  type CapabilityRunResult,
  type Skill,
} from "@gamestudio/protocol";
import { ServiceError, parseWithSchema } from "./json-helpers.js";
import {
  ensureProjectGitExcludeEntries,
  resolveProjectGamestudioSubdir,
} from "./gamestudio-paths.js";
import type { SkillService } from "./skill-service.js";

const execFileAsync = promisify(execFile);

const EXTERNAL_TMPDIR =
  process.env.TMPDIR?.trim() || os.tmpdir();

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,96}$/i;
const SAFE_ACTION_RE = /^[a-z0-9][a-z0-9._-]{0,64}$/i;
const SAFE_RUN_ID_RE = /^caprun-[a-f0-9]{12,24}$/;

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".cs": "text/plain; charset=utf-8",
  ".ts": "text/plain; charset=utf-8",
  ".py": "text/plain; charset=utf-8",
  ".shader": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
};

function resolveRepoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../../.."),
    path.resolve(here, "../../../../.."),
    process.cwd(),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "scripts", "capabilities", "gs-cap.mjs"))) {
      return dir;
    }
  }
  return candidates[0];
}

export interface SlashCommandCatalogEntry {
  slashCommand: string;
  aliases: string[];
  slug: string;
  skillId: string;
  name: string;
  description: string;
  ownerRole: Skill["ownerRole"];
  engineRole: Skill["engineRole"];
  engines: Skill["engines"];
  defaultActionId: string | null;
  cuiSpec: NonNullable<Skill["cuiSpec"]>;
  cliSpec: Skill["cliSpec"];
  uiSpec: Skill["uiSpec"];
}

export interface CapabilityRunnerServiceOptions {
  runsRoot?: string;
  resolveProjectWorkspaceRoot?: (projectId: string) => string | null;
  listProjectWorkspaceRoots?: () => string[];
}

export class CapabilityRunnerService {
  private readonly repoRoot: string;
  private readonly gsCapScript: string;
  private readonly runsRoot: string;
  private readonly resolveProjectWorkspaceRoot?: (
    projectId: string,
  ) => string | null;
  private readonly listProjectWorkspaceRoots?: () => string[];
  private readonly runDirById = new Map<string, string>();

  constructor(
    private readonly skillService: SkillService,
    options?: CapabilityRunnerServiceOptions,
  ) {
    this.repoRoot = resolveRepoRoot();
    this.gsCapScript = path.join(this.repoRoot, "scripts", "capabilities", "gs-cap.mjs");
    const defaultArtifactsRuns = path.join(
      this.repoRoot,
      "artifacts",
      "capability-runs",
    );
    this.runsRoot = options?.runsRoot ?? defaultArtifactsRuns;
    this.resolveProjectWorkspaceRoot = options?.resolveProjectWorkspaceRoot;
    this.listProjectWorkspaceRoots = options?.listProjectWorkspaceRoots;
  }

  private rememberRunDir(runId: string, outDir: string): void {
    if (this.runDirById.size >= 500) {
      const oldest = this.runDirById.keys().next().value;
      if (oldest) {
        this.runDirById.delete(oldest);
      }
    }
    this.runDirById.set(runId, outDir);
  }

  /** Run `gs-cap doctor --json` safely and return typed environment + per-pack readiness report */
  async getDoctorReport(slug?: string): Promise<CapabilityDoctorReport> {
    if (slug && !SAFE_SLUG_RE.test(slug)) {
      throw new ServiceError(`Invalid capability slug '${slug}'`, 400, "INVALID_CAPABILITY_SLUG");
    }
    const args = [this.gsCapScript, "doctor", ...(slug ? [slug] : []), "--json"];
    const { stdout } = await execFileAsync(process.execPath, args, {
      cwd: this.repoRoot,
      timeout: 15_000,
      windowsHide: true,
      env: { ...process.env, TMPDIR: EXTERNAL_TMPDIR },
    });
    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout.trim());
    } catch (err) {
      throw new ServiceError(
        `Capability doctor returned invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
        502,
        "CAPABILITY_DOCTOR_INVALID_OUTPUT",
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new ServiceError(
        "Capability doctor returned unexpected JSON payload",
        502,
        "CAPABILITY_DOCTOR_INVALID_OUTPUT",
      );
    }
    const obj = parsed as Record<string, unknown>;
    return CapabilityDoctorReportSchema.parse({
      checkedAt: typeof obj.checkedAt === "number" ? obj.checkedAt : Date.now(),
      hostTools: Array.isArray(obj.hostTools) ? obj.hostTools : [],
      packs: Array.isArray(obj.packs) ? obj.packs : [],
    });
  }

  /** List all active CUI slash commands for project (or global studio) */
  listSlashCommands(projectId?: string): SlashCommandCatalogEntry[] {
    const skills = this.skillService.listSkillsForProject(projectId);
    const seen = new Set<string>();
    const out: SlashCommandCatalogEntry[] = [];
    for (const sk of skills) {
      if (sk.status && sk.status !== "active") continue;
      if (!sk.cuiSpec?.slashCommand) continue;
      if (seen.has(sk.slug)) continue;
      seen.add(sk.slug);
      out.push({
        slashCommand: sk.cuiSpec.slashCommand,
        aliases: sk.cuiSpec.aliases ?? [],
        slug: sk.slug,
        skillId: sk.id,
        name: sk.name,
        description: sk.description,
        ownerRole: sk.ownerRole ?? null,
        engineRole: sk.engineRole ?? null,
        engines: sk.engines ?? [],
        defaultActionId: sk.cliSpec?.actions?.[0]?.id ?? null,
        cuiSpec: sk.cuiSpec,
        cliSpec: sk.cliSpec ?? null,
        uiSpec: sk.uiSpec ?? null,
      });
    }
    return out.sort((a, b) => a.slashCommand.localeCompare(b.slashCommand));
  }

  /** Execute a declared capability CLI action safely, enforcing approval gates and external storage */
  async runAction(
    slug: string,
    rawInput: unknown,
  ): Promise<CapabilityRunResult> {
    if (!SAFE_SLUG_RE.test(slug)) {
      throw new ServiceError(`Invalid capability slug '${slug}'`, 400, "INVALID_CAPABILITY_SLUG");
    }
    const input: CapabilityRunRequest = parseWithSchema(
      CapabilityRunRequestSchema,
      rawInput ?? {},
      "INVALID_CAPABILITY_RUN_INPUT",
    );
    if (!SAFE_ACTION_RE.test(input.actionId)) {
      throw new ServiceError(
        `Invalid capability action '${input.actionId}'`,
        400,
        "INVALID_CAPABILITY_ACTION",
      );
    }

    const matchedSkills = this.skillService.getSkillsBySlugs([slug], input.projectId);
    const skill = matchedSkills[0];
    const actionSpec = skill?.cliSpec?.actions?.find((a) => a.id === input.actionId);

    // Enforce pre-spend cost estimate gate for Tier 3 paid actions
    if (actionSpec?.requiresApproval === "cost_estimate" && !input.approvedCost) {
      const estimatedCostUsd = actionSpec.estimatedCostUsd ?? 0.25;
      return CapabilityRunResultSchema.parse({
        runId: `caprun-${crypto.randomBytes(8).toString("hex")}`,
        slug,
        actionId: input.actionId,
        ok: false,
        exitCode: 0,
        summary: `该动作属于 Tier 3 付费外部 API（预估 $${estimatedCostUsd.toFixed(2)}），须先确认消费估价审批方可运行`,
        command: actionSpec.command,
        durationMs: 0,
        viewerHint: skill?.uiSpec?.inspectorViewer ?? null,
        approvalRequired: {
          kind: "cost_estimate",
          estimatedCostUsd,
          message: `执行「${actionSpec.label}」预计产生约 $${estimatedCostUsd.toFixed(2)} 云端费用，请确认批准后再运行。`,
        },
        data: { estimatedCostUsd },
        artifacts: [],
      });
    }

    const runId = `caprun-${crypto.randomBytes(8).toString("hex")}`;
    const projectWorkspace = input.projectId
      ? (this.resolveProjectWorkspaceRoot?.(input.projectId) ?? null)
      : null;
    const projectCapRunsRoot = resolveProjectGamestudioSubdir(
      projectWorkspace,
      "capability-runs",
    );
    if (projectCapRunsRoot) {
      ensureProjectGitExcludeEntries(projectWorkspace);
    }
    const outDir = path.join(projectCapRunsRoot ?? this.runsRoot, runId);
    fs.mkdirSync(outDir, { recursive: true });
    this.rememberRunDir(runId, outDir);

    const cliArgs: string[] = [
      this.gsCapScript,
      "run",
      `${slug}:${input.actionId}`,
      "--out",
      outDir,
      "--json",
    ];
    for (const [k, v] of Object.entries(input.params ?? {})) {
      if (!/^[a-zA-Z0-9_-]{1,48}$/.test(k)) continue;
      if (v === undefined || v === null || v === "") continue;
      cliArgs.push(`--${k}`, String(v));
    }

    const displayCmd = `node scripts/capabilities/gs-cap.mjs run ${slug}:${input.actionId} ${Object.entries(
      input.params ?? {},
    )
      .filter(([k, v]) => /^[a-zA-Z0-9_-]{1,48}$/.test(k) && v !== undefined && v !== null && v !== "")
      .map(([k, v]) => `--${k} ${JSON.stringify(String(v))}`)
      .join(" ")} --json`.replace(/\s+/g, " ");

    const startedAt = Date.now();
    let stdout = "";
    let stderr = "";
    let exitCode = 0;

    try {
      const res = await execFileAsync(process.execPath, cliArgs, {
        cwd: this.repoRoot,
        timeout: 30_000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          TMPDIR: EXTERNAL_TMPDIR,
        },
      });
      stdout = res.stdout;
      stderr = res.stderr;
    } catch (err: unknown) {
      const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
      exitCode = typeof e.code === "number" ? e.code : 1;
      stdout = e.stdout ?? "";
      stderr = e.stderr ?? e.message ?? "";
    }

    const durationMs = Math.max(0, Date.now() - startedAt);
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
    } catch {
      parsed = {
        ok: false,
        summary: stderr.trim() || "能力工具执行失败，未返回合法 JSON",
      };
    }

    const rawArtifacts = Array.isArray(parsed.artifacts)
      ? (parsed.artifacts as Array<{
          name?: string;
          kind?: string;
          mimeType?: string;
          relPath?: string;
        }>)
      : [];

    const artifacts: CapabilityRunArtifact[] = [];
    for (const a of rawArtifacts) {
      if (!a?.relPath || !a?.name) continue;
      const safeRel = a.relPath.replace(/^\/+/, "").replace(/\\/g, "/");
      const fullPath = path.resolve(outDir, safeRel);
      if (!fullPath.startsWith(path.resolve(outDir) + path.sep) && fullPath !== path.resolve(outDir)) {
        continue;
      }
      let sizeBytes: number | undefined;
      try {
        sizeBytes = fs.statSync(fullPath).size;
      } catch {
        sizeBytes = undefined;
      }
      artifacts.push({
        name: a.name,
        kind: (a.kind as CapabilityRunArtifact["kind"]) || "file",
        mimeType: a.mimeType || "application/octet-stream",
        relPath: safeRel,
        url: `/api/capabilities/runs/${encodeURIComponent(runId)}/files/${safeRel
          .split("/")
          .map((seg) => encodeURIComponent(seg))
          .join("/")}`,
        ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      });
    }

    const viewerParsed = CapabilityInspectorViewerSchema.safeParse(
      parsed.viewerHint ?? skill?.uiSpec?.inspectorViewer ?? null,
    );

    if (skill) {
      this.skillService.recordSkillUsageOutcome([skill.id], Boolean(parsed.ok));
    }

    return CapabilityRunResultSchema.parse({
      runId,
      slug,
      actionId: input.actionId,
      ok: Boolean(parsed.ok),
      exitCode: typeof parsed.exitCode === "number" ? parsed.exitCode : exitCode,
      summary:
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary
          : parsed.ok
            ? "执行成功"
            : "执行失败",
      command: displayCmd,
      durationMs,
      viewerHint: viewerParsed.success ? viewerParsed.data : null,
      data:
        parsed.data && typeof parsed.data === "object"
          ? (parsed.data as Record<string, unknown>)
          : {},
      artifacts,
      ...(stderr.trim() ? { stderr: stderr.trim().slice(0, 2000) } : {}),
    });
  }

  /** Safely resolve an artifact file inside a capability run directory (prevents path traversal) */
  resolveRunArtifactFile(
    runId: string,
    relPath: string,
  ): { absPath: string; mimeType: string; sizeBytes: number } {
    if (!SAFE_RUN_ID_RE.test(runId)) {
      throw new ServiceError("Invalid capability run ID", 400, "INVALID_RUN_ID");
    }
    const cleaned = relPath.replace(/^\/+/, "");
    const candidateRunDirs: string[] = [];
    const cachedDir = this.runDirById.get(runId);
    if (cachedDir) {
      candidateRunDirs.push(cachedDir);
    }
    for (const wsRoot of this.listProjectWorkspaceRoots?.() ?? []) {
      const capDir = path.resolve(wsRoot, ".gamestudio", "capability-runs", runId);
      if (fs.existsSync(capDir)) {
        candidateRunDirs.push(capDir);
      }
    }
    candidateRunDirs.push(path.resolve(this.runsRoot, runId));

    const seen = new Set<string>();
    for (const rawRunDir of candidateRunDirs) {
      const runDir = path.resolve(rawRunDir);
      if (seen.has(runDir)) continue;
      seen.add(runDir);
      if (!fs.existsSync(runDir)) continue;
      const runDirReal = fs.realpathSync(runDir);
      const absPath = path.resolve(runDirReal, cleaned);
      if (!absPath.startsWith(runDirReal + path.sep)) {
        throw new ServiceError("Artifact path traversal blocked", 403, "FORBIDDEN_PATH");
      }
      if (fs.existsSync(absPath)) {
        const absReal = fs.realpathSync(absPath);
        if (!absReal.startsWith(runDirReal + path.sep)) {
          throw new ServiceError("Artifact path traversal blocked", 403, "FORBIDDEN_PATH");
        }
        if (fs.statSync(absReal).isFile()) {
          const ext = path.extname(absReal).toLowerCase();
          return {
            absPath: absReal,
            mimeType: MIME_BY_EXT[ext] || "application/octet-stream",
            sizeBytes: fs.statSync(absReal).size,
          };
        }
      }
    }

    const fallbackRunDir = path.resolve(this.runsRoot, runId);
    const fallbackAbs = path.resolve(fallbackRunDir, cleaned);
    if (!fallbackAbs.startsWith(fallbackRunDir + path.sep)) {
      throw new ServiceError("Artifact path traversal blocked", 403, "FORBIDDEN_PATH");
    }
    throw new ServiceError("Capability run artifact not found", 404, "ARTIFACT_NOT_FOUND");
  }
}
