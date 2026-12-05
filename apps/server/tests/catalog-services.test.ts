import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { AuthService } from "../src/auth/auth-service.js";
import { ServiceError } from "../src/services/json-helpers.js";
import { seedBuiltInStudioPresets } from "../src/services/seed-presets.js";
import { ProjectService } from "../src/services/project-service.js";
import { RunnerService } from "../src/services/runner-service.js";
import { SkillService } from "../src/services/skill-service.js";
import { MemberService } from "../src/services/member-service.js";

const tempDirs: string[] = [];

function setupTestContext(): {
  db: Database.Database;
  adminUserId: string;
  authService: AuthService;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gamestudio-catalog-test-"));
  tempDirs.push(dir);
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dir,
    STUDIO_ADMIN_PASSWORD: "test-password",
    STUDIO_TOKEN_SECRET: "test-token-secret-0123456789",
  });
  const db = openDatabase(config.dataDir);
  runMigrations(db);
  const authService = new AuthService(db, config);
  const adminUserId = authService.ensureDefaultAdmin();
  return { db, adminUserId, authService };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("seedBuiltInStudioPresets", () => {
  it("idempotently seeds all 10 game-dev role presets and default human producer member", () => {
    const { db, adminUserId } = setupTestContext();

    try {
      const first = seedBuiltInStudioPresets(db, adminUserId);
      const second = seedBuiltInStudioPresets(db, adminUserId);

      expect(first.roleCount).toBe(10);
      expect(second.roleCount).toBe(10);
      expect(second.producerMemberId).toBe(first.producerMemberId);

      const memberService = new MemberService(db);
      const roles = memberService.listRoleProfiles();
      expect(roles).toHaveLength(10);

      const slugs = new Set(roles.map((r) => r.slug));
      expect(slugs).toEqual(
        new Set([
          "producer-orchestrator",
          "design-lead",
          "design-specialist",
          "art-lead",
          "ui-artist",
          "3d-artist",
          "tech-lead",
          "client-dev",
          "server-dev",
          "qa-lead",
        ]),
      );

      const producerRole = roles.find((r) => r.slug === "producer-orchestrator")!;
      expect(producerRole.department).toBe("production");
      expect(producerRole.tier).toBe("lead");
      expect(producerRole.permissions).toEqual({
        canCreateTask: true,
        canAssignTask: true,
        canApproveInternalGate: true,
        canApproveProducerGate: true,
      });

      const designSpecialist = roles.find((r) => r.slug === "design-specialist")!;
      expect(designSpecialist.department).toBe("design");
      expect(designSpecialist.tier).toBe("specialist");

      const producerMemberRow = db
        .prepare("SELECT id, kind, user_id, role_profile_id FROM members WHERE id = ?")
        .get(first.producerMemberId) as {
        id: string;
        kind: string;
        user_id: string;
        role_profile_id: string;
      };
      expect(producerMemberRow.kind).toBe("human");
      expect(producerMemberRow.user_id).toBe(adminUserId);
      expect(producerMemberRow.role_profile_id).toBe(producerRole.id);
    } finally {
      db.close();
    }
  });
});

