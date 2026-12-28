import type {
  OrgThread,
  OrgThreadKind,
  ProjectOrgMember,
} from "@gamestudio/protocol";
import { requestJson, STUDIO_GLOBAL_SCOPE_ID } from "../api";
import type { GlobalCommInlineTarget } from "../v3/workspace-scope";
import type { CommSelection } from "../v3/workspace-state";

export type CommScope =
  | { kind: "global" }
  | { kind: "project"; projectId: string };

export type UnifiedCommSelection =
  | { kind: "supervisor"; scope: CommScope }
  | { kind: "member"; scope: CommScope; memberId: string; threadId?: string }
  | { kind: "group"; scope: CommScope; threadId: string }
  | { kind: "worker"; scope: CommScope; jobId: string };

export const GLOBAL_COMM_SCOPE: CommScope = Object.freeze({ kind: "global" });

export type CommScopeInput = string | CommScope;

export function toCommScope(input: CommScopeInput): CommScope {
  if (typeof input !== "string") {
    return input.kind === "global"
      ? GLOBAL_COMM_SCOPE
      : { kind: "project", projectId: input.projectId };
  }
  const trimmed = input.trim();
  if (!trimmed || trimmed === "all" || trimmed === STUDIO_GLOBAL_SCOPE_ID) {
    return GLOBAL_COMM_SCOPE;
  }
  return { kind: "project", projectId: trimmed };
}

export function resolveCommScopeId(input: CommScopeInput): string {
  const scope = toCommScope(input);
  return scope.kind === "global" ? STUDIO_GLOBAL_SCOPE_ID : scope.projectId;
}

export function commScopeKey(input: CommScopeInput): string {
  const scope = toCommScope(input);
  return scope.kind === "global" ? "global" : `project:${scope.projectId}`;
}

export function isGlobalCommScope(input: CommScopeInput): boolean {
  return toCommScope(input).kind === "global";
}

export function areCommScopesEqual(a: CommScope, b: CommScope): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "global") return true;
  return b.kind === "project" && a.projectId === b.projectId;
}

export function areUnifiedCommSelectionsEqual(
  a: UnifiedCommSelection,
  b: UnifiedCommSelection,
): boolean {
  if (a.kind !== b.kind || !areCommScopesEqual(a.scope, b.scope)) return false;
  switch (a.kind) {
    case "supervisor":
      return true;
    case "member":
      return (
        b.kind === "member" &&
        a.memberId === b.memberId &&
        a.threadId === b.threadId
      );
    case "group":
      return b.kind === "group" && a.threadId === b.threadId;
    case "worker":
      return b.kind === "worker" && a.jobId === b.jobId;
  }
}

export function fromProjectCommSelection(
  projectId: string,
  selection: CommSelection,
  focusedWorkerJobId?: string | null,
): UnifiedCommSelection {
  const scope = toCommScope(projectId);
  if (focusedWorkerJobId) {
    return { kind: "worker", scope, jobId: focusedWorkerJobId };
  }
  if (selection.kind === "group") {
    return { kind: "group", scope, threadId: selection.threadId };
  }
  if (selection.kind === "member") {
    return {
      kind: "member",
      scope,
      memberId: selection.memberId,
      ...(selection.threadId ? { threadId: selection.threadId } : {}),
    };
  }
  return { kind: "supervisor", scope };
}

export function toProjectCommSelection(
  selection: UnifiedCommSelection,
): CommSelection {
  if (selection.kind === "group") {
    return { kind: "group", threadId: selection.threadId };
  }
  if (selection.kind === "member") {
    return {
      kind: "member",
      memberId: selection.memberId,
      ...(selection.threadId ? { threadId: selection.threadId } : {}),
    };
  }
  return { kind: "supervisor" };
}

