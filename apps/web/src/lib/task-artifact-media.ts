import { resolveMediaUrl } from "./runtime";

/**
 * 将工作项关联的相对路径（如 artifacts/boss/concept-art.png）转为服务端 knowledge/raw URL，
 * 同时保持已有绝对 URL、/api/ 路径与 blob URL 经 resolveMediaUrl 正确归一化。
 */
export function resolveTaskArtifactMediaUrl(
  projectId: string,
  rawPath: string,
): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  if (
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith("/api/") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:")
  ) {
    return resolveMediaUrl(trimmed) ?? trimmed;
  }
  const normalized = trimmed.replace(/^\/+/, "");
  const apiPath = `/api/projects/${encodeURIComponent(projectId)}/knowledge/raw?path=${encodeURIComponent(normalized)}`;
  return resolveMediaUrl(apiPath) ?? apiPath;
}
