import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  McpToolOutputSchemas,
  type McpToolName,
  type McpToolOutputMap,
  type TaskTokenPayload,
} from "@gamestudio/protocol";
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
import { SchedulerService } from "../src/services/scheduler-service.js";
import { LockService } from "../src/services/lock-service.js";
import { BlockerService } from "../src/services/blocker-service.js";
import { GateService } from "../src/services/gate-service.js";
import { ArtifactService } from "../src/services/artifact-service.js";
import { ConversationService } from "../src/services/conversation-service.js";
import { McpDispatcher } from "../src/services/mcp-dispatcher.js";

const tempDirs: string[] = [];

function setupContext(nowRef: { value: number } = { value: 1_700_000_000_000 }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gamestudio-conv-mcp-test-"));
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
  const conversationService = new ConversationService(db, {
    taskService,
    memberService,
    projectService,
    runnerService,
    skillService,
    blockerService,
    revocationSet,
    config,
    now: () => nowRef.value,
  });
  const mcpDispatcher = new McpDispatcher(db, {
    taskService,
    dagService,
    schedulerService,
    lockService,
    blockerService,
    gateService,
    artifactService,
    conversationService,
    memberService,
    projectService,
    revocationSet,
    config,
    now: () => nowRef.value,
  });

  return {
    db,
    config,
    nowRef,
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
    conversationService,
    mcpDispatcher,
  };
}

function createAgentMember(
  memberService: MemberService,
  roleSlug: string,
  displayName: string,
  preferredRunnerId: string | null = null,
) {
  const role = memberService.getRoleProfileBySlug(roleSlug);
  if (!role) {
    throw new Error(`Missing role ${roleSlug}`);
  }
  return memberService.createMember({
    kind: "agent",
    displayName,
    roleProfileId: role.id,
    preferredRunnerId,
  });
}

function registerOnlineRunner(
  authService: AuthService,
  runnerService: RunnerService,
  name: string,
  installedAgents = ["antigravity", "opencode2", "codex"],
  maxConcurrentRuns = 4,
) {
  const token = authService.createRunnerToken(name);
  return runnerService.registerRunner(token.id, {
    name,
    os: "darwin",
    arch: "arm64",
    installedAgents,
    capabilities: ["unity"],
    maxConcurrentRuns,
  });
}

function makeTaskToken(
  run: { projectId: string; taskId: string; id: string; memberId: string },
  roleProfileId: string,
  expOffsetSec = 3600,
): TaskTokenPayload {
  return {
    projectId: run.projectId,
    taskId: run.taskId,
    runId: run.id,
    memberId: run.memberId,
    roleProfileId,
    exp: Math.floor(Date.now() / 1000) + expOffsetSec,
  };
}