describe("ProjectService & RunnerService", () => {
  it("creates multiple projects, binds Mac & Win runners, pauses project without stopping active runs, and tracks stale runners", () => {
    const { db, adminUserId, authService } = setupTestContext();

    try {
      const { producerMemberId } = seedBuiltInStudioPresets(db, adminUserId);
      const projectService = new ProjectService(db);
      const runnerService = new RunnerService(db);

      const frostTd = projectService.createProject({
        slug: "frost-td",
        name: "FrostTD",
        description: "Tower defense flagship",
        engineType: "unity",
        priority: 80,
      });
      const bubble = projectService.createProject({
        slug: "star-drifter",
        name: "StarDrifter",
        engineType: "unity",
        priority: 50,
      });

      expect(projectService.listProjects().map((p) => p.slug)).toEqual([
        "frost-td",
        "star-drifter",
      ]);
      expect(projectService.getProjectBySlug("frost-td")?.id).toBe(frostTd.id);

      // Duplicate slug throws 409 ServiceError
      expect(() =>
        projectService.createProject({
          slug: "frost-td",
          name: "Duplicate",
          engineType: "unity",
        }),
      ).toThrowError(ServiceError);
      try {
        projectService.createProject({
          slug: "frost-td",
          name: "Duplicate",
          engineType: "unity",
        });
      } catch (err) {
        expect((err as ServiceError).statusCode).toBe(409);
      }

      const macToken = authService.createRunnerToken("MacBook-M3");
      const winToken = authService.createRunnerToken("Win-RTX4090");

      const macRunner = runnerService.registerRunner(macToken.id, {
        name: "MacBook-M3",
        os: "darwin",
        arch: "arm64",
        installedAgents: ["antigravity", "claude", "codex"],
        capabilities: ["unity-mac", "imagegen"],
        maxConcurrentRuns: 4,
        resourcePools: { "host:unity-slot": 1, "host:build-slot": 1 },
        artifactsRoot: "/Volumes/FData/GameStudioArtifacts",
      });
      const winRunner = runnerService.registerRunner(winToken.id, {
        name: "Win-RTX4090",
        os: "win32",
        arch: "x64",
        installedAgents: ["opencode2", "codex"],
        capabilities: ["unity-win", "gpu-cuda"],
        maxConcurrentRuns: 4,
        resourcePools: { "host:unity-slot": 1 },
      });

      // Re-registering with the same runner token reuses the same runner id
      const macReconnected = runnerService.registerRunner(macToken.id, {
        name: "MacBook-M3",
        os: "darwin",
        arch: "arm64",
        installedAgents: ["antigravity", "claude", "codex"],
      });
      expect(macReconnected.id).toBe(macRunner.id);

      const macBinding = projectService.upsertRunnerBinding({
        projectId: frostTd.id,
        runnerId: macRunner.id,
        localPath: "/Volumes/FData/FrostTD",
        repoKind: "git",
        projectLocks: ["unity-editor", "git-sync"],
        isPrimary: true,
        enabled: true,
      });
      const winBinding = projectService.upsertRunnerBinding({
        projectId: frostTd.id,
        runnerId: winRunner.id,
        localPath: "D:\\Work\\FrostTD",
        repoKind: "git",
        projectLocks: ["unity-editor", "excel-config", "git-sync"],
        isPrimary: false,
        enabled: true,
      });

      expect(macBinding.localPath).toBe("/Volumes/FData/FrostTD");
      expect(winBinding.localPath).toBe("D:\\Work\\FrostTD");
      expect(projectService.listBindings(frostTd.id)).toHaveLength(2);
      expect(projectService.listBindings(bubble.id)).toHaveLength(0);

      // Insert an active task + running task_run to verify project pause does not cancel running runs
      const now = Date.now();
      db.prepare(
        `INSERT INTO tasks (id, project_id, title, task_type, priority, creator_member_id, status, created_at, updated_at)
         VALUES ('task-running-1', ?, 'Frost Tower', 'code', 'p1', ?, 'in_progress', ?, ?)`,
      ).run(frostTd.id, producerMemberId, now, now);

      db.prepare(
        `INSERT INTO task_runs (id, project_id, task_id, member_id, attempt_no, runner_id, agent_id, status, started_at, last_activity_at)
         VALUES ('run-active-1', ?, 'task-running-1', ?, 1, ?, 'codex', 'running', ?, ?)`,
      ).run(frostTd.id, producerMemberId, macRunner.id, now, now);

      const pausedProject = projectService.setStatus(frostTd.id, "paused");
      expect(pausedProject.status).toBe("paused");

      // Partial update preserves priority, status, description, settings
      const renamedProject = projectService.updateProject(frostTd.id, {
        name: "FrostTD Remastered",
      });
      expect(renamedProject.name).toBe("FrostTD Remastered");
      expect(renamedProject.priority).toBe(80);
      expect(renamedProject.status).toBe("paused");
      expect(renamedProject.description).toBe("Tower defense flagship");

      const activeRun = db
        .prepare("SELECT id, status FROM task_runs WHERE id = 'run-active-1'")
        .get() as { id: string; status: string };
      expect(activeRun.status).toBe("running");

      // Stale runner offline detection
      const baseTime = 1_700_000_000_000;
      runnerService.recordHeartbeat(macRunner.id, { ts: baseTime });
      runnerService.recordHeartbeat(winRunner.id, { ts: baseTime - 120_000 });

      const offlinedFirst = runnerService.markStaleRunnersOffline(90_000, baseTime);
      expect(offlinedFirst).toEqual([winRunner.id]);

      // Calling again should not re-report already offline runner
      const offlinedSecond = runnerService.markStaleRunnersOffline(90_000, baseTime);
      expect(offlinedSecond).toEqual([]);

      const runners = runnerService.listRunners();
      expect(runners.find((r) => r.id === macRunner.id)?.status).toBe("online");
      expect(runners.find((r) => r.id === winRunner.id)?.status).toBe("offline");
    } finally {
      db.close();
    }
  });
});

