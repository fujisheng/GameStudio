import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { AuthService } from "../src/auth/auth-service.js";
import { TaskTokenRevocationSet } from "../src/auth/tokens.js";
import { ServiceError } from "../src/services/json-helpers.js";
import { seedBuiltInStudioPresets } from "../src/services/seed-presets.js";
import { ProjectService } from "../src/services/project-service.js";
import { RunnerService } from "../src/services/runner-service.js";
import { MemberService } from "../src/services/member-service.js";
import { SkillService } from "../src/services/skill-service.js";
import { DagService } from "../src/services/dag-service.js";
import { TaskService } from "../src/services/task-service.js";
import { LockService } from "../src/services/lock-service.js";
import { SchedulerService } from "../src/services/scheduler-service.js";
import { BlockerService } from "../src/services/blocker-service.js";
import { GateService } from "../src/services/gate-service.js";
import { ArtifactService } from "../src/services/artifact-service.js";

const tempDirs: string[] = [];

function setupContext() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gamestudio-gate-art-test-"));
  tempDirs.push(dir);
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dir,
    STUDIO_ADMIN_PASSWORD: "test-password",
    STUDIO_TOKEN_SECRET: "test-secret-key-0123456789abcdef",
  });
  const db = openDatabase(config.dataDir);
  runMigrations(db);
  const authService = new AuthService(db, config);
  const adminUserId = authService.ensureDefaultAdmin();
  const { producerMemberId } = seedBuiltInStudioPresets(db, adminUserId);

  const projectService = new ProjectService(db);
  const runnerService = new RunnerService(db);
  const memberService = new MemberService(db);
  const skillService = new SkillService(db);
  const revocationSet = new TaskTokenRevocationSet();
  const dagService = new DagService(db);
  const lockService = new LockService(db, { config });
  const taskService = new TaskService(db, {
    dagService,
    memberService,
    revocationSet,
  });
  const schedulerService = new SchedulerService(db, {
    taskService,
    dagService,
    projectService,
    runnerService,
    skillService,
    memberService,
    revocationSet,
    config,
  });
  const blockerService = new BlockerService(db, { taskService });
  const gateService = new GateService(db, {
    taskService,
    dagService,
    lockService,
    revocationSet,
  });
  const artifactService = new ArtifactService(db, { config });

  return {
    db,
    config,
    authService,
    adminUserId,
    producerMemberId,
    projectService,
    runnerService,
    memberService,
    skillService,
    revocationSet,
    dagService,
    lockService,
    taskService,
    schedulerService,
    blockerService,
    gateService,
    artifactService,
  };
}

function createAgentMember(
  memberService: MemberService,
  roleSlug: string,
  displayName: string,
) {
  const role = memberService.getRoleProfileBySlug(roleSlug);
  if (!role) {
    throw new Error(`Missing role ${roleSlug}`);
  }
  return memberService.createMember({
    kind: "agent",
    displayName,
    roleProfileId: role.id,
  });
}

function registerOnlineRunner(
  authService: AuthService,
  runnerService: RunnerService,
  name: string,
) {
  const token = authService.createRunnerToken(name);
  return runnerService.registerRunner(token.id, {
    name,
    os: "darwin",
    arch: "arm64",
    installedAgents: ["opencode2", "codex", "antigravity"],
    capabilities: ["unity", "godot"],
    maxConcurrentRuns: 4,
  });
}

function expectServiceError(fn: () => unknown, statusCode: number, code?: string) {
  try {
    fn();
    expect.unreachable(`Expected ServiceError(${statusCode})`);
  } catch (err) {
    expect(err).toBeInstanceOf(ServiceError);
    const serviceErr = err as ServiceError;
    expect(serviceErr.statusCode).toBe(statusCode);
    if (code) {
      expect(serviceErr.code).toBe(code);
    }
  }
}

