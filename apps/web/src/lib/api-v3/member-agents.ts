import type {
  ExecutionTelemetry,
  MemberAgentListQuery,
  MemberAgentSpawnInput,
  SchedulingErrorCategory,
  SessionPurpose,
  TicketDependencyProgress,
  WorkspaceModeV2,
} from "@gamestudio/protocol";
import { api, type TicketRecoveryInfo, type WorkerLiveActivity } from "../api";
import type { WorkerJobLike } from "../v3/chat-bot-tree";

export interface MemberAgentReportSummary {
  reportType: string | null;
  executiveSummary: string;
  updatedAt: number;
}

export interface MemberAgentRecord {
  ticketId: string;
  title: string;
  status: string;
  roleLabel: string;
  taskType: string | null;
  providerId: string;
  modelId: string | null;
  modelEffort: string | null;
  ownerMemberId: string | null;
  itemId: string | null;
  initiatorMemberId?: string | null;
  initiatorDisplayName?: string | null;
  sessionPurpose?: SessionPurpose | null;
  missionId: string | null;
  batchId: string | null;
  dependsOnTicketIds: string[];
  dependencyProgress: TicketDependencyProgress | null;
  liveActivity: Partial<WorkerLiveActivity> | null;
  recovery?: TicketRecoveryInfo | null;
  telemetry?: ExecutionTelemetry | null;
  errorCategory?: SchedulingErrorCategory | null;
  errorSummary?: string | null;
  workspaceMode?: WorkspaceModeV2 | null;
  reportSummary: MemberAgentReportSummary | null;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  endedAt: number | null;
}

export interface MemberAgentListResponse {
  projectId: string;
  memberId: string;
  agents: MemberAgentRecord[];
}

export interface MemberAgentSpawnItemInput extends MemberAgentSpawnInput {
  localKey?: string;
  dependsOnKeys?: string[];
}

export interface MemberAgentBatchSpawnInput {
  missionId?: string | null;
  batchId?: string;
  items: MemberAgentSpawnItemInput[];
}

export type SpawnMemberAgentsInput =
  | MemberAgentSpawnItemInput
  | MemberAgentBatchSpawnInput;

export interface SpawnedMemberAgentTicket {
  ticketId: string;
  title: string;
  status: string;
  itemId: string | null;
  roleLabel?: string;
  taskType?: string | null;
  ownerMemberId?: string | null;
}

export interface SpawnMemberAgentsResponse {
  batchId: string;
  missionId: string | null;
  memberId: string;
  tickets: SpawnedMemberAgentTicket[];
  ticketId?: string;
}

export function resolveMemberAgentsUrl(
  projectId: string,
  memberId: string,
): string {
  return `/api/projects/${encodeURIComponent(projectId.trim())}/members/${encodeURIComponent(memberId.trim())}/agents`;
}

export async function listMemberAgents(
  projectId: string,
  memberId: string,
  query?: Partial<MemberAgentListQuery>,
): Promise<MemberAgentListResponse> {
  const pid = projectId.trim();
  const mid = memberId.trim();
  if (!pid || !mid) {
    return { projectId: pid, memberId: mid, agents: [] };
  }
  const apiQuery: Partial<MemberAgentListQuery> = {};
  if (query?.status?.trim()) {
    apiQuery.status = query.status.trim();
  }
  if (query?.missionId?.trim()) {
    apiQuery.missionId = query.missionId.trim();
  }
  if (query?.includeArchived === true) {
    apiQuery.includeArchived = true;
  }
  const res = await api.listMemberAgents(pid, mid, apiQuery);
  return {
    projectId: res?.projectId ?? pid,
    memberId: res?.memberId ?? mid,
    agents: Array.isArray(res?.agents) ? res.agents : [],
  };
}

function isBatchSpawnInput(
  input: SpawnMemberAgentsInput,
): input is MemberAgentBatchSpawnInput {
  return Array.isArray((input as MemberAgentBatchSpawnInput).items);
}

function assertSpawnItemValid(item: MemberAgentSpawnItemInput, index?: number): void {
  const prefix = index === undefined ? "" : `第 ${index + 1} 条任务`;
  if (!item.title?.trim()) {
    throw new Error(prefix ? `${prefix}请填写标题` : "请填写任务标题");
  }
  if (item.title.trim().length > 200) {
    throw new Error(prefix ? `${prefix}标题不能超过 200 个字符` : "任务标题不能超过 200 个字符");
  }
  if (!item.mandate?.trim()) {
    throw new Error(prefix ? `${prefix}请填写任务指令` : "请填写任务指令");
  }
}

export async function spawnMemberAgents(
  projectId: string,
  memberId: string,
  input: SpawnMemberAgentsInput,
): Promise<SpawnMemberAgentsResponse> {
  const pid = projectId.trim();
  const mid = memberId.trim();
  if (!pid) {
    throw new Error("缺少项目 ID");
  }
  if (!mid) {
    throw new Error("缺少成员 ID");
  }
  if (isBatchSpawnInput(input)) {
    if (input.items.length === 0) {
      throw new Error("请至少添加 1 条任务");
    }
    if (input.items.length > 20) {
      throw new Error("单次最多发起 20 条任务");
    }
    input.items.forEach((item, idx) => assertSpawnItemValid(item, idx));
  } else {
    assertSpawnItemValid(input);
  }
  return api.spawnMemberAgents(pid, mid, input);
}

export function memberAgentRecordToWorkerJobLike(
  agent: MemberAgentRecord,
  projectId?: string,
): WorkerJobLike {
  return {
    id: agent.ticketId,
    projectId: projectId?.trim() || undefined,
    taskTitle: agent.title,
    title: agent.title,
    roleLabel: agent.roleLabel,
    status: agent.status,
    ownerMemberId: agent.ownerMemberId,
    liveActivity: agent.liveActivity,
    recovery: agent.recovery ?? null,
    telemetry: agent.telemetry ?? null,
    errorCategory: agent.errorCategory ?? null,
    errorSummary: agent.errorSummary ?? null,
    resultSummary: agent.reportSummary?.executiveSummary ?? null,
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
    finishedAt: agent.endedAt,
    archivedAt: agent.archivedAt,
  };
}

// ==================== Lightweight In-App Sync Events ====================

export interface MemberAgentsChangedEvent {
  projectId: string;
  memberId?: string;
}

type MemberAgentsChangedListener = (event: MemberAgentsChangedEvent) => void;

const memberAgentsChangedListeners = new Set<MemberAgentsChangedListener>();

export function notifyMemberAgentsChanged(
  projectId: string,
  memberId?: string,
): void {
  const pid = projectId.trim();
  if (!pid) return;
  const mid = memberId?.trim() || undefined;
  for (const listener of memberAgentsChangedListeners) {
    listener({ projectId: pid, memberId: mid });
  }
}

export function subscribeMemberAgentsChanged(
  listener: MemberAgentsChangedListener,
): () => void {
  memberAgentsChangedListeners.add(listener);
  return () => {
    memberAgentsChangedListeners.delete(listener);
  };
}
