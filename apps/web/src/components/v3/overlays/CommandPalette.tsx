import { useEffect, useMemo, useRef, useState } from "react";
import {
  SEARCH_HIT_KINDS,
  type SearchHit,
  type SearchHitKind,
  type SearchResponse,
} from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { isAbortError, searchStudio } from "../../../lib/api-v3/search";
import { formatOrgRoleLabel } from "../../../lib/org-labels";
import { useOptionalStudio } from "../../../lib/store";
import { requestBoardCreateWorkItem } from "../../../lib/v3/use-project-overview-data";
import { formatBrowserShortcut, formatModKey } from "../../../lib/platform-shortcuts";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { CommSelection } from "../../../lib/v3/workspace-state";
import { StudioIcon, type StudioIconName } from "../../icons";
import { Dialog } from "../../ui/Dialog";
import { HighlightedText } from "../../ui/HighlightedText";

const SEARCH_DEBOUNCE_MS = 180;

const SEARCH_GROUP_LABELS: Record<SearchHitKind, string> = {
  project: "项目",
  work_item: "工作项",
  report: "报告",
  wiki_doc: "Wiki",
  member: "成员",
  thread: "线程",
};

const SEARCH_KIND_ICONS: Record<SearchHitKind, StudioIconName> = {
  project: "folder-kanban",
  work_item: "kanban",
  report: "file-text",
  wiki_doc: "book-open",
  member: "user",
  thread: "message",
};

const ACTION_LOCAL_GROUPS = new Set([
  "全局视图",
  "工作室工具",
  "右侧查看器",
  "管理",
  "快捷操作",
]);

const WORK_ITEM_STATUS_LABELS: Readonly<Record<string, string>> = {
  planned: "待办",
  in_progress: "进行中",
  waiting: "等待外部",
  needs_you: "待拍板",
  blocked: "受阻",
  done: "已完成",
  canceled: "已取消",
  cancelled: "已取消",
};

const REPORT_STATUS_LABELS: Readonly<Record<string, string>> = {
  backlog: "待整理",
  ready: "就绪",
  queued: "排队中",
  in_progress: "进行中",
  blocked: "阻塞中",
  in_review: "待验收",
  changes_requested: "待修改",
  done: "已完成",
  succeeded: "已成功",
  failed: "失败",
  cancelled: "已取消",
  canceled: "已取消",
};

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  monoHint?: boolean;
  icon: StudioIconName;
  keyBadge?: string;
  kindBadge?: string;
  projectBadge?: string;
  snippet?: string;
  searchKind?: SearchHitKind;
  searchHitId?: string;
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

function sanitizeTestIdPart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "-");
}

function renderHighlighted(text: string, query: string) {
  return (
    <HighlightedText
      text={text}
      query={query}
      markClassName="gs-v3-palette-mark"
    />
  );
}

function resolveHitIcon(hit: SearchHit): StudioIconName {
  if (hit.kind === "member" && hit.meta?.isBot === true) {
    return "bot";
  }
  return SEARCH_KIND_ICONS[hit.kind];
}

