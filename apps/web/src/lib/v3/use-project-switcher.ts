import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Project } from "@gamestudio/protocol";
import { useOptionalWorkspaceV3 } from "./workspace-context";

let creatorStudioOpenState = false;
const creatorStudioOpenListeners = new Set<() => void>();

function subscribeCreatorStudioOpen(listener: () => void): () => void {
  creatorStudioOpenListeners.add(listener);
  return () => {
    creatorStudioOpenListeners.delete(listener);
  };
}

export function getCreatorStudioOpenSnapshot(): boolean {
  return creatorStudioOpenState;
}

export function useCreatorStudioOpen(): boolean {
  return useSyncExternalStore(
    subscribeCreatorStudioOpen,
    getCreatorStudioOpenSnapshot,
    getCreatorStudioOpenSnapshot,
  );
}

export function setCreatorStudioOpen(open: boolean): void {
  if (creatorStudioOpenState === open) return;
  creatorStudioOpenState = open;
  for (const listener of creatorStudioOpenListeners) {
    listener();
  }
}

export function resetCreatorStudioOpenForTests(): void {
  setCreatorStudioOpen(false);
}

export function sortAndFilterProjects(
  projects: ReadonlyArray<Project>,
  pinnedProjectIds: ReadonlyArray<string>,
  query: string,
): Project[] {
  const pinnedSet = new Set(pinnedProjectIds);
  const sorted = [...projects].sort((a, b) => {
    const pa = pinnedSet.has(a.id) ? 0 : 1;
    const pb = pinnedSet.has(b.id) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return b.priority - a.priority;
  });
  const q = query.trim().toLowerCase();
  if (!q) return sorted;
  return sorted.filter((proj) => {
    const haystack = `${proj.name} ${proj.slug} ${proj.description ?? ""} ${proj.engineType}`.toLowerCase();
    return haystack.includes(q);
  });
}

export function matchesAllProjectsQuery(query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return "全部项目 all projects".includes(q);
}

export interface UseProjectSwitcherOptions {
  open: boolean;
  projects: ReadonlyArray<Project>;
  pinnedProjectIds?: ReadonlyArray<string>;
  isAllProjectsScope?: boolean;
  preferV3SingleProjectSelect?: boolean;
  closeBeforeOpenCreatorStudio?: boolean;
  closeBeforeCreateProject?: boolean;
  onSelectAllProjectsScope?: () => void;
  onSelectProject: (projectId: string) => void;
  onOpenAllProjects: () => void;
  onOpenCreatorStudio?: () => void;
  onCreateProject?: () => void;
  onClose: () => void;
  onAfterSelectFeedback?: (kind: "selection" | "light") => void;
}

export function useProjectSwitcher({
  open,
  projects,
  pinnedProjectIds,
  isAllProjectsScope,
  preferV3SingleProjectSelect = false,
  closeBeforeOpenCreatorStudio = false,
  closeBeforeCreateProject = false,
  onSelectAllProjectsScope,
  onSelectProject,
  onOpenAllProjects,
  onOpenCreatorStudio,
  onCreateProject,
  onClose,
  onAfterSelectFeedback,
}: UseProjectSwitcherOptions) {
  const v3 = useOptionalWorkspaceV3();
  const creatorStudioOpen = useCreatorStudioOpen();
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) {
      setQuery("");
    }
  }, [open]);

  const effectiveAllScope = isAllProjectsScope ?? Boolean(v3?.isAllProjectsScope);
  const effectivePinnedIds = pinnedProjectIds ?? v3?.pinnedProjectIds ?? [];

  const filteredProjects = useMemo(
    () => sortAndFilterProjects(projects, effectivePinnedIds, query),
    [effectivePinnedIds, projects, query],
  );

  const showAllProjectsRow = useMemo(
    () => matchesAllProjectsQuery(query),
    [query],
  );

  const handleSelectAllProjects = useCallback(() => {
    onAfterSelectFeedback?.("selection");
    setCreatorStudioOpen(false);
    if (onSelectAllProjectsScope) {
      onSelectAllProjectsScope();
    } else if (v3?.selectAllProjectsScope) {
      v3.selectAllProjectsScope();
    } else {
      onOpenAllProjects();
    }
    onClose();
  }, [onAfterSelectFeedback, onClose, onOpenAllProjects, onSelectAllProjectsScope, v3]);

  const handleSelectProject = useCallback(
    (projectId: string) => {
      onAfterSelectFeedback?.("selection");
      setCreatorStudioOpen(false);
      if (preferV3SingleProjectSelect && v3?.selectSingleProjectScope) {
        v3.selectSingleProjectScope(projectId);
      } else {
        onSelectProject(projectId);
      }
      onClose();
    },
    [onAfterSelectFeedback, onClose, onSelectProject, preferV3SingleProjectSelect, v3],
  );

  const handleOpenCreatorStudio = useCallback(() => {
    onAfterSelectFeedback?.("light");
    if (closeBeforeOpenCreatorStudio) {
      onClose();
    }
    if (onOpenCreatorStudio) {
      onOpenCreatorStudio();
    } else {
      setCreatorStudioOpen(true);
    }
    if (!closeBeforeOpenCreatorStudio) {
      onClose();
    }
  }, [closeBeforeOpenCreatorStudio, onAfterSelectFeedback, onClose, onOpenCreatorStudio]);

  const handleCreateProject = useCallback(() => {
    onAfterSelectFeedback?.("light");
    setCreatorStudioOpen(false);
    if (closeBeforeCreateProject) {
      onClose();
    }
    onCreateProject?.();
    if (!closeBeforeCreateProject) {
      onClose();
    }
  }, [closeBeforeCreateProject, onAfterSelectFeedback, onClose, onCreateProject]);

  const handleSearchEnter = useCallback(() => {
    if (filteredProjects.length > 0) {
      handleSelectProject(filteredProjects[0]!.id);
      return true;
    }
    if (showAllProjectsRow) {
      handleSelectAllProjects();
      return true;
    }
    return false;
  }, [filteredProjects, handleSelectAllProjects, handleSelectProject, showAllProjectsRow]);

  return {
    v3,
    creatorStudioOpen,
    query,
    setQuery,
    effectiveAllScope,
    filteredProjects,
    showAllProjectsRow,
    handleSelectAllProjects,
    handleSelectProject,
    handleOpenCreatorStudio,
    handleCreateProject,
    handleSearchEnter,
  };
}
