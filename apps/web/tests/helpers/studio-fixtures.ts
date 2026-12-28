import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import type {
  OrgProjectPermissionsMap,
  Project,
  ProjectOrgMember,
  User,
} from "@gamestudio/protocol";
import type { ProjectDispatchThread, WorkerJob } from "../../src/lib/api";
import type { OrgThreadV3 } from "../../src/lib/api-v3/threads";

export const DEFAULT_FIXTURE_NOW = 1_766_500_000_000;

export const WEB_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

export const DEFAULT_ORG_PERMISSIONS: OrgProjectPermissionsMap = {
  message: true,
  edit_items: true,
  claim: true,
  plan_schedule: true,
  manage_timeline: true,
  assign: true,
  dispatch: true,
  approve_merge: true,
  approve_gate: true,
  manage_org: true,
  edit_charter: true,
  memory_review: true,
  memory_admin: true,
  budget: true,
  template_manage: true,
  template_use: true,
  create_group: true,
};

export function makeProject(overrides: Partial<Project> = {}): Project {
  const id = overrides.id ?? "proj-1";
  return {
    id,
    slug: overrides.slug ?? id,
    name: overrides.name ?? "FrostTD",
    description: overrides.description ?? "",
    engineType: overrides.engineType ?? "unity",
    priority: overrides.priority ?? 50,
    status: overrides.status ?? "active",
    defaultWorkspaceMode: overrides.defaultWorkspaceMode ?? "git_worktree",
    baseBranch: overrides.baseBranch ?? "main",
    gitRemote: overrides.gitRemote ?? "origin",
    artifactRetentionDays: overrides.artifactRetentionDays ?? 30,
    settings: overrides.settings ?? {},
    createdAt: overrides.createdAt ?? DEFAULT_FIXTURE_NOW,
    updatedAt: overrides.updatedAt ?? DEFAULT_FIXTURE_NOW,
    ...overrides,
  };
}

export function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "u-admin",
    username: "admin",
    displayName: "制作人",
    role: "admin",
    isActive: true,
    allProjects: true,
    projectAccess: [],
    mustChangePassword: false,
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ],
    createdAt: DEFAULT_FIXTURE_NOW,
    updatedAt: DEFAULT_FIXTURE_NOW,
    ...overrides,
  };
}

export function makeMember(
  overrides: Partial<ProjectOrgMember> = {},
): ProjectOrgMember {
  const projectId = overrides.projectId ?? "proj-1";
  const memberId = overrides.memberId ?? "m-bot-1";
  return {
    id: `pm-${projectId}-${memberId}`,
    projectId,
    memberId,
    kind: "bot",
    slug: memberId,
    displayName: "机器人",
    userId: null,
    orgRole: "member",
    title: "机器人",
    reportsToMemberId: null,
    permissions: { ...DEFAULT_ORG_PERMISSIONS },
    notifyPrefs: {},
    avatar: { presetId: "b01" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: DEFAULT_FIXTURE_NOW,
    ...overrides,
  };
}

export function makeThread(
  overrides: Partial<OrgThreadV3> = {},
): OrgThreadV3 {
  return {
    id: "thread-grp-1",
    projectId: "proj-1",
    kind: "channel",
    title: "核心开发群",
    description: "",
    settings: {},
    ownerMemberId: "member-me",
    workItemId: null,
    isPrivate: false,
    participants: ["member-me", "member-alice"],
    version: 1,
    createdByMemberId: "member-me",
    archivedAt: null,
    unreadCount: 0,
    createdAt: DEFAULT_FIXTURE_NOW,
    updatedAt: DEFAULT_FIXTURE_NOW,
    ...overrides,
  } as OrgThreadV3;
}

export function makeDispatchThread(
  projectId = "proj-1",
  overrides: Partial<ProjectDispatchThread> = {},
): ProjectDispatchThread {
  return {
    projectId,
    orcaEnvironment: "local",
    orcaRepoId: null,
    orcaRepoPath: "/Volumes/FData/GameStudio",
    orcaRunId: null,
    dispatcherAgent: "opencode2",
    dispatcherModel: "",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModel: null,
    effectiveDispatcherModelLabel: "默认模型",
    status: "idle",
    activeGoal: "测试长会话",
    latestDigest: "",
    lastError: null,
    createdAt: DEFAULT_FIXTURE_NOW,
    updatedAt: DEFAULT_FIXTURE_NOW,
    ...overrides,
  };
}

export function makeJob(overrides: Partial<WorkerJob> = {}): WorkerJob {
  return {
    id: "job-1",
    projectId: "proj-1",
    itemId: null,
    dispatchMessageId: null,
    orcaDispatchId: null,
    taskTitle: "默认测试任务",
    roleLabel: "程序",
    agentId: "codex",
    modelId: "codex-5.2",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "任务规格说明",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "running",
    lastError: null,
    resultSummary: null,
    previewUrl: null,
    createdAt: DEFAULT_FIXTURE_NOW - 3_600_000,
    updatedAt: DEFAULT_FIXTURE_NOW - 60_000,
    finishedAt: null,
    ...overrides,
  };
}

export const mockOpenProjectView = vi.fn();

export function createMockStudioState(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    selectedTaskReportId: null,
    setSelectedTaskReportId: vi.fn(),
    selectedCreativePlanId: null,
    setSelectedCreativePlanId: vi.fn(),
    creativeReportsNavNonce: 0,
    reportsMobilePane: "list",
    setReportsMobilePane: vi.fn(),
    reportsNavNonce: 0,
    selectedKnowledgePath: null,
    setSelectedKnowledgePath: vi.fn(),
    knowledgeMobilePane: "list",
    setKnowledgeMobilePane: vi.fn(),
    knowledgeNavNonce: 0,
    setProjectKnowledgeCount: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openTaskReport: vi.fn(),
    openCreativeReport: vi.fn(),
    openRightDockPane: vi.fn(),
    openExecutionDrawer: vi.fn(),
    openReportFileDiff: vi.fn(),
    executionDrawerOpen: false,
    selectedExecutionJobId: null,
    selectedExecutionDiffFilePath: null,
    openWorkerLiveSession: vi.fn(),
    openProjectView: vi.fn(),
    activeTab: "chat",
    projectViewMode: "reports",
    dispatchVersionByProject: {},
    reportProjectSubviewSignals: vi.fn(),
    reportCompletedJobsSnapshot: vi.fn(),
    isCompletedJobUnread: () => false,
    markCompletedJobSeen: vi.fn(),
    stageQuoteToProjectChat: vi.fn(),
    ...overrides,
  };
}

export function resetMockStudioState(
  target: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  for (const key of Object.keys(target)) {
    delete target[key];
  }
  Object.assign(target, createMockStudioState(overrides));
  return target;
}

export function setupMatchMediaMock(
  matcher: boolean | ((query: string) => boolean) = false,
): () => void {
  const original = window.matchMedia;
  const matchesFn = typeof matcher === "function" ? matcher : () => matcher;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string): MediaQueryList => ({
      matches: matchesFn(query),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  });
  return () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: original,
    });
  };
}

export function setViewportWidth(width: number): () => void {
  const originalWidth = window.innerWidth;
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  window.dispatchEvent(new Event("resize"));
  return () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    window.dispatchEvent(new Event("resize"));
  };
}

export function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function readWebSourceFile(relativePathFromWebRoot: string): string {
  return fs.readFileSync(path.join(WEB_ROOT, relativePathFromWebRoot), "utf8");
}