export function fromGlobalCommInlineTarget(
  target: GlobalCommInlineTarget,
): UnifiedCommSelection {
  switch (target.kind) {
    case "project_supervisor":
      return {
        kind: "supervisor",
        scope: { kind: "project", projectId: target.projectId },
      };
    case "project_member":
      return {
        kind: "member",
        scope: { kind: "project", projectId: target.projectId },
        memberId: target.memberId,
        ...(target.threadId ? { threadId: target.threadId } : {}),
      };
    case "project_group":
      return {
        kind: "group",
        scope: { kind: "project", projectId: target.projectId },
        threadId: target.threadId,
      };
    case "project_worker":
      return {
        kind: "worker",
        scope: { kind: "project", projectId: target.projectId },
        jobId: target.jobId,
      };
    case "global_member":
      return {
        kind: "member",
        scope: GLOBAL_COMM_SCOPE,
        memberId: target.memberId,
        ...(target.threadId ? { threadId: target.threadId } : {}),
      };
    case "global_group":
      return {
        kind: "group",
        scope: GLOBAL_COMM_SCOPE,
        threadId: target.threadId,
      };
    case "global_chat":
    case "discussions":
    default:
      return { kind: "supervisor", scope: GLOBAL_COMM_SCOPE };
  }
}

export function toGlobalCommInlineTarget(
  selection: UnifiedCommSelection,
): GlobalCommInlineTarget {
  if (selection.scope.kind === "global") {
    if (selection.kind === "member") {
      return {
        kind: "global_member",
        memberId: selection.memberId,
        ...(selection.threadId ? { threadId: selection.threadId } : {}),
      };
    }
    if (selection.kind === "group") {
      return {
        kind: "global_group",
        threadId: selection.threadId,
      };
    }
    return { kind: "global_chat" };
  }
  const projectId = selection.scope.projectId;
  switch (selection.kind) {
    case "member":
      return {
        kind: "project_member",
        projectId,
        memberId: selection.memberId,
        ...(selection.threadId ? { threadId: selection.threadId } : {}),
      };
    case "group":
      return {
        kind: "project_group",
        projectId,
        threadId: selection.threadId,
      };
    case "worker":
      return {
        kind: "project_worker",
        projectId,
        jobId: selection.jobId,
      };
    case "supervisor":
    default:
      return { kind: "project_supervisor", projectId };
  }
}

let globalOrgThreadsEnabled = true;

export function isGlobalOrgThreadsEnabled(): boolean {
  return globalOrgThreadsEnabled;
}

export function setGlobalOrgThreadsEnabled(enabled: boolean): void {
  globalOrgThreadsEnabled = Boolean(enabled);
}

/**
 * Resolves the org threads base REST path for a project or global CommScope.
 * Routes global scopes through `STUDIO_GLOBAL_SCOPE_ID` without altering project routes.
 */
export function resolveCommThreadsBaseUrl(scope: CommScopeInput): string {
  const scopeId = resolveCommScopeId(scope);
  return `/api/projects/${encodeURIComponent(scopeId)}/org/threads`;
}

function assertGlobalOrgThreadsWriteAllowed(scope: CommScopeInput): void {
  if (isGlobalCommScope(scope) && !globalOrgThreadsEnabled) {
    throw new Error("全局会话线程接口尚未在当前服务端启用");
  }
}

export interface OrgThreadSettings {
  mentionOnly: boolean;
}

export type OrgThreadActiveTurnStatus =
  | "queued"
  | "running"
  | "completed"
  | "held"
  | "failed"
  | "canceled"
  | "noop"
  | null;

export interface OrgThreadV3 extends OrgThread {
  description?: string;
  settings?: OrgThreadSettings;
  archivedAt?: number | null;
  activeTurnStatus?: OrgThreadActiveTurnStatus;
}

export interface ListThreadsOptions {
  memberId?: string;
  kinds?: ReadonlyArray<OrgThreadKind>;
  includeArchived?: boolean;
}

export interface CreateGroupInput {
  title: string;
  description?: string;
  participants: string[];
  mentionOnly?: boolean;
}

export interface UpdateThreadPatch {
  title?: string;
  description?: string;
  participants?: string[];
  addParticipants?: string[];
  removeParticipants?: string[];
  settings?: Partial<OrgThreadSettings>;
  expectedVersion?: number;
}

/** Sentinel threadId when viewing the default empty groups screen in comm mode. */
export const GROUPS_EMPTY_THREAD_ID = "__empty__";

