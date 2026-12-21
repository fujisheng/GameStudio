import type { SpaceSummary } from "./types.js";

function truncateTitle(title: string, maxLen = 40): string {
  const clean = (title || "untitled").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function formatSpaceState(space: SpaceSummary): string {
  if (space.status === "finished") return "finished";
  if (space.status === "handoff_pending") return "handoff_pending";
  if (space.ownership === "agentDelegatedToUser") return "user_control";
  return "ready";
}

/**
 * 格式化空间状态单行摘要，例如：
 * `[space-agent-1 "qa" ready: p1 "Dashboard", p2 "OAuth" (from p1)]`
 */
export function formatSpacesSummaryLine(
  spaces: ReadonlyArray<SpaceSummary> | undefined,
): string {
  if (!spaces || spaces.length === 0) {
    return "[no active agent spaces]";
  }
  const activeAgentSpaces = spaces.filter(
    (s) => s.kind === "agent" && s.status !== "finished",
  );
  if (activeAgentSpaces.length === 0) {
    return "[no active agent spaces]";
  }
  return activeAgentSpaces
    .map((space) => {
      const state = formatSpaceState(space);
      const pagesText =
        space.pages.length > 0
          ? space.pages
              .map((p) => {
                const base = `${p.label} ${JSON.stringify(truncateTitle(p.title || p.url))}`;
                return p.openerLabel ? `${base} (from ${p.openerLabel})` : base;
              })
              .join(", ")
          : "no pages";
      return `[${space.id} ${JSON.stringify(space.name)} ${state}: ${pagesText}]`;
    })
    .join(" ");
}