async function expectAsyncServiceError(
  fn: () => Promise<unknown>,
  statusCode: number,
  code?: string,
) {
  try {
    await fn();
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

function expectSyncServiceError(
  fn: () => unknown,
  statusCode: number,
  code?: string,
) {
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

function validateOutput<K extends McpToolName>(
  toolName: K,
  output: unknown,
): McpToolOutputMap[K] {
  return McpToolOutputSchemas[toolName].parse(output) as McpToolOutputMap[K];
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("ConversationService: unified conversations, pagination & 4-tier studio_ask_member routing", () => {
  it("supports idempotent conversations, sourceExternalId dedup, and cursor pagination", () => {
    const ctx = setupContext();
    try {
      const projectA = ctx.projectService.createProject({
        slug: "proj-conv-a",
        name: "Conv Project A",
        engineType: "unity",
      });
      const projectB = ctx.projectService.createProject({
        slug: "proj-conv-b",
        name: "Conv Project B",
        engineType: "unity",
      });
      const taskA = ctx.taskService.createTask({
        projectId: projectA.id,
        title: "Task A",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
      });

      expectSyncServiceError(
        () =>
          ctx.conversationService.getOrCreateConversation(
            projectB.id,
            taskA.id,
            "task_session",
          ),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );

      const conv1 = ctx.conversationService.getOrCreateConversation(
        projectA.id,
        taskA.id,
        "task_session",
      );
      const conv2 = ctx.conversationService.getOrCreateConversation(
        projectA.id,
        taskA.id,
        "task_session",
      );
      expect(conv2.id).toBe(conv1.id);

      const m1 = ctx.conversationService.appendMessage({
        conversationId: conv1.id,
        senderMemberId: ctx.producerMemberId,
        senderKind: "human",
        msgType: "chat",
        bodyMd: "msg 1",
        sourceExternalId: "ext-msg-1",
        createdAt: 1000,
      });
      const m1Dup = ctx.conversationService.appendMessage({
        conversationId: conv1.id,
        senderMemberId: ctx.producerMemberId,
        senderKind: "human",
        msgType: "chat",
        bodyMd: "msg 1 duplicate",
        sourceExternalId: "ext-msg-1",
        createdAt: 1001,
      });
      expect(m1Dup.id).toBe(m1.id);

      const m2 = ctx.conversationService.appendMessage({
        conversationId: conv1.id,
        senderKind: "agent",
        msgType: "chat",
        bodyMd: "msg 2",
        createdAt: 1000,
      });
      const m3 = ctx.conversationService.appendMessage({
        conversationId: conv1.id,
        senderKind: "agent",
        msgType: "chat",
        bodyMd: "msg 3",
        createdAt: 2000,
      });
      const m4 = ctx.conversationService.appendMessage({
        conversationId: conv1.id,
        senderKind: "system",
        msgType: "tool_event",
        bodyMd: "msg 4",
        createdAt: 3000,
      });

      const page1 = ctx.conversationService.listMessagesPaginated(
        conv1.id,
        undefined,
        2,
      );
      expect(page1.items.map((m) => m.id)).toEqual([m1.id, m2.id]);
      expect(page1.nextCursor).toBe(m2.id);

      const page2 = ctx.conversationService.listMessagesPaginated(
        conv1.id,
        page1.nextCursor!,
        2,
      );
      expect(page2.items.map((m) => m.id)).toEqual([m3.id, m4.id]);
      expect(page2.nextCursor).toBeNull();

      expectSyncServiceError(
        () => ctx.conversationService.listMessagesPaginated(conv1.id, "missing", 2),
        400,
        "INVALID_CURSOR",
      );

      // Backward tail pagination (direction='desc'): returns latest N items chronologically & paginates older
      const m5 = ctx.conversationService.appendMessage({
        conversationId: conv1.id,
        senderKind: "agent",
        msgType: "chat",
        bodyMd: "msg 5",
        createdAt: 4000,
      });

      const descPage1 = ctx.conversationService.listMessagesPaginated(
        conv1.id,
        undefined,
        2,
        "desc",
      );
      expect(descPage1.items.map((m) => m.id)).toEqual([m4.id, m5.id]);
      expect(descPage1.nextCursor).toMatch(/^3000:\d+$/);

      const descPage2 = ctx.conversationService.listMessagesPaginated(
        conv1.id,
        descPage1.nextCursor!,
        2,
        "desc",
      );
      expect(descPage2.items.map((m) => m.id)).toEqual([m2.id, m3.id]);
      expect(descPage2.nextCursor).toMatch(/^1000:\d+$/);

      const descPage3 = ctx.conversationService.listMessagesPaginated(
        conv1.id,
        descPage2.nextCursor!,
        2,
        "desc",
      );
      expect(descPage3.items.map((m) => m.id)).toEqual([m1.id]);
      expect(descPage3.nextCursor).toBeNull();

      expectSyncServiceError(
        () =>
          ctx.conversationService.listMessagesPaginated(
            conv1.id,
            "999999999:999999",
            2,
            "desc",
          ),
        400,
        "INVALID_CURSOR",
      );
    } finally {
      ctx.db.close();
    }
  });

  it("routes Tier 1 (human) & Tier 2 (targetTaskId active run or <24h external_session_id)", async () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "proj-tier-12",
        name: "Tier 1 & 2 Project",
        engineType: "unity",
      });
      const otherProject = ctx.projectService.createProject({
        slug: "proj-tier-other",
        name: "Other Project",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-Tier12",
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/proj-tier-12",
        isPrimary: true,
      });

      const uiArtist = createAgentMember(ctx.memberService, "ui-artist", "UI-1");
      const designer = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "Design-1",
      );
      const clientDev = createAgentMember(
        ctx.memberService,
        "client-dev",
        "Client-1",
      );
      for (const m of [uiArtist, designer, clientDev]) {
        ctx.memberService.assignMemberToProject({
          projectId: project.id,
          memberId: m.id,
        });
      }

      const taskUi = ctx.taskService.createTask({
        projectId: project.id,
        title: "Draw Icon",
        taskType: "art",
        assigneeMemberId: uiArtist.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const taskDesign = ctx.taskService.createTask({
        projectId: project.id,
        title: "Config Quality Enum",
        taskType: "config",
        assigneeMemberId: designer.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const taskClient = ctx.taskService.createTask({
        projectId: project.id,
        title: "Client Feature",
        taskType: "code",
        assigneeMemberId: clientDev.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const foreignTask = ctx.taskService.createTask({
        projectId: otherProject.id,
        title: "Foreign Task",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
      });

      const plans = ctx.schedulerService.dispatchReadyTasks();
      expect(plans).toHaveLength(3);
      const uiPlan = plans.find((p) => p.task.id === taskUi.id)!;
      const designPlan = plans.find((p) => p.task.id === taskDesign.id)!;
      const clientPlan = plans.find((p) => p.task.id === taskClient.id)!;

      ctx.schedulerService.markRunStarted(uiPlan.run.id, 101, "ext-ui");
      ctx.schedulerService.markRunStarted(designPlan.run.id, 102, "ext-design");
      ctx.schedulerService.markRunStarted(clientPlan.run.id, 103, "ext-client");

      // Cross-project targetTaskId rejected with 403
      expectSyncServiceError(
        () =>
          ctx.conversationService.askMember(uiPlan.run.id, {
            targetTaskId: foreignTask.id,
            subject: "Foreign check",
            questionMd: "Should fail",
            blocking: true,
          }),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );

      // Tier 1: human member -> structured_thread + human notification + waiting_reply
      const humanAsk = ctx.conversationService.askMember(uiPlan.run.id, {
        targetMemberId: ctx.producerMemberId,
        subject: "Need art direction",
        questionMd: "Dark fantasy or stylized?",
        blocking: true,
      });
      expect(humanAsk.status).toBe("dispatched");
      expect(humanAsk.routedTier).toBe("human");
      expect(humanAsk.turnCount).toBe(1);
      expect(
        humanAsk.sideEffects.some(
          (e) =>
            e.type === "human.notification" &&
            e.targetMemberId === ctx.producerMemberId,
        ),
      ).toBe(true);
      expect(ctx.taskService.requireRunById(uiPlan.run.id).status).toBe(
        "waiting_reply",
      );

      // Human replies via ConversationService -> wakes uiRun back to running
      const humanReply = ctx.conversationService.replyMessage(
        { memberId: ctx.producerMemberId, projectId: project.id },
        {
          messageId: humanAsk.messageId!,
          replyMd: "Use stylized palette",
          artifactIds: [],
        },
      );
      expect(humanReply.replyMessage.replyToMessageId).toBe(humanAsk.messageId);
      expect(humanReply.replyMessage.senderKind).toBe("human");
      expect(humanReply.wokeRunId).toBe(uiPlan.run.id);
      expect(ctx.taskService.requireRunById(uiPlan.run.id).status).toBe("running");

      // Tier 2a: explicit targetTaskId targeting active run
      const activeAsk = ctx.conversationService.askMember(uiPlan.run.id, {
        targetTaskId: taskDesign.id,
        subject: "Quality enum",
        questionMd: "What is Quality=3?",
        blocking: true,
      });
      expect(activeAsk.status).toBe("dispatched");
      expect(activeAsk.routedTier).toBe("target_task_active");
      expect(
        activeAsk.sideEffects.some(
          (e) =>
            e.type === "run.message" &&
            e.runnerId === runner.id &&
            e.message.runId === designPlan.run.id,
        ),
      ).toBe(true);
      expect(ctx.taskService.requireRunById(uiPlan.run.id).status).toBe(
        "waiting_reply",
      );

      const designReply = ctx.conversationService.replyMessage(designPlan.run.id, {
        messageId: activeAsk.messageId!,
        replyMd: "Quality=3 is Blue Rare",
        artifactIds: [],
      });
      expect(designReply.wokeRunId).toBe(uiPlan.run.id);
      expect(ctx.taskService.requireRunById(uiPlan.run.id).status).toBe("running");

      // Complete taskClient (<24h external_session_id = 'ext-client', revokes clientPlan.run.id)
      ctx.taskService.completeTask(clientPlan.run.id, {
        summaryMd: "Client done",
      });
      expect(ctx.revocationSet.isRevoked(clientPlan.run.id)).toBe(true);

      // Tier 2b: explicit targetTaskId with no active run but <24h external_session_id
      const resumeAsk = ctx.conversationService.askMember(uiPlan.run.id, {
        targetTaskId: taskClient.id,
        subject: "Event payload",
        questionMd: "What event name did you emit?",
        blocking: true,
      });
      expect(resumeAsk.status).toBe("dispatched");
      expect(resumeAsk.routedTier).toBe("target_task_resume");
      const wakeEffect = resumeAsk.sideEffects.find((e) => e.type === "run.start");
      expect(wakeEffect).toBeDefined();
      if (wakeEffect && wakeEffect.type === "run.start") {
        expect(wakeEffect.message.externalSessionId).toBe("ext-client");
        expect(wakeEffect.message.briefMd).toContain("[STUDIO_CONSULTATION]");
        expect(wakeEffect.message.runKind).toBe("consultation");

        // Woken consultation run can reply via McpDispatcher without 403 TOKEN_REVOKED
        // and auto-completes without mutating taskClient!
        const wokenToken: TaskTokenPayload = {
          projectId: project.id,
          taskId: wakeEffect.message.taskId,
          runId: wakeEffect.message.runId,
          memberId: wakeEffect.message.memberId!,
          roleProfileId: wakeEffect.message.roleProfileId!,
          exp: Math.floor(Date.now() / 1000) + 3600,
        };
        const replyDispatch = await ctx.mcpDispatcher.dispatch(
          wokenToken,
          "studio_reply_message",
          {
            messageId: resumeAsk.messageId!,
            replyMd: "Emitted OnTowerBuilt",
          },
        );
        const parsedOut = validateOutput(
          "studio_reply_message",
          replyDispatch.output,
        );
        expect(parsedOut.wokeRunId).toBe(uiPlan.run.id);
        expect(
          ctx.taskService.requireRunById(wakeEffect.message.runId).status,
        ).toBe("succeeded");
        expect(ctx.taskService.requireRunById(uiPlan.run.id).status).toBe(
          "running",
        );
      }
    } finally {
      ctx.db.close();
    }
  });

  it("routes Tier 3 (same-Epic priority vs project most-recent) and Tier 4 (consultation run & no-runner escalation)", async () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "proj-tier-34",
        name: "Tier 3 & 4 Project",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Win-Tier34",
        ["antigravity", "opencode2", "codex"],
        4,
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "D:\\proj-tier-34",
        isPrimary: true,
      });

      const uiArtist = createAgentMember(ctx.memberService, "ui-artist", "UI-A");
      const design1 = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "Design-Epic1",
      );
      const design2 = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "Design-Epic2",
      );
      const serverDev = createAgentMember(
        ctx.memberService,
        "server-dev",
        "Server-1",
      );
      for (const m of [uiArtist, design1, design2, serverDev]) {
        ctx.memberService.assignMemberToProject({
          projectId: project.id,
          memberId: m.id,
        });
      }

      const epic1 = ctx.taskService.createTask({
        projectId: project.id,
        title: "Epic 1",
        taskType: "epic",
        creatorMemberId: ctx.producerMemberId,
      });
      const epic2 = ctx.taskService.createTask({
        projectId: project.id,
        title: "Epic 2",
        taskType: "epic",
        creatorMemberId: ctx.producerMemberId,
      });

      const uiInEpic1 = ctx.taskService.createTask({
        projectId: project.id,
        parentTaskId: epic1.id,
        title: "UI in Epic 1",
        taskType: "art",
        assigneeMemberId: uiArtist.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const designInEpic1 = ctx.taskService.createTask({
        projectId: project.id,
        parentTaskId: epic1.id,
        title: "Design in Epic 1",
        taskType: "design",
        assigneeMemberId: design1.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const designInEpic2 = ctx.taskService.createTask({
        projectId: project.id,
        parentTaskId: epic2.id,
        title: "Design in Epic 2",
        taskType: "design",
        assigneeMemberId: design2.id,
        creatorMemberId: ctx.producerMemberId,
      });

      const plans = ctx.schedulerService.dispatchReadyTasks();
      const uiPlan = plans.find((p) => p.task.id === uiInEpic1.id)!;
      const d1Plan = plans.find((p) => p.task.id === designInEpic1.id)!;
      const d2Plan = plans.find((p) => p.task.id === designInEpic2.id)!;

      ctx.schedulerService.markRunStarted(uiPlan.run.id, 201, "ext-ui-1");
      ctx.schedulerService.markRunStarted(d1Plan.run.id, 202, "ext-d1");
      ctx.schedulerService.markRunStarted(d2Plan.run.id, 203, "ext-d2");

      // Make d2Plan MORE recently active than d1Plan; Tier 3 must still prefer d1Plan (same Epic 1)
      ctx.db
        .prepare("UPDATE task_runs SET last_activity_at = ? WHERE id = ?")
        .run(1_700_000_010_000, d1Plan.run.id);
      ctx.db
        .prepare("UPDATE task_runs SET last_activity_at = ? WHERE id = ?")
        .run(1_700_000_090_000, d2Plan.run.id);

      const sameEpicAsk = ctx.conversationService.askMember(uiPlan.run.id, {
        roleSlug: "design-specialist",
        subject: "Same epic preference",
        questionMd: "Check Epic 1 rule",
        blocking: false,
      });
      expect(sameEpicAsk.routedTier).toBe("role_same_epic_active");
      const sameEpicMsgEffect = sameEpicAsk.sideEffects.find(
        (e) => e.type === "run.message",
      );
      expect(sameEpicMsgEffect?.type).toBe("run.message");
      if (sameEpicMsgEffect?.type === "run.message") {
        expect(sameEpicMsgEffect.message.runId).toBe(d1Plan.run.id);
      }

      // Complete d1Plan -> now only d2Plan (Epic 2) is active in project; Tier 3 falls back to project most-recent active run
      ctx.taskService.completeTask(d1Plan.run.id, { summaryMd: "d1 done" });
      const projectFallbackAsk = ctx.conversationService.askMember(uiPlan.run.id, {
        roleSlug: "design-specialist",
        subject: "Project fallback",
        questionMd: "Check design",
        blocking: false,
      });
      expect(projectFallbackAsk.routedTier).toBe("role_project_active");
      const projectMsgEffect = projectFallbackAsk.sideEffects.find(
        (e) => e.type === "run.message",
      );
      if (projectMsgEffect?.type === "run.message") {
        expect(projectMsgEffect.message.runId).toBe(d2Plan.run.id);
      }

      // Complete d2Plan too -> now zero active design-specialist runs exist,
      // but d1Plan in Epic 1 has <24h external_session_id = "ext-d1" -> Tier 4a wakes it!
      ctx.taskService.completeTask(d2Plan.run.id, { summaryMd: "d2 done" });
      const tier4ResumeAsk = ctx.conversationService.askMember(uiPlan.run.id, {
        roleSlug: "design-specialist",
        subject: "Epic history resume",
        questionMd: "Need Epic 1 historical context",
        blocking: false,
      });
      expect(tier4ResumeAsk.routedTier).toBe("epic_history_resume");
      const tier4ResumeEffect = tier4ResumeAsk.sideEffects.find(
        (e) => e.type === "run.start",
      );
      expect(tier4ResumeEffect).toBeDefined();
      if (tier4ResumeEffect?.type === "run.start") {
        expect(tier4ResumeEffect.message.externalSessionId).toBe("ext-d1");
        expect(tier4ResumeEffect.message.briefMd).toContain(
          "[STUDIO_CONSULTATION]",
        );
        // Clean up this consultation run so capacity frees up
        ctx.conversationService.replyMessage(tier4ResumeEffect.message.runId, {
          messageId: tier4ResumeAsk.messageId!,
          replyMd: "Done",
          artifactIds: [],
        });
      }

      // Tier 4b: zero active & zero history for server-dev -> spawns ephemeral read-only consultation run
      const consultAsk = ctx.conversationService.askMember(uiPlan.run.id, {
        roleSlug: "server-dev",
        subject: "Leaderboard schema",
        questionMd: "What is the max score field type?",
        blocking: true,
      });
      expect(consultAsk.status).toBe("dispatched");
      expect(consultAsk.routedTier).toBe("consultation");
      expect(consultAsk.consultationRunPlan).toBeDefined();
      const consultRun = consultAsk.consultationRunPlan!.run;
      expect(consultRun.runKind).toBe("consultation");
      expect(consultRun.taskId).toBe(uiInEpic1.id);
      expect(ctx.taskService.requireTaskById(uiInEpic1.id).activeRunId).toBe(
        uiPlan.run.id,
      );
      expect(ctx.taskService.requireRunById(uiPlan.run.id).status).toBe(
        "waiting_reply",
      );

      // Replying as the consultation run auto-completes it, revokes its token, and wakes uiPlan.run
      // Also verify consultation runs cannot acquire write locks (read-only contract)
      const consultRole = ctx.memberService.getRoleProfileBySlug("server-dev")!;
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(
            makeTaskToken(consultRun, consultRole.id),
            "studio_acquire_lock",
            { scope: "project", resourceName: "unity-editor" },
          ),
        403,
        "CONSULTATION_READ_ONLY",
      );

      const consultReply = ctx.conversationService.replyMessage(consultRun.id, {
        messageId: consultAsk.messageId!,
        replyMd: "int64",
        artifactIds: [],
      });
      expect(consultReply.wokeRunId).toBe(uiPlan.run.id);
      expect(ctx.taskService.requireRunById(consultRun.id).status).toBe(
        "succeeded",
      );
      expect(ctx.revocationSet.isRevoked(consultRun.id)).toBe(true);
      expect(ctx.taskService.requireRunById(uiPlan.run.id).status).toBe("running");

      // >24h old execution run in same Epic is ignored for session resume and falls back to fresh consultation
      ctx.db
        .prepare("UPDATE task_runs SET ended_at = ?, last_activity_at = ? WHERE id = ?")
        .run(
          ctx.nowRef.value - 25 * 3600 * 1000,
          ctx.nowRef.value - 25 * 3600 * 1000,
          d1Plan.run.id,
        );
      const staleHistoryAsk = ctx.conversationService.askMember(uiPlan.run.id, {
        roleSlug: "design-specialist",
        subject: "Stale history check",
        questionMd: "Should not resume >24h session",
        blocking: false,
        turnPairId: "pair-stale-history",
      });
      expect(staleHistoryAsk.routedTier).toBe("consultation");
      expect(
        staleHistoryAsk.consultationRunPlan?.run.externalSessionId,
      ).toBeNull();
      ctx.conversationService.replyMessage(
        staleHistoryAsk.consultationRunPlan!.run.id,
        {
          messageId: staleHistoryAsk.messageId!,
          replyMd: "Fresh answer",
          artifactIds: [],
        },
      );

      // When runner max_concurrent_runs slots are exhausted, consultation escalates to human_decision
      ctx.db
        .prepare("UPDATE runners SET max_concurrent_runs = 1 WHERE id = ?")
        .run(runner.id);
      const fullCapacityAsk = ctx.conversationService.askMember(uiPlan.run.id, {
        roleSlug: "server-dev",
        subject: "Capacity full test",
        questionMd: "Will escalate due to runner capacity",
        blocking: true,
      });
      expect(fullCapacityAsk.status).toBe("escalated");
      expect(fullCapacityAsk.routedTier).toBe("escalated_no_runner");
      expect(
        ctx.blockerService.requireBlockerById(fullCapacityAsk.blockerId!).category,
      ).toBe("human_decision");
      ctx.blockerService.resolveBlocker(
        fullCapacityAsk.blockerId!,
        ctx.producerMemberId,
        "Unblocked after capacity test",
      );
      ctx.db
        .prepare("UPDATE runners SET max_concurrent_runs = 4 WHERE id = ?")
        .run(runner.id);

      // Tier 4c: when no online runner is eligible, auto-escalates to human_decision blocker
      ctx.runnerService.markStaleRunnersOffline(0, Date.now() + 10_000);
      const noRunnerAsk = ctx.conversationService.askMember(uiPlan.run.id, {
        roleSlug: "server-dev",
        subject: "Offline runner test",
        questionMd: "Will escalate",
        blocking: true,
      });
      expect(noRunnerAsk.status).toBe("escalated");
      expect(noRunnerAsk.routedTier).toBe("escalated_no_runner");
      expect(noRunnerAsk.blockerId).toBeDefined();
      const blocker = ctx.blockerService.requireBlockerById(
        noRunnerAsk.blockerId!,
      );
      expect(blocker.category).toBe("human_decision");
      expect(ctx.taskService.requireTaskById(uiInEpic1.id).status).toBe("blocked");
    } finally {
      ctx.db.close();
    }
  });
});

describe("ConversationService: anti-loop 3-turn limit & 15-minute timeout sweep", () => {
  it("blocks 4th round on same (task_id, turn_pair_id) with spec_conflict blocker and escalates >15min unanswered questions once", () => {
    const nowRef = { value: 1_700_000_000_000 };
    const ctx = setupContext(nowRef);
    try {
      const project = ctx.projectService.createProject({
        slug: "proj-antiloop",
        name: "AntiLoop Project",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-AntiLoop",
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/proj-antiloop",
        isPrimary: true,
      });

      const uiArtist = createAgentMember(ctx.memberService, "ui-artist", "UI-Loop");
      const designer = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "Design-Loop",
      );
      for (const m of [uiArtist, designer]) {
        ctx.memberService.assignMemberToProject({
          projectId: project.id,
          memberId: m.id,
        });
      }

      const taskUi = ctx.taskService.createTask({
        projectId: project.id,
        title: "Loop UI",
        taskType: "art",
        assigneeMemberId: uiArtist.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const taskDesign = ctx.taskService.createTask({
        projectId: project.id,
        title: "Loop Design",
        taskType: "design",
        assigneeMemberId: designer.id,
        creatorMemberId: ctx.producerMemberId,
      });

      const plans = ctx.schedulerService.dispatchReadyTasks();
      const uiPlan = plans.find((p) => p.task.id === taskUi.id)!;
      const designPlan = plans.find((p) => p.task.id === taskDesign.id)!;
      ctx.schedulerService.markRunStarted(uiPlan.run.id, 301, "ext-ui-loop");
      ctx.schedulerService.markRunStarted(
        designPlan.run.id,
        302,
        "ext-design-loop",
      );

      // Rounds 1, 2, 3 on explicit turnPairId succeed
      const turnPairId = "pair-ui-design";
      for (let round = 1; round <= 3; round++) {
        const ask = ctx.conversationService.askMember(uiPlan.run.id, {
          targetTaskId: taskDesign.id,
          subject: `Round ${round}`,
          questionMd: `Question round ${round}`,
          blocking: true,
          turnPairId,
        });
        expect(ask.status).toBe("dispatched");
        expect(ask.turnCount).toBe(round);

        const rep = ctx.conversationService.replyMessage(designPlan.run.id, {
          messageId: ask.messageId!,
          replyMd: `Reply round ${round}`,
          artifactIds: [],
        });
        expect(rep.wokeRunId).toBe(uiPlan.run.id);
      }

      // 4th round exceeds questionMaxTurns (3) -> escalated to spec_conflict blocker
      const round4 = ctx.conversationService.askMember(uiPlan.run.id, {
        targetTaskId: taskDesign.id,
        subject: "Round 4",
        questionMd: "Still disagree!",
        blocking: true,
        turnPairId,
      });
      expect(round4.status).toBe("escalated");
      expect(round4.turnCount).toBe(4);
      expect(round4.blockerId).toBeDefined();
      const conflictBlocker = ctx.blockerService.requireBlockerById(
        round4.blockerId!,
      );
      expect(conflictBlocker.category).toBe("spec_conflict");
      expect(ctx.taskService.requireTaskById(taskUi.id).status).toBe("blocked");

      // Unblock taskUi so we can test 15-minute timeout sweep
      ctx.blockerService.resolveBlocker(
        conflictBlocker.id,
        ctx.producerMemberId,
        "Resolved conflict",
      );
      expect(ctx.taskService.requireTaskById(taskUi.id).status).toBe("in_progress");

      // Non-blocking question older than 15m should NOT trigger sweep
      ctx.conversationService.askMember(uiPlan.run.id, {
        targetTaskId: taskDesign.id,
        subject: "FYI",
        questionMd: "Non-blocking question",
        blocking: false,
        turnPairId: "pair-non-blocking",
      });

      // Blocking question asked at nowRef.value
      const blockingAsk = ctx.conversationService.askMember(uiPlan.run.id, {
        targetTaskId: taskDesign.id,
        subject: "Blocking timeout test",
        questionMd: "Need reply within 15 min",
        blocking: true,
        turnPairId: "pair-timeout",
      });
      expect(blockingAsk.status).toBe("dispatched");

      // At +14m 59s -> no timeout escalations
      expect(
        ctx.conversationService.sweepTimedOutQuestions(
          nowRef.value + 14 * 60 * 1000 + 59_000,
        ),
      ).toHaveLength(0);

      // At +15m -> escalates once to human_decision blocker
      const escalated = ctx.conversationService.sweepTimedOutQuestions(
        nowRef.value + 15 * 60 * 1000,
      );
      expect(escalated).toHaveLength(1);
      expect(escalated[0].questionMessageId).toBe(blockingAsk.messageId);
      expect(escalated[0].blocker.category).toBe("human_decision");
      expect(ctx.taskService.requireTaskById(taskUi.id).status).toBe("blocked");

      // Re-sweeping is idempotent (zero duplicates)
      expect(
        ctx.conversationService.sweepTimedOutQuestions(
          nowRef.value + 20 * 60 * 1000,
        ),
      ).toHaveLength(0);

      // Unblock and verify auto-pairing (without explicit turnPairId) also enforces 3-round guard
      ctx.blockerService.resolveBlocker(
        escalated[0].blocker.id,
        ctx.producerMemberId,
        "Resolved timeout blocker",
      );
      for (let r = 1; r <= 3; r++) {
        const autoAsk = ctx.conversationService.askMember(uiPlan.run.id, {
          targetMemberId: designer.id,
          subject: `Auto ${r}`,
          questionMd: `Auto Q${r}`,
          blocking: false,
        });
        expect(autoAsk.status).toBe("dispatched");
        expect(autoAsk.turnCount).toBe(r);
      }
      const autoRound4 = ctx.conversationService.askMember(uiPlan.run.id, {
        targetMemberId: designer.id,
        subject: "Auto 4",
        questionMd: "Auto Q4",
        blocking: false,
      });
      expect(autoRound4.status).toBe("escalated");
      expect(autoRound4.turnCount).toBe(4);
      expect(
        ctx.blockerService.requireBlockerById(autoRound4.blockerId!).category,
      ).toBe("spec_conflict");
    } finally {
      ctx.db.close();
    }
  });
});

describe("McpDispatcher: 13-tool coverage, Epic rollup final gate, lock queuing & 403 security guards", () => {
  it("dispatches all 13 MCP tools end-to-end and handles Epic final gate & lock queuing cleanly", async () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "proj-mcp-13",
        name: "MCP 13 Project",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-MCP13",
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/proj-mcp-13",
        isPrimary: true,
      });

      const techLead = createAgentMember(
        ctx.memberService,
        "tech-lead",
        "TechLead-1",
      );
      const clientDev = createAgentMember(
        ctx.memberService,
        "client-dev",
        "ClientDev-1",
      );
      const designer = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "Designer-1",
      );
      for (const m of [techLead, clientDev, designer]) {
        ctx.memberService.assignMemberToProject({
          projectId: project.id,
          memberId: m.id,
        });
      }

      const techLeadRole = ctx.memberService.getRoleProfileBySlug("tech-lead")!;
      const clientDevRole = ctx.memberService.getRoleProfileBySlug("client-dev")!;
      const designerRole =
        ctx.memberService.getRoleProfileBySlug("design-specialist")!;

      const epic = ctx.taskService.createTask({
        projectId: project.id,
        title: "Combat Epic",
        taskType: "epic",
        assigneeMemberId: techLead.id,
        creatorMemberId: ctx.producerMemberId,
        reviewerMemberId: ctx.producerMemberId,
        requireFinalGate: true,
      });

      const upstreamSpec = ctx.taskService.createTask({
        projectId: project.id,
        title: "Combat Spec",
        taskType: "design",
        assigneeMemberId: designer.id,
        creatorMemberId: ctx.producerMemberId,
      });

      const plans = ctx.schedulerService.dispatchReadyTasks();
      const epicPlan = plans.find((p) => p.task.id === epic.id)!;
      const specPlan = plans.find((p) => p.task.id === upstreamSpec.id)!;
      ctx.schedulerService.markRunStarted(epicPlan.run.id, 401, "ext-epic");
      ctx.schedulerService.markRunStarted(specPlan.run.id, 402, "ext-spec");

      const epicToken = makeTaskToken(epicPlan.run, techLeadRole.id);
      const specToken = makeTaskToken(specPlan.run, designerRole.id);

      // 1. studio_upload_artifact (reject raw localPath with 400; accept build_link, inline json, and pre-uploaded artifactId)
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(specToken, "studio_upload_artifact", {
            name: "combat-shot.png",
            kind: "image",
            localPath: "/Users/dev/shot.png",
          }),
        400,
        "ARTIFACT_MULTIPART_REQUIRED",
      );

      const linkRes = await ctx.mcpDispatcher.dispatch(
        specToken,
        "studio_upload_artifact",
        {
          name: "Playable Preview",
          kind: "build_link",
          url: "https://builds.local/combat-v1",
          pin: true,
        },
      );
      const linkOut = validateOutput("studio_upload_artifact", linkRes.output);
      expect(linkOut.ok).toBe(true);
      expect(linkOut.kind).toBe("build_link");

      const jsonRes = await ctx.mcpDispatcher.dispatch(
        specToken,
        "studio_upload_artifact",
        {
          name: "sim-report",
          kind: "json",
          metadata: { winRate: 0.52 },
        },
      );
      const jsonOut = validateOutput("studio_upload_artifact", jsonRes.output);
      expect(jsonOut.kind).toBe("json");

      const multipartUploaded = await ctx.artifactService.saveUploadedStream(
        {
          projectId: project.id,
          taskId: upstreamSpec.id,
          runId: specPlan.run.id,
          uploadedByMemberId: designer.id,
          kind: "markdown",
          name: "spec.md",
        },
        Readable.from("# Combat Spec"),
      );
      const preUploadedRes = await ctx.mcpDispatcher.dispatch(
        specToken,
        "studio_upload_artifact",
        {
          name: "spec.md",
          kind: "markdown",
          artifactId: multipartUploaded.id,
        },
      );
      expect(
        validateOutput("studio_upload_artifact", preUploadedRes.output).artifactId,
      ).toBe(multipartUploaded.id);

      // 2. studio_create_subtask (by techLead)
      const sub1Res = await ctx.mcpDispatcher.dispatch(
        epicToken,
        "studio_create_subtask",
        {
          title: "Implement Combat Client",
          description: "Client controller",
          acceptanceCriteria: "Compiles cleanly",
          taskType: "code",
          priority: "p1",
          roleSlug: "client-dev",
          dependsOnTaskIds: [upstreamSpec.id],
        },
      );
      const sub1Out = validateOutput("studio_create_subtask", sub1Res.output);
      expect(sub1Out.status).toBe("backlog");
      expect(sub1Out.assigneeMemberId).toBe(clientDev.id);

      // 3. studio_list_subtasks
      const listRes = await ctx.mcpDispatcher.dispatch(
        epicToken,
        "studio_list_subtasks",
        {},
      );
      const listOut = validateOutput("studio_list_subtasks", listRes.output);
      expect(listOut.tasks).toHaveLength(1);
      expect(listOut.tasks[0].id).toBe(sub1Out.taskId);

      // 4. studio_update_progress
      const progRes = await ctx.mcpDispatcher.dispatch(
        epicToken,
        "studio_update_progress",
        {
          progressPct: 60,
          summary: "Subtasks decomposed",
          phase: "planning",
        },
      );
      const progOut = validateOutput("studio_update_progress", progRes.output);
      expect(progOut.progressPct).toBe(60);
      expect(progRes.effects.some((e) => e.type === "web.broadcast")).toBe(true);

      // 5. studio_complete_task with handoffToChildren = true on Epic
      const handoffRes = await ctx.mcpDispatcher.dispatch(
        epicToken,
        "studio_complete_task",
        {
          summaryMd: "Handed off to child subtasks",
          handoffToChildren: true,
        },
      );
      const handoffOut = validateOutput("studio_complete_task", handoffRes.output);
      expect(handoffOut.taskStatus).toBe("in_progress");
      expect(handoffOut.runStatus).toBe("succeeded");

      // Complete upstreamSpec -> unblocks sub1!
      const specDoneRes = await ctx.mcpDispatcher.dispatch(
        specToken,
        "studio_complete_task",
        {
          summaryMd: "Spec complete",
          artifactIds: [linkOut.artifactId],
        },
      );
      expect(
        validateOutput("studio_complete_task", specDoneRes.output).taskStatus,
      ).toBe("done");
      expect(ctx.taskService.requireTaskById(sub1Out.taskId).status).toBe("ready");

      // Dispatch sub1 + another task so we can test lock contention & studio_get_task_context
      const auxTask = ctx.taskService.createTask({
        projectId: project.id,
        title: "Aux Lock Holder",
        taskType: "code",
        assigneeMemberId: designer.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const subPlans = ctx.schedulerService.dispatchReadyTasks();
      const sub1Plan = subPlans.find((p) => p.task.id === sub1Out.taskId)!;
      const auxPlan = subPlans.find((p) => p.task.id === auxTask.id)!;
      ctx.schedulerService.markRunStarted(sub1Plan.run.id, 403, "ext-sub1");
      ctx.schedulerService.markRunStarted(auxPlan.run.id, 404, "ext-aux");

      const sub1Token = makeTaskToken(sub1Plan.run, clientDevRole.id);
      const auxToken = makeTaskToken(auxPlan.run, designerRole.id);

      // 6. studio_get_task_context (includes upstreamArtifacts from upstreamSpec & parentTask)
      const ctxRes = await ctx.mcpDispatcher.dispatch(
        sub1Token,
        "studio_get_task_context",
        { includeParent: true, includeArtifacts: true },
      );
      const ctxOut = validateOutput("studio_get_task_context", ctxRes.output);
      expect(ctxOut.parentTask?.id).toBe(epic.id);
      expect(
        ctxOut.upstreamArtifacts.some((a) => a.id === linkOut.artifactId),
      ).toBe(true);

      // 7 & 8. studio_acquire_lock (acquired then queued -> waiting_lock) & studio_release_lock
      const lock1Res = await ctx.mcpDispatcher.dispatch(
        auxToken,
        "studio_acquire_lock",
        {
          scope: "project",
          resourceName: "unity-editor",
          reason: "Compile scripts",
        },
      );
      const lock1Out = validateOutput("studio_acquire_lock", lock1Res.output);
      expect(lock1Out.status).toBe("acquired");

      const lock2Res = await ctx.mcpDispatcher.dispatch(
        sub1Token,
        "studio_acquire_lock",
        {
          scope: "project",
          resourceName: "unity-editor",
          reason: "Verify scene",
        },
      );
      const lock2Out = validateOutput("studio_acquire_lock", lock2Res.output);
      expect(lock2Out.status).toBe("queued");
      expect(ctx.taskService.requireRunById(sub1Plan.run.id).status).toBe(
        "waiting_lock",
      );

      if (lock1Out.status === "acquired") {
        const relRes = await ctx.mcpDispatcher.dispatch(
          auxToken,
          "studio_release_lock",
          {
            scope: "project",
            resourceName: "unity-editor",
            leaseToken: lock1Out.leaseToken,
          },
        );
        const relOut = validateOutput("studio_release_lock", relRes.output);
        expect(relOut.grantedNextRunIds).toEqual([sub1Plan.run.id]);
        expect(
          relRes.effects.some(
            (e) => e.type === "lock.granted" && e.grant.runId === sub1Plan.run.id,
          ),
        ).toBe(true);
        expect(ctx.taskService.requireRunById(sub1Plan.run.id).status).toBe(
          "running",
        );
      }

      // 9 & 10. studio_ask_member & studio_reply_message via McpDispatcher
      const askRes = await ctx.mcpDispatcher.dispatch(
        sub1Token,
        "studio_ask_member",
        {
          targetTaskId: auxTask.id,
          subject: "Namespace",
          questionMd: "What namespace?",
          blocking: true,
        },
      );
      const askOut = validateOutput("studio_ask_member", askRes.output);
      expect(askOut.status).toBe("dispatched");
      expect(ctx.taskService.requireRunById(sub1Plan.run.id).status).toBe(
        "waiting_reply",
      );

      const repRes = await ctx.mcpDispatcher.dispatch(
        auxToken,
        "studio_reply_message",
        {
          messageId: askOut.messageId!,
          replyMd: "GameStudio.Combat",
        },
      );
      const repOut = validateOutput("studio_reply_message", repRes.output);
      expect(repOut.wokeRunId).toBe(sub1Plan.run.id);
      expect(ctx.taskService.requireRunById(sub1Plan.run.id).status).toBe(
        "running",
      );

      // 11. studio_request_gate (resume_task -> approve -> continue -> complete)
      const gateRes = await ctx.mcpDispatcher.dispatch(
        sub1Token,
        "studio_request_gate",
        {
          gateType: "interactive_review",
          onApprove: "resume_task",
          title: "Confirm UI Layout",
          summaryMd: "Check bbox",
          artifactIds: [linkOut.artifactId],
        },
      );
      const gateOut = validateOutput("studio_request_gate", gateRes.output);
      expect(gateOut.taskStatus).toBe("in_review");
      expect(ctx.taskService.requireRunById(sub1Plan.run.id).status).toBe(
        "paused_gate",
      );
      ctx.gateService.decideGate(gateOut.gateId, "approved", "Looks good", {
        bbox: [10, 20, 100, 80],
      });
      expect(ctx.taskService.requireTaskById(sub1Out.taskId).status).toBe(
        "in_progress",
      );

      // studio_get_task_context includes gate feedback (openFeedback)
      const ctxAfterGate = await ctx.mcpDispatcher.dispatch(
        sub1Token,
        "studio_get_task_context",
        {},
      );
      const ctxAfterGateOut = validateOutput(
        "studio_get_task_context",
        ctxAfterGate.output,
      );
      expect(
        ctxAfterGateOut.openFeedback.some(
          (fb) => fb.source === "gate" && fb.id === gateOut.gateId,
        ),
      ).toBe(true);

      // Complete sub1 -> triggers Epic rollup create_final_gate & materializes release_approval gate!
      const sub1DoneRes = await ctx.mcpDispatcher.dispatch(
        sub1Token,
        "studio_complete_task",
        {
          summaryMd: "Client combat finished",
        },
      );
      expect(
        validateOutput("studio_complete_task", sub1DoneRes.output).taskStatus,
      ).toBe("done");
      expect(ctx.taskService.requireTaskById(epic.id).status).toBe("in_review");
      const epicGates = ctx.gateService.listGatesForTask(epic.id, "pending");
      expect(epicGates).toHaveLength(1);
      expect(epicGates[0].gateType).toBe("release_approval");
      expect(
        sub1DoneRes.effects.some(
          (e) =>
            e.type === "web.broadcast" &&
            e.event.type === "gate.updated" &&
            e.event.gateId === epicGates[0].id,
        ),
      ).toBe(true);

      // 12 & 13. studio_report_blocker & studio_fail_task
      const blockerRes = await ctx.mcpDispatcher.dispatch(
        auxToken,
        "studio_report_blocker",
        {
          category: "missing_asset",
          title: "Missing SFX",
          detailMd: "Need explosion wav",
          suggestedOptions: ["Use placeholder", "Wait for audio"],
        },
      );
      const blockerOut = validateOutput(
        "studio_report_blocker",
        blockerRes.output,
      );
      expect(blockerOut.taskStatus).toBe("blocked");
      ctx.blockerService.resolveBlocker(
        blockerOut.blockerId,
        ctx.producerMemberId,
        "Use placeholder",
      );
      expect(ctx.taskService.requireRunById(auxPlan.run.id).status).toBe(
        "running",
      );

      const failRes = await ctx.mcpDispatcher.dispatch(
        auxToken,
        "studio_fail_task",
        {
          reasonCode: "BUILD_FAILED",
          detailMd: "IL2CPP compiler crashed",
        },
      );
      const failOut = validateOutput("studio_fail_task", failRes.output);
      expect(failOut.taskStatus).toBe("blocked");
      expect(ctx.taskService.requireRunById(auxPlan.run.id).status).toBe("failed");
    } finally {
      ctx.db.close();
    }
  });

  it("blocks unauthorized permissions, revoked tokens, runId mismatch, and cross-project forgery with 403", async () => {
    const ctx = setupContext();
    try {
      const projectA = ctx.projectService.createProject({
        slug: "proj-sec-a",
        name: "Sec Project A",
        engineType: "unity",
      });
      const projectB = ctx.projectService.createProject({
        slug: "proj-sec-b",
        name: "Sec Project B",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-Sec",
      );
      for (const proj of [projectA, projectB]) {
        ctx.projectService.upsertRunnerBinding({
          projectId: proj.id,
          runnerId: runner.id,
          localPath: `/tmp/${proj.slug}`,
          isPrimary: true,
        });
      }

      const clientA = createAgentMember(
        ctx.memberService,
        "client-dev",
        "Client-A",
      );
      const leadA = createAgentMember(ctx.memberService, "tech-lead", "Lead-A");
      const designerB = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "Designer-B",
      );
      ctx.memberService.assignMemberToProject({
        projectId: projectA.id,
        memberId: clientA.id,
      });
      ctx.memberService.assignMemberToProject({
        projectId: projectA.id,
        memberId: leadA.id,
      });
      ctx.memberService.assignMemberToProject({
        projectId: projectB.id,
        memberId: designerB.id,
      });

      const taskA = ctx.taskService.createTask({
        projectId: projectA.id,
        title: "Task A",
        taskType: "code",
        assigneeMemberId: clientA.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const taskLeadA = ctx.taskService.createTask({
        projectId: projectA.id,
        title: "Lead Task A",
        taskType: "epic",
        assigneeMemberId: leadA.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const taskB = ctx.taskService.createTask({
        projectId: projectB.id,
        title: "Task B",
        taskType: "design",
        assigneeMemberId: designerB.id,
        creatorMemberId: ctx.producerMemberId,
      });

      const plans = ctx.schedulerService.dispatchReadyTasks();
      const planClientA = plans.find((p) => p.task.id === taskA.id)!;
      const planLeadA = plans.find((p) => p.task.id === taskLeadA.id)!;
      const planB = plans.find((p) => p.task.id === taskB.id)!;
      ctx.schedulerService.markRunStarted(planClientA.run.id, 501);
      ctx.schedulerService.markRunStarted(planLeadA.run.id, 502);
      ctx.schedulerService.markRunStarted(planB.run.id, 503);

      const clientRole = ctx.memberService.getRoleProfileBySlug("client-dev")!;
      const leadRole = ctx.memberService.getRoleProfileBySlug("tech-lead")!;
      const clientAToken = makeTaskToken(planClientA.run, clientRole.id);
      const leadAToken = makeTaskToken(planLeadA.run, leadRole.id);

      const artifactB = await ctx.artifactService.saveUploadedStream(
        {
          projectId: projectB.id,
          taskId: taskB.id,
          runId: planB.run.id,
          uploadedByMemberId: designerB.id,
          kind: "markdown",
          name: "b-doc.md",
        },
        Readable.from("# B"),
      );
      const askInB = ctx.conversationService.askMember(planB.run.id, {
        targetMemberId: ctx.producerMemberId,
        subject: "B question",
        questionMd: "Question in B",
        blocking: false,
      });

      // 1. Role without canCreateTask calling studio_create_subtask -> 403
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(clientAToken, "studio_create_subtask", {
            title: "Unauthorized subtask",
          }),
        403,
        "FORBIDDEN_CREATE_TASK",
      );

      // 2. runId mismatch -> 403 RUN_ID_MISMATCH
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_list_subtasks", {
            runId: planB.run.id,
          }),
        403,
        "RUN_ID_MISMATCH",
      );

      // 3. Forged taskId / projectId in rawArgs -> 403
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_update_progress", {
            taskId: taskB.id,
            progressPct: 50,
            summary: "Forged",
          }),
        403,
      );
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_get_task_context", {
            taskId: "forged-fake-task-id",
          }),
        403,
      );
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_get_task_context", {
            projectId: projectB.id,
          }),
        403,
      );

      // 4. Cross-project parentTaskId, dependsOnTaskIds, targetTaskId, targetMemberId, messageId, artifactIds -> 403
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_create_subtask", {
            title: "Cross project parent",
            parentTaskId: taskB.id,
          }),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_create_subtask", {
            title: "Cross project dep",
            dependsOnTaskIds: [taskB.id],
          }),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_list_subtasks", {
            parentTaskId: taskB.id,
          }),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_ask_member", {
            targetTaskId: taskB.id,
            subject: "Cross",
            questionMd: "Cross",
          }),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_ask_member", {
            targetMemberId: designerB.id,
            subject: "Cross member",
            questionMd: "Cross member",
          }),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_reply_message", {
            messageId: askInB.messageId!,
            replyMd: "Cross reply",
          }),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_request_gate", {
            gateType: "design_approval",
            onApprove: "resume_task",
            title: "Cross gate",
            summaryMd: "Cross",
            artifactIds: [artifactB.id],
          }),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_complete_task", {
            summaryMd: "Cross artifact",
            artifactIds: [artifactB.id],
          }),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(leadAToken, "studio_upload_artifact", {
            name: "b-doc.md",
            kind: "markdown",
            artifactId: artifactB.id,
          }),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );

      // 5. Revoked token -> 403 TOKEN_REVOKED
      ctx.revocationSet.revoke(leadAToken.runId);
      await expectAsyncServiceError(
        () => ctx.mcpDispatcher.dispatch(leadAToken, "studio_get_task_context", {}),
        403,
        "TOKEN_REVOKED",
      );
    } finally {
      ctx.db.close();
    }
  });
});