async function expectAsyncServiceError(
  promise: Promise<unknown>,
  statusCode: number,
  code?: string,
) {
  try {
    await promise;
    expect.unreachable(`Expected ServiceError(${statusCode})`);
  } catch (err) {
    expect(err).toBeInstanceOf(ServiceError);
    const serviceErr = err as ServiceError;
    expect(serviceErr.statusCode).toBe(statusCode);
    if (code) {
      expect(serviceErr.code).toBe(code);
    }
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("GateService: dual-mode approvals (resume_task vs complete_task), changes_requested, and rejected", () => {
  it("handles resume_task with responsePayload, changes_requested feedback, and rejected transition safely", async () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "gate-demo",
        name: "Gate Demo",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(ctx.authService, ctx.runnerService, "Mac-1");
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/gate-demo",
        isPrimary: true,
      });
      const artist = createAgentMember(ctx.memberService, "ui-artist", "ArtBot");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: artist.id });

      const task = ctx.taskService.createTask({
        projectId: project.id,
        title: "Draw interactive character bboxes",
        taskType: "art",
        assigneeMemberId: artist.id,
        creatorMemberId: ctx.producerMemberId,
        reviewerMemberId: ctx.producerMemberId,
      });

      const plans = ctx.schedulerService.dispatchReadyTasks();
      expect(plans).toHaveLength(1);
      const runId = plans[0].run.id;
      ctx.schedulerService.markRunStarted(runId, 4321, "ext-session-bbox-1");

      const htmlArtifact = await ctx.artifactService.saveUploadedStream(
        {
          projectId: project.id,
          taskId: task.id,
          runId,
          uploadedByMemberId: artist.id,
          kind: "html_bundle",
          name: "bbox-review.html",
          entryFile: "bbox-review.html",
          mimeType: "text/html",
        },
        Readable.from([Buffer.from("<html><body><div id='bbox'></div></body></html>")]),
      );
      expect(htmlArtifact.pinned).toBe(false);

      // 1) Request interactive_review gate with on_approve = 'resume_task'
      const resumeGate = ctx.gateService.requestGate({
        runId,
        gateType: "interactive_review",
        onApprove: "resume_task",
        title: "Confirm sprite bounding boxes",
        summaryMd: "Select sprite boxes in bbox-review.html",
        artifactIds: [htmlArtifact.id],
        interactiveSchema: { type: "bbox_selector", maxBoxes: 8 },
      });

      expect(resumeGate.status).toBe("pending");
      expect(ctx.taskService.requireTaskById(task.id).status).toBe("in_review");
      expect(ctx.taskService.requireRunById(runId).status).toBe("paused_gate");

      // 2) Approve resume_task with responsePayload
      const payload = {
        boxes: [
          { label: "idle", x: 10, y: 12, width: 64, height: 64 },
          { label: "attack", x: 80, y: 12, width: 72, height: 64 },
        ],
      };
      const resumeDecision = ctx.gateService.decideGate(
        resumeGate.id,
        "approved",
        "Boxes look accurate",
        payload,
      );

      expect(resumeDecision.gate.status).toBe("approved");
      expect(resumeDecision.responsePayload).toEqual(payload);
      expect(resumeDecision.task.status).toBe("in_progress");
      expect(resumeDecision.task.activeRunId).toBe(runId);
      expect(resumeDecision.wakeRunId).toBe(runId);
      expect(resumeDecision.externalSessionId).toBe("ext-session-bbox-1");
      expect(ctx.taskService.requireRunById(runId).status).toBe("running");

      // Associated artifact is pinned = 1
      expect(ctx.artifactService.requireArtifactById(htmlArtifact.id).pinned).toBe(true);

      // Re-deciding an already decided gate throws 409
      expectServiceError(
        () => ctx.gateService.decideGate(resumeGate.id, "rejected", "too late"),
        409,
        "GATE_ALREADY_DECIDED",
      );

      // 3) Request final gate, then request changes -> task goes to changes_requested and can re-dispatch
      const secondGate = ctx.gateService.requestGate({
        runId,
        gateType: "art_style_review",
        onApprove: "complete_task",
        title: "Final sprite sheet review",
        summaryMd: "Check final cut sprites",
        artifactIds: [htmlArtifact.id],
      });

      const changesResult = ctx.gateService.decideGate(
        secondGate.id,
        "changes_requested",
        "Tighten padding around attack frame",
        { paddingPx: 2 },
      );

      expect(changesResult.gate.status).toBe("changes_requested");
      expect(changesResult.task.status).toBe("changes_requested");
      expect(changesResult.task.activeRunId).toBeNull();
      expect(changesResult.externalSessionId).toBe("ext-session-bbox-1");
      expect(changesResult.feedback).toEqual({
        comment: "Tighten padding around attack frame",
        responsePayload: { paddingPx: 2 },
      });

      // Scheduler can re-dispatch changes_requested task and resume external session
      const retryPlans = ctx.schedulerService.dispatchReadyTasks();
      expect(retryPlans).toHaveLength(1);
      const retryRunId = retryPlans[0].run.id;
      expect(retryPlans[0].startMessage.externalSessionId).toBe("ext-session-bbox-1");
      ctx.schedulerService.markRunStarted(retryRunId, 5555, "ext-session-bbox-1");

      // 4) Request gate and reject it -> legal transition in_review -> blocked + open blocker
      const thirdGate = ctx.gateService.requestGate({
        runId: retryRunId,
        gateType: "art_style_review",
        onApprove: "complete_task",
        title: "Third review",
        summaryMd: "Check again",
        artifactIds: [htmlArtifact.id],
      });

      const rejectResult = ctx.gateService.decideGate(
        thirdGate.id,
        "rejected",
        "Wrong art direction; needs producer re-scoping",
      );
      expect(rejectResult.gate.status).toBe("rejected");
      expect(rejectResult.task.status).toBe("blocked");
      expect(rejectResult.task.activeRunId).toBeNull();
      expect(rejectResult.blocker).not.toBeNull();
      expect(rejectResult.blocker?.status).toBe("open");
      expect(rejectResult.blocker?.category).toBe("human_decision");
    } finally {
      ctx.db.close();
    }
  });

  it("completes task on complete_task approval, pins artifacts, releases locks, unblocks DAG, and rolls up parent Epic", async () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "dag-gate",
        name: "DAG Gate",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(ctx.authService, ctx.runnerService, "Mac-1");
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/dag-gate",
        isPrimary: true,
      });
      const dev = createAgentMember(ctx.memberService, "tech-lead", "DevBot");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: dev.id });

      const epic = ctx.taskService.createTask({
        projectId: project.id,
        title: "Combat Epic",
        taskType: "epic",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
        reviewerMemberId: ctx.producerMemberId,
        requireFinalGate: true,
      });

      // Dispatch Epic, let it split into childA and hand off
      const epicPlans = ctx.schedulerService.dispatchReadyTasks();
      expect(epicPlans).toHaveLength(1);
      const epicRunId = epicPlans[0].run.id;
      ctx.schedulerService.markRunStarted(epicRunId, 1001, "epic-sess");

      const childA = ctx.taskService.createSubtask(epicRunId, {
        title: "Implement hitbox",
        taskType: "code",
        assigneeMemberId: dev.id,
      });
      ctx.taskService.completeTask(epicRunId, {
        summaryMd: "Delegated to childA",
        handoffToChildren: true,
      });

      const downstream = ctx.taskService.createTask({
        projectId: project.id,
        title: "QA Verify Hitbox",
        taskType: "qa",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
        dependsOnTaskIds: [childA.id],
      });
      expect(downstream.status).toBe("backlog");

      // Dispatch childA
      const childPlans = ctx.schedulerService.dispatchReadyTasks();
      expect(childPlans).toHaveLength(1);
      expect(childPlans[0].task.id).toBe(childA.id);
      const childRunId = childPlans[0].run.id;
      ctx.schedulerService.markRunStarted(childRunId, 1002, "child-sess");

      const lockRes = ctx.lockService.acquireLock({
        runnerId: runner.id,
        projectId: project.id,
        taskId: childA.id,
        runId: childRunId,
        scope: "project",
        resourceName: "unity-editor",
      });
      expect(lockRes.status).toBe("acquired");

      const reportArtifact = await ctx.artifactService.saveUploadedStream(
        {
          projectId: project.id,
          taskId: childA.id,
          runId: childRunId,
          uploadedByMemberId: dev.id,
          kind: "markdown",
          name: "hitbox-notes.md",
          mimeType: "text/markdown",
        },
        Readable.from([Buffer.from("# Hitbox Notes\nAll green.")]),
      );

      const gate = ctx.gateService.requestGate({
        runId: childRunId,
        gateType: "design_approval",
        onApprove: "complete_task",
        title: "Approve hitbox implementation",
        summaryMd: "Ready for release",
        artifactIds: [reportArtifact.id],
      });

      const decision = ctx.gateService.decideGate(gate.id, "approved", "LGTM");
      expect(decision.task.status).toBe("done");
      expect(decision.task.progressPct).toBe(100);
      expect(decision.task.activeRunId).toBeNull();
      expect(ctx.taskService.requireRunById(childRunId).status).toBe("succeeded");

      // Artifact pinned
      expect(ctx.artifactService.requireArtifactById(reportArtifact.id).pinned).toBe(true);

      // Lock released
      expect(ctx.lockService.listActiveLocksAndQueue().locks).toHaveLength(0);

      // Downstream task unblocked to ready
      expect(decision.unblockedTaskIds).toContain(downstream.id);
      expect(ctx.taskService.requireTaskById(downstream.id).status).toBe("ready");

      // Parent Epic rolled up to in_review and created pending final gate
      expect(decision.epicRollup.action).toBe("create_final_gate");
      expect(ctx.taskService.requireTaskById(epic.id).status).toBe("in_review");
      expect(decision.createdFinalGate).not.toBeNull();
      expect(decision.createdFinalGate?.taskId).toBe(epic.id);
      expect(decision.createdFinalGate?.status).toBe("pending");
    } finally {
      ctx.db.close();
    }
  });
});

