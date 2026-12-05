import type {
  AgentOverride,
  Artifact,
  Blocker,
  Conversation,
  ConversationKind,
  Gate,
  LockScope,
  LockWaitQueueItem,
  Member,
  MemberKind,
  Message,
  MessageType,
  Project,
  ProjectEngineType,
  ProjectMember,
  ProjectStatus,
  ProjectWorkspaceMode,
  RepoKind,
  ResourceLock,
  RoleDepartment,
  RolePermissions,
  RoleProfile,
  RoleTier,
  RunKind,
  RunMessageMode,
  RunStatus,
  Runner,
  RunnerProjectBinding,
  SenderKind,
  Skill,
  SkillScope,
  Task,
  TaskDependency,
  TaskDependencyCondition,
  TaskPriority,
  TaskRun,
  TaskStatus,
  TaskType,
  User,
  WorkspaceMode,
} from "@gamestudio/protocol";

export interface ArtifactRecord extends Artifact {
  thumbnailReady: boolean;
}

export interface BlockerInboxItem extends Blocker {
  projectName: string;
  projectSlug: string;
  taskTitle: string;
  taskPriority: TaskPriority;
  taskStatus: TaskStatus;
}

export interface GateInboxItem extends Gate {
  projectName: string;
  projectSlug: string;
  taskTitle: string;
  taskPriority: TaskPriority;
  taskStatus: TaskStatus;
}

export interface RunnerTokenInfo {
  id: string;
  name: string;
  runnerId: string | null;
  revokedAt: number | null;
  createdAt: number;
}

export interface CreatedRunnerToken {
  id: string;
  name: string;
  plainToken: string;
}

export interface ProjectMemberWithProfile extends ProjectMember {
  member: Member;
}

export interface TaskDetailResponse {
  task: Task;
  subtasks: Task[];
  runs: TaskRun[];
  blockers: Blocker[];
  gates: Gate[];
  artifacts: ArtifactRecord[];
}

export interface GlobalChatItem {
  conversationId: string | null;
  project: {
    id: string;
    name: string;
    slug: string;
    priority: number;
    status: ProjectStatus;
  };
  task: {
    id: string;
    title: string;
    status: TaskStatus;
    taskType: TaskType;
    priority: TaskPriority;
    progressPct: number;
    statusSummary: string;
    assigneeMemberId: string | null;
  };
  assignee: {
    id: string;
    displayName: string;
    roleSlug: string;
    agentId: string;
  } | null;
  latestRun: {
    id: string;
    status: RunStatus;
    runKind: RunKind;
    runnerId: string;
    agentId: string;
    externalSessionId: string | null;
    startedAt: number;
    endedAt: number | null;
  } | null;
  lastMessage: {
    id: string;
    senderKind: SenderKind;
    msgType: MessageType;
    bodyMd: string;
    createdAt: number;
  } | null;
}

export interface TaskMessagesResponse {
  conversation: Conversation;
  items: Message[];
  nextCursor: string | null;
}

export interface LockSnapshot {
  locks: ResourceLock[];
  waitQueue: LockWaitQueueItem[];
}

export interface CreateProjectPayload {
  slug: string;
  name: string;
  description?: string;
  engineType: ProjectEngineType;
  priority?: number;
  status?: ProjectStatus;
  defaultWorkspaceMode?: ProjectWorkspaceMode;
  baseBranch?: string;
  gitRemote?: string;
  artifactRetentionDays?: number;
  settings?: Record<string, unknown>;
}

export type UpdateProjectPayload = Partial<CreateProjectPayload>;

export interface UpsertBindingPayload {
  runnerId: string;
  localPath: string;
  repoKind?: RepoKind;
  adapterMetadata?: Record<string, unknown>;
  projectLocks?: string[];
  isPrimary?: boolean;
  enabled?: boolean;
}

export interface AssignProjectMemberPayload {
  memberId: string;
  roleOverrideId?: string | null;
  runnerOverrideId?: string | null;
  enabled?: boolean;
}