describe("SkillService", () => {
  it("computes SHA-256 contentHash, increments version on content/bundle updates, and promotes project skills to studio scope", () => {
    const { db } = setupTestContext();

    try {
      const projectService = new ProjectService(db);
      const skillService = new SkillService(db);

      const frostTd = projectService.createProject({
        slug: "frost-td",
        name: "FrostTD",
        engineType: "unity",
      });
      const bubble = projectService.createProject({
        slug: "star-drifter",
        name: "StarDrifter",
        engineType: "unity",
      });

      const initialMd = "# FUI CLI\nGenerate UGUI prefabs from HTML prototypes.";
      const skill = skillService.createSkill({
        slug: "fui-cli",
        scope: "project",
        projectId: frostTd.id,
        name: "FUI CLI",
        description: "Web to UGUI prefab generator",
        contentMd: initialMd,
        requiredTools: ["studio_request_gate"],
        requiredLocks: [],
      });

      expect(skill.version).toBe(1);
      expect(skill.scope).toBe("project");
      expect(skill.projectId).toBe(frostTd.id);
      const expectedHashV1 = crypto
        .createHash("sha256")
        .update(initialMd, "utf8")
        .update("\0", "utf8")
        .update("", "utf8")
        .digest("hex");
      expect(skill.contentHash).toBe(expectedHashV1);

      // Visible in frost-td, NOT visible in star-drifter or studio-only list
      expect(skillService.listSkillsForProject(frostTd.id).map((s) => s.id)).toContain(
        skill.id,
      );
      expect(
        skillService.listSkillsForProject(bubble.id).map((s) => s.id),
      ).not.toContain(skill.id);
      expect(skillService.listSkillsForProject().map((s) => s.id)).not.toContain(
        skill.id,
      );

      // Metadata-only update does not bump version
      const metaUpdated = skillService.updateSkill(skill.id, {
        description: "Updated description",
      });
      expect(metaUpdated.version).toBe(1);
      expect(metaUpdated.contentHash).toBe(expectedHashV1);

      // Content update bumps version and updates contentHash
      const updatedMd = `${initialMd}\n\n## Step 2\nRun bbox-review.html gate.`;
      const v2 = skillService.updateSkill(skill.id, { contentMd: updatedMd });
      expect(v2.version).toBe(2);
      expect(v2.contentHash).not.toBe(expectedHashV1);

      // Bundle path update bumps version and updates contentHash
      const v3 = skillService.updateSkill(skill.id, {
        bundlePath: "/data/skills/fui-cli/v3/bundle.tar.gz",
      });
      expect(v3.version).toBe(3);
      expect(v3.contentHash).not.toBe(v2.contentHash);

      // Metadata-only update after bundlePath is set preserves bundlePath, version, and hash
      const v3Renamed = skillService.updateSkill(skill.id, {
        name: "FUI CLI v3",
      });
      expect(v3Renamed.name).toBe("FUI CLI v3");
      expect(v3Renamed.bundlePath).toBe("/data/skills/fui-cli/v3/bundle.tar.gz");
      expect(v3Renamed.requiredTools).toEqual(["studio_request_gate"]);
      expect(v3Renamed.version).toBe(3);
      expect(v3Renamed.contentHash).toBe(v3.contentHash);

      // Promote to studio scope
      const promoted = skillService.promoteToStudio(skill.id);
      expect(promoted.scope).toBe("studio");
      expect(promoted.projectId).toBeNull();

      // Now visible across all projects and studio list
      expect(skillService.listSkillsForProject(bubble.id).map((s) => s.id)).toContain(
        skill.id,
      );
      expect(skillService.listSkillsForProject().map((s) => s.id)).toContain(skill.id);

      const bundlePayload = skillService.getSkillBundlePayload([skill.id]);
      expect(bundlePayload).toEqual([
        {
          skillId: skill.id,
          slug: "fui-cli",
          version: 3,
          contentHash: v3.contentHash,
          contentMd: updatedMd,
          bundleUrl: "/data/skills/fui-cli/v3/bundle.tar.gz",
        },
      ]);
    } finally {
      db.close();
    }
  });
});

