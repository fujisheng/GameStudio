import { STUDIO_GLOBAL_SCOPE_ID } from "@gamestudio/protocol";

export interface OrgScopedTables {
  readonly isGlobal: boolean;
  readonly projectMembers: "project_members" | "studio_global_members";
  readonly orgThreads: "org_threads" | "studio_global_org_threads";
  readonly orgMessages: "org_messages" | "studio_global_org_messages";
  readonly orgDeliveries: "org_deliveries" | "studio_global_org_deliveries";
  readonly orgMentions: "org_mentions" | "studio_global_org_mentions";
  readonly botTurns: "bot_turns" | "studio_global_bot_turns";
  readonly guardrailEvents: "org_guardrail_events" | "studio_global_guardrail_events";
  readonly memberRuntimeState: "member_project_runtime_state" | "studio_global_member_runtime_state";
  readonly residentSessions: "member_resident_sessions" | "studio_global_resident_sessions";
  readonly mindCheckpoints: "member_mind_checkpoints" | "studio_global_mind_checkpoints";
}

const PROJECT_TABLES: OrgScopedTables = Object.freeze({
  isGlobal: false,
  projectMembers: "project_members",
  orgThreads: "org_threads",
  orgMessages: "org_messages",
  orgDeliveries: "org_deliveries",
  orgMentions: "org_mentions",
  botTurns: "bot_turns",
  guardrailEvents: "org_guardrail_events",
  memberRuntimeState: "member_project_runtime_state",
  residentSessions: "member_resident_sessions",
  mindCheckpoints: "member_mind_checkpoints",
});

const GLOBAL_TABLES: OrgScopedTables = Object.freeze({
  isGlobal: true,
  projectMembers: "studio_global_members",
  orgThreads: "studio_global_org_threads",
  orgMessages: "studio_global_org_messages",
  orgDeliveries: "studio_global_org_deliveries",
  orgMentions: "studio_global_org_mentions",
  botTurns: "studio_global_bot_turns",
  guardrailEvents: "studio_global_guardrail_events",
  memberRuntimeState: "studio_global_member_runtime_state",
  residentSessions: "studio_global_resident_sessions",
  mindCheckpoints: "studio_global_mind_checkpoints",
});

export function isGlobalOrgScopeId(projectId: string | null | undefined): boolean {
  return projectId === STUDIO_GLOBAL_SCOPE_ID;
}

export function getOrgScopedTables(projectId: string | null | undefined): OrgScopedTables {
  return isGlobalOrgScopeId(projectId) ? GLOBAL_TABLES : PROJECT_TABLES;
}