export interface CreateSkillPayload {
  slug: string;
  scope: SkillScope;
  projectId?: string | null;
  name: string;
  description?: string;
  contentMd: string;
  bundlePath?: string | null;
  requiredTools?: string[];
  requiredLocks?: string[];
}

export type UpdateSkillPayload = Partial<
  Omit<CreateSkillPayload, "scope" | "projectId">
>;

export interface CreateRolePayload {
  slug: string;
  name: string;
  department: RoleDepartment;
  tier: RoleTier;
  systemPrompt?: string;
  skillIds?: string[];
  defaultAgentId: string;
  defaultModel?: string | null;
  defaultEffort?: string | null;
  requiredCapabilities?: string[];
  defaultWorkspaceMode?: WorkspaceMode;
  permissions?: Partial<RolePermissions>;
}

export type UpdateRolePayload = Partial<CreateRolePayload>;

export interface CreateMemberPayload {
  kind: MemberKind;
  displayName: string;
  roleProfileId: string;
  userId?: string | null;
  preferredRunnerId?: string | null;
  agentOverride?: AgentOverride;
  isActive?: boolean;
}

export interface CreateTaskPayload {
  parentTaskId?: string | null;
  title: string;
  description?: string;
  acceptanceCriteria?: string;
  taskType: TaskType;
  priority?: TaskPriority;
  assigneeMemberId?: string | null;
  creatorMemberId?: string;
  reviewerMemberId?: string | null;
  status?: TaskStatus;
  workspaceMode?: WorkspaceMode;
  epicBranch?: string | null;
  requiredLocks?: string[];
  requireFinalGate?: boolean;
  dependsOnTaskIds?: string[];
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, {
    ...init,
    credentials: "include",
    headers,
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    let message = res.statusText || "请求失败";
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.error === "string") {
        code = obj.error;
        if (typeof obj.message === "string") {
          message = obj.message;
        }
      } else if (obj.error && typeof obj.error === "object") {
        const nested = obj.error as Record<string, unknown>;
        if (typeof nested.code === "string") {
          code = nested.code;
        }
        if (typeof nested.message === "string") {
          message = nested.message;
        }
      } else if (typeof obj.message === "string") {
        message = obj.message;
      }
    }
    throw new ApiError(res.status, code, message);
  }

  return parsed as T;
}

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      sp.set(k, String(v));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

export function artifactThumbnailUrl(artifactId: string): string {
  return `/api/artifacts/${encodeURIComponent(artifactId)}/thumbnail`;
}

export function artifactRawUrl(artifactId: string): string {
  return `/api/artifacts/${encodeURIComponent(artifactId)}/raw`;
}

export function artifactSandboxUrl(artifactId: string): string {
  return `/sandbox/artifacts/${encodeURIComponent(artifactId)}/`;
}

