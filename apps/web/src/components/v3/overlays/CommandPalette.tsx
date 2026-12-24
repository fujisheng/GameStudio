import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../lib/api";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon, type StudioIconName } from "../../icons";
import { Dialog } from "../../ui/Dialog";

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: StudioIconName;
  onSelect: () => void;
  onOpenInDock?: () => void;
}

interface DynamicProjectEntries {
  workItems: Array<{ id: string; key?: string | null; number?: number; title: string; status?: string }>;
  docs: Array<{ path: string; name?: string; title?: string; category?: string }>;
  reports: Array<{ taskId: string; title?: string; status?: string }>;
  members: Array<{ memberId: string; displayName: string; orgRole?: string; kind?: string }>;
}

const EMPTY_DYNAMIC: DynamicProjectEntries = {
  workItems: [],
  docs: [],
  reports: [],
  members: [],
};

function renderHighlighted(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return text;
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + q.length);
  const after = text.slice(idx + q.length);
  return (
    <>
      {before}
      <mark className="gs-v3-palette-mark">{match}</mark>
      {after}
    </>
  );
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

/**
 * UI v3 全局命令面板（⌘K / Ctrl+K 触发）。
 * 支持搜索项目、视图、当前项目工作项（WI-）、Wiki 文档、任务报告、成员、右栏工具与快捷命令。
 */
