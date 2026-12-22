import type { Skill, Task } from "@gamestudio/protocol";
import type {
  DispatchProjectOverviewItem,
  ProjectDispatchState,
  ProjectKnowledgeItem,
  TaskReportRecord,
} from "./api";

export type ProjectSubviewKey =
  | "chat"
  | "board"
  | "reports"
  | "knowledge"
  | "skills"
  | "preview"
  | "team";

export const PROJECT_SUBVIEW_KEYS: readonly ProjectSubviewKey[] = [
  "chat",
  "board",
  "reports",
  "knowledge",
  "skills",
  "preview",
  "team",
];

/**
 * Per-channel deterministic fingerprint map for one (projectId, subview).
 * Unloaded channels are omitted so async hydration never triggers false unread states.
 */
export type SubviewChannelSignals = Record<string, string>;

export type ProjectSubviewSignalsMap = Record<
  string,
  Partial<Record<ProjectSubviewKey, SubviewChannelSignals>>
>;

export type SidebarSeenState = Record<
  string,
  Partial<Record<ProjectSubviewKey, SubviewChannelSignals>>
>;

export interface ActiveProjectSubviewTarget {
  projectId: string;
  viewMode: ProjectSubviewKey;
}

const STORAGE_KEY_PREFIX = "gamestudio_sidebar_nav_seen_v1";

export function getSidebarSeenStorageKey(userId: string | null | undefined): string {
  const safeId = userId && userId.trim() ? userId.trim() : "anon";
  return `${STORAGE_KEY_PREFIX}:${safeId}`;
}

