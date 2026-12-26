import { useCallback, useSyncExternalStore } from "react";
import type { GamePreviewViewport } from "../plugins/types";
import { DEFAULT_RESPONSIVE_VIEWPORT } from "../plugins/builtin/unity-live-viewport";

export type PreviewSourceId = "web" | "unity" | "custom";

export interface PreviewArtifactShot {
  id: string;
  src: string;
  title: string;
  alt: string;
  sourcePath?: string;
  sourceLabel?: string;
}

export interface PreviewBuildReportItem {
  id: string;
  title: string;
  status: string;
  statusLabel: string;
  statusTone: "success" | "warning" | "danger" | "accent" | "neutral";
  updatedAt?: number;
}

export interface ProjectPreviewCol2Snapshot {
  selectedSource: PreviewSourceId | null;
  viewport: GamePreviewViewport;
  viewportRevision: number;
  lastViewportWriter: "col2" | "col3" | null;
  reloadSeq: number;
  screenshotSeq: number;
  liveActive: boolean;
  canPreview: boolean;
  screenshots: ReadonlyArray<PreviewArtifactShot>;
  buildReports: ReadonlyArray<PreviewBuildReportItem>;
}

const DEFAULT_PROJECT_SNAPSHOT: ProjectPreviewCol2Snapshot = Object.freeze({
  selectedSource: null,
  viewport: Object.freeze({ ...DEFAULT_RESPONSIVE_VIEWPORT }),
  viewportRevision: 0,
  lastViewportWriter: null,
  reloadSeq: 0,
  screenshotSeq: 0,
  liveActive: false,
  canPreview: false,
  screenshots: Object.freeze([]),
  buildReports: Object.freeze([]),
});

let byProject: Record<string, ProjectPreviewCol2Snapshot> = {};
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getProjectSnapshot(
  projectId: string | null,
): ProjectPreviewCol2Snapshot {
  if (!projectId) return DEFAULT_PROJECT_SNAPSHOT;
  return byProject[projectId] ?? DEFAULT_PROJECT_SNAPSHOT;
}

function updateProject(
  projectId: string,
  updater: (prev: ProjectPreviewCol2Snapshot) => ProjectPreviewCol2Snapshot,
): void {
  if (!projectId) return;
  const prev = byProject[projectId] ?? DEFAULT_PROJECT_SNAPSHOT;
  const next = updater(prev);
  if (next === prev) return;
  byProject = {
    ...byProject,
    [projectId]: next,
  };
  emit();
}

function areViewportsEqual(
  a: GamePreviewViewport,
  b: GamePreviewViewport,
): boolean {
  return (
    a.profileId === b.profileId &&
    a.orientation === b.orientation &&
    a.customWidth === b.customWidth &&
    a.customHeight === b.customHeight &&
    Boolean(a.showSafeArea) === Boolean(b.showSafeArea)
  );
}

function areShotsEqual(
  a: ReadonlyArray<PreviewArtifactShot>,
  b: ReadonlyArray<PreviewArtifactShot>,
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.id !== b[i]!.id || a[i]!.src !== b[i]!.src || a[i]!.title !== b[i]!.title) {
      return false;
    }
  }
  return true;
}

function areReportsEqual(
  a: ReadonlyArray<PreviewBuildReportItem>,
  b: ReadonlyArray<PreviewBuildReportItem>,
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i]!.id !== b[i]!.id ||
      a[i]!.title !== b[i]!.title ||
      a[i]!.status !== b[i]!.status ||
      a[i]!.updatedAt !== b[i]!.updatedAt
    ) {
      return false;
    }
  }
  return true;
}

export function usePreviewCol2ProjectState(
  projectId: string | null,
): ProjectPreviewCol2Snapshot {
  const getSnapshot = useCallback(
    () => getProjectSnapshot(projectId),
    [projectId],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function setPreviewCol2Source(
  projectId: string,
  source: PreviewSourceId | null,
): void {
  updateProject(projectId, (prev) =>
    prev.selectedSource === source ? prev : { ...prev, selectedSource: source },
  );
}

export function setPreviewCol2Viewport(
  projectId: string,
  viewport: GamePreviewViewport,
  writer: "col2" | "col3",
): void {
  updateProject(projectId, (prev) => {
    if (
      areViewportsEqual(prev.viewport, viewport) &&
      prev.lastViewportWriter === writer
    ) {
      return prev;
    }
    return {
      ...prev,
      viewport: { ...viewport },
      viewportRevision: prev.viewportRevision + 1,
      lastViewportWriter: writer,
    };
  });
}

export function triggerPreviewCol2Reload(projectId: string): void {
  updateProject(projectId, (prev) => ({
    ...prev,
    reloadSeq: prev.reloadSeq + 1,
  }));
}

export function triggerPreviewCol2Screenshot(projectId: string): void {
  updateProject(projectId, (prev) => ({
    ...prev,
    screenshotSeq: prev.screenshotSeq + 1,
  }));
}

export function publishPreviewCol2StageSnapshot(
  projectId: string,
  patch: Partial<
    Pick<
      ProjectPreviewCol2Snapshot,
      "liveActive" | "canPreview" | "screenshots" | "buildReports"
    >
  >,
): void {
  updateProject(projectId, (prev) => {
    const nextLiveActive = patch.liveActive ?? prev.liveActive;
    const nextCanPreview = patch.canPreview ?? prev.canPreview;
    const nextShots = patch.screenshots ?? prev.screenshots;
    const nextReports = patch.buildReports ?? prev.buildReports;
    if (
      nextLiveActive === prev.liveActive &&
      nextCanPreview === prev.canPreview &&
      areShotsEqual(nextShots, prev.screenshots) &&
      areReportsEqual(nextReports, prev.buildReports)
    ) {
      return prev;
    }
    return {
      ...prev,
      liveActive: nextLiveActive,
      canPreview: nextCanPreview,
      screenshots: nextShots,
      buildReports: nextReports,
    };
  });
}

export function resetPreviewCol2StoreForTests(): void {
  byProject = {};
  emit();
}
