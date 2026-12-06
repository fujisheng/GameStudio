import {
  BookOpen,
  Cpu,
  FolderKanban,
  Inbox,
  Kanban,
  LogOut,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useStudio, type StudioTab } from "../lib/store";
import { BoardView } from "./BoardView";
import { ChatsView } from "./ChatsView";
import { InboxView } from "./InboxView";
import { NodesAndGovernanceView } from "./NodesAndGovernanceView";
import { TaskInspectorDrawer } from "./TaskInspectorDrawer";

export function AppShell() {
  const {
    user,
    wsStatus,
    activeTab,
    setActiveTab,
    governanceSection,
    navigateGovernance,
    selectedProjectId,
    setSelectedProjectId,
    projects,
    inbox,
    chats,
    loadingData,
    refreshAll,
    logout,
  } = useStudio();

  const inboxCount = inbox.blockers.length + inbox.gates.length;
  const activeChatsCount = chats.filter(
    (c) =>
      c.latestRun &&
      (c.latestRun.status === "running" ||
        c.latestRun.status === "starting" ||
        c.latestRun.status === "waiting_input" ||
        c.latestRun.status === "waiting_reply"),
  ).length;
  const chatBadgeCount =
    activeChatsCount > 0 ? activeChatsCount : chats.length;

  const wsBadge =
    wsStatus === "connected"
      ? { label: "实时已连接", dotClass: "bg-emerald-400" }
      : wsStatus === "connecting"
        ? { label: "连接中", dotClass: "bg-amber-400 animate-pulse" }
        : { label: "离线重连", dotClass: "bg-rose-400" };

  const renderMainView = () => {
    switch (activeTab) {
      case "inbox":
        return <InboxView />;
      case "board":
        return <BoardView />;
      case "chats":
        return <ChatsView />;
      case "nodes":
        return <NodesAndGovernanceView />;
    }
  };

  const tabItems: ReadonlyArray<{
    id: StudioTab;
    label: string;
    badge?: number;
    icon: typeof Inbox;
  }> = [
    { id: "inbox", label: "收件箱", badge: inboxCount, icon: Inbox },
    { id: "board", label: "看板", icon: Kanban },
    { id: "chats", label: "对话", badge: chatBadgeCount, icon: MessageSquare },
    { id: "nodes", label: "节点", icon: Cpu },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col lg:flex-row">
      {/* Desktop 240px Left Sidebar */}
      <aside
        aria-label="桌面端侧边栏"
        className="hidden lg:flex lg:w-[240px] lg:shrink-0 lg:flex-col lg:border-r lg:border-slate-800 lg:bg-slate-900/90"
      >
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-4 py-3.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-300">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight text-slate-100">
              GameStudio
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
              <span className={`h-1.5 w-1.5 rounded-full ${wsBadge.dotClass}`} />
              <span>{wsBadge.label}</span>
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-5 text-xs">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setActiveTab("inbox")}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 font-medium transition ${
                activeTab === "inbox"
                  ? "bg-cyan-500/15 text-cyan-200 border border-cyan-500/30"
                  : "text-slate-300 hover:bg-slate-800/70"
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Inbox className="h-4 w-4" />
                <span>全局收件箱</span>
              </span>
              {inboxCount > 0 && (
                <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300 tabular-nums">
                  {inboxCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedProjectId("all");
                setActiveTab("board");
              }}
              className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 font-medium transition ${
                activeTab === "board" && selectedProjectId === "all"
                  ? "bg-cyan-500/15 text-cyan-200 border border-cyan-500/30"
                  : "text-slate-300 hover:bg-slate-800/70"
              }`}
            >
              <FolderKanban className="h-4 w-4" />
              <span>所有项目概览</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("chats")}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 font-medium transition ${
                activeTab === "chats"
                  ? "bg-cyan-500/15 text-cyan-200 border border-cyan-500/30"
                  : "text-slate-300 hover:bg-slate-800/70"
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <MessageSquare className="h-4 w-4" />
                <span>实时对话</span>
              </span>
              {chatBadgeCount > 0 && (
                <span className="rounded-full bg-cyan-500/20 px-2 py-0.5 text-[10px] font-semibold text-cyan-300 tabular-nums">
                  {chatBadgeCount}
                </span>
              )}
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              项目列表
            </div>
            <button
              type="button"
              onClick={() => setSelectedProjectId("all")}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 transition ${
                selectedProjectId === "all"
                  ? "bg-slate-800 text-slate-100 font-medium"
                  : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-200"
              }`}
            >
              <span>全部项目</span>
              <span className="text-[10px] text-slate-500 tabular-nums">
                {projects.length}
              </span>
            </button>

            {projects.map((p) => {
              const selected = selectedProjectId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`sidebar-project-${p.slug}`}
                  onClick={() => {
                    setSelectedProjectId(p.id);
                    setActiveTab("board");
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 transition ${
                    selected
                      ? "bg-slate-800 text-cyan-200 font-medium"
                      : "text-slate-300 hover:bg-slate-800/50"
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span
                      className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                        p.status === "paused"
                          ? "bg-slate-500"
                          : "bg-emerald-400"
                      }`}
                    />
                    <span className="truncate">{p.name}</span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0 text-[10px] tabular-nums">
                    <span className="rounded bg-slate-950 px-1 py-0.5 text-slate-400">
                      [P{p.priority}]
                    </span>
                    {p.status === "paused" && (
                      <span className="rounded bg-amber-500/20 px-1 py-0.5 text-amber-300">
                        [暂停]
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1">
            <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              全局治理
            </div>
            <button
              type="button"
              onClick={() => navigateGovernance("skills")}
              className={`flex w-full items-center gap-2 rounded-xl px-3 py-1.5 transition ${
                activeTab === "nodes" && governanceSection === "skills"
                  ? "bg-cyan-500/15 text-cyan-200"
                  : "text-slate-300 hover:bg-slate-800/60"
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Skill 共享仓库</span>
            </button>
            <button
              type="button"
              onClick={() => navigateGovernance("roles")}
              className={`flex w-full items-center gap-2 rounded-xl px-3 py-1.5 transition ${
                activeTab === "nodes" && governanceSection === "roles"
                  ? "bg-cyan-500/15 text-cyan-200"
                  : "text-slate-300 hover:bg-slate-800/60"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>角色与成员编制</span>
            </button>
            <button
              type="button"
              onClick={() => navigateGovernance("runners")}
              className={`flex w-full items-center gap-2 rounded-xl px-3 py-1.5 transition ${
                activeTab === "nodes" && governanceSection === "runners"
                  ? "bg-cyan-500/15 text-cyan-200"
                  : "text-slate-300 hover:bg-slate-800/60"
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>Runner 与锁监控</span>
            </button>
            <button
              type="button"
              onClick={() => navigateGovernance("projects")}
              className={`flex w-full items-center gap-2 rounded-xl px-3 py-1.5 transition ${
                activeTab === "nodes" && governanceSection === "projects"
                  ? "bg-cyan-500/15 text-cyan-200"
                  : "text-slate-300 hover:bg-slate-800/60"
              }`}
            >
              <FolderKanban className="h-3.5 w-3.5" />
              <span>项目与绑定管理</span>
            </button>
          </div>
        </nav>

        <div className="border-t border-slate-800 p-3 flex items-center justify-between text-xs">
          <span className="truncate text-slate-400">
            {user?.displayName ?? "制作人"}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="刷新数据"
              onClick={() => void refreshAll()}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingData ? "animate-spin" : ""}`}
              />
            </button>
            <button
              type="button"
              aria-label="退出登录"
              onClick={() => void logout()}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Sticky Top Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-2.5 backdrop-blur lg:hidden">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="h-5 w-5 text-cyan-400 shrink-0" />
          <span className="text-sm font-bold text-slate-100 truncate">
            GameStudio
          </span>
          <span
            title={wsBadge.label}
            className={`h-2 w-2 rounded-full shrink-0 ${wsBadge.dotClass}`}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="全局项目筛选"
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="max-w-[140px] rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
          >
            <option value="all">全部项目 ▾</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-label="移动端刷新"
            onClick={() => void refreshAll()}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800"
          >
            <RefreshCw
              className={`h-4 w-4 ${loadingData ? "animate-spin" : ""}`}
            />
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 min-w-0 p-3 sm:p-5 pb-24 lg:pb-6 overflow-y-auto">
        {renderMainView()}
      </main>

      {/* Task Inspector Right Drawer (Desktop) / Modal (Mobile) */}
      <TaskInspectorDrawer />

      {/* Mobile 4-Tab Fixed Bottom Navigation */}
      <nav
        aria-label="移动端底部导航"
        className="fixed bottom-0 inset-x-0 z-30 grid grid-cols-4 border-t border-slate-800 bg-slate-900/95 pb-safe backdrop-blur lg:hidden"
      >
        {tabItems.map(({ id, label, badge, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={`mobile-tab-${id}`}
              onClick={() => setActiveTab(id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium transition ${
                active ? "text-cyan-300" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <div className="relative">
                <Icon className="h-4 w-4" />
                {badge !== undefined && badge > 0 && (
                  <span className="absolute -top-1.5 -right-3 rounded-full bg-amber-500 px-1.5 py-0 text-[9px] font-bold text-slate-950 tabular-nums">
                    {badge}
                  </span>
                )}
              </div>
              <span>
                {label}
                {badge !== undefined && badge > 0 ? `(${badge})` : ""}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
