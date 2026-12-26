import { useMemo, useState } from "react";
import { useOptionalStudio } from "../../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import { StudioIcon } from "../../../icons";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { InboxCol2PanelProps } from "./types";

type InboxScopeFilter = "all" | "current";
type InboxSort = "newest" | "priority";

function formatShortRelative(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin}m`;
  const hr = Math.floor(diffMin / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

const SOURCE_LABELS: Record<string, string> = {
  dispatch_decision: "决策",
  work_item: "工单",
  evolution: "进化",
  gate: "门禁",
  blocker: "阻塞",
  org_delivery: "交付",
  member_proposal: "提案",
};

/**
 * Wave 2 T1 slot: Inbox Col 2 panel (Turn-Based 4-group queue bridge).
 */
export function InboxCol2Panel({
  projectId,
  onCollapse,
}: InboxCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<InboxScopeFilter>("all");
  const [sort, setSort] = useState<InboxSort>("newest");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const rawNeedsYou = v3?.needsYouItems ?? [];
  const filteredNeedsYou = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = rawNeedsYou.filter((item) => {
      if (scope === "current" && projectId && item.projectId && item.projectId !== projectId) {
        return false;
      }
      if (!q) return true;
      return `${item.title} ${item.summary} ${item.projectName}`.toLowerCase().includes(q);
    });
    if (sort === "priority") {
      return [...list].sort((a, b) => (a.priority ?? "p9").localeCompare(b.priority ?? "p9"));
    }
    return [...list].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  }, [projectId, query, rawNeedsYou, scope, sort]);

  const runningJobs = useMemo(() => {
    const items: Array<{ id: string; title: string; projectName: string }> = [];
    const byProj = studio?.dagByProject ?? {};
    for (const [pid, state] of Object.entries(byProj)) {
      if (scope === "current" && projectId && pid !== projectId) continue;
      const projName = studio?.projects.find((p) => p.id === pid)?.name ?? "";
      for (const task of state?.tasks ?? []) {
        if (task.status === "in_progress") {
          if (query.trim() && !task.title.toLowerCase().includes(query.trim().toLowerCase())) {
            continue;
          }
          items.push({ id: task.id, title: task.title, projectName: projName });
        }
      }
    }
    return items;
  }, [projectId, query, scope, studio?.dagByProject, studio?.projects]);

  return (
    <ContextualMasterListShell
      testId="col2-inbox-panel"
      title="收件箱"
      count={filteredNeedsYou.length > 0 ? filteredNeedsYou.length : undefined}
      onCollapse={onCollapse}
      searchPlaceholder="搜索待拍板、决策、门禁..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActions={[
        {
          id: "mark-all-read",
          icon: "check-check",
          label: "刷新收件箱",
          testId: "col2-inbox-refresh",
          onClick: () => {
            void v3?.refreshOrgInbox?.();
            void v3?.refreshOverview?.();
          },
        },
      ]}
      filterSlot={
        <FilterTrigger
          label={scope === "all" ? "全部项目" : "仅当前项目"}
          testId="col2-inbox-scope-toggle"
          onClick={() => setScope((prev) => (prev === "all" ? "current" : "all"))}
        />
      }
      sortSlot={
        <button
          type="button"
          data-testid="col2-inbox-sort-toggle"
          onClick={() => setSort((prev) => (prev === "newest" ? "priority" : "newest"))}
          className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
        >
          <span>{sort === "newest" ? "最新优先" : "优先级"}</span>
          <StudioIcon name="arrow-down" size="xs" />
        </button>
      }
    >
      <MasterListGroup
        label="轮到你"
        count={filteredNeedsYou.length}
        dotTone={filteredNeedsYou.length > 0 ? "warning" : "neutral"}
        testId="col2-inbox-group-needs-me"
      >
        {filteredNeedsYou.length === 0 ? (
          <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
            暂无待拍板事项
          </div>
        ) : (
          filteredNeedsYou.map((item) => (
            <MasterListRow
              key={item.id}
              testId={`col2-inbox-item-${item.id}`}
              active={selectedId === item.id}
              title={item.title}
              meta={
                <>
                  <span>{SOURCE_LABELS[item.source] ?? "决策"}</span>
                  {item.projectName ? <span className="truncate">{item.projectName}</span> : null}
                  <span className="ml-auto shrink-0 tabular-nums">
                    {formatShortRelative(item.createdAt)}
                  </span>
                </>
              }
              onClick={() => {
                setSelectedId(item.id);
                studio?.setActiveTab("triage", { navigationMode: "peer" });
              }}
            />
          ))
        )}
      </MasterListGroup>

      <MasterListGroup
        label="推进中"
        count={runningJobs.length}
        dotTone={runningJobs.length > 0 ? "accent" : "neutral"}
        testId="col2-inbox-group-working"
      >
        {runningJobs.length === 0 ? (
          <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
            暂无进行中任务
          </div>
        ) : (
          runningJobs.map((job) => (
            <MasterListRow
              key={job.id}
              title={job.title}
              meta={job.projectName || "运行中"}
              onClick={() => studio?.setActiveTab("triage", { navigationMode: "peer" })}
            />
          ))
        )}
      </MasterListGroup>

      <MasterListGroup label="新交付" count={0} defaultOpen={false} testId="col2-inbox-group-updates">
        <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
          暂无新交付报告
        </div>
      </MasterListGroup>

      <MasterListGroup label="稍后" count={0} defaultOpen={false} testId="col2-inbox-group-waiting">
        <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
          暂无延后事项
        </div>
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}
