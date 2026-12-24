import { useEffect, useMemo, useRef, useState } from "react";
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
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

/**
 * UI v3 全局命令面板 MVP（⌘K / Ctrl+K 触发）。
 * 支持快速跳转项目（看板/沟通）、全局视图、常用管理入口、新建项目与切换主题。
 */
export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [open]);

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
  }, [onClose, studio, v3?.needsYouCount]);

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

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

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
                filtered[activeIndex]!.onSelect();
              }
            }}
            placeholder="搜索项目、视图或操作…"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--gs-text-strong)] placeholder:text-[var(--gs-text-muted)] outline-none"
          />
          <kbd className="rounded border border-[var(--gs-border)] bg-[var(--gs-surface)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--gs-text-muted)]">
            Esc
          </kbd>
        </div>

        <div className="max-h-[340px] overflow-y-auto py-1">
          {filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-[var(--gs-text-muted)]">
              没有匹配的结果
            </div>
          ) : (
            <ul role="listbox" aria-label="快速跳转选项" className="flex flex-col gap-0.5">
              {filtered.map((item, idx) => {
                const active = idx === activeIndex;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      data-testid={`palette-item-${item.id}`}
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={item.onSelect}
                      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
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
                        {item.label}
                      </span>
                      {item.hint ? (
                        <span className="shrink-0 text-[11px] text-[var(--gs-text-subtle)]">
                          {item.hint}
                        </span>
                      ) : null}
                      <span className="shrink-0 text-[10px] text-[var(--gs-text-muted)]">
                        {item.group}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}
