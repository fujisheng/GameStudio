import type { ExecutionBucketCounts, Project } from "@gamestudio/protocol";

export const ENGINE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具",
});

export const DESKTOP_PROJECT_BADGE_TONE_CLASSES = [
  "gs-v2-proj-badge-brand",
  "gs-v2-proj-badge-cat",
  "gs-v2-proj-badge-ok",
  "gs-v2-proj-badge-warn",
] as const;

export const MOBILE_PROJECT_BADGE_TONE_CLASSES = [
  "gs-mob-badge-brand",
  "gs-mob-badge-cat",
  "gs-mob-badge-ok",
  "gs-mob-badge-warn",
] as const;

export function getProjectEngineLabel(engineType: string): string {
  return ENGINE_LABELS[engineType] ?? engineType;
}

export function hashProjectBadgeToneIndex(projectId: string, bucketCount = 4): number {
  let hash = 0;
  for (let i = 0; i < projectId.length; i += 1) {
    hash = (hash * 31 + projectId.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % Math.max(1, bucketCount);
}

export function getProjectBadgeToneClass(
  projectId: string,
  variant: "desktop" | "mobile" = "desktop",
): string {
  const palette =
    variant === "mobile"
      ? MOBILE_PROJECT_BADGE_TONE_CLASSES
      : DESKTOP_PROJECT_BADGE_TONE_CLASSES;
  return palette[hashProjectBadgeToneIndex(projectId, palette.length)]!;
}

export function getMobileProjectBadgeTone(projectId: string): string {
  return getProjectBadgeToneClass(projectId, "mobile");
}

export function getProjectInitial(
  project: Pick<Project, "name" | "slug">,
): string {
  return (project.name.trim()[0] || project.slug[0] || "P").toUpperCase();
}

export function formatProjectStatusLabel(
  runningCount: number,
  status: string,
  buckets?: Partial<ExecutionBucketCounts> | null,
): string {
  const waitingAuth = buckets?.waitingAuth ?? 0;
  const preparing = buckets?.preparing ?? 0;
  const executing = buckets?.executing ?? 0;
  const waitingApproval = buckets?.waitingApproval ?? 0;
  const retrying = buckets?.retrying ?? 0;
  const queued = buckets?.queued ?? 0;

  if (runningCount > 0) {
    if (executing === 0 && preparing > 0 && buckets) {
      return `${preparing} 准备中`;
    }
    return waitingAuth > 0
      ? `${runningCount} 运行中 · ${waitingAuth} 待恢复认证`
      : `${runningCount} 运行中`;
  }
  if (waitingAuth > 0) return `${waitingAuth} 待恢复认证`;
  if (waitingApproval > 0) return `${waitingApproval} 待确认`;
  if (retrying > 0) return `${retrying} 等待重试`;
  if (queued > 0) return `${queued} 排队中`;
  if (status === "paused") return "已暂停";
  return "空闲";
}