export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [dynamicEntries, setDynamicEntries] = useState<DynamicProjectEntries>(EMPTY_DYNAMIC);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeProjectId =
    studio && studio.selectedProjectId && studio.selectedProjectId !== "all"
      ? studio.selectedProjectId
      : studio?.projects[0]?.id ?? null;

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    if (!open || !activeProjectId) {
      return;
    }
    let cancelled = false;
    Promise.allSettled([
      typeof api.listWorkItems === "function"
        ? api.listWorkItems(activeProjectId)
        : Promise.resolve({ items: [] }),
      typeof api.getProjectKnowledge === "function"
        ? api.getProjectKnowledge(activeProjectId)
        : Promise.resolve({ items: [] }),
      typeof api.listProjectTaskReports === "function"
        ? api.listProjectTaskReports(activeProjectId)
        : Promise.resolve({ reports: [] }),
      typeof api.listProjectOrgMembers === "function"
        ? api.listProjectOrgMembers(activeProjectId)
        : Promise.resolve({ members: [] }),
    ]).then(([wiRes, docRes, repRes, memRes]) => {
      if (cancelled) return;
      setDynamicEntries({
        workItems:
          wiRes.status === "fulfilled" && Array.isArray(wiRes.value?.items)
            ? wiRes.value.items.slice(0, 30)
            : [],
        docs:
          docRes.status === "fulfilled" && Array.isArray(docRes.value?.items)
            ? docRes.value.items.slice(0, 20)
            : [],
        reports:
          repRes.status === "fulfilled" && Array.isArray((repRes.value as { reports?: unknown[] })?.reports)
            ? ((repRes.value as { reports: DynamicProjectEntries["reports"] }).reports).slice(0, 20)
            : [],
        members:
          memRes.status === "fulfilled" && Array.isArray(memRes.value?.members)
            ? memRes.value.members.filter((m) => m.enabled !== false).slice(0, 20)
            : [],
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, open]);

  const items = useMemo<PaletteItem[]>(() => {
    if (!studio) return [];
    const list: PaletteItem[] = [
      {
        id: "global-overview",
        group: "全局视图",
        label: "全局总览",
        hint: "所有项目脉冲",
        icon: "grid-overview",
        onSelect: () => {
          studio.setActiveTab("global_board");
          onClose();
        },
      },
      {
        id: "global-chat",
        group: "全局视图",
        label: "全局调度",
        hint: "跨项目调度对话",
        icon: "sparkles",
        onSelect: () => {
          studio.setActiveTab("global_chat");
          onClose();
        },
      },
      {
        id: "global-needs-you",
        group: "全局视图",
        label: "跨项目待拍板",
        hint: v3?.needsYouCount ? `${v3.needsYouCount} 项待处理` : "打开右栏队列",
        icon: "inbox",
        onSelect: () => {
          studio.openRightDockPane({
            kind: "needs_you_queue",
            title: "待我拍板",
            payload: {},
          });
          onClose();
        },
      },
    ];

    for (const p of studio.projects) {
      list.push({
        id: `proj-board-${p.id}`,
        group: "项目",
        label: `${p.name} · 看板`,
        hint: p.slug,
        icon: "kanban",
        onSelect: () => {
          studio.openProjectView(p.id, "overview", { navigationMode: "peer" });
          onClose();
        },
        onOpenInDock: () => {
          studio.openRightDockPane({
            kind: "project_overview",
            singletonKey: `overview:${p.id}`,
            title: `概览 · ${p.name}`,
            payload: { projectId: p.id },
          });
          onClose();
        },
      });
      list.push({
        id: `proj-comm-${p.id}`,
        group: "项目",
        label: `${p.name} · 沟通`,
        hint: p.slug,
        icon: "message",
        onSelect: () => {
          studio.openProjectView(p.id, "comm", { navigationMode: "peer" });
          onClose();
        },
      });
    }

    if (activeProjectId) {
      for (const wi of dynamicEntries.workItems) {
        const keyLabel = wi.key || (typeof wi.number === "number" ? `WI-${wi.number}` : "");
        const openWi = () => {
          studio.openRightDockPane({
            kind: "work_item",
            singletonKey: `wi:${wi.id}`,
            title: keyLabel ? `${keyLabel} · ${wi.title}` : wi.title,
            payload: { projectId: activeProjectId, itemId: wi.id },
          });
          onClose();
        };
        list.push({
          id: `wi-${wi.id}`,
          group: "工作项",
          label: `${keyLabel ? `${keyLabel} ` : ""}${wi.title.trim()}`,
          hint: wi.status,
          icon: "kanban",
          onSelect: openWi,
          onOpenInDock: openWi,
        });
      }

      for (const m of dynamicEntries.members) {
        const openMem = () => {
          studio.openRightDockPane({
            kind: "member_profile",
            singletonKey: `mprof:${activeProjectId}:${m.memberId}`,
            title: m.displayName,
            payload: { projectId: activeProjectId, memberId: m.memberId, initialTab: "profile" },
          });
          onClose();
        };
        list.push({
          id: `member-${m.memberId}`,
          group: "成员",
          label: m.displayName,
          hint: m.orgRole || (m.kind === "bot" ? "Bot" : "成员"),
          icon: m.kind === "bot" ? "bot" : "user",
          onSelect: openMem,
          onOpenInDock: openMem,
        });
      }

      for (const doc of dynamicEntries.docs) {
        list.push({
          id: `doc-${doc.path.replace(/[^a-zA-Z0-9_-]/g, "-")}`,
          group: "文档与报告",
          label: doc.title || doc.name || doc.path,
          hint: doc.category || "Wiki",
          icon: "book-open",
          onSelect: () => {
            studio.openProjectView(activeProjectId, "knowledge", { navigationMode: "drill" });
            onClose();
          },
        });
      }

      for (const rep of dynamicEntries.reports) {
        const openRep = () => {
          studio.openRightDockPane({
            kind: "task_report",
            singletonKey: `report:${rep.taskId}`,
            title: rep.title ? `报告 · ${rep.title}` : `报告 · ${rep.taskId}`,
            payload: { projectId: activeProjectId, taskId: rep.taskId },
          });
          onClose();
        };
        list.push({
          id: `report-${rep.taskId}`,
          group: "文档与报告",
          label: rep.title || rep.taskId,
          hint: rep.status || "任务报告",
          icon: "file-text",
          onSelect: openRep,
          onOpenInDock: openRep,
        });
      }
    }

    list.push(
      {
        id: "triage",
        group: "工作室工具",
        label: "待我拍板（工作台）",
        hint: "审批与决策",
        icon: "inbox",
        onSelect: () => {
          studio.setActiveTab("triage");
          onClose();
        },
      },
      {
        id: "board",
        group: "工作室工具",
        label: "研发看板",
        hint: "全局任务与依赖图",
        icon: "kanban",
        onSelect: () => {
          studio.setActiveTab("board");
          onClose();
        },
      },
      {
        id: "chats",
        group: "工作室工具",
        label: "AI 会话",
        hint: "执行会话历史",
        icon: "message",
        onSelect: () => {
          studio.setActiveTab("chats");
          onClose();
        },
      },
      {
        id: "dashboard",
        group: "工作室工具",
        label: "游戏大厅",
        hint: "项目总览",
        icon: "gamepad",
        onSelect: () => {
          studio.setActiveTab("dashboard");
          onClose();
        },
      },
      {
        id: "dock-browser",
        group: "右侧查看器",
        label: "打开内置浏览器",
        icon: "globe",
        onSelect: () => {
          studio.openRightDockPane({ kind: "browser", singletonKey: "browser", payload: {} });
          onClose();
        },
      },
      {
        id: "dock-connectors",
        group: "右侧查看器",
        label: "打开连接器面板",
        icon: "link",
        onSelect: () => {
          studio.openRightDockPane({ kind: "connectors", singletonKey: "connectors", payload: {} });
          onClose();
        },
      },
      {
        id: "dock-trace",
        group: "右侧查看器",
        label: "打开协作轨迹",
        icon: "network",
        onSelect: () => {
          studio.openRightDockPane({ kind: "trace", singletonKey: "trace:latest", payload: {} });
          onClose();
        },
      },
      {
        id: "action-new-project",
        group: "快捷操作",
        label: "新建项目",
        hint: "从创意或已有工程开始",
        icon: "plus",
        onSelect: () => {
          studio.openCreateProjectModal("idea");
          onClose();
        },
      },
      {
        id: "action-templates",
        group: "管理",
        label: "成员模板与能力",
        icon: "blocks",
        onSelect: () => {
          studio.setActiveTab("member_templates");
          onClose();
        },
      },
      {
        id: "action-settings",
        group: "快捷操作",
        label: "设置中心",
        icon: "settings",
        onSelect: () => {
          studio.openSettings("general");
          onClose();
        },
      },
      {
        id: "action-theme",
        group: "快捷操作",
        label: studio.theme === "dark" ? "切换为浅色主题" : "切换为深色主题",
        icon: studio.theme === "dark" ? "sun" : "moon",
        onSelect: () => {
          studio.toggleTheme();
          onClose();
        },
      },
    );
    return list;
  }, [activeProjectId, dynamicEntries, onClose, studio, v3?.needsYouCount]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        (item.hint?.toLowerCase().includes(q) ?? false),
    );
  }, [items, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ item: PaletteItem; flatIndex: number }>>();
    filtered.forEach((item, flatIndex) => {
      const existing = map.get(item.group);
      if (existing) existing.push({ item, flatIndex });
      else map.set(item.group, [{ item, flatIndex }]);
    });
    return Array.from(map.entries());
  }, [filtered]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const el = optionRefs.current[activeIndex];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="快速跳转"
      size="md"
      testId="command-palette-dialog"
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 h-9">
          <StudioIcon name="search" size="sm" className="text-[var(--gs-text-muted)]" />
          <input
            ref={inputRef}
            data-testid="command-palette-input"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === "ArrowDown") {
                ev.preventDefault();
                setActiveIndex((idx) =>
                  filtered.length === 0 ? 0 : (idx + 1) % filtered.length,
                );
              } else if (ev.key === "ArrowUp") {
                ev.preventDefault();
                setActiveIndex((idx) =>
                  filtered.length === 0
                    ? 0
                    : (idx - 1 + filtered.length) % filtered.length,
                );
              } else if (ev.key === "Enter" && filtered[activeIndex]) {
                ev.preventDefault();
                const target = filtered[activeIndex]!;
                if ((ev.metaKey || ev.ctrlKey) && target.onOpenInDock) {
                  target.onOpenInDock();
                } else {
                  target.onSelect();
                }
              } else if (ev.key === "Escape") {
                ev.preventDefault();
                onClose();
              }
            }}
            placeholder="搜索项目、工作项（WI-）、文档、成员或命令…"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--gs-text-strong)] placeholder:text-[var(--gs-text-muted)] outline-none"
          />
          {query ? (
            <button
              type="button"
              aria-label="清除搜索"
              onClick={() => setQuery("")}
              className="gs-icon-btn rounded p-0.5 text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          ) : null}
          <kbd className="hidden sm:inline rounded border border-[var(--gs-border)] bg-[var(--gs-surface)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--gs-text-muted)]">
            Esc
          </kbd>
          <button
            type="button"
            data-testid="command-palette-mobile-cancel"
            onClick={onClose}
            className="sm:hidden shrink-0 rounded-md px-2 py-1 text-xs font-medium text-[var(--gs-text-secondary)]"
          >
            取消
          </button>
        </div>

        <div className="max-h-[340px] overflow-y-auto gs-scroll-pane py-1">
          {filtered.length === 0 ? (
            <div className="px-3 py-8 text-center space-y-1.5">
              <div className="text-xs font-medium text-[var(--gs-text)]">没有匹配的结果</div>
              <div className="text-[11px] text-[var(--gs-text-muted)]">
                尝试搜索项目名、工作项编号（如 WI-12）或操作命令
              </div>
            </div>
          ) : (
            <div role="listbox" aria-label="快速跳转选项" className="flex flex-col gap-2">
              {grouped.map(([groupName, entries]) => (
                <div key={groupName} className="flex flex-col gap-0.5">
                  <div className="px-2.5 pt-1 text-[10px] font-medium text-[var(--gs-text-subtle)]">
                    {groupName}
                  </div>
                  {entries.map(({ item, flatIndex }) => {
                    const active = flatIndex === activeIndex;
                    return (
                      <button
                        key={item.id}
                        ref={(node) => {
                          optionRefs.current[flatIndex] = node;
                        }}
                        type="button"
                        data-testid={`palette-item-${item.id}`}
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setActiveIndex(flatIndex)}
                        onClick={item.onSelect}
                        className={`flex min-h-[44px] sm:min-h-0 w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                          active
                            ? "bg-[var(--gs-surface-hover)] text-[var(--gs-text-strong)]"
                            : "bg-transparent text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)]"
                        }`}
                      >
                        <StudioIcon
                          name={item.icon}
                          size="sm"
                          className="shrink-0 text-[var(--gs-text-muted)]"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">
                          {renderHighlighted(item.label, query)}
                        </span>
                        {item.hint ? (
                          <span className="shrink-0 text-[11px] text-[var(--gs-text-subtle)]">
                            {renderHighlighted(item.hint, query)}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--gs-border)] pt-2 text-[10.5px] text-[var(--gs-text-subtle)]">
          <span className="hidden sm:inline font-mono">↑↓ 选择 · ↵ 打开 · ⌘↵ 右侧栏打开 · Esc 关闭</span>
          <span className="sm:hidden">点击跳转至目标页面</span>
          <span className="tabular-nums">{filtered.length} 项</span>
        </div>
      </div>
    </Dialog>
  );
}
