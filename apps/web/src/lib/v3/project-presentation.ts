import type { Project } from "@gamestudio/protocol";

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
): string {
  if (runningCount > 0) return `${runningCount} 运行中`;
  if (status === "paused") return "已暂停";
  return "空闲";
}