/**
 * List org threads for a project.
 * Sends P3-B query parameters (`memberId`, `kinds`, `includeArchived`) and also applies
 * defensive client-side filtering so pre-P3-B servers still behave consistently.
 */
export async function listThreads(
  scopeOrProjectId: CommScopeInput,
  options?: ListThreadsOptions,
): Promise<OrgThreadV3[]> {
  if (isGlobalCommScope(scopeOrProjectId) && !globalOrgThreadsEnabled) {
    return [];
  }
  const qs = new URLSearchParams();
  if (options?.memberId?.trim()) {
    qs.set("memberId", options.memberId.trim());
  }
  if (options?.kinds && options.kinds.length > 0) {
    qs.set("kinds", options.kinds.join(","));
  }
  if (options?.includeArchived) {
    qs.set("includeArchived", "true");
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const res = await requestJson<{ threads?: OrgThreadV3[] }>(
    `${resolveCommThreadsBaseUrl(scopeOrProjectId)}${suffix}`,
  );
  const raw = Array.isArray(res?.threads) ? res.threads : [];

  const kindSet =
    options?.kinds && options.kinds.length > 0
      ? new Set<OrgThreadKind>(options.kinds)
      : null;
  const targetMemberId = options?.memberId?.trim() || null;

  return raw
    .filter((t) => {
      if (!options?.includeArchived && t.archivedAt != null) {
        return false;
      }
      if (kindSet && !kindSet.has(t.kind)) {
        return false;
      }
      if (targetMemberId) {
        const parts = Array.isArray(t.participants) ? t.participants : [];
        if (
          !parts.includes(targetMemberId) &&
          t.ownerMemberId !== targetMemberId
        ) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

export async function createGroup(
  scopeOrProjectId: CommScopeInput,
  input: CreateGroupInput,
): Promise<OrgThreadV3> {
  assertGlobalOrgThreadsWriteAllowed(scopeOrProjectId);
  const title = input.title.trim();
  if (!title) {
    throw new Error("请填写群聊名称");
  }
  if (title.length > 120) {
    throw new Error("群聊名称不能超过 120 个字符");
  }
  const participants = Array.from(
    new Set(
      (input.participants ?? [])
        .map((id) => id.trim())
        .filter((id) => id.length > 0),
    ),
  );
  if (participants.length === 0) {
    throw new Error("请至少选择 1 名成员");
  }
  const description = (input.description ?? "").trim();
  const mentionOnly = input.mentionOnly ?? true;

  const res = await requestJson<{ thread: OrgThreadV3 }>(
    resolveCommThreadsBaseUrl(scopeOrProjectId),
    {
      method: "POST",
      body: JSON.stringify({
        kind: "channel",
        title,
        description,
        isPrivate: false,
        participants,
        settings: { mentionOnly },
      }),
    },
  );
  return {
    ...res.thread,
    description: res.thread.description ?? description,
    settings: res.thread.settings ?? { mentionOnly },
  };
}

export async function updateThread(
  scopeOrProjectId: CommScopeInput,
  threadId: string,
  patch: UpdateThreadPatch,
): Promise<OrgThreadV3> {
  assertGlobalOrgThreadsWriteAllowed(scopeOrProjectId);
  const payload: UpdateThreadPatch = {};
  if (patch.title !== undefined) {
    const trimmed = patch.title.trim();
    if (!trimmed) {
      throw new Error("群聊名称不能为空");
    }
    if (trimmed.length > 120) {
      throw new Error("群聊名称不能超过 120 个字符");
    }
    payload.title = trimmed;
  }
  if (patch.description !== undefined) {
    payload.description = patch.description.trim();
  }
  if (
    patch.participants !== undefined &&
    (patch.addParticipants !== undefined || patch.removeParticipants !== undefined)
  ) {
    throw new Error("不能同时指定 participants 与 addParticipants/removeParticipants");
  }
  if (patch.participants !== undefined) {
    payload.participants = Array.from(
      new Set(patch.participants.map((id) => id.trim()).filter(Boolean)),
    );
  }
  if (patch.addParticipants !== undefined) {
    payload.addParticipants = Array.from(
      new Set(patch.addParticipants.map((id) => id.trim()).filter(Boolean)),
    );
  }
  if (patch.removeParticipants !== undefined) {
    payload.removeParticipants = Array.from(
      new Set(patch.removeParticipants.map((id) => id.trim()).filter(Boolean)),
    );
  }
  if (patch.settings !== undefined) {
    payload.settings = patch.settings;
  }
  if (typeof patch.expectedVersion === "number") {
    payload.expectedVersion = patch.expectedVersion;
  }

  const res = await requestJson<{ thread: OrgThreadV3 }>(
    `${resolveCommThreadsBaseUrl(scopeOrProjectId)}/${encodeURIComponent(threadId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
  return res.thread;
}

/**
 * Archive a thread via P3-B `POST /api/projects/:projectId/org/threads/:threadId/archive`.
 */
export async function archiveThread(
  scopeOrProjectId: CommScopeInput,
  threadId: string,
): Promise<{ archived: boolean; thread?: OrgThreadV3 }> {
  assertGlobalOrgThreadsWriteAllowed(scopeOrProjectId);
  const basePath = `${resolveCommThreadsBaseUrl(scopeOrProjectId)}/${encodeURIComponent(threadId)}`;
  const res = await requestJson<{ archived?: boolean; thread?: OrgThreadV3 }>(
    `${basePath}/archive`,
    {
      method: "POST",
      body: JSON.stringify({}),
    },
  );
  return {
    archived: res?.archived ?? Boolean(res?.thread?.archivedAt ?? true),
    thread: res?.thread,
  };
}

/**
 * Restore an archived thread via P3-B `POST /api/projects/:projectId/org/threads/:threadId/restore`.
 */
export async function restoreThread(
  scopeOrProjectId: CommScopeInput,
  threadId: string,
): Promise<OrgThreadV3> {
  assertGlobalOrgThreadsWriteAllowed(scopeOrProjectId);
  const basePath = `${resolveCommThreadsBaseUrl(scopeOrProjectId)}/${encodeURIComponent(threadId)}`;
  const res = await requestJson<{ thread: OrgThreadV3 }>(
    `${basePath}/restore`,
    {
      method: "POST",
      body: JSON.stringify({}),
    },
  );
  return res.thread;
}

export async function createMemberSession(
  scopeOrProjectId: CommScopeInput,
  memberId: string,
  title?: string,
  currentMemberId?: string | null,
): Promise<OrgThreadV3> {
  assertGlobalOrgThreadsWriteAllowed(scopeOrProjectId);
  const trimmedMemberId = memberId.trim();
  if (!trimmedMemberId) {
    throw new Error("缺少成员 ID");
  }
  const participants = Array.from(
    new Set(
      [currentMemberId, trimmedMemberId]
        .map((id) => id?.trim() ?? "")
        .filter((id) => id.length > 0),
    ),
  );
  const res = await requestJson<{ thread: OrgThreadV3 }>(
    resolveCommThreadsBaseUrl(scopeOrProjectId),
    {
      method: "POST",
      body: JSON.stringify({
        kind: "dm",
        title: title?.trim() || "新会话",
        isPrivate: true,
        participants,
      }),
    },
  );
  return res.thread;
}

// ==================== Composer Draft Persistence ====================

const memoryDrafts = new Map<string, string>();

function resolveNonEmptyScopeId(input: CommScopeInput): string {
  if (typeof input === "string" && !input.trim()) return "";
  return resolveCommScopeId(input);
}

export function commDraftStorageKey(
  scopeOrProjectId: CommScopeInput,
  scopeKey: string,
): string {
  return `gamestudio_v3_comm_draft:${resolveNonEmptyScopeId(scopeOrProjectId)}:${scopeKey}`;
}

export function readCommDraft(
  scopeOrProjectId: CommScopeInput,
  scopeKey: string,
): string {
  const scopeId = resolveNonEmptyScopeId(scopeOrProjectId);
  if (!scopeId || !scopeKey) return "";
  const key = `gamestudio_v3_comm_draft:${scopeId}:${scopeKey}`;
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage.getItem(key);
      if (saved !== null) {
        memoryDrafts.set(key, saved);
        return saved;
      }
    } catch {
      // ignore storage errors
    }
  }
  return memoryDrafts.get(key) ?? "";
}

export function writeCommDraft(
  scopeOrProjectId: CommScopeInput,
  scopeKey: string,
  value: string,
): void {
  const scopeId = resolveNonEmptyScopeId(scopeOrProjectId);
  if (!scopeId || !scopeKey) return;
  const key = `gamestudio_v3_comm_draft:${scopeId}:${scopeKey}`;
  if (value) {
    memoryDrafts.set(key, value);
  } else {
    memoryDrafts.delete(key);
  }
  if (typeof window !== "undefined") {
    try {
      if (value) {
        window.localStorage.setItem(key, value);
      } else {
        window.localStorage.removeItem(key);
      }
    } catch {
      // ignore storage errors
    }
  }
}

// ==================== Lightweight In-App Sync Events ====================

type ProjectEventListener = (projectId: string) => void;

const threadsChangedListeners = new Set<ProjectEventListener>();
const openCreateGroupListeners = new Set<ProjectEventListener>();

export function notifyCommThreadsChanged(scopeOrProjectId: CommScopeInput): void {
  const scopeId = resolveNonEmptyScopeId(scopeOrProjectId);
  if (!scopeId) return;
  for (const listener of threadsChangedListeners) {
    listener(scopeId);
  }
}

export function subscribeCommThreadsChanged(
  listener: ProjectEventListener,
): () => void {
  threadsChangedListeners.add(listener);
  return () => {
    threadsChangedListeners.delete(listener);
  };
}

export function notifyCommOpenCreateGroup(scopeOrProjectId: CommScopeInput): void {
  const scopeId = resolveNonEmptyScopeId(scopeOrProjectId);
  if (!scopeId) return;
  for (const listener of openCreateGroupListeners) {
    listener(scopeId);
  }
}

export function subscribeCommOpenCreateGroup(
  listener: ProjectEventListener,
): () => void {
  openCreateGroupListeners.add(listener);
  return () => {
    openCreateGroupListeners.delete(listener);
  };
}

// ==================== Shared @ Mention Autocomplete Helpers ====================

export interface MentionSuggestion {
  key: string;
  insert: string;
  label: string;
  meta: string;
}

export function extractActiveMentionQuery(draft: string): string | null {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(draft);
  return match ? (match[1] ?? "") : null;
}

export function buildMentionSuggestions(
  draft: string,
  members: ReadonlyArray<ProjectOrgMember>,
): MentionSuggestion[] {
  const mentionMatch = extractActiveMentionQuery(draft);
  if (mentionMatch === null) return [];
  const needle = mentionMatch.toLowerCase();
  const out: MentionSuggestion[] = [];
  if ("all".includes(needle) || "所有人".includes(needle)) {
    out.push({
      key: "all",
      insert: "all",
      label: "@all",
      meta: "仅人类（不唤醒 Bot）",
    });
  }
  const roleSet = new Set<string>();
  for (const mem of members) {
    const slug = mem.slug || mem.displayName;
    if (
      !needle ||
      slug.toLowerCase().includes(needle) ||
      mem.displayName.toLowerCase().includes(needle)
    ) {
      out.push({
        key: `mem:${mem.memberId}`,
        insert: slug,
        label: `@${slug}`,
        meta: `${mem.displayName} (${mem.kind === "human" ? "人类" : "Bot"})`,
      });
    }
    if (mem.orgRole && !roleSet.has(mem.orgRole)) {
      roleSet.add(mem.orgRole);
      const roleKey = `role:${mem.orgRole}`;
      if (!needle || roleKey.toLowerCase().includes(needle)) {
        out.push({
          key: roleKey,
          insert: roleKey,
          label: `@${roleKey}`,
          meta: "按角色提及",
        });
      }
    }
  }
  return out.slice(0, 8);
}

export function applyMentionToText(draft: string, insert: string): string {
  return draft.replace(/@([^\s@]*)$/, `@${insert} `);
}

export function formatCommTime(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const date = new Date(ts);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return `${String(date.getHours()).padStart(2, "0")}:${String(
      date.getMinutes(),
    ).padStart(2, "0")}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return "昨天";
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}
