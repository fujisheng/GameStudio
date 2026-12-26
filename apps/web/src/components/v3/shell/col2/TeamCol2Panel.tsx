import { useEffect, useMemo, useState } from "react";
import { isBotMemberKind, type ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../../../../lib/api";
import { useOptionalStudio } from "../../../../lib/store";
import {
  useOptionalWorkspaceV3,
  type TeamSubViewV5,
} from "../../../../lib/v3/workspace-context";
import { MemberAvatar } from "../../../MemberAvatar";
import { StudioIcon, type StudioIconName } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import { StatusDot } from "../../../ui/StatusDot";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { TeamCol2PanelProps } from "./types";

const ORG_VIEW_ITEMS: ReadonlyArray<{
  id: TeamSubViewV5;
  label: string;
  icon: StudioIconName;
}> = [
  { id: "members", label: "成员名录", icon: "users" },
  { id: "org_graph", label: "组织架构图", icon: "network" },
  { id: "proposals", label: "提案审批", icon: "clipboard-check" },
  { id: "costs", label: "成本与额度", icon: "activity" },
  { id: "automations", label: "项目自动化", icon: "zap" },
  { id: "channels", label: "外部渠道", icon: "link" },
];

/**
 * Wave 2 T4 slot: Team & Capabilities Col 2 panel (org views + skills + in-project settings + active members).
 */
export function TeamCol2Panel({
  projectId,
  onCollapse,
  onOpenAddMember,
  pendingProposalsCount = 0,
}: TeamCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "bot" | "human">("all");
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);

  const membersVersion = projectId
    ? studio?.orgMembersVersionByProject?.[projectId] ?? 0
    : 0;

  useEffect(() => {
    if (!projectId || typeof api.listProjectOrgMembers !== "function") {
      setMembers([]);
      return;
    }
    let cancelled = false;
    void api
      .listProjectOrgMembers(projectId)
      .then((res) => {
        if (!cancelled) {
          setMembers((res.members ?? []).filter((m) => m.enabled));
        }
      })
      .catch(() => {
        if (!cancelled) setMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [membersVersion, projectId]);

  const q = query.trim().toLowerCase();
  const filteredMembers = useMemo(
    () =>
      members.filter((m) => {
        if (roleFilter === "bot" && !isBotMemberKind(m.kind)) return false;
        if (roleFilter === "human" && isBotMemberKind(m.kind)) return false;
        if (!q) return true;
        return `${m.displayName} ${m.title ?? ""}`.toLowerCase().includes(q);
      }),
    [members, q, roleFilter],
  );

  const activeSubView: TeamSubViewV5 = v3?.teamSubView ?? "members";
  const inSkills =
    studio?.activeTab === "chat" && studio?.projectViewMode === "skills";

  const selectSubView = (subView: TeamSubViewV5) => {
    if (!projectId) return;
    if (v3?.setTeamSubView) {
      v3.setTeamSubView(subView);
    } else if (subView === "skills") {
      studio?.openProjectView(projectId, "skills", { navigationMode: "peer" });
    } else {
      studio?.openProjectView(projectId, "team", { navigationMode: "peer" });
    }
  };

  return (
    <ContextualMasterListShell
      testId="col2-team-panel"
      title="团队与能力"
      onCollapse={onCollapse}
      searchPlaceholder="搜索成员、能力包或插件..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActions={[
        ...(projectId && onOpenAddMember
          ? [
              {
                id: "add-member",
                icon: "user-plus" as const,
                label: "添加成员",
                testId: "col2-team-add-member",
                onClick: () => onOpenAddMember(projectId),
              },
            ]
          : []),
        {
          id: "jump-skills",
          icon: "sliders-horizontal",
          label: "项目能力与插件",
          testId: "col2-team-skills-shortcut",
          active: inSkills,
          onClick: () => selectSubView("skills"),
        },
      ]}
      filterSlot={
        <FilterTrigger
          label={
            roleFilter === "all"
              ? "全部岗位"
              : roleFilter === "bot"
                ? "仅机器人"
                : "仅人类"
          }
          testId="col2-team-filter-toggle"
          onClick={() =>
            setRoleFilter((prev) =>
              prev === "all" ? "bot" : prev === "bot" ? "human" : "all",
            )
          }
        />
      }
      sortSlot={
        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--faint-foreground)]">
          运行态优先
          <StudioIcon name="arrow-down" size="xs" />
        </span>
      }
    >
      <MasterListGroup label="组织视图" testId="col2-team-group-views">
        {ORG_VIEW_ITEMS.map((item) => {
          const active = !inSkills && activeSubView === item.id;
          return (
            <MasterListRow
              key={item.id}
              testId={`col2-team-view-${item.id}`}
              active={active}
              leading={
                <StudioIcon name={item.icon} size="sm" className="text-[var(--muted-foreground)]" />
              }
              title={item.label}
              trailing={
                item.id === "proposals" && pendingProposalsCount > 0 ? (
                  <StatusDot tone="warning" size={6} />
                ) : null
              }
              onClick={() => selectSubView(item.id)}
            />
          );
        })}
      </MasterListGroup>

      <MasterListGroup label="能力与配置" testId="col2-team-group-config">
        <MasterListRow
          testId="project-view-tab-skills"
          active={inSkills}
          leading={
            <StudioIcon name="blocks" size="sm" className="text-[var(--muted-foreground)]" />
          }
          title="项目能力与插件"
          onClick={() => selectSubView("skills")}
        />
        <MasterListRow
          testId="col2-team-project-settings"
          active={!inSkills && activeSubView === "project_settings"}
          leading={
            <StudioIcon name="settings" size="sm" className="text-[var(--muted-foreground)]" />
          }
          title="项目设置与目录体检"
          meta="就地配置，不跳出项目"
          onClick={() => selectSubView("project_settings")}
        />
      </MasterListGroup>

      <MasterListGroup
        label="活跃成员"
        count={filteredMembers.length}
        testId="col2-team-group-members"
      >
        {filteredMembers.length === 0 ? (
          <div className="px-2.5 py-1.5 text-[12px] text-[var(--faint-foreground)]">
            暂无匹配成员
          </div>
        ) : (
          filteredMembers.map((member) => (
            <MasterListRow
              key={member.memberId}
              leading={
                <MemberAvatar
                  kind={member.kind}
                  avatar={member.avatar}
                  displayName={member.displayName}
                  size="xs"
                />
              }
              title={member.displayName}
              meta={member.title || (isBotMemberKind(member.kind) ? "Bot" : "成员")}
              trailing={<StatusDot tone="neutral" size={6} />}
              onClick={() => {
                if (projectId) {
                  studio?.openRightDockPane?.({
                    kind: "member_profile",
                    payload: {
                      projectId,
                      memberId: member.memberId,
                      initialTab: "profile",
                    },
                  });
                }
              }}
            />
          ))
        )}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}