function resolveThreadSelection(hit: SearchHit): CommSelection {
  const meta = hit.meta ?? {};
  const threadId = typeof meta.threadId === "string" && meta.threadId ? meta.threadId : hit.id;
  const threadKind = typeof meta.threadKind === "string" ? meta.threadKind : "";
  const peerMemberId =
    typeof meta.peerMemberId === "string" && meta.peerMemberId ? meta.peerMemberId : null;

  if (threadKind === "channel") {
    return { kind: "group", threadId };
  }
  if (threadKind === "home") {
    return { kind: "supervisor" };
  }
  if ((threadKind === "dm" || threadKind === "item") && peerMemberId) {
    return { kind: "member", memberId: peerMemberId, threadId };
  }
  return { kind: "supervisor" };
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

/**
 * UI v3 全局命令面板 / 移动端全局搜索（⌘K / Ctrl+K / `/` 触发）。
 * 保留本地项目、视图、当前项目工作项与快捷动作即时筛选；
 * 输入关键词后防抖调用跨项目 GET /api/search（支持项目/工作项/报告/Wiki/成员/线程），离线或失败时平滑降级为本地搜索。
 */
export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [dynamicEntries, setDynamicEntries] = useState<DynamicProjectEntries>(EMPTY_DYNAMIC);
  const [remoteResult, setRemoteResult] = useState<SearchResponse | null>(null);
  const [remoteQuery, setRemoteQuery] = useState("");
  const [searchStatus, setSearchStatus] = useState<"idle" | "loading" | "ready" | "fallback">("idle");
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
      setRemoteResult(null);
      setRemoteQuery("");
      setSearchStatus("idle");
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

  // Debounced cross-project search via GET /api/search with AbortController cancellation
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setRemoteResult(null);
      setRemoteQuery("");
      setSearchStatus("idle");
      return;
    }

    let cancelled = false;
    let controller: AbortController | null = null;
    setSearchStatus("loading");

    const timer = window.setTimeout(() => {
      controller = new AbortController();
      searchStudio(trimmed, { signal: controller.signal })
        .then((res) => {
          if (cancelled || controller?.signal.aborted) return;
          setRemoteResult(res);
          setRemoteQuery(trimmed);
          setSearchStatus("ready");
        })
        .catch((err) => {
          if (cancelled || isAbortError(err) || controller?.signal.aborted) return;
          setRemoteResult(null);
          setRemoteQuery("");
          setSearchStatus("fallback");
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller?.abort();
    };
  }, [open, query]);

  const localItems = useMemo<PaletteItem[]>(() => {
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
        hint: p.id === activeProjectId ? "当前" : p.slug,
        monoHint: p.id !== activeProjectId,
        icon: "kanban",
        onSelect: () => {
          studio.openProjectView(p.id, "overview", { navigationMode: "peer" });
          onClose();
        },
        onOpenInDock: () => {
          studio.openRightDockPane({
            kind: "project_overview",
            singletonKey: `overview:${p.id}`,
            title: `运行中控台 · ${p.name}`,
            payload: { projectId: p.id },
          });
          onClose();
        },
      });
      list.push({
        id: `proj-comm-${p.id}`,
        group: "项目",
        label: `${p.name} · 沟通`,
        hint: p.id === activeProjectId ? "当前" : p.slug,
        monoHint: p.id !== activeProjectId,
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
          hint: wi.status ? (WORK_ITEM_STATUS_LABELS[wi.status] ?? wi.status) : undefined,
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
          hint: m.orgRole
            ? formatOrgRoleLabel(m.orgRole)
            : m.kind === "bot"
              ? "机器人"
              : "成员",
          icon: m.kind === "bot" ? "bot" : "user",
          onSelect: openMem,
          onOpenInDock: openMem,
        });
      }

      for (const doc of dynamicEntries.docs) {
        const docTitle = doc.title || doc.name || doc.path;
        const openDocDock = () => {
          studio.openRightDockPane({
            kind: "knowledge_doc",
            title: docTitle,
            payload: { projectId: activeProjectId, path: doc.path, title: docTitle },
          });
          onClose();
        };
        const openDocCenter = () => {
          if (typeof studio.openKnowledgeDoc === "function") {
            studio.openKnowledgeDoc(doc.path, activeProjectId, { navigationMode: "drill" });
          } else {
            studio.openProjectView(activeProjectId, "knowledge", { navigationMode: "drill" });
          }
          onClose();
        };
        list.push({
          id: `doc-${sanitizeTestIdPart(doc.path)}`,
          group: "文档与报告",
          label: docTitle,
          hint: doc.category || "Wiki",
          icon: "book-open",
          onSelect: openDocDock,
          onOpenInDock: openDocCenter,
        });
      }

      for (const rep of dynamicEntries.reports) {
        const openRep = () => {
          studio.openRightDockPane({
            kind: "task_report",
            title: rep.title ? `报告 · ${rep.title}` : `报告 · ${rep.taskId}`,
            payload: { projectId: activeProjectId, taskId: rep.taskId },
          });
          onClose();
        };
        const openRepCenter = () => {
          if (typeof studio.openTaskReport === "function") {
            studio.openTaskReport(rep.taskId, activeProjectId, { navigationMode: "drill" });
          } else {
            studio.openProjectView(activeProjectId, "reports", { navigationMode: "drill" });
          }
          onClose();
        };
        list.push({
          id: `report-${rep.taskId}`,
          group: "文档与报告",
          label: rep.title || rep.taskId,
          hint: rep.status ? (REPORT_STATUS_LABELS[rep.status] ?? rep.status) : "任务报告",
          icon: "file-text",
          onSelect: openRep,
          onOpenInDock: openRepCenter,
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
        id: "action-notifications",
        group: "工作室工具",
        label: "通知中心",
        hint: "系统通知与提及",
        icon: "bell",
        onSelect: () => {
          v3?.setNotificationCenterOpen(true);
          onClose();
        },
      },
      {
        id: "dock-browser",
        group: "右侧查看器",
        label: "内置浏览器",
        hint: formatBrowserShortcut(),
        icon: "globe",
        onSelect: () => {
          studio.openRightDockPane({ kind: "browser", payload: { tabSlot: "default" } });
          onClose();
        },
      },
      {
        id: "dock-preview",
        group: "右侧查看器",
        label: "游戏预览",
        hint: "在右侧栏打开",
        icon: "play",
        onSelect: () => {
          studio.openRightDockPane({
            kind: "game_preview",
            payload: { projectId: activeProjectId, mode: null },
          });
          onClose();
        },
      },
      {
        id: "dock-connectors",
        group: "右侧查看器",
        label: "连接器",
        icon: "link",
        onSelect: () => {
          studio.openRightDockPane({ kind: "connectors", payload: {} });
          onClose();
        },
      },
      {
        id: "dock-trace",
        group: "右侧查看器",
        label: "执行轨迹与队列",
        icon: "network",
        onSelect: () => {
          studio.openRightDockPane({ kind: "trace", payload: { projectId: activeProjectId } });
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
      ...(activeProjectId
        ? [
            {
              id: "action-new-work-item",
              group: "快捷操作",
              label: "新建工作项",
              hint: "在当前项目看板创建任务",
              icon: "plus" as StudioIconName,
              onSelect: () => {
                if (v3?.enterProjectBoard) {
                  v3.enterProjectBoard(activeProjectId, {
                    view: "kanban",
                    navigationMode: "peer",
                  });
                } else {
                  studio.openProjectView(activeProjectId, "overview", {
                    navigationMode: "peer",
                  });
                }
                requestBoardCreateWorkItem(activeProjectId);
                onClose();
              },
            },
          ]
        : []),
      {
        id: "action-discussions",
        group: "工作室",
        label: "方案讨论室",
        icon: "chat-outline",
        onSelect: () => {
          studio.setActiveTab("discussions");
          onClose();
        },
      },
      {
        id: "action-workflows",
        group: "工作室",
        label: "工作流编排",
        icon: "git-branch",
        onSelect: () => {
          studio.setActiveTab("workflows");
          onClose();
        },
      },
      {
        id: "action-studio",
        group: "工作室",
        label: "创作工作室",
        icon: "sparkles",
        onSelect: () => {
          studio.setActiveTab("studio");
          onClose();
        },
      },
      ...(studio.can?.("user_manage")
        ? [
            {
              id: "action-users",
              group: "工作室",
              label: "用户与权限",
              icon: "shield" as StudioIconName,
              onSelect: () => {
                studio.setActiveTab("users");
                onClose();
              },
            },
          ]
        : []),
      {
        id: "action-nodes",
        group: "工作室",
        label: "节点与治理",
        icon: "server",
        onSelect: () => {
          studio.setActiveTab("nodes");
          onClose();
        },
      },
      {
        id: "action-templates",
        group: "管理",
        label: "角色模板库",
        icon: "users",
        onSelect: () => {
          studio.setActiveTab("member_templates");
          onClose();
        },
      },
      {
        id: "action-capabilities",
        group: "管理",
        label: "通用能力库",
        icon: "blocks",
        onSelect: () => {
          studio.setActiveTab("capabilities");
          onClose();
        },
      },
      ...(studio.proMode
        ? [
            {
              id: "board",
              group: "工作室",
              label: "研发看板",
              hint: "全局任务与依赖图",
              icon: "kanban" as StudioIconName,
              onSelect: () => {
                studio.setActiveTab("board");
                onClose();
              },
            },
            {
              id: "chats",
              group: "工作室",
              label: "AI 会话",
              hint: "执行会话历史",
              icon: "message" as StudioIconName,
              onSelect: () => {
                studio.setActiveTab("chats");
                onClose();
              },
            },
            {
              id: "dashboard",
              group: "工作室",
              label: "游戏大厅",
              hint: "项目总览",
              icon: "gamepad" as StudioIconName,
              onSelect: () => {
                studio.setActiveTab("dashboard");
                onClose();
              },
            },
          ]
        : []),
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
  }, [activeProjectId, dynamicEntries, onClose, studio, v3]);

  const remoteItems = useMemo<PaletteItem[]>(() => {
    const trimmed = query.trim();
    if (!studio || !trimmed || searchStatus !== "ready" || !remoteResult || remoteQuery !== trimmed) {
      return [];
    }

    const out: PaletteItem[] = [];
    for (const kind of SEARCH_HIT_KINDS) {
      const hits = remoteResult.groups[kind];
      if (!hits || hits.length === 0) continue;
      const groupName = SEARCH_GROUP_LABELS[kind];

      for (const hit of hits) {
        const meta = hit.meta ?? {};
        const targetProjectId = hit.projectId ?? (kind === "project" ? hit.id : activeProjectId);
        const keyBadge = typeof meta.key === "string" && meta.key ? meta.key : undefined;
        const kindBadge = SEARCH_GROUP_LABELS[kind];
        const projectBadge = kind !== "project" ? hit.projectName : undefined;

        let onSelect: () => void = onClose;
        let onOpenInDock: (() => void) | undefined;

        if (kind === "project" && targetProjectId) {
          onSelect = () => {
            if (v3?.enterProjectBoard) {
              v3.enterProjectBoard(targetProjectId, {
                view: "overview",
                navigationMode: "peer",
              });
            } else {
              studio.openProjectView(targetProjectId, "overview", {
                navigationMode: "peer",
              });
            }
            onClose();
          };
          onOpenInDock = () => {
            studio.openRightDockPane({
              kind: "project_overview",
              singletonKey: `overview:${targetProjectId}`,
              title: `运行中控台 · ${hit.title}`,
              payload: { projectId: targetProjectId },
            });
            onClose();
          };
        } else if (kind === "work_item" && targetProjectId) {
          const openWiDock = () => {
            studio.openRightDockPane({
              kind: "work_item",
              title: keyBadge ? `${keyBadge} · ${hit.title}` : hit.title,
              payload: { projectId: targetProjectId, itemId: hit.id },
            });
          };
          onSelect = () => {
            openWiDock();
            onClose();
          };
          onOpenInDock = () => {
            if (v3?.enterProjectBoard) {
              v3.enterProjectBoard(targetProjectId, {
                view: "kanban",
                itemId: hit.id,
                navigationMode: "drill",
              });
            } else {
              studio.openProjectView(targetProjectId, "overview", {
                navigationMode: "drill",
              });
            }
            onClose();
          };
        } else if (kind === "report" && targetProjectId) {
          const taskId = typeof meta.taskId === "string" && meta.taskId ? meta.taskId : hit.id;
          onSelect = () => {
            studio.openRightDockPane({
              kind: "task_report",
              title: `报告 · ${hit.title}`,
              payload: { projectId: targetProjectId, taskId },
            });
            onClose();
          };
          onOpenInDock = () => {
            if (typeof studio.openTaskReport === "function") {
              studio.openTaskReport(taskId, targetProjectId, {
                navigationMode: "drill",
                target: "center",
              });
            } else if (v3?.openStandaloneReport) {
              v3.openStandaloneReport(targetProjectId, taskId);
            } else {
              studio.openProjectView(targetProjectId, "board", { navigationMode: "drill" });
            }
            onClose();
          };
        } else if (kind === "wiki_doc" && targetProjectId) {
          const docPath = typeof meta.path === "string" && meta.path ? meta.path : "";
          onSelect = () => {
            if (docPath) {
              studio.openRightDockPane({
                kind: "knowledge_doc",
                title: hit.title,
                payload: { projectId: targetProjectId, path: docPath, title: hit.title },
              });
            } else {
              studio.openProjectView(targetProjectId, "knowledge", { navigationMode: "drill" });
            }
            onClose();
          };
          onOpenInDock = () => {
            if (docPath && typeof studio.openKnowledgeDoc === "function") {
              studio.openKnowledgeDoc(docPath, targetProjectId, { navigationMode: "drill" });
            } else {
              studio.openProjectView(targetProjectId, "knowledge", { navigationMode: "drill" });
            }
            onClose();
          };
        } else if (kind === "member" && targetProjectId) {
          const memberId =
            typeof meta.memberId === "string" && meta.memberId ? meta.memberId : hit.id;
          onSelect = () => {
            studio.openRightDockPane({
              kind: "member_profile",
              title: hit.title,
              payload: { projectId: targetProjectId, memberId, initialTab: "profile" },
            });
            onClose();
          };
          onOpenInDock = () => {
            if (v3?.enterProjectComm) {
              v3.enterProjectComm(targetProjectId, {
                navigationMode: "drill",
                selection: { kind: "member", memberId },
              });
            } else {
              studio.openProjectView(targetProjectId, "comm", { navigationMode: "drill" });
            }
            onClose();
          };
        } else if (kind === "thread" && targetProjectId) {
          const selection = resolveThreadSelection(hit);
          onSelect = () => {
            if (v3?.enterProjectComm) {
              v3.enterProjectComm(targetProjectId, {
                navigationMode: "drill",
                selection,
              });
            } else {
              studio.openProjectView(targetProjectId, "comm", { navigationMode: "drill" });
            }
            onClose();
          };
        }

        out.push({
          id: `search-${kind}-${sanitizeTestIdPart(hit.id)}`,
          group: groupName,
          label: hit.title,
          hint: hit.subtitle,
          icon: resolveHitIcon(hit),
          keyBadge,
          kindBadge,
          projectBadge,
          snippet: hit.snippet,
          searchKind: kind,
          searchHitId: hit.id,
          onSelect,
          onOpenInDock,
        });
      }
    }
    return out;
  }, [activeProjectId, onClose, query, remoteQuery, remoteResult, searchStatus, studio, v3]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return localItems;
    const matchLocal = (item: PaletteItem) =>
      item.label.toLowerCase().includes(q) ||
      item.group.toLowerCase().includes(q) ||
      (item.hint?.toLowerCase().includes(q) ?? false);

    if (searchStatus === "ready" && remoteResult && remoteQuery === query.trim()) {
      const actionItems = localItems.filter(
        (item) => ACTION_LOCAL_GROUPS.has(item.group) && matchLocal(item),
      );
      return [...remoteItems, ...actionItems];
    }

    return localItems.filter(matchLocal);
  }, [localItems, query, remoteItems, remoteQuery, remoteResult, searchStatus]);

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
    setActiveIndex((idx) => (filtered.length === 0 ? 0 : Math.min(idx, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    const el = optionRefs.current[activeIndex];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex]);

  const trimmedQuery = query.trim();
  const isUsingRemote =
    Boolean(trimmedQuery) &&
    searchStatus === "ready" &&
    Boolean(remoteResult) &&
    remoteQuery === trimmedQuery;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="快速跳转"
      size="md"
      testId="command-palette-dialog"
    >
      <div className="flex flex-col gap-2 overflow-x-hidden">
        <div className="flex shrink-0 items-center gap-2 rounded-[8px] border border-[var(--input-border,var(--gs-border))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 h-9 transition-colors focus-within:border-[var(--foreground,var(--gs-border-strong))]">
          <StudioIcon
            name={searchStatus === "loading" && trimmedQuery ? "loader" : "search"}
            size="sm"
            spin={searchStatus === "loading" && Boolean(trimmedQuery)}
            className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
          />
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
            placeholder="搜索项目、工作项（WI-）、报告、Wiki、成员或命令…"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--foreground,var(--gs-text-strong))] placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] outline-none"
          />
          {query ? (
            <button
              type="button"
              aria-label="清除搜索"
              onClick={() => setQuery("")}
              className="gs-icon-btn rounded p-0.5 text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          ) : null}
          <button
            type="button"
            data-testid="command-palette-mobile-cancel"
            onClick={onClose}
            className="sm:hidden shrink-0 rounded-md px-2 py-1 text-xs font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]"
          >
            取消
          </button>
        </div>

        {trimmedQuery && searchStatus === "loading" ? (
          <div
            data-testid="command-palette-search-status"
            aria-live="polite"
            className="flex shrink-0 items-center gap-1.5 px-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            <span>正在跨项目搜索…</span>
          </div>
        ) : trimmedQuery && searchStatus === "fallback" ? (
          <div
            data-testid="command-palette-search-fallback"
            role="status"
            className="flex shrink-0 items-center gap-1.5 rounded-[7px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 py-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            <StudioIcon name="info" size="xs" className="shrink-0" />
            <span className="truncate">跨项目搜索暂不可用，已切换为本地筛选</span>
          </div>
        ) : null}

        <div
          data-testid="command-palette-results"
          className="max-h-[min(52dvh,360px)] overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather py-1"
        >
          {filtered.length === 0 ? (
            <div className="px-3 py-8 text-center space-y-1.5">
              <div className="text-xs font-medium text-[var(--foreground,var(--gs-text))]">没有匹配的结果</div>
              <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                尝试搜索项目名、工作项编号（如 WI-12）、报告、Wiki 或操作命令
              </div>
            </div>
          ) : (
            <div role="listbox" aria-label="快速跳转选项" className="flex flex-col gap-2">
              {grouped.map(([groupName, entries]) => (
                <div key={groupName} className="flex flex-col gap-0.5 min-w-0">
                  <div className="px-2.5 pt-1 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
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
                        data-search-kind={item.searchKind}
                        data-search-hit-id={item.searchHitId}
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setActiveIndex(flatIndex)}
                        onClick={item.onSelect}
                        className={`flex min-h-[44px] sm:min-h-0 w-full min-w-0 max-w-full flex-col items-stretch gap-0.5 overflow-hidden rounded-[6px] px-2.5 py-2 text-left text-xs transition-colors ${
                          active
                            ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                            : "bg-transparent text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                        }`}
                      >
                        <div className="flex w-full min-w-0 items-center gap-2">
                          <StudioIcon
                            name={item.icon}
                            size="sm"
                            className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                          />
                          {item.keyBadge ? (
                            <kbd className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              {renderHighlighted(item.keyBadge, query)}
                            </kbd>
                          ) : null}
                          <span className="min-w-0 flex-1 truncate font-medium">
                            {renderHighlighted(item.label, query)}
                          </span>
                          {item.projectBadge ? (
                            <span className="max-w-[110px] shrink-0 truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              {item.projectBadge}
                            </span>
                          ) : null}
                          {item.kindBadge ? (
                            <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              {item.kindBadge}
                            </span>
                          ) : item.hint ? (
                            <span
                              className={`max-w-[168px] shrink-0 truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]${item.monoHint ? " font-mono" : ""}`}
                            >
                              {renderHighlighted(item.hint, query)}
                            </span>
                          ) : null}
                        </div>
                        {item.snippet ? (
                          <div className="gs-v3-palette-snippet pl-6">
                            {renderHighlighted(item.snippet, query)}
                          </div>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 gs-hairline-t pt-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          <span className="hidden sm:inline">
            <kbd className="rounded-[4px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1 py-px font-mono text-[11px] text-[var(--foreground,var(--gs-text-secondary))]">↑↓</kbd> 选择 ·{" "}
            <kbd className="rounded-[4px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1 py-px font-mono text-[11px] text-[var(--foreground,var(--gs-text-secondary))]">↵</kbd> 打开 ·{" "}
            <kbd className="rounded-[4px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1 py-px font-mono text-[11px] text-[var(--foreground,var(--gs-text-secondary))]">{formatModKey("Enter")}</kbd> 右侧栏打开 ·{" "}
            <kbd className="rounded-[4px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1 py-px font-mono text-[11px] text-[var(--foreground,var(--gs-text-secondary))]">Esc</kbd> 关闭
          </span>
          <span className="sm:hidden truncate">
            {isUsingRemote && remoteResult?.hasMore
              ? `已展示前 ${remoteResult.total} 条跨项目命中`
              : "点击跳转至目标页面"}
          </span>
          <span className="shrink-0 tabular-nums">
            {isUsingRemote && remoteResult?.hasMore
              ? `前 ${remoteResult.total} 条 · `
              : ""}
            {filtered.length} 项
          </span>
        </div>
      </div>
    </Dialog>
  );
}