describe("BlockerService & GateService: global inbox aggregation and blocker resolution", () => {
  it("aggregates open blockers and pending gates across projects and handles blocker resolution resume vs ready", () => {
    const ctx = setupContext();
    try {
      const projHigh = ctx.projectService.createProject({
        slug: "proj-high",
        name: "High Priority Project",
        engineType: "unity",
        priority: 90,
      });
      const projLow = ctx.projectService.createProject({
        slug: "proj-low",
        name: "Low Priority Project",
        engineType: "godot",
        priority: 30,
      });

      const runner = registerOnlineRunner(ctx.authService, ctx.runnerService, "Mac-1");
      ctx.projectService.upsertRunnerBinding({
        projectId: projHigh.id,
        runnerId: runner.id,
        localPath: "/tmp/proj-high",
        isPrimary: true,
      });
      ctx.projectService.upsertRunnerBinding({
        projectId: projLow.id,
        runnerId: runner.id,
        localPath: "/tmp/proj-low",
        isPrimary: true,
      });

      const dev = createAgentMember(ctx.memberService, "tech-lead", "DevBot");
      ctx.memberService.assignMemberToProject({ projectId: projHigh.id, memberId: dev.id });
      ctx.memberService.assignMemberToProject({ projectId: projLow.id, memberId: dev.id });

      // Task in projHigh with an active run
      const tHighRun = ctx.taskService.createTask({
        projectId: projHigh.id,
        title: "Need design choice",
        taskType: "code",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const tHighGate = ctx.taskService.createTask({
        projectId: projHigh.id,
        title: "Need style signoff",
        taskType: "art",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
      });

      // Task in projLow without active run, plus a gate task
      const tLowNoRun = ctx.taskService.createTask({
        projectId: projLow.id,
        title: "Missing texture pack",
        taskType: "art",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const tLowGate = ctx.taskService.createTask({
        projectId: projLow.id,
        title: "QA build signoff",
        taskType: "qa",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
      });

      // Dispatch tHighRun, tHighGate, tLowGate (keep tLowNoRun un-started by skipping or reporting before dispatch)
      // Report blocker on tLowNoRun while ready (no active run)
      const bLow = ctx.blockerService.reportBlocker({
        projectId: projLow.id,
        taskId: tLowNoRun.id,
        reportedByMemberId: ctx.producerMemberId,
        category: "missing_asset",
        title: "Missing hero.fbx",
        detailMd: "Cannot proceed without hero.fbx",
        suggestedOptions: ["Upload asset", "Use placeholder"],
      });
      expect(bLow.status).toBe("open");
      expect(ctx.taskService.requireTaskById(tLowNoRun.id).status).toBe("blocked");

      // Dispatch remaining 3 ready tasks
      const plans = ctx.schedulerService.dispatchReadyTasks();
      expect(plans).toHaveLength(3);
      for (const p of plans) {
        ctx.schedulerService.markRunStarted(p.run.id, 2000, `sess-${p.task.id}`);
      }
      const highRunId = ctx.taskService.requireTaskById(tHighRun.id).activeRunId!;
      const highGateRunId = ctx.taskService.requireTaskById(tHighGate.id).activeRunId!;
      const lowGateRunId = ctx.taskService.requireTaskById(tLowGate.id).activeRunId!;

      // Report 2 blockers on tHighRun (first pauses the run to waiting_input)
      const bHigh1 = ctx.blockerService.reportBlocker({
        runId: highRunId,
        category: "human_decision",
        title: "Choose damage formula",
        detailMd: "Linear vs exponential scaling?",
        suggestedOptions: ["Linear", "Exponential"],
      });
      const bHigh2 = ctx.blockerService.reportBlocker({
        runId: highRunId,
        category: "spec_conflict",
        title: "Cooldown mismatch in spec",
        detailMd: "GDD says 3s, table says 5s",
      });
      expect(ctx.taskService.requireTaskById(tHighRun.id).status).toBe("blocked");
      expect(ctx.taskService.requireRunById(highRunId).status).toBe("waiting_input");

      // Create pending gates in both projects
      const gHigh = ctx.gateService.requestGate({
        runId: highGateRunId,
        gateType: "art_style_review",
        onApprove: "complete_task",
        title: "ProjHigh Art Gate",
        summaryMd: "Review style",
        artifactIds: [],
      });
      const gLow = ctx.gateService.requestGate({
        runId: lowGateRunId,
        gateType: "playable_qa_review",
        onApprove: "complete_task",
        title: "ProjLow QA Gate",
        summaryMd: "Review build",
        artifactIds: [],
      });

      // Global aggregation without filter
      const allOpenBlockers = ctx.blockerService.listGlobalOpenBlockers();
      expect(allOpenBlockers).toHaveLength(3);
      expect(allOpenBlockers[0].projectId).toBe(projHigh.id);
      expect(allOpenBlockers[2].id).toBe(bLow.id);

      // Filtered by projectId
      const lowBlockers = ctx.blockerService.listGlobalOpenBlockers(projLow.id);
      expect(lowBlockers.map((b) => b.id)).toEqual([bLow.id]);

      const allPendingGates = ctx.gateService.listGlobalPendingGates();
      expect(allPendingGates).toHaveLength(2);
      expect(allPendingGates[0].id).toBe(gHigh.id);
      expect(allPendingGates[1].id).toBe(gLow.id);

      const lowGates = ctx.gateService.listGlobalPendingGates(projLow.id);
      expect(lowGates.map((g) => g.id)).toEqual([gLow.id]);

      // Resolve first blocker on tHighRun: another open blocker remains -> stays blocked, shouldResumeRun = false
      const res1 = ctx.blockerService.resolveBlocker(
        bHigh1.id,
        ctx.producerMemberId,
        "Use exponential",
      );
      expect(res1.taskId).toBe(tHighRun.id);
      expect(res1.shouldResumeRun).toBe(false);
      expect(ctx.taskService.requireTaskById(tHighRun.id).status).toBe("blocked");

      // Resolving already-resolved blocker throws 409
      expectServiceError(
        () => ctx.blockerService.resolveBlocker(bHigh1.id, ctx.producerMemberId, "dup"),
        409,
        "BLOCKER_ALREADY_RESOLVED",
      );

      // Resolve second blocker on tHighRun: no open blockers remain + active waiting run -> in_progress, shouldResumeRun = true
      const res2 = ctx.blockerService.resolveBlocker(
        bHigh2.id,
        ctx.producerMemberId,
        "Use 3s per GDD",
      );
      expect(res2.taskId).toBe(tHighRun.id);
      expect(res2.shouldResumeRun).toBe(true);
      expect(ctx.taskService.requireTaskById(tHighRun.id).status).toBe("in_progress");
      expect(ctx.taskService.requireRunById(highRunId).status).toBe("running");

      // Resolve blocker on tLowNoRun: no active run -> ready, shouldResumeRun = false
      const resLow = ctx.blockerService.resolveBlocker(
        bLow.id,
        ctx.producerMemberId,
        "Uploaded hero.fbx",
      );
      expect(resLow.taskId).toBe(tLowNoRun.id);
      expect(resLow.shouldResumeRun).toBe(false);
      expect(ctx.taskService.requireTaskById(tLowNoRun.id).status).toBe("ready");

      expect(ctx.blockerService.listGlobalOpenBlockers()).toHaveLength(0);
    } finally {
      ctx.db.close();
    }
  });
});

describe("ArtifactService: path traversal guard, WebP thumbnails, corrupt image degradation, and retention pruning", () => {
  it("rejects traversal/backslash paths, generates 480px WebP thumbnails, degrades gracefully on corrupt images, and prunes only unpinned expired artifacts", async () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "art-proj",
        name: "Art Project",
        engineType: "unity",
        artifactRetentionDays: 30,
      });
      const task = ctx.taskService.createTask({
        projectId: project.id,
        title: "Upload character sprites",
        taskType: "art",
        creatorMemberId: ctx.producerMemberId,
      });

      // 1) Path traversal / unsafe filename rejections
      expectServiceError(
        () => ctx.artifactService.validateSafeRelFileName("../../evil.png"),
        400,
        "INVALID_PATH",
      );
      expectServiceError(
        () => ctx.artifactService.validateSafeRelFileName("a\\b.png"),
        400,
        "INVALID_PATH",
      );
      expectServiceError(
        () => ctx.artifactService.validateSafeRelFileName("/etc/passwd"),
        400,
        "INVALID_PATH",
      );
      expectServiceError(
        () => ctx.artifactService.validateSafeRelFileName("foo\0bar.png"),
        400,
        "INVALID_PATH",
      );

      await expectAsyncServiceError(
        ctx.artifactService.saveUploadedStream(
          {
            projectId: project.id,
            taskId: task.id,
            uploadedByMemberId: ctx.producerMemberId,
            kind: "image",
            name: "../../evil.png",
            mimeType: "image/png",
          },
          Readable.from([Buffer.from("bad")]),
        ),
        400,
        "INVALID_PATH",
      );

      await expectAsyncServiceError(
        ctx.artifactService.saveUploadedStream(
          {
            projectId: project.id,
            taskId: task.id,
            uploadedByMemberId: ctx.producerMemberId,
            kind: "image",
            name: "a\\b.png",
            mimeType: "image/png",
          },
          Readable.from([Buffer.from("bad")]),
        ),
        400,
        "INVALID_PATH",
      );

      // 2) Valid PNG stream -> saved to disk + readable 480px max WebP thumbnail
      const validPngBuffer = await sharp({
        create: {
          width: 800,
          height: 600,
          channels: 4,
          background: { r: 30, g: 144, b: 255, alpha: 1 },
        },
      })
        .png()
        .toBuffer();

      const validArtifact = await ctx.artifactService.saveUploadedStream(
        {
          projectId: project.id,
          taskId: task.id,
          uploadedByMemberId: ctx.producerMemberId,
          kind: "image",
          name: "hero-concept.png",
          mimeType: "image/png",
          pinned: false,
        },
        Readable.from([validPngBuffer.subarray(0, 128), validPngBuffer.subarray(128)]),
      );

      expect(validArtifact.sizeBytes).toBe(validPngBuffer.length);
      expect(validArtifact.thumbnailReady).toBe(true);
      expect(validArtifact.metadata.thumbnailReady).toBe(true);

      const resolvedOriginal = ctx.artifactService.getArtifactFile(validArtifact.id);
      expect(fs.existsSync(resolvedOriginal.absPath)).toBe(true);
      expect(resolvedOriginal.mimeType).toBe("image/png");

      const resolvedThumb = ctx.artifactService.getThumbnailFile(validArtifact.id);
      expect(resolvedThumb).not.toBeNull();
      expect(resolvedThumb!.mimeType).toBe("image/webp");
      const thumbMeta = await sharp(resolvedThumb!.absPath).metadata();
      expect(thumbMeta.format).toBe("webp");
      expect(thumbMeta.width).toBe(480);
      expect(thumbMeta.height).toBe(360);

      // 3) Corrupt fake PNG bytes -> succeeds without crashing and reports thumbnailReady: false
      const corruptBytes = Buffer.from("not-an-image");
      const corruptArtifact = await ctx.artifactService.saveUploadedStream(
        {
          projectId: project.id,
          taskId: task.id,
          uploadedByMemberId: ctx.producerMemberId,
          kind: "image",
          name: "corrupt.png",
          mimeType: "image/png",
        },
        Readable.from([corruptBytes]),
      );

      expect(corruptArtifact.sizeBytes).toBe(corruptBytes.length);
      expect(corruptArtifact.thumbnailReady).toBe(false);
      expect(corruptArtifact.metadata.thumbnailReady).toBe(false);
      expect(ctx.artifactService.getThumbnailFile(corruptArtifact.id)).toBeNull();
      expect(fs.existsSync(ctx.artifactService.getArtifactFile(corruptArtifact.id).absPath)).toBe(
        true,
      );

      // 4) HTML bundle subPath resolution & traversal rejection
      const htmlArtifact = await ctx.artifactService.saveUploadedStream(
        {
          projectId: project.id,
          taskId: task.id,
          uploadedByMemberId: ctx.producerMemberId,
          kind: "html_bundle",
          name: "index.html",
          entryFile: "index.html",
          mimeType: "text/html",
          pinned: true,
        },
        Readable.from([Buffer.from("<html><script src='assets/app.js'></script></html>")]),
      );
      const bundleDir = path.dirname(ctx.artifactService.getArtifactFile(htmlArtifact.id).absPath);
      fs.mkdirSync(path.join(bundleDir, "assets"), { recursive: true });
      fs.writeFileSync(path.join(bundleDir, "assets", "app.js"), "console.log('ok');", "utf8");

      const subJs = ctx.artifactService.getArtifactFile(htmlArtifact.id, "assets/app.js");
      expect(subJs.mimeType).toContain("javascript");
      expect(fs.readFileSync(subJs.absPath, "utf8")).toBe("console.log('ok');");

      expectServiceError(
        () => ctx.artifactService.getArtifactFile(htmlArtifact.id, "../../secret.txt"),
        400,
        "INVALID_PATH",
      );

      // 5) pruneExpiredArtifacts skips pinned = 1 and deletes expired unpinned records + files
      const nowMs = Date.now();
      const dayMs = 24 * 3600 * 1000;
      // Backdate validArtifact (unpinned) by 31 days and htmlArtifact (pinned) by 45 days;
      // keep corruptArtifact (unpinned) fresh at 5 days ago
      ctx.db
        .prepare("UPDATE artifacts SET created_at = ? WHERE id = ?")
        .run(nowMs - 31 * dayMs, validArtifact.id);
      ctx.db
        .prepare("UPDATE artifacts SET created_at = ? WHERE id = ?")
        .run(nowMs - 45 * dayMs, htmlArtifact.id);
      ctx.db
        .prepare("UPDATE artifacts SET created_at = ? WHERE id = ?")
        .run(nowMs - 5 * dayMs, corruptArtifact.id);

      const pruneRes = ctx.artifactService.pruneExpiredArtifacts(nowMs);
      expect(pruneRes.deletedCount).toBe(1);
      expect(pruneRes.freedBytes).toBeGreaterThanOrEqual(validPngBuffer.length);

      expect(ctx.artifactService.getArtifactById(validArtifact.id)).toBeNull();
      expect(fs.existsSync(resolvedOriginal.absPath)).toBe(false);
      expect(fs.existsSync(resolvedThumb!.absPath)).toBe(false);

      // Pinned old artifact & fresh unpinned artifact remain intact
      expect(ctx.artifactService.getArtifactById(htmlArtifact.id)).not.toBeNull();
      expect(fs.existsSync(ctx.artifactService.getArtifactFile(htmlArtifact.id).absPath)).toBe(
        true,
      );
      expect(ctx.artifactService.getArtifactById(corruptArtifact.id)).not.toBeNull();
    } finally {
      ctx.db.close();
    }
  });

  it("strips caller thumbnailRelPath/thumbnailReady and never deletes arbitrary artifactsDir files during pruneExpiredArtifacts", async () => {
    const ctx = setupContext();
    try {
      const projA = ctx.projectService.createProject({
        slug: "proj-a",
        name: "Project A",
        engineType: "unity",
        artifactRetentionDays: 30,
      });
      const projB = ctx.projectService.createProject({
        slug: "proj-b",
        name: "Project B",
        engineType: "unity",
        artifactRetentionDays: 30,
      });
      const taskA = ctx.taskService.createTask({
        projectId: projA.id,
        title: "Protected target artifact",
        taskType: "art",
        creatorMemberId: ctx.producerMemberId,
      });
      const taskB = ctx.taskService.createTask({
        projectId: projB.id,
        title: "Malicious metadata upload",
        taskType: "config",
        creatorMemberId: ctx.producerMemberId,
      });

      const protectedArtifact = await ctx.artifactService.saveUploadedStream(
        {
          projectId: projA.id,
          taskId: taskA.id,
          uploadedByMemberId: ctx.producerMemberId,
          kind: "markdown",
          name: "secret-spec.md",
          mimeType: "text/markdown",
          pinned: true,
        },
        Readable.from([Buffer.from("# Protected")]),
      );
      const protectedAbsPath = ctx.artifactService.getArtifactFile(protectedArtifact.id).absPath;

      // Attempt to smuggle another artifact's storageRelPath via metadata.thumbnailRelPath
      const maliciousArtifact = await ctx.artifactService.saveUploadedStream(
        {
          projectId: projB.id,
          taskId: taskB.id,
          uploadedByMemberId: ctx.producerMemberId,
          kind: "json",
          name: "payload.json",
          mimeType: "application/json",
          pinned: false,
          metadata: {
            note: "user-tag",
            thumbnailReady: true,
            thumbnailRelPath: protectedArtifact.storageRelPath,
          },
        },
        Readable.from([Buffer.from('{"ok":true}')]),
      );

      expect(maliciousArtifact.thumbnailReady).toBe(false);
      expect(maliciousArtifact.metadata.thumbnailReady).toBe(false);
      expect(maliciousArtifact.metadata.thumbnailRelPath).toBeUndefined();
      expect(maliciousArtifact.metadata.note).toBe("user-tag");
      expect(ctx.artifactService.getThumbnailFile(maliciousArtifact.id)).toBeNull();

      // Even if metadata_json in DB were tampered directly, pruning must ignore non-deterministic thumbnailRelPath
      const nowMs = Date.now();
      const expiredAt = nowMs - 35 * 24 * 3600 * 1000;
      ctx.db
        .prepare("UPDATE artifacts SET created_at = ?, metadata_json = ? WHERE id = ?")
        .run(
          expiredAt,
          JSON.stringify({
            thumbnailReady: true,
            thumbnailRelPath: protectedArtifact.storageRelPath,
          }),
          maliciousArtifact.id,
        );

      const pruneRes = ctx.artifactService.pruneExpiredArtifacts(nowMs);
      expect(pruneRes.deletedCount).toBe(1);
      expect(fs.existsSync(protectedAbsPath)).toBe(true);
      expect(ctx.artifactService.getArtifactById(protectedArtifact.id)).not.toBeNull();
    } finally {
      ctx.db.close();
    }
  });
});