export const api = {
  // --- Auth & Runner Tokens ---
  login(password: string, username?: string) {
    return requestJson<{ user: User; producerMemberId: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        password,
        ...(username && username.trim() ? { username: username.trim() } : {}),
      }),
    });
  },

  logout() {
    return requestJson<{ ok: boolean }>("/api/auth/logout", {
      method: "POST",
    });
  },

  me() {
    return requestJson<{ user: User; producerMemberId: string }>("/api/auth/me");
  },

  listRunnerTokens() {
    return requestJson<{ tokens: RunnerTokenInfo[] }>("/api/runner-tokens");
  },

  createRunnerToken(name: string) {
    return requestJson<CreatedRunnerToken>("/api/runner-tokens", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  revokeRunnerToken(id: string) {
    return requestJson<{ ok: boolean }>(
      `/api/runner-tokens/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  },

  // --- Projects ---
  listProjects() {
    return requestJson<{ projects: Project[] }>("/api/projects");
  },

  createProject(payload: CreateProjectPayload) {
    return requestJson<{ project: Project }>("/api/projects", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getProject(id: string) {
    return requestJson<{ project: Project; bindings: RunnerProjectBinding[] }>(
      `/api/projects/${encodeURIComponent(id)}`,
    );
  },

  updateProject(id: string, patch: UpdateProjectPayload) {
    return requestJson<{ project: Project }>(
      `/api/projects/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  setProjectStatus(id: string, status: ProjectStatus) {
    return requestJson<{ project: Project }>(
      `/api/projects/${encodeURIComponent(id)}/status`,
      {
        method: "POST",
        body: JSON.stringify({ status }),
      },
    );
  },

  listBindings(projectId: string) {
    return requestJson<{ bindings: RunnerProjectBinding[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/bindings`,
    );
  },

  upsertBinding(projectId: string, payload: UpsertBindingPayload) {
    return requestJson<{ binding: RunnerProjectBinding }>(
      `/api/projects/${encodeURIComponent(projectId)}/bindings`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    );
  },

  listProjectMembers(projectId: string) {
    return requestJson<{ members: ProjectMemberWithProfile[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/members`,
    );
  },

  assignProjectMember(projectId: string, payload: AssignProjectMemberPayload) {
    return requestJson<{ projectMember: ProjectMember }>(
      `/api/projects/${encodeURIComponent(projectId)}/members`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    );
  },

  // --- Catalog ---
  listSkills(projectId?: string) {
    return requestJson<{ skills: Skill[] }>(
      `/api/skills${buildQuery({ projectId })}`,
    );
  },

  createSkill(payload: CreateSkillPayload) {
    return requestJson<{ skill: Skill }>("/api/skills", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateSkill(id: string, patch: UpdateSkillPayload) {
    return requestJson<{ skill: Skill }>(
      `/api/skills/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  promoteSkill(id: string) {
    return requestJson<{ skill: Skill }>(
      `/api/skills/${encodeURIComponent(id)}/promote`,
      { method: "POST" },
    );
  },

  listRoles() {
    return requestJson<{ roles: RoleProfile[] }>("/api/roles");
  },

  createRole(payload: CreateRolePayload) {
    return requestJson<{ role: RoleProfile }>("/api/roles", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateRole(id: string, patch: UpdateRolePayload) {
    return requestJson<{ role: RoleProfile }>(
      `/api/roles/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  listMembers() {
    return requestJson<{ members: Member[] }>("/api/members");
  },

  createMember(payload: CreateMemberPayload) {
    return requestJson<{ member: Member }>("/api/members", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  listRunners() {
    return requestJson<{ runners: Runner[] }>("/api/runners");
  },

  getRunner(id: string) {
    return requestJson<{ runner: Runner }>(
      `/api/runners/${encodeURIComponent(id)}`,
    );
  },

  listLocks(runnerId?: string) {
    return requestJson<LockSnapshot>(`/api/locks${buildQuery({ runnerId })}`);
  },

  forceReleaseLock(payload: {
    lockKey?: string;
    runnerId?: string;
    scope?: LockScope;
    resourceName?: string;
    projectId?: string;
    reason?: string;
  }) {
    return requestJson<{
      ok: boolean;
      lockKey: string;
      grantedNextRunIds: string[];
    }>("/api/locks/force-release", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  // --- Tasks & Chats ---
  listTasks(
    projectId: string,
    opts?: { status?: TaskStatus; parentTaskId?: string | null },
  ) {
    const parentTaskId =
      opts?.parentTaskId === null ? "null" : opts?.parentTaskId;
    return requestJson<{ tasks: Task[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tasks${buildQuery({
        status: opts?.status,
        parentTaskId,
      })}`,
    );
  },

  getProjectDag(projectId: string) {
    return requestJson<{ tasks: Task[]; dependencies: TaskDependency[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/dag`,
    );
  },

  createTask(projectId: string, payload: CreateTaskPayload) {
    return requestJson<{ task: Task }>(
      `/api/projects/${encodeURIComponent(projectId)}/tasks`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  getTaskDetail(taskId: string) {
    return requestJson<TaskDetailResponse>(
      `/api/tasks/${encodeURIComponent(taskId)}`,
    );
  },

  addDependency(
    taskId: string,
    dependsOnTaskId: string,
    condition: TaskDependencyCondition = "done",
  ) {
    return requestJson<{ dependency: TaskDependency }>(
      `/api/tasks/${encodeURIComponent(taskId)}/dependencies`,
      {
        method: "POST",
        body: JSON.stringify({ dependsOnTaskId, condition }),
      },
    );
  },

  cancelTask(taskId: string) {
    return requestJson<{
      task: Task;
      cancelledTaskIds: string[];
      cancelledRunIds: string[];
    }>(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: "POST",
    });
  },

  dispatchTasks() {
    return requestJson<{ dispatchedRunIds: string[] }>("/api/tasks/dispatch", {
      method: "POST",
    });
  },

  listTaskMessages(
    taskId: string,
    opts?: {
      kind?: ConversationKind;
      cursor?: string;
      limit?: number;
      direction?: "asc" | "desc";
    },
  ) {
    return requestJson<TaskMessagesResponse>(
      `/api/tasks/${encodeURIComponent(taskId)}/messages${buildQuery({
        kind: opts?.kind,
        cursor: opts?.cursor,
        limit: opts?.limit,
        direction: opts?.direction,
      })}`,
    );
  },

  sendTaskChat(
    taskId: string,
    payload: { messageMd: string; mode: RunMessageMode; memberId?: string },
  ) {
    return requestJson<{
      ok: boolean;
      delivered: boolean;
      queuedOffline: boolean;
      mode: RunMessageMode;
      runId: string | null;
      message: Message;
    }>(`/api/tasks/${encodeURIComponent(taskId)}/chat`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  listGlobalChats(projectId?: string) {
    return requestJson<{ chats: GlobalChatItem[] }>(
      `/api/chats${buildQuery({ projectId })}`,
    );
  },

  replyToMessage(
    messageId: string,
    payload: { replyMd: string; artifactIds?: string[]; memberId?: string },
  ) {
    return requestJson<{ replyMessage: Message; wokeRunId: string | null }>(
      `/api/messages/${encodeURIComponent(messageId)}/reply`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  // --- Inbox & Artifacts ---
  getInbox(projectId?: string) {
    return requestJson<{
      blockers: BlockerInboxItem[];
      gates: GateInboxItem[];
    }>(`/api/inbox${buildQuery({ projectId })}`);
  },

  resolveBlocker(
    blockerId: string,
    payload: { resolutionNote?: string; resolvedByMemberId?: string },
  ) {
    return requestJson<{
      blocker: Blocker;
      task: Task;
      wakeRunId: string | null;
    }>(`/api/blockers/${encodeURIComponent(blockerId)}/resolve`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  decideGate(
    gateId: string,
    payload: {
      decision: "approved" | "changes_requested" | "rejected";
      comment?: string;
      responsePayload?: Record<string, unknown> | null;
    },
  ) {
    return requestJson<{
      gate: Gate;
      task: Task;
      wakeRunId: string | null;
      createdFinalGate: Gate | null;
      blocker: Blocker | null;
    }>(`/api/gates/${encodeURIComponent(gateId)}/decide`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getArtifactMeta(artifactId: string) {
    return requestJson<{ artifact: ArtifactRecord }>(
      `/api/artifacts/${encodeURIComponent(artifactId)}`,
    );
  },

  async getArtifactRawText(artifactId: string): Promise<string> {
    const res = await fetch(artifactRawUrl(artifactId), {
      credentials: "include",
    });
    if (!res.ok) {
      throw new ApiError(res.status, `HTTP_${res.status}`, "无法读取产物内容");
    }
    return res.text();
  },
};