describe("Task 7 Fix Round 1 Regressions", () => {
  it("preserves static pre-start waiting_lock across partial multi-lock release and runner capacity exhaustion", async () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "proj-static-locks",
        name: "Static Lock Project",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-Static",
        ["antigravity", "opencode2", "codex"],
        3,
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/proj-static-locks",
        isPrimary: true,
      });

      const dev1 = createAgentMember(ctx.memberService, "client-dev", "Dev-1");
      const dev2 = createAgentMember(ctx.memberService, "server-dev", "Dev-2");
      const dev3 = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "Dev-3",
      );
      for (const m of [dev1, dev2, dev3]) {
        ctx.memberService.assignMemberToProject({
          projectId: project.id,
          memberId: m.id,
        });
      }

      const staticScheduler = new SchedulerService(ctx.db, {
        taskService: ctx.taskService,
        dagService: ctx.dagService,
        projectService: ctx.projectService,
        runnerService: ctx.runnerService,
        skillService: ctx.skillService,
        memberService: ctx.memberService,
        revocationSet: ctx.revocationSet,
        config: ctx.config,
        acquireStaticLocks: ({
          runnerId,
          projectId,
          taskId,
          runId,
          requiredLocks,
          projectPriority,
          taskPriority,
        }) => {
          let allAcquired = true;
          for (const lockSpec of requiredLocks) {
            const scope = lockSpec.startsWith("host:") ? "host" : "project";
            const res = ctx.lockService.acquireLock({
              runnerId,
              projectId,
              taskId,
              runId,
              scope,
              resourceName: lockSpec,
              projectPriority,
              taskPriority,
            });
            if (res.status !== "acquired") {
              allAcquired = false;
            }
          }
          return allAcquired;
        },
      });
      const dispatcher = new McpDispatcher(ctx.db, {
        taskService: ctx.taskService,
        dagService: ctx.dagService,
        schedulerService: staticScheduler,
        lockService: ctx.lockService,
        blockerService: ctx.blockerService,
        gateService: ctx.gateService,
        artifactService: ctx.artifactService,
        conversationService: ctx.conversationService,
        memberService: ctx.memberService,
        projectService: ctx.projectService,
        revocationSet: ctx.revocationSet,
        config: ctx.config,
      });

      const holderATask = ctx.taskService.createTask({
        projectId: project.id,
        title: "Holder A (unity-editor)",
        taskType: "code",
        priority: "p0",
        assigneeMemberId: dev1.id,
        creatorMemberId: ctx.producerMemberId,
        requiredLocks: ["project:unity-editor"],
      });
      const holderBTask = ctx.taskService.createTask({
        projectId: project.id,
        title: "Holder B (unity-slot)",
        taskType: "code",
        priority: "p1",
        assigneeMemberId: dev2.id,
        creatorMemberId: ctx.producerMemberId,
        requiredLocks: ["host:unity-slot"],
      });

      const initialPlans = staticScheduler.dispatchReadyTasks();
      expect(initialPlans).toHaveLength(2);
      const planA = initialPlans.find((p) => p.task.id === holderATask.id)!;
      const planB = initialPlans.find((p) => p.task.id === holderBTask.id)!;
      staticScheduler.markRunStarted(planA.run.id, 601);
      staticScheduler.markRunStarted(planB.run.id, 602);

      // Now runner has 2/2 active runs AND both locks are held.
      // Create queued task requiring BOTH static locks!
      const multiLockTask = ctx.taskService.createTask({
        projectId: project.id,
        title: "Multi-Lock Static Task",
        taskType: "design",
        priority: "p2",
        assigneeMemberId: dev3.id,
        creatorMemberId: ctx.producerMemberId,
        requiredLocks: ["project:unity-editor", "host:unity-slot"],
      });
      expect(staticScheduler.dispatchReadyTasks()).toHaveLength(0);
      const queuedTask1 = ctx.taskService.requireTaskById(multiLockTask.id);
      expect(queuedTask1.status).toBe("queued");
      const staticRunId = queuedTask1.activeRunId!;
      expect(ctx.taskService.requireRunById(staticRunId).status).toBe(
        "waiting_lock",
      );

      // Find lease tokens held by planA and planB
      const snapshot = ctx.lockService.listActiveLocksAndQueue(runner.id);
      const lockA = snapshot.locks.find((l) => l.holderRunId === planA.run.id)!;
      const lockB = snapshot.locks.find((l) => l.holderRunId === planB.run.id)!;
      const dev1Role = ctx.memberService.getRoleProfileBySlug("client-dev")!;
      const dev2Role = ctx.memberService.getRoleProfileBySlug("server-dev")!;

      // Release 1st lock -> multiLockTask acquires lockA, STILL waits on lockB -> must stay waiting_lock & queued!
      const rel1 = await dispatcher.dispatch(
        makeTaskToken(planA.run, dev1Role.id),
        "studio_release_lock",
        {
          scope: "project",
          resourceName: "unity-editor",
          leaseToken: lockA.leaseToken,
        },
      );
      expect(
        validateOutput("studio_release_lock", rel1.output).grantedNextRunIds,
      ).toEqual([staticRunId]);
      expect(
        rel1.effects.some(
          (e) => e.type === "lock.granted" || e.type === "run.start",
        ),
      ).toBe(false);
      expect(ctx.taskService.requireRunById(staticRunId).status).toBe(
        "waiting_lock",
      );
      expect(ctx.taskService.requireTaskById(multiLockTask.id).status).toBe(
        "queued",
      );

      // Release 2nd lock while runner capacity is full (maxConcurrentRuns lowered to 2 while planA & planB are still 'running')
      // dispatchWaitingRun returns null; run must stay waiting_lock & queued (NOT corrupted to 'running'!)
      ctx.db
        .prepare("UPDATE runners SET max_concurrent_runs = 2 WHERE id = ?")
        .run(runner.id);
      const rel2 = await dispatcher.dispatch(
        makeTaskToken(planB.run, dev2Role.id),
        "studio_release_lock",
        {
          scope: "host",
          resourceName: "unity-slot",
          leaseToken: lockB.leaseToken,
        },
      );
      expect(
        validateOutput("studio_release_lock", rel2.output).grantedNextRunIds,
      ).toEqual([staticRunId]);
      expect(
        rel2.effects.some(
          (e) => e.type === "lock.granted" || e.type === "run.start",
        ),
      ).toBe(false);
      expect(ctx.taskService.requireRunById(staticRunId).status).toBe(
        "waiting_lock",
      );
      expect(ctx.taskService.requireTaskById(multiLockTask.id).status).toBe(
        "queued",
      );

      // Once planA finishes & frees a runner slot, dispatchWaitingRun cleanly starts staticRunId!
      await dispatcher.dispatch(
        makeTaskToken(planA.run, dev1Role.id),
        "studio_complete_task",
        { summaryMd: "Holder A done" },
      );
      const dispatched = staticScheduler.dispatchWaitingRun(staticRunId);
      expect(dispatched).not.toBeNull();
      expect(dispatched!.run.status).toBe("starting");
      expect(dispatched!.task.status).toBe("in_progress");
    } finally {
      ctx.db.close();
    }
  });

  it("isolates stale/superseded candidates and preserves atomicity during sweepTimedOutQuestions", () => {
    const nowRef = { value: 1_700_000_000_000 };
    const ctx = setupContext(nowRef);
    try {
      const projA = ctx.projectService.createProject({
        slug: "proj-sweep-a",
        name: "Sweep A",
        engineType: "unity",
      });
      const projB = ctx.projectService.createProject({
        slug: "proj-sweep-b",
        name: "Sweep B",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-Sweep",
      );
      for (const proj of [projA, projB]) {
        ctx.projectService.upsertRunnerBinding({
          projectId: proj.id,
          runnerId: runner.id,
          localPath: `/tmp/${proj.slug}`,
          isPrimary: true,
        });
      }

      const devA1 = createAgentMember(ctx.memberService, "client-dev", "Dev-A1");
      const devA2 = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "Dev-A2",
      );
      const devB = createAgentMember(ctx.memberService, "server-dev", "Dev-B");
      ctx.memberService.assignMemberToProject({
        projectId: projA.id,
        memberId: devA1.id,
      });
      ctx.memberService.assignMemberToProject({
        projectId: projA.id,
        memberId: devA2.id,
      });
      ctx.memberService.assignMemberToProject({
        projectId: projB.id,
        memberId: devB.id,
      });

      const taskStaleState = ctx.taskService.createTask({
        projectId: projA.id,
        title: "Task changes_requested",
        taskType: "code",
        assigneeMemberId: devA1.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const taskSuperseded = ctx.taskService.createTask({
        projectId: projA.id,
        title: "Task Superseded",
        taskType: "design",
        assigneeMemberId: devA2.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const taskValidB = ctx.taskService.createTask({
        projectId: projB.id,
        title: "Valid Timed Out Task B",
        taskType: "code",
        assigneeMemberId: devB.id,
        creatorMemberId: ctx.producerMemberId,
      });

      const plans = ctx.schedulerService.dispatchReadyTasks();
      const stalePlan = plans.find((p) => p.task.id === taskStaleState.id)!;
      const supPlan1 = plans.find((p) => p.task.id === taskSuperseded.id)!;
      const validBPlan = plans.find((p) => p.task.id === taskValidB.id)!;

      // Both stalePlan and supPlan1 ask blocking questions at t=now
      ctx.conversationService.askMember(stalePlan.run.id, {
        targetMemberId: ctx.producerMemberId,
        subject: "Stale task status question",
        questionMd: "Will become changes_requested",
        blocking: true,
      });
      ctx.conversationService.askMember(supPlan1.run.id, {
        targetMemberId: ctx.producerMemberId,
        subject: "Superseded run question",
        questionMd: "Run 1 will be superseded by Run 2",
        blocking: true,
      });
      const validBAsk = ctx.conversationService.askMember(validBPlan.run.id, {
        targetMemberId: ctx.producerMemberId,
        subject: "Valid timeout B",
        questionMd: "Should still sweep!",
        blocking: true,
      });

      // Put taskStaleState into backlog (cannot transition directly to blocked and not auto-dispatched)
      ctx.db
        .prepare("UPDATE tasks SET status = 'backlog', active_run_id = NULL WHERE id = ?")
        .run(taskStaleState.id);

      // Supersede supPlan1 with a newer execution attempt_no=2 (non-terminal!)
      const supRun2Id = "sup-run-2";
      ctx.db
        .prepare(
          `INSERT INTO task_runs (
             id, project_id, task_id, member_id, attempt_no, run_kind,
             runner_id, adapter_type, agent_id, status, started_at, last_activity_at
           )
           VALUES (?, ?, ?, ?, 2, 'execution', ?, 'native-cli', 'opencode2', 'running', ?, ?)`,
        )
        .run(
          supRun2Id,
          projA.id,
          taskSuperseded.id,
          devA2.id,
          runner.id,
          nowRef.value + 1000,
          nowRef.value + 1000,
        );
      ctx.db
        .prepare("UPDATE tasks SET active_run_id = ? WHERE id = ?")
        .run(supRun2Id, taskSuperseded.id);

      // Sweep at +15m: must NOT abort on taskStaleState or supPlan1, and must cleanly escalate supPlan1 (with runId=null) & validBAsk!
      const escalated = ctx.conversationService.sweepTimedOutQuestions(
        nowRef.value + 15 * 60 * 1000,
      );
      expect(escalated.some((e) => e.taskId === taskValidB.id)).toBe(true);
      expect(
        escalated.find((e) => e.taskId === taskValidB.id)?.questionMessageId,
      ).toBe(validBAsk.messageId);

      const supEscalated = escalated.find((e) => e.taskId === taskSuperseded.id);
      expect(supEscalated).toBeDefined();
      expect(supEscalated!.runId).toBeNull();
      expect(ctx.taskService.requireRunById(supRun2Id).status).toBe("running");

      // Test rollback atomicity if escalation message insert fails mid-sweep
      const atomicTask = ctx.taskService.createTask({
        projectId: projB.id,
        title: "Atomicity Check Task",
        taskType: "code",
        assigneeMemberId: devB.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const atomicPlan = ctx.schedulerService
        .dispatchReadyTasks()
        .find((p) => p.task.id === atomicTask.id)!;
      const atomicAsk = ctx.conversationService.askMember(atomicPlan.run.id, {
        targetMemberId: ctx.producerMemberId,
        subject: "Atomic check",
        questionMd: "Rollback test",
        blocking: true,
      });

      const originalAppend = ctx.conversationService.appendMessage.bind(
        ctx.conversationService,
      );
      ctx.conversationService.appendMessage = () => {
        throw new Error("Simulated escalation write failure");
      };
      const failedSweep = ctx.conversationService.sweepTimedOutQuestions(
        nowRef.value + 30 * 60 * 1000,
      );
      expect(failedSweep).toHaveLength(0);
      // Blocker creation rolled back cleanly, task stays in_progress and no orphaned blocker exists!
      expect(ctx.blockerService.listBlockersForTask(atomicTask.id)).toHaveLength(
        0,
      );
      expect(ctx.taskService.requireTaskById(atomicTask.id).status).toBe(
        "in_progress",
      );

      // Restore appendMessage -> subsequent sweep succeeds once!
      ctx.conversationService.appendMessage = originalAppend;
      const recoveredSweep = ctx.conversationService.sweepTimedOutQuestions(
        nowRef.value + 30 * 60 * 1000,
      );
      expect(recoveredSweep).toHaveLength(1);
      expect(recoveredSweep[0].questionMessageId).toBe(atomicAsk.messageId);
    } finally {
      ctx.db.close();
    }
  });

  it("enforces replyMessage target/msgType authorization and wakes waiting_input runs on non-blocking replies", async () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "proj-reply-auth",
        name: "Reply Auth Project",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-ReplyAuth",
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/proj-reply-auth",
        isPrimary: true,
      });

      const asker = createAgentMember(ctx.memberService, "ui-artist", "Asker");
      const target = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "Target",
      );
      const bystander = createAgentMember(
        ctx.memberService,
        "client-dev",
        "Bystander",
      );
      for (const m of [asker, target, bystander]) {
        ctx.memberService.assignMemberToProject({
          projectId: project.id,
          memberId: m.id,
        });
      }

      const taskAsker = ctx.taskService.createTask({
        projectId: project.id,
        title: "Asker Task",
        taskType: "art",
        assigneeMemberId: asker.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const taskTarget = ctx.taskService.createTask({
        projectId: project.id,
        title: "Target Task",
        taskType: "design",
        assigneeMemberId: target.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const taskBystander = ctx.taskService.createTask({
        projectId: project.id,
        title: "Bystander Task",
        taskType: "code",
        assigneeMemberId: bystander.id,
        creatorMemberId: ctx.producerMemberId,
      });

      const plans = ctx.schedulerService.dispatchReadyTasks();
      const askerPlan = plans.find((p) => p.task.id === taskAsker.id)!;
      const targetPlan = plans.find((p) => p.task.id === taskTarget.id)!;
      const bystanderPlan = plans.find((p) => p.task.id === taskBystander.id)!;
      ctx.schedulerService.markRunStarted(askerPlan.run.id, 701, "ext-asker");
      ctx.schedulerService.markRunStarted(targetPlan.run.id, 702, "ext-target");
      ctx.schedulerService.markRunStarted(
        bystanderPlan.run.id,
        703,
        "ext-bystander",
      );

      // 1. Replying to non-question message -> 400 INVALID_REPLY_TARGET
      const conv = ctx.conversationService.getOrCreateConversation(
        project.id,
        taskAsker.id,
        "structured_thread",
      );
      const chatMsg = ctx.conversationService.appendMessage({
        conversationId: conv.id,
        senderMemberId: ctx.producerMemberId,
        senderKind: "human",
        msgType: "chat",
        bodyMd: "Just a note",
      });
      expectSyncServiceError(
        () =>
          ctx.conversationService.replyMessage(targetPlan.run.id, {
            messageId: chatMsg.id,
            replyMd: "Cannot reply to chat",
            artifactIds: [],
          }),
        400,
        "INVALID_REPLY_TARGET",
      );

      // 2. Question addressed to human cannot be spoofed by any agent run -> 403 FORBIDDEN_REPLY_TARGET
      const humanQuestion = ctx.conversationService.askMember(
        askerPlan.run.id,
        {
          targetMemberId: ctx.producerMemberId,
          subject: "Human only",
          questionMd: "Need producer decision",
          blocking: false,
        },
      );
      expectSyncServiceError(
        () =>
          ctx.conversationService.replyMessage(bystanderPlan.run.id, {
            messageId: humanQuestion.messageId!,
            replyMd: "Spoofed human reply",
            artifactIds: [],
          }),
        403,
        "FORBIDDEN_REPLY_TARGET",
      );

      // 3. Non-blocking question to targetPlan, then asker finishes turn cleanly (waiting_input)
      const nonBlockingAsk = ctx.conversationService.askMember(
        askerPlan.run.id,
        {
          targetTaskId: taskTarget.id,
          subject: "Async config check",
          questionMd: "What max wave count?",
          blocking: false,
        },
      );
      expect(ctx.taskService.requireRunById(askerPlan.run.id).status).toBe(
        "running",
      );
      ctx.schedulerService.handleProcessExit(askerPlan.run.id, 0);
      expect(ctx.taskService.requireRunById(askerPlan.run.id).status).toBe(
        "waiting_input",
      );

      // Unrelated bystander run in same project cannot reply -> 403 FORBIDDEN_REPLY_TARGET
      const bystanderRole = ctx.memberService.getRoleProfileBySlug("client-dev")!;
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(
            makeTaskToken(bystanderPlan.run, bystanderRole.id),
            "studio_reply_message",
            {
              messageId: nonBlockingAsk.messageId!,
              replyMd: "Spoofed bystander reply",
            },
          ),
        403,
        "FORBIDDEN_REPLY_TARGET",
      );

      // Self-reply by asker also rejected -> 403 FORBIDDEN_REPLY_TARGET
      expectSyncServiceError(
        () =>
          ctx.conversationService.replyMessage(askerPlan.run.id, {
            messageId: nonBlockingAsk.messageId!,
            replyMd: "Self reply",
            artifactIds: [],
          }),
        403,
        "FORBIDDEN_REPLY_TARGET",
      );

      // Intended target replies -> wakes waiting_input askerRun back to running with fresh taskToken!
      const validReply = ctx.conversationService.replyMessage(
        targetPlan.run.id,
        {
          messageId: nonBlockingAsk.messageId!,
          replyMd: "Max wave count is 20",
          artifactIds: [],
        },
      );
      expect(validReply.wokeRunId).toBe(askerPlan.run.id);
      expect(ctx.taskService.requireRunById(askerPlan.run.id).status).toBe(
        "running",
      );
      const wakeMsg = validReply.sideEffects.find(
        (e) => e.type === "run.message" && e.message.runId === askerPlan.run.id,
      );
      expect(wakeMsg).toBeDefined();
      if (wakeMsg?.type === "run.message") {
        expect(wakeMsg.message.taskToken).toBeTruthy();
        expect(wakeMsg.message.externalSessionId).toBe("ext-asker");
      }
    } finally {
      ctx.db.close();
    }
  });
});

describe("Final branch review regressions: MCP guards, consultation resume, build_link URL, and 3-level rollup", () => {
  it("rejects paused_gate on studio_complete_task, restores waiting_reply on resolveBlocker, and rejects unsafe build_link URLs", async () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "mcp-guards-proj",
        name: "MCP Guards Project",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-Guards",
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/mcp-guards",
        isPrimary: true,
      });

      const dev = createAgentMember(ctx.memberService, "client-dev", "GuardDev");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: dev.id });
      const devRole = ctx.memberService.getRoleProfileBySlug("client-dev")!;

      const task = ctx.taskService.createTask({
        projectId: project.id,
        title: "Guard Target",
        taskType: "code",
        assigneeMemberId: dev.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const [plan] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(plan.run.id, 1001, "ext-guard");
      const token = makeTaskToken(plan.run, devRole.id);

      // 1) Unsafe build_link URLs (javascript: / data:) rejected with 400
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(token, "studio_upload_artifact", {
            name: "xss-link",
            kind: "build_link",
            url: "javascript:alert(1)",
          }),
        400,
        "INVALID_ARTIFACT_INPUT",
      );
      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(token, "studio_upload_artifact", {
            name: "data-link",
            kind: "build_link",
            url: "data:text/html,<script>alert(1)</script>",
          }),
        400,
        "INVALID_ARTIFACT_INPUT",
      );

      // 2) Blocking question -> reportBlocker -> resolveBlocker restores waiting_reply (shouldResumeRun = false)
      await ctx.mcpDispatcher.dispatch(token, "studio_ask_member", {
        targetMemberId: ctx.producerMemberId,
        subject: "Clarify rule",
        questionMd: "Need clarification",
        blocking: true,
      });
      expect(ctx.taskService.requireRunById(plan.run.id).status).toBe("waiting_reply");

      const blockerRes = await ctx.mcpDispatcher.dispatch(
        token,
        "studio_report_blocker",
        {
          category: "missing_asset",
          title: "Missing asset while waiting reply",
          detailMd: "Also missing sprite",
        },
      );
      const blockerId = validateOutput("studio_report_blocker", blockerRes.output).blockerId;
      expect(ctx.taskService.requireTaskById(task.id).status).toBe("blocked");

      const resolved = ctx.blockerService.resolveBlocker(
        blockerId,
        ctx.producerMemberId,
        "Sprite added",
      );
      expect(resolved.shouldResumeRun).toBe(false);
      expect(resolved.wakeRunId).toBeNull();
      expect(resolved.task.status).toBe("in_progress");
      expect(ctx.taskService.requireRunById(plan.run.id).status).toBe("waiting_reply");

      // 3) studio_complete_task rejects paused_gate with 409 PENDING_GATE_EXISTS
      ctx.db
        .prepare("UPDATE task_runs SET status = 'running' WHERE id = ?")
        .run(plan.run.id);
      await ctx.mcpDispatcher.dispatch(token, "studio_request_gate", {
        gateType: "design_approval",
        onApprove: "resume_task",
        title: "Need signoff",
        summaryMd: "Check",
        artifactIds: [],
      });
      expect(ctx.taskService.requireRunById(plan.run.id).status).toBe("paused_gate");

      await expectAsyncServiceError(
        () =>
          ctx.mcpDispatcher.dispatch(token, "studio_complete_task", {
            summaryMd: "Trying to bypass paused_gate",
          }),
        409,
        "PENDING_GATE_EXISTS",
      );
    } finally {
      ctx.db.close();
    }
  });

  it("skips non-terminal runs and mismatched agentId sessions in <24h consultation resume", () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "resume-filter-proj",
        name: "Resume Filter Project",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-Resume",
        ["antigravity", "opencode2", "codex"],
        10,
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/resume-filter",
        isPrimary: true,
      });

      const orch = createAgentMember(
        ctx.memberService,
        "producer-orchestrator",
        "OrchRes",
      );
      const devA = createAgentMember(ctx.memberService, "client-dev", "DevA");
      const devB = createAgentMember(ctx.memberService, "server-dev", "DevB");
      const devC = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "DevC",
      );
      for (const m of [orch, devA, devB, devC]) {
        ctx.memberService.assignMemberToProject({
          projectId: project.id,
          memberId: m.id,
        });
      }

      const epic = ctx.taskService.createTask({
        projectId: project.id,
        title: "Shared Epic",
        taskType: "epic",
        assigneeMemberId: orch.id,
        creatorMemberId: ctx.producerMemberId,
      });
      const [epicPlan] = ctx.schedulerService.dispatchReadyTasks();
      const callerTask = ctx.taskService.createSubtask(epicPlan.run, {
        title: "Caller Subtask",
        assigneeMemberId: devA.id,
      });
      const pausedSibling = ctx.taskService.createSubtask(epicPlan.run, {
        title: "Paused Sibling",
        assigneeMemberId: devB.id,
      });
      const mismatchTask = ctx.taskService.createSubtask(epicPlan.run, {
        title: "Mismatched Agent Task",
        assigneeMemberId: devC.id,
      });
      ctx.taskService.completeTask(epicPlan.run.id, {
        summaryMd: "Delegated",
        handoffToChildren: true,
      });

      const plans = ctx.schedulerService.dispatchReadyTasks();
      const callerPlan = plans.find((p) => p.task.id === callerTask.id)!;
      const pausedPlan = plans.find((p) => p.task.id === pausedSibling.id)!;
      const mismatchPlan = plans.find((p) => p.task.id === mismatchTask.id)!;
      ctx.schedulerService.markRunStarted(callerPlan.run.id, 401, "ext-caller");
      ctx.schedulerService.markRunStarted(pausedPlan.run.id, 402, "ext-paused-gate");
      ctx.schedulerService.markRunStarted(mismatchPlan.run.id, 403, "ext-old-opencode");

      // Put pausedPlan in paused_gate (non-terminal) -> must NOT be resumed by Tier 2 or Tier 4a
      ctx.gateService.requestGate({
        runId: pausedPlan.run.id,
        gateType: "design_approval",
        onApprove: "resume_task",
        title: "Paused sibling gate",
        summaryMd: "Waiting",
        artifactIds: [],
      });

      const askPausedDirect = ctx.conversationService.askMember(callerPlan.run.id, {
        targetTaskId: pausedSibling.id,
        subject: "Direct paused check",
        questionMd: "Should not resume paused_gate session",
        blocking: false,
      });
      expect(askPausedDirect.routedTier).toBe("consultation");
      const directStart = askPausedDirect.sideEffects.find((e) => e.type === "run.start");
      expect(directStart?.type).toBe("run.start");
      if (directStart?.type === "run.start") {
        expect(directStart.message.externalSessionId).toBeNull();
      }

      const askPausedRole = ctx.conversationService.askMember(callerPlan.run.id, {
        roleSlug: "server-dev",
        subject: "Epic paused check",
        questionMd: "Should not resume paused_gate in epic",
        blocking: false,
      });
      expect(askPausedRole.routedTier).toBe("consultation");
      const roleStart = askPausedRole.sideEffects.find((e) => e.type === "run.start");
      if (roleStart?.type === "run.start") {
        expect(roleStart.message.externalSessionId).toBeNull();
      }

      // Complete mismatchTask (recorded with agentId='opencode2'), then override devC to 'codex' -> must NOT reuse 'ext-old-opencode'
      ctx.taskService.completeTask(mismatchPlan.run.id, { summaryMd: "Done" });
      ctx.db
        .prepare("UPDATE members SET agent_override_json = ? WHERE id = ?")
        .run(JSON.stringify({ agentId: "codex" }), devC.id);

      const askMismatch = ctx.conversationService.askMember(callerPlan.run.id, {
        targetTaskId: mismatchTask.id,
        subject: "Agent mismatch check",
        questionMd: "Should not pass opencode2 sessionId to codex",
        blocking: false,
      });
      expect(askMismatch.routedTier).toBe("consultation");
      const mismatchStart = askMismatch.sideEffects.find((e) => e.type === "run.start");
      if (mismatchStart?.type === "run.start") {
        expect(mismatchStart.message.agentId).toBe("codex");
        expect(mismatchStart.message.externalSessionId).toBeNull();
      }

      const askMismatchEpic = ctx.conversationService.askMember(callerPlan.run.id, {
        roleSlug: "design-specialist",
        subject: "Epic mismatch check",
        questionMd: "Should not pass opencode2 sessionId to codex in epic",
        blocking: false,
      });
      expect(askMismatchEpic.routedTier).toBe("consultation");
      const mismatchEpicStart = askMismatchEpic.sideEffects.find(
        (e) => e.type === "run.start",
      );
      if (mismatchEpicStart?.type === "run.start") {
        expect(mismatchEpicStart.message.agentId).toBe("codex");
        expect(mismatchEpicStart.message.externalSessionId).toBeNull();
      }
    } finally {
      ctx.db.close();
    }
  });

  it("handles 3-level Epic rollup in studio_complete_task with child artifactIds and rolled-up task.updated effects", async () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "mcp-3level-proj",
        name: "MCP 3-Level Project",
        engineType: "unity",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-3L-MCP",
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/mcp-3l",
        isPrimary: true,
      });

      const orch = createAgentMember(
        ctx.memberService,
        "producer-orchestrator",
        "Orch3LMCP",
      );
      const dev = createAgentMember(ctx.memberService, "client-dev", "Dev3LMCP");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: orch.id });
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: dev.id });
      const devRole = ctx.memberService.getRoleProfileBySlug("client-dev")!;

      const epic = ctx.taskService.createTask({
        projectId: project.id,
        title: "Top Epic",
        taskType: "epic",
        assigneeMemberId: orch.id,
        creatorMemberId: ctx.producerMemberId,
        reviewerMemberId: ctx.producerMemberId,
        requireFinalGate: true,
      });
      const [epicPlan] = ctx.schedulerService.dispatchReadyTasks();
      const feature = ctx.taskService.createSubtask(epicPlan.run, {
        title: "Mid Feature",
        taskType: "code",
        assigneeMemberId: orch.id,
        requireFinalGate: false,
      });
      ctx.taskService.completeTask(epicPlan.run.id, {
        summaryMd: "Delegated",
        handoffToChildren: true,
      });

      const [featurePlan] = ctx.schedulerService.dispatchReadyTasks();
      const leaf = ctx.taskService.createSubtask(featurePlan.run, {
        title: "Leaf Task",
        taskType: "code",
        assigneeMemberId: dev.id,
      });
      ctx.taskService.completeTask(featurePlan.run.id, {
        summaryMd: "Delegated leaf",
        handoffToChildren: true,
      });

      const [leafPlan] = ctx.schedulerService.dispatchReadyTasks();
      const leafToken = makeTaskToken(leafPlan.run, devRole.id);
      const uploadRes = await ctx.mcpDispatcher.dispatch(
        leafToken,
        "studio_upload_artifact",
        {
          name: "leaf-build",
          kind: "build_link",
          url: "https://builds.example.com/leaf-1",
        },
      );
      const artifactId = validateOutput("studio_upload_artifact", uploadRes.output).artifactId;

      const completeRes = await ctx.mcpDispatcher.dispatch(
        leafToken,
        "studio_complete_task",
        {
          summaryMd: "Leaf finished",
          artifactIds: [artifactId],
        },
      );

      expect(ctx.taskService.requireTaskById(feature.id).status).toBe("done");
      expect(ctx.taskService.requireTaskById(epic.id).status).toBe("in_review");

      const finalGates = ctx.gateService.listGatesForTask(epic.id, "pending");
      expect(finalGates).toHaveLength(1);
      expect(finalGates[0].artifactIds).toEqual([artifactId]);

      expect(
        completeRes.effects.some(
          (e) =>
            e.type === "web.broadcast" &&
            e.event.type === "task.updated" &&
            e.event.taskId === feature.id &&
            e.event.status === "done",
        ),
      ).toBe(true);
      expect(
        completeRes.effects.some(
          (e) =>
            e.type === "web.broadcast" &&
            e.event.type === "task.updated" &&
            e.event.taskId === epic.id &&
            e.event.status === "in_review",
        ),
      ).toBe(true);
      expect(
        completeRes.effects.some(
          (e) =>
            e.type === "web.broadcast" &&
            e.event.type === "gate.updated" &&
            e.event.gateId === finalGates[0].id,
        ),
      ).toBe(true);
    } finally {
      ctx.db.close();
    }
  });
});