describe("MemberService", () => {
  it("assigns a single agent member to multiple projects and applies per-project roleOverrideId", () => {
    const { db, adminUserId, authService } = setupTestContext();

    try {
      seedBuiltInStudioPresets(db, adminUserId);
      const projectService = new ProjectService(db);
      const runnerService = new RunnerService(db);
      const skillService = new SkillService(db);
      const memberService = new MemberService(db);

      const frostTd = projectService.createProject({
        slug: "frost-td",
        name: "FrostTD",
        engineType: "unity",
      });
      const bubble = projectService.createProject({
        slug: "star-drifter",
        name: "StarDrifter",
        engineType: "unity",
      });

      const macToken = authService.createRunnerToken("MacBook-M3");
      const winToken = authService.createRunnerToken("Win-RTX4090");
      const macRunner = runnerService.registerRunner(macToken.id, {
        name: "MacBook-M3",
        os: "darwin",
        arch: "arm64",
        installedAgents: ["opencode2", "claude", "antigravity"],
      });
      const winRunner = runnerService.registerRunner(winToken.id, {
        name: "Win-RTX4090",
        os: "win32",
        arch: "x64",
        installedAgents: ["opencode2", "codex"],
      });

      const verifySkill = skillService.createSkill({
        slug: "verify",
        scope: "studio",
        name: "Unity Verify",
        contentMd: "# verify",
      });
      const archSkill = skillService.createSkill({
        slug: "arch-review",
        scope: "studio",
        name: "Architecture Review",
        contentMd: "# arch-review",
      });
      const extraSkill = skillService.createSkill({
        slug: "ability-dsl",
        scope: "studio",
        name: "Ability DSL",
        contentMd: "# ability-dsl",
      });

      const roles = memberService.listRoleProfiles();
      const clientDevRole = roles.find((r) => r.slug === "client-dev")!;
      const techLeadRole = roles.find((r) => r.slug === "tech-lead")!;

      memberService.updateRoleProfile(clientDevRole.id, {
        skillIds: [verifySkill.id],
      });
      memberService.updateRoleProfile(techLeadRole.id, {
        skillIds: [archSkill.id, verifySkill.id],
      });

      const sharedClientMember = memberService.createMember({
        kind: "agent",
        displayName: "通用客户端程序",
        roleProfileId: clientDevRole.id,
        preferredRunnerId: macRunner.id,
        agentOverride: {
          extraSkillIds: [extraSkill.id],
        },
      });

      // Assign to FrostTD with default client-dev role
      memberService.assignMemberToProject({
        projectId: frostTd.id,
        memberId: sharedClientMember.id,
      });

      // Assign same member to StarDrifter with tech-lead override & winRunner override
      memberService.assignMemberToProject({
        projectId: bubble.id,
        memberId: sharedClientMember.id,
        roleOverrideId: techLeadRole.id,
        runnerOverrideId: winRunner.id,
      });

      expect(memberService.listProjectMembers(frostTd.id)).toHaveLength(1);
      expect(memberService.listProjectMembers(bubble.id)).toHaveLength(1);

      const artConfig = memberService.resolveEffectiveMemberConfig(
        frostTd.id,
        sharedClientMember.id,
      );
      expect(artConfig.roleProfileId).toBe(clientDevRole.id);
      expect(artConfig.agentId).toBe("opencode2");
      expect(artConfig.preferredRunnerId).toBe(macRunner.id);
      expect(artConfig.permissions.canCreateTask).toBe(false);
      expect(artConfig.permissions.canApproveInternalGate).toBe(false);
      expect(artConfig.skillIds).toEqual([verifySkill.id, extraSkill.id]);

      const bubbleConfig = memberService.resolveEffectiveMemberConfig(
        bubble.id,
        sharedClientMember.id,
      );
      expect(bubbleConfig.roleProfileId).toBe(techLeadRole.id);
      expect(bubbleConfig.roleSlug).toBe("tech-lead");
      expect(bubbleConfig.agentId).toBe("antigravity");
      expect(bubbleConfig.preferredRunnerId).toBe(winRunner.id);
      expect(bubbleConfig.permissions.canCreateTask).toBe(true);
      expect(bubbleConfig.permissions.canAssignTask).toBe(true);
      expect(bubbleConfig.permissions.canApproveInternalGate).toBe(true);
      expect(bubbleConfig.permissions.canApproveProducerGate).toBe(false);
      expect(bubbleConfig.skillIds).toEqual([
        archSkill.id,
        verifySkill.id,
        extraSkill.id,
      ]);

      // Unassigned member lookup returns 404 ServiceError
      expect(() =>
        memberService.resolveEffectiveMemberConfig(frostTd.id, "non-existent-member"),
      ).toThrowError(ServiceError);

      // Partial role update preserves skillIds and merges permissions
      const updatedRole = memberService.updateRoleProfile(techLeadRole.id, {
        name: "主程序 (Tech Lead)",
        permissions: { canApproveProducerGate: true },
      });
      expect(updatedRole.skillIds).toEqual([archSkill.id, verifySkill.id]);
      expect(updatedRole.permissions).toEqual({
        canCreateTask: true,
        canAssignTask: true,
        canApproveInternalGate: true,
        canApproveProducerGate: true,
      });
    } finally {
      db.close();
    }
  });
});