export function readSidebarSeenState(storageKey: string): SidebarSeenState {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const validModes = new Set<string>(PROJECT_SUBVIEW_KEYS);
    const cleaned: SidebarSeenState = {};
    for (const [projectId, subviews] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (!subviews || typeof subviews !== "object" || Array.isArray(subviews)) {
        continue;
      }
      const nextSubviews: Partial<
        Record<ProjectSubviewKey, SubviewChannelSignals>
      > = {};
      for (const [mode, channels] of Object.entries(
        subviews as Record<string, unknown>,
      )) {
        if (
          !validModes.has(mode) ||
          !channels ||
          typeof channels !== "object" ||
          Array.isArray(channels)
        ) {
          continue;
        }
        const nextChannels: SubviewChannelSignals = {};
        for (const [ch, fp] of Object.entries(
          channels as Record<string, unknown>,
        )) {
          if (typeof fp === "string") {
            nextChannels[ch] = fp;
          }
        }
        if (Object.keys(nextChannels).length > 0) {
          nextSubviews[mode as ProjectSubviewKey] = nextChannels;
        }
      }
      if (Object.keys(nextSubviews).length > 0) {
        cleaned[projectId] = nextSubviews;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

export function writeSidebarSeenState(
  storageKey: string,
  state: SidebarSeenState,
): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // ignore storage quota / privacy mode failures
  }
}

export function computeKnowledgeDocsSignature(
  items: ReadonlyArray<Pick<ProjectKnowledgeItem, "path" | "updatedAt">> | null | undefined,
): string {
  if (!Array.isArray(items)) {
    return "";
  }
  return [...items]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((item) => `${item.path}:${item.updatedAt}`)
    .join("|");
}

export function computeTaskReportsSignature(
  reports:
    | ReadonlyArray<Pick<TaskReportRecord, "taskId" | "updatedAt" | "status">>
    | null
    | undefined,
): string {
  if (!Array.isArray(reports)) {
    return "";
  }
  return [...reports]
    .sort((a, b) => a.taskId.localeCompare(b.taskId))
    .map((r) => `${r.taskId}:${r.status}:${r.updatedAt}`)
    .join("|");
}

export function extractDispatchStateSubviewSignals(
  state: ProjectDispatchState,
): Partial<Record<ProjectSubviewKey, SubviewChannelSignals>> {
  const messages = Array.isArray(state.messages) ? state.messages : [];
  const newestCursor =
    state.messagePagination?.newestCursor ??
    messages[messages.length - 1]?.id ??
    "";
  const totalCount =
    state.messagePagination?.totalCount ?? messages.length;
  const latestMsgTs = messages[messages.length - 1]?.createdAt ?? 0;
  const pendingDecisionsSig = Array.isArray(state.pendingDecisionIds)
    ? [...state.pendingDecisionIds].sort().join(",")
    : "";

  const jobs = Array.isArray(state.jobs) ? state.jobs : [];
  const boardJobsSig = [...jobs]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((j) => `${j.id}:${j.status}:${j.updatedAt}`)
    .join("|");

  const finishedOrReportedJobsSig = [...jobs]
    .filter(
      (j) =>
        j.status === "done" ||
        j.status === "failed" ||
        j.status === "stopped" ||
        Boolean(j.resultSummary && j.resultSummary.trim()),
    )
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(
      (j) =>
        `${j.id}:${j.status}:${j.finishedAt ?? j.updatedAt}:${j.resultSummary ?? ""}`,
    )
    .join("|");

  const docDeliverablesSig = [...jobs]
    .flatMap((j) =>
      (Array.isArray(j.deliverables) ? j.deliverables : [])
        .filter((d) => d.kind !== "image")
        .map((d) => `${d.path}:${j.finishedAt ?? j.updatedAt}`),
    )
    .sort()
    .join("|");

  const screenshotNames = (Array.isArray(state.screenshots) ? state.screenshots : [])
    .map((s) => `${s.name}:${s.url}`)
    .sort()
    .join("|");
  const previewJobMedia = [...jobs]
    .flatMap((j) => {
      const entries: string[] = [];
      if (j.previewUrl) {
        entries.push(`url:${j.id}:${j.previewUrl}:${j.finishedAt ?? j.updatedAt}`);
      }
      for (const deliv of Array.isArray(j.deliverables) ? j.deliverables : []) {
        if (deliv.kind === "image") {
          entries.push(`img:${j.id}:${deliv.path}:${j.finishedAt ?? j.updatedAt}`);
        }
      }
      return entries;
    })
    .sort()
    .join("|");

  return {
    chat: {
      messages: `total=${totalCount}|newest=${newestCursor}|ts=${latestMsgTs}|pending=${pendingDecisionsSig}`,
    },
    board: {
      jobs: boardJobsSig,
    },
    reports: {
      jobs: finishedOrReportedJobsSig,
    },
    knowledge: {
      deliverables: docDeliverablesSig,
    },
    preview: {
      media: `${screenshotNames}||${previewJobMedia}`,
    },
  };
}

export interface BuildProjectSubviewSignalsInput {
  projects: ReadonlyArray<{ id: string }>;
  overviewByProjectId: ReadonlyMap<string, DispatchProjectOverviewItem>;
  dagByProject: Readonly<Record<string, { tasks: Task[] } | undefined>>;
  skills: ReadonlyArray<Skill>;
  skillsLoaded: boolean;
  knowledgeCountByProject: Readonly<Record<string, number | undefined>>;
  reportedSignalsByProject: ProjectSubviewSignalsMap;
}

export function buildProjectSubviewSignals(
  input: BuildProjectSubviewSignalsInput,
): ProjectSubviewSignalsMap {
  const {
    projects,
    overviewByProjectId,
    dagByProject,
    skills,
    skillsLoaded,
    knowledgeCountByProject,
    reportedSignalsByProject,
  } = input;

  const projectSkillsByProject = new Map<string, Skill[]>();
  if (skillsLoaded && Array.isArray(skills)) {
    for (const sk of skills) {
      if (sk.scope === "project" && sk.projectId) {
        const list = projectSkillsByProject.get(sk.projectId);
        if (list) {
          list.push(sk);
        } else {
          projectSkillsByProject.set(sk.projectId, [sk]);
        }
      }
    }
  }

  const result: ProjectSubviewSignalsMap = {};

  for (const project of projects) {
    const pid = project.id;
    const overview = overviewByProjectId.get(pid);
    const dag = dagByProject[pid];
    const kbCount = knowledgeCountByProject[pid];
    const reported = reportedSignalsByProject[pid];

    const subviews: Partial<Record<ProjectSubviewKey, SubviewChannelSignals>> = {};

    // 1. chat
    const chatChannels: SubviewChannelSignals = {
      ...(reported?.chat ?? {}),
    };
    if (overview) {
      chatChannels.overview = `status=${overview.status}|pending=${overview.pendingDecisionCount}|updated=${overview.updatedAt}|digest=${overview.latestDigest ?? ""}`;
    }
    if (Object.keys(chatChannels).length > 0) {
      subviews.chat = chatChannels;
    }

    // 2. board
    const boardChannels: SubviewChannelSignals = {
      ...(reported?.board ?? {}),
    };
    if (overview) {
      boardChannels.overview = `total=${overview.totalJobsCount ?? 0}|done=${overview.doneJobsCount ?? 0}|active=${overview.activeWorkersCount}`;
    }
    if (dag && Array.isArray(dag.tasks)) {
      boardChannels.dag = [...dag.tasks]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((t) => `${t.id}:${t.status}:${t.updatedAt}`)
        .join("|");
    }
    if (Object.keys(boardChannels).length > 0) {
      subviews.board = boardChannels;
    }

    // 3. reports
    const reportsChannels: SubviewChannelSignals = {
      ...(reported?.reports ?? {}),
    };
    if (overview && typeof overview.doneJobsCount === "number") {
      reportsChannels.overview = `done=${overview.doneJobsCount}`;
    }
    if (Object.keys(reportsChannels).length > 0) {
      subviews.reports = reportsChannels;
    }

    // 4. knowledge (Wiki)
    const knowledgeChannels: SubviewChannelSignals = {
      ...(reported?.knowledge ?? {}),
    };
    if (typeof kbCount === "number") {
      knowledgeChannels.count = `count=${kbCount}`;
    }
    if (Object.keys(knowledgeChannels).length > 0) {
      subviews.knowledge = knowledgeChannels;
    }

    // 5. skills (项目能力)
    const skillsChannels: SubviewChannelSignals = {
      ...(reported?.skills ?? {}),
    };
    if (skillsLoaded) {
      const pSkills = projectSkillsByProject.get(pid) ?? [];
      skillsChannels.catalog = [...pSkills]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(
          (sk) =>
            `${sk.id}:${sk.status}:${sk.version}:${sk.updatedAt}:${sk.contentHash ?? ""}`,
        )
        .join("|");
    }
    if (Object.keys(skillsChannels).length > 0) {
      subviews.skills = skillsChannels;
    }

    // 6. preview (预览)
    const previewChannels: SubviewChannelSignals = {
      ...(reported?.preview ?? {}),
    };
    if (Object.keys(previewChannels).length > 0) {
      subviews.preview = previewChannels;
    }

    if (Object.keys(subviews).length > 0) {
      result[pid] = subviews;
    }
  }

  return result;
}

/**
 * For the currently active project, ProjectDispatcherChatView maintains live,
 * full-fidelity detail channels (messages / jobs). The coarse `overview` channel
 * is fetched on a separate summary endpoint and may lag behind `/dispatch`.
 * Once the detail channel has been baselined/seen for the active project, we let
 * the detail channel drive unread state and silently keep `overview` in sync so
 * a lagged summary response never resurrects a just-cleared unread indicator.
 */
const LIVE_DETAIL_CHANNEL_BY_MODE: Partial<Record<ProjectSubviewKey, string>> = {
  chat: "messages",
  board: "jobs",
  reports: "jobs",
};

function isOverviewSupersededByLiveDetail(
  seenChannels: SubviewChannelSignals | undefined,
  currentChannels: SubviewChannelSignals,
  projectId: string,
  mode: ProjectSubviewKey,
  activeTarget: ActiveProjectSubviewTarget | null,
): boolean {
  if (activeTarget === null || activeTarget.projectId !== projectId) {
    return false;
  }
  const detailCh = LIVE_DETAIL_CHANNEL_BY_MODE[mode];
  if (!detailCh) {
    return false;
  }
  return (
    currentChannels[detailCh] !== undefined &&
    seenChannels?.[detailCh] !== undefined
  );
}

export function reconcileSidebarSeenState(
  prevSeen: SidebarSeenState,
  currentSignals: ProjectSubviewSignalsMap,
  activeTarget: ActiveProjectSubviewTarget | null,
): { nextSeen: SidebarSeenState; changed: boolean } {
  let changed = false;
  let nextSeen = prevSeen;

  for (const [projectId, subviewMap] of Object.entries(currentSignals)) {
    if (!subviewMap) continue;
    for (const [modeKey, channels] of Object.entries(subviewMap)) {
      const mode = modeKey as ProjectSubviewKey;
      if (!channels) continue;
      const isViewingNow =
        activeTarget !== null &&
        activeTarget.projectId === projectId &&
        activeTarget.viewMode === mode;

      const prevModeChannels = prevSeen[projectId]?.[mode];
      const overviewSuperseded = isOverviewSupersededByLiveDetail(
        prevModeChannels,
        channels,
        projectId,
        mode,
        activeTarget,
      );

      let hasExistingDirtyChannel = false;
      if (!isViewingNow && prevModeChannels) {
        for (const [ch, fp] of Object.entries(channels)) {
          if (ch === "overview" && overviewSuperseded) {
            continue;
          }
          const prevFp = prevModeChannels[ch];
          if (prevFp !== undefined && prevFp !== fp) {
            hasExistingDirtyChannel = true;
            break;
          }
        }
      }

      for (const [channel, fingerprint] of Object.entries(channels)) {
        const existingFp = nextSeen[projectId]?.[mode]?.[channel];
        const shouldSync = isViewingNow
          ? existingFp !== fingerprint
          : (channel === "overview" &&
              overviewSuperseded &&
              existingFp !== fingerprint) ||
            (existingFp === undefined && !hasExistingDirtyChannel);
        if (!shouldSync) {
          continue;
        }
        if (!changed) {
          nextSeen = { ...prevSeen };
          changed = true;
        }
        const prevProj = nextSeen[projectId];
        const nextProj =
          prevProj === prevSeen[projectId] ? { ...(prevProj ?? {}) } : prevProj!;
        const prevMode = nextProj[mode];
        const nextMode =
          prevMode === prevSeen[projectId]?.[mode]
            ? { ...(prevMode ?? {}) }
            : prevMode!;
        nextMode[channel] = fingerprint;
        nextProj[mode] = nextMode;
        nextSeen[projectId] = nextProj;
      }
    }
  }

  return { nextSeen, changed };
}

export function markProjectSubviewSeen(
  prevSeen: SidebarSeenState,
  currentSignals: ProjectSubviewSignalsMap,
  projectId: string,
  viewMode: ProjectSubviewKey,
): SidebarSeenState {
  const channels = currentSignals[projectId]?.[viewMode];
  if (!channels) {
    return prevSeen;
  }
  const existing = prevSeen[projectId]?.[viewMode];
  let differs = false;
  for (const [ch, fp] of Object.entries(channels)) {
    if (existing?.[ch] !== fp) {
      differs = true;
      break;
    }
  }
  if (!differs) {
    return prevSeen;
  }
  return {
    ...prevSeen,
    [projectId]: {
      ...(prevSeen[projectId] ?? {}),
      [viewMode]: {
        ...(existing ?? {}),
        ...channels,
      },
    },
  };
}

export function isProjectSubviewUnread(
  seenState: SidebarSeenState,
  currentSignals: ProjectSubviewSignalsMap,
  projectId: string,
  viewMode: ProjectSubviewKey,
  activeTarget: ActiveProjectSubviewTarget | null,
): boolean {
  if (
    activeTarget !== null &&
    activeTarget.projectId === projectId &&
    activeTarget.viewMode === viewMode
  ) {
    return false;
  }
  const channels = currentSignals[projectId]?.[viewMode];
  if (!channels) {
    return false;
  }
  const seenChannels = seenState[projectId]?.[viewMode];
  if (!seenChannels) {
    return false;
  }
  const overviewSuperseded = isOverviewSupersededByLiveDetail(
    seenChannels,
    channels,
    projectId,
    viewMode,
    activeTarget,
  );
  for (const [channel, fingerprint] of Object.entries(channels)) {
    if (channel === "overview" && overviewSuperseded) {
      continue;
    }
    const seenFp = seenChannels[channel];
    if (seenFp !== undefined && seenFp !== fingerprint) {
      return true;
    }
  }
  return false;
}
