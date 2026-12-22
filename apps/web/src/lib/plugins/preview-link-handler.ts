import type { StudioLinkHandlerContribution } from "./types";

export const GAME_PREVIEW_LINK_SCHEMES = ["gamestudio", "gs"] as const;

export interface ParsedGamePreviewLink {
  projectId: string;
  mode?: string;
}

export function buildGamePreviewHref(
  projectId: string,
  opts?: { mode?: string | null },
): string {
  const base = `gamestudio://preview/${encodeURIComponent(projectId.trim())}`;
  const mode = opts?.mode?.trim();
  return mode ? `${base}?mode=${encodeURIComponent(mode)}` : base;
}

export function parseGamePreviewUrl(rawUrl: string): ParsedGamePreviewLink | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
  if (scheme !== "gamestudio" && scheme !== "gs") {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== "preview") {
    return null;
  }
  const rawSeg = parsed.pathname.replace(/^\/+|\/+$/g, "");
  if (!rawSeg) return null;
  const firstSeg = rawSeg.split("/")[0] ?? "";
  let projectId: string;
  try {
    projectId = decodeURIComponent(firstSeg).trim();
  } catch {
    projectId = firstSeg.trim();
  }
  if (!projectId) return null;
  const mode = parsed.searchParams.get("mode")?.trim() || undefined;
  return mode ? { projectId, mode } : { projectId };
}

export function isGamePreviewLinkUrl(rawUrl: string): boolean {
  return parseGamePreviewUrl(rawUrl) !== null;
}

export const builtinGamePreviewLinkHandler: StudioLinkHandlerContribution = {
  schemes: GAME_PREVIEW_LINK_SCHEMES,
  priority: 260,
  surfaces: ["chat", "report", "wiki", "composer"],
  desktopOnly: false,
  match: isGamePreviewLinkUrl,
  buildOpenPaneInput: (rawUrl) => {
    const parsed = parseGamePreviewUrl(rawUrl);
    const projectId = parsed?.projectId ?? null;
    return {
      kind: "game_preview",
      singletonKey: projectId ? `preview:${projectId}` : "preview:current",
      payload: {
        projectId,
        ...(parsed?.mode ? { mode: parsed.mode } : {}),
      },
    };
  },
};