describe("Structured ServiceError handling", () => {
  it("throws 400/403/404/409 ServiceErrors for missing IDs, invalid inputs, revoked tokens, and conflicts", () => {
    const { db, adminUserId, authService } = setupTestContext();

    try {
      seedBuiltInStudioPresets(db, adminUserId);
      const projectService = new ProjectService(db);
      const runnerService = new RunnerService(db);
      const skillService = new SkillService(db);
      const memberService = new MemberService(db);

      const expectServiceError = (fn: () => unknown, statusCode: number) => {
        try {
          fn();
          expect.unreachable(`Expected ServiceError(${statusCode})`);
        } catch (err) {
          expect(err).toBeInstanceOf(ServiceError);
          expect((err as ServiceError).statusCode).toBe(statusCode);
        }
      };

      expectServiceError(() => projectService.setStatus("missing-id", "paused"), 404);
      expectServiceError(
        () =>
          projectService.upsertRunnerBinding({
            projectId: "missing-proj",
            runnerId: "missing-runner",
            localPath: "/tmp/x",
          }),
        404,
      );

      const revokedToken = authService.createRunnerToken("Revoked");
      authService.revokeRunnerToken(revokedToken.id);
      expectServiceError(
        () =>
          runnerService.registerRunner(revokedToken.id, {
            name: "Revoked",
            os: "darwin",
            arch: "arm64",
            installedAgents: [],
          }),
        403,
      );
      expectServiceError(() => runnerService.recordHeartbeat("missing-runner"), 404);

      expectServiceError(
        () =>
          skillService.createSkill({
            slug: "bad-proj-skill",
            scope: "project",
            name: "Bad",
            contentMd: "# bad",
          }),
        400,
      );

      const proj = projectService.createProject({
        slug: "proj-a",
        name: "Proj A",
        engineType: "unity",
      });
      skillService.createSkill({
        slug: "shared-skill",
        scope: "studio",
        name: "Studio Skill",
        contentMd: "# studio",
      });
      const projSkill = skillService.createSkill({
        slug: "shared-skill",
        scope: "project",
        projectId: proj.id,
        name: "Project Skill",
        contentMd: "# project",
      });
      expectServiceError(() => skillService.promoteToStudio(projSkill.id), 409);

      expectServiceError(
        () =>
          memberService.createRoleProfile({
            slug: "client-dev",
            name: "Duplicate",
            department: "engineering",
            tier: "specialist",
            defaultAgentId: "codex",
          }),
        409,
      );
    } finally {
      db.close();
    }
  });
});