describe("Omitting runId on active tasks falls back to task.activeRunId", () => {
  it("requestGate and decideGate without runId pause, complete/resume, release locks, and revoke token for activeRunId", () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "fallback-gate",
        name: "Fallback Gate",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(ctx.authService, ctx.runnerService, "Mac-1");
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/fallback-gate",
        isPrimary: true,
      });
      const dev = createAgentMember(ctx.memberService, "tech-lead", "DevBot");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: dev.id });

      const task = ctx.taskService.createTask({
        projectId: project.id,
        title: "Active task gated by taskId only",
        taskType: "code",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const plans = ctx.schedulerService.dispatchReadyTasks();
      expect(plans).toHaveLength(1);
      const runId = plans[0].run.id;
      ctx.schedulerService.markRunStarted(runId, 7777, "ext-fallback-1");

      const lockRes = ctx.lockService.acquireLock({
        runnerId: runner.id,
        projectId: project.id,
        taskId: task.id,
        runId,
        scope: "project",
        resourceName: "unity-editor",
      });
      expect(lockRes.status).toBe("acquired");

      // 1) requestGate omitting runId pauses activeRunId and sets gate.runId
      const resumeGate = ctx.gateService.requestGate({
        taskId: task.id,
        gateType: "interactive_review",
        onApprove: "resume_task",
        title: "Pause without runId",
        summaryMd: "Confirm step 1",
        artifactIds: [],
      });
      expect(resumeGate.runId).toBe(runId);
      expect(ctx.taskService.requireRunById(runId).status).toBe("paused_gate");

      // Even if gate.run_id were null in DB, decideGate falls back to task.activeRunId
      ctx.db.prepare("UPDATE gates SET run_id = NULL WHERE id = ?").run(resumeGate.id);
      const resumeDecision = ctx.gateService.decideGate(
        resumeGate.id,
        "approved",
        "Continue",
        { step: 1 },
      );
      expect(resumeDecision.wakeRunId).toBe(runId);
      expect(resumeDecision.externalSessionId).toBe("ext-fallback-1");
      expect(ctx.taskService.requireRunById(runId).status).toBe("running");

      // 2) complete_task gate omitting runId releases locks and revokes token
      const finalGate = ctx.gateService.requestGate({
        taskId: task.id,
        gateType: "release_approval",
        onApprove: "complete_task",
        title: "Finish without runId",
        summaryMd: "All done",
        artifactIds: [],
      });
      expect(finalGate.runId).toBe(runId);

      ctx.db.prepare("UPDATE gates SET run_id = NULL WHERE id = ?").run(finalGate.id);
      const completeDecision = ctx.gateService.decideGate(finalGate.id, "approved", "Ship it");
      expect(completeDecision.task.status).toBe("done");
      expect(completeDecision.task.activeRunId).toBeNull();
      expect(ctx.taskService.requireRunById(runId).status).toBe("succeeded");
      expect(ctx.lockService.listActiveLocksAndQueue().locks).toHaveLength(0);
      expect(ctx.revocationSet.isRevoked(runId)).toBe(true);
    } finally {
      ctx.db.close();
    }
  });

  it("reportBlocker without runId pauses task.activeRunId to waiting_input and resolveBlocker resumes it", () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "fallback-blocker",
        name: "Fallback Blocker",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(ctx.authService, ctx.runnerService, "Mac-1");
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/fallback-blocker",
        isPrimary: true,
      });
      const dev = createAgentMember(ctx.memberService, "tech-lead", "DevBot");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: dev.id });

      const task = ctx.taskService.createTask({
        projectId: project.id,
        title: "Active task blocked by taskId only",
        taskType: "code",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const plans = ctx.schedulerService.dispatchReadyTasks();
      expect(plans).toHaveLength(1);
      const runId = plans[0].run.id;
      ctx.schedulerService.markRunStarted(runId, 8888, "ext-fallback-blocker");

      const blocker = ctx.blockerService.reportBlocker({
        taskId: task.id,
        reportedByMemberId: ctx.producerMemberId,
        category: "human_decision",
        title: "Hold on producer decision",
        detailMd: "Paused via taskId only",
      });

      expect(blocker.runId).toBe(runId);
      expect(ctx.taskService.requireTaskById(task.id).status).toBe("blocked");
      expect(ctx.taskService.requireTaskById(task.id).activeRunId).toBe(runId);
      expect(ctx.taskService.requireRunById(runId).status).toBe("waiting_input");

      const resolved = ctx.blockerService.resolveBlocker(
        blocker.id,
        ctx.producerMemberId,
        "Proceed with option A",
      );
      expect(resolved.shouldResumeRun).toBe(true);
      expect(resolved.wakeRunId).toBe(runId);
      expect(resolved.task.status).toBe("in_progress");
      expect(ctx.taskService.requireRunById(runId).status).toBe("running");
    } finally {
      ctx.db.close();
    }
  });
});

describe("Final branch review regressions: cancelTask cleanup, state-machine guards, and 3-level rollup", () => {
  it("cancelTask closes open blockers & pending gates, excludes done/cancelled from inbox, and blocks decideGate on done/cancelled tasks", () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "cancel-cleanup",
        name: "Cancel Cleanup",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(ctx.authService, ctx.runnerService, "Mac-Cancel");
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/cancel-cleanup",
        isPrimary: true,
      });
      const dev = createAgentMember(ctx.memberService, "client-dev", "CancelDev");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: dev.id });

      const blockedTask = ctx.taskService.createTask({
        projectId: project.id,
        title: "Blocked then cancelled",
        taskType: "code",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const gatedTask = ctx.taskService.createTask({
        projectId: project.id,
        title: "In review then cancelled",
        taskType: "art",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
      });

      const plans = ctx.schedulerService.dispatchReadyTasks();
      const bPlan = plans.find((p) => p.task.id === blockedTask.id)!;
      const gPlan = plans.find((p) => p.task.id === gatedTask.id)!;
      ctx.schedulerService.markRunStarted(bPlan.run.id, 101);
      ctx.schedulerService.markRunStarted(gPlan.run.id, 102);

      const blocker = ctx.blockerService.reportBlocker({
        runId: bPlan.run.id,
        category: "human_decision",
        title: "Need call",
        detailMd: "Choose A or B",
      });
      const gate = ctx.gateService.requestGate({
        runId: gPlan.run.id,
        gateType: "art_style_review",
        onApprove: "complete_task",
        title: "Art review",
        summaryMd: "Check art",
        artifactIds: [],
      });

      expect(ctx.blockerService.listGlobalOpenBlockers(project.id)).toHaveLength(1);
      expect(ctx.gateService.listGlobalPendingGates(project.id)).toHaveLength(1);

      const cancelB = ctx.taskService.cancelTask(blockedTask.id);
      expect(cancelB.closedBlockers).toHaveLength(1);
      expect(cancelB.closedBlockers[0].id).toBe(blocker.id);
      expect(cancelB.closedBlockers[0].status).toBe("resolved");
      expect(cancelB.closedBlockers[0].resolutionNote).toBe("任务已取消");

      const cancelG = ctx.taskService.cancelTask(gatedTask.id);
      expect(cancelG.closedGates).toHaveLength(1);
      expect(cancelG.closedGates[0].id).toBe(gate.id);
      expect(cancelG.closedGates[0].status).toBe("rejected");
      expect(cancelG.closedGates[0].responseComment).toBe("任务已取消");

      expect(ctx.blockerService.listGlobalOpenBlockers(project.id)).toHaveLength(0);
      expect(ctx.gateService.listGlobalPendingGates(project.id)).toHaveLength(0);

      // Defensive guard: even if an orphan pending gate row existed on a cancelled/done task, inbox skips it and decideGate throws 409 INVALID_TASK_STATE
      const doneTask = ctx.taskService.createTask({
        projectId: project.id,
        title: "Already done task",
        taskType: "code",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const [donePlan] = ctx.schedulerService.dispatchReadyTasks();
      ctx.taskService.completeTask(donePlan.run.id, { summaryMd: "Finished" });
      ctx.db
        .prepare(
          `INSERT INTO gates (id, project_id, task_id, run_id, gate_type, on_approve, title, summary_md, reviewer_member_id, artifact_ids_json, interactive_schema_json, status, created_at)
           VALUES ('orphan-gate-1', ?, ?, NULL, 'custom', 'complete_task', 'Stale gate', '', NULL, '[]', NULL, 'pending', ?)`,
        )
        .run(project.id, doneTask.id, Date.now());
      expect(ctx.gateService.listGlobalPendingGates(project.id)).toHaveLength(0);
      expectServiceError(
        () => ctx.gateService.decideGate("orphan-gate-1", "approved", "Late"),
        409,
        "INVALID_TASK_STATE",
      );
    } finally {
      ctx.db.close();
    }
  });

  it("prevents gate/lock state-machine bypass via resolveBlocker and completeTask", () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "sm-guard",
        name: "State Machine Guard",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(ctx.authService, ctx.runnerService, "Mac-SM");
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/sm-guard",
        isPrimary: true,
      });
      const dev1 = createAgentMember(ctx.memberService, "client-dev", "SMDev1");
      const dev2 = createAgentMember(ctx.memberService, "server-dev", "SMDev2");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: dev1.id });
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: dev2.id });

      // 1) Task with pending gate -> completeTask rejected with 409 PENDING_GATE_EXISTS; resolveBlocker restores in_review/paused_gate
      const gatedTask = ctx.taskService.createTask({
        projectId: project.id,
        title: "Gated + Blocked",
        taskType: "code",
        assigneeMemberId: dev1.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const [gatedPlan] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(gatedPlan.run.id, 301);
      ctx.gateService.requestGate({
        runId: gatedPlan.run.id,
        gateType: "design_approval",
        onApprove: "resume_task",
        title: "Design check",
        summaryMd: "Check",
        artifactIds: [],
      });
      expectServiceError(
        () => ctx.taskService.completeTask(gatedPlan.run.id, { summaryMd: "Bypass" }),
        409,
        "PENDING_GATE_EXISTS",
      );

      const bGated = ctx.blockerService.reportBlocker({
        runId: gatedPlan.run.id,
        category: "spec_conflict",
        title: "Question while gated",
        detailMd: "Clarify",
      });
      expect(ctx.taskService.requireTaskById(gatedTask.id).status).toBe("blocked");
      const resGated = ctx.blockerService.resolveBlocker(
        bGated.id,
        ctx.producerMemberId,
        "Clarified",
      );
      expect(resGated.shouldResumeRun).toBe(false);
      expect(resGated.wakeRunId).toBeNull();
      expect(resGated.task.status).toBe("in_review");
      expect(ctx.taskService.requireRunById(gatedPlan.run.id).status).toBe("paused_gate");

      // 2) Active in_progress task waiting in lock_wait_queue -> resolveBlocker restores in_progress + waiting_lock
      const holder = ctx.taskService.createTask({
        projectId: project.id,
        title: "Lock Holder",
        taskType: "code",
        assigneeMemberId: dev2.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const [holderPlan] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(holderPlan.run.id, 302);
      ctx.lockService.acquireLock({
        runnerId: runner.id,
        projectId: project.id,
        taskId: holder.id,
        runId: holderPlan.run.id,
        scope: "project",
        resourceName: "unity-editor",
      });

      const dev3 = createAgentMember(ctx.memberService, "ui-artist", "SMDev3");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: dev3.id });
      const lockWaiter = ctx.taskService.createTask({
        projectId: project.id,
        title: "Dynamic lock waiter",
        taskType: "code",
        assigneeMemberId: dev3.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const [waiterPlan] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(waiterPlan.run.id, 303);
      const lockAttempt = ctx.lockService.acquireLock({
        runnerId: runner.id,
        projectId: project.id,
        taskId: lockWaiter.id,
        runId: waiterPlan.run.id,
        scope: "project",
        resourceName: "unity-editor",
      });
      expect(lockAttempt.status).toBe("queued");
      ctx.db
        .prepare("UPDATE task_runs SET status = 'waiting_lock' WHERE id = ?")
        .run(waiterPlan.run.id);

      const bLock = ctx.blockerService.reportBlocker({
        runId: waiterPlan.run.id,
        category: "lock_timeout",
        title: "Waiting on unity-editor",
        detailMd: "Still queued",
      });
      const resLock = ctx.blockerService.resolveBlocker(
        bLock.id,
        ctx.producerMemberId,
        "Continue waiting for lock",
      );
      expect(resLock.shouldResumeRun).toBe(false);
      expect(resLock.wakeRunId).toBeNull();
      expect(resLock.task.status).toBe("in_progress");
      expect(ctx.taskService.requireRunById(waiterPlan.run.id).status).toBe("waiting_lock");

      // 3) Pre-start queued task waiting on static lock -> resolveBlocker restores queued + waiting_lock
      const dev4 = createAgentMember(ctx.memberService, "qa-lead", "SMDev4");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: dev4.id });
      const staticScheduler = new SchedulerService(ctx.db, {
        taskService: ctx.taskService,
        dagService: ctx.dagService,
        projectService: ctx.projectService,
        runnerService: ctx.runnerService,
        skillService: ctx.skillService,
        memberService: ctx.memberService,
        revocationSet: ctx.revocationSet,
        config: ctx.config,
        acquireStaticLocks: ({ runnerId, projectId: pId, taskId: tId, runId: rId, requiredLocks }) => {
          let allOk = true;
          for (const spec of requiredLocks) {
            const res = ctx.lockService.acquireLock({
              runnerId,
              projectId: pId,
              taskId: tId,
              runId: rId,
              scope: "project",
              resourceName: spec,
            });
            if (res.status !== "acquired") allOk = false;
          }
          return allOk;
        },
      });
      const queuedTask = ctx.taskService.createTask({
        projectId: project.id,
        title: "Pre-start static lock task",
        taskType: "qa",
        assigneeMemberId: dev4.id,
        creatorMemberId: ctx.producerMemberId,
        requiredLocks: ["unity-editor"],
      });
      expect(staticScheduler.dispatchReadyTasks()).toHaveLength(0);
      const queuedRunId = ctx.taskService.requireTaskById(queuedTask.id).activeRunId!;
      expect(ctx.taskService.requireTaskById(queuedTask.id).status).toBe("queued");
      const bQueued = ctx.blockerService.reportBlocker({
        runId: queuedRunId,
        category: "human_decision",
        title: "Need config check before start",
        detailMd: "Verify",
      });
      const resQueued = ctx.blockerService.resolveBlocker(
        bQueued.id,
        ctx.producerMemberId,
        "Verified",
      );
      expect(resQueued.shouldResumeRun).toBe(false);
      expect(resQueued.task.status).toBe("queued");
      expect(ctx.taskService.requireRunById(queuedRunId).status).toBe("waiting_lock");
    } finally {
      ctx.db.close();
    }
  });

  it("propagates recursive createdFinalGate in 3-level trees via decideGate and collects non-cancelled child artifactIds", async () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "three-level-gate",
        name: "Three Level Gate",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(ctx.authService, ctx.runnerService, "Mac-3L");
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/3l-gate",
        isPrimary: true,
      });
      const orch = createAgentMember(ctx.memberService, "producer-orchestrator", "Orch3L");
      const dev = createAgentMember(ctx.memberService, "client-dev", "Dev3L");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: orch.id });
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: dev.id });

      const epic = ctx.taskService.createTask({
        projectId: project.id,
        title: "Grandparent Epic",
        taskType: "epic",
        assigneeMemberId: orch.id,
        creatorMemberId: ctx.producerMemberId,
        reviewerMemberId: ctx.producerMemberId,
        requireFinalGate: true,
      });
      const [epicPlan] = ctx.schedulerService.dispatchReadyTasks();
      const feature = ctx.taskService.createSubtask(epicPlan.run, {
        title: "Feature (auto_done)",
        taskType: "code",
        assigneeMemberId: orch.id,
        requireFinalGate: false,
      });
      ctx.taskService.completeTask(epicPlan.run.id, {
        summaryMd: "Split to feature",
        handoffToChildren: true,
      });

      const [featurePlan] = ctx.schedulerService.dispatchReadyTasks();
      const subtask = ctx.taskService.createSubtask(featurePlan.run, {
        title: "Leaf Subtask",
        taskType: "code",
        assigneeMemberId: dev.id,
      });
      const cancelledSubtask = ctx.taskService.createSubtask(featurePlan.run, {
        title: "Cancelled Sibling",
        taskType: "code",
        assigneeMemberId: dev.id,
      });
      ctx.taskService.completeTask(featurePlan.run.id, {
        summaryMd: "Split to leaves",
        handoffToChildren: true,
      });

      const leafPlans = ctx.schedulerService.dispatchReadyTasks();
      const subPlan = leafPlans.find((p) => p.task.id === subtask.id)!;
      const cancelPlan = leafPlans.find((p) => p.task.id === cancelledSubtask.id)!;

      const keptArtifact = await ctx.artifactService.saveUploadedStream(
        {
          projectId: project.id,
          taskId: subtask.id,
          runId: subPlan.run.id,
          uploadedByMemberId: dev.id,
          kind: "markdown",
          name: "leaf-deliverable.md",
          mimeType: "text/markdown",
        },
        Readable.from([Buffer.from("# Deliverable")]),
      );
      await ctx.artifactService.saveUploadedStream(
        {
          projectId: project.id,
          taskId: cancelledSubtask.id,
          runId: cancelPlan.run.id,
          uploadedByMemberId: dev.id,
          kind: "markdown",
          name: "cancelled-artifact.md",
          mimeType: "text/markdown",
        },
        Readable.from([Buffer.from("# Ignored")]),
      );

      ctx.taskService.cancelTask(cancelledSubtask.id);
      const subGate = ctx.gateService.requestGate({
        runId: subPlan.run.id,
        gateType: "design_approval",
        onApprove: "complete_task",
        title: "Approve leaf",
        summaryMd: "Leaf done",
        artifactIds: [keptArtifact.id],
      });

      const decision = ctx.gateService.decideGate(subGate.id, "approved", "Ship it");
      expect(ctx.taskService.requireTaskById(feature.id).status).toBe("done");
      expect(ctx.taskService.requireTaskById(epic.id).status).toBe("in_review");
      expect(decision.rolledUpEpicIds).toEqual([feature.id, epic.id]);
      expect(decision.createdFinalGate).not.toBeNull();
      expect(decision.createdFinalGate!.taskId).toBe(epic.id);
      expect(decision.createdFinalGate!.artifactIds).toEqual([keptArtifact.id]);
    } finally {
      ctx.db.close();
    }
  });
});
