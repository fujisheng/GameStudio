import {
  getVisibleGlobalTeamTools,
  type GlobalTeamToolId,
} from "../../../lib/domains/domain-registry";
import { StudioIcon } from "../../icons";
import "../../../styles/mobile-v2.css";

export interface MobileGovernanceHubViewProps {
  canManageUsers: boolean;
  onBack: () => void;
  onSelectTool: (toolId: GlobalTeamToolId) => void;
}

/**
 * Mobile v9.0 pushed Studio Governance hub listing all 5 global studio tools
 * (role templates, capabilities, workflows, nodes & governance, users & RBAC).
 * Replaces retired `MobileStudioPagesList` with a single-header pushed screen.
 */
export function MobileGovernanceHubView({
  canManageUsers,
  onBack,
  onSelectTool,
}: MobileGovernanceHubViewProps) {
  const tools = getVisibleGlobalTeamTools(canManageUsers);

  return (
    <div
      data-testid="mobile-governance-hub-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      <header
        data-testid="mobile-governance-header"
        data-mobile-pushed-header="true"
        className="gs-mob-pushed-head"
      >
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            data-testid="mobile-governance-back"
            aria-label="返回 我"
            onClick={onBack}
            className="gs-mob-icon-btn text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="arrow-left" size="sm" strokeWidth={1.8} />
          </button>
          <h1 className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
            工作室治理
          </h1>
        </div>
        <span className="shrink-0 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
          {tools.length} 项
        </span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-3 pb-[max(24px,env(safe-area-inset-bottom,0px))]">
        <div className="overflow-hidden rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] divide-y divide-[var(--border,var(--gs-border))]">
          {tools.map((tool) => (
            <button
              key={tool.id}
              type="button"
              data-testid={`mobile-governance-tool-${tool.id}`}
              onClick={() => onSelectTool(tool.id)}
              className="flex min-h-[56px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  <StudioIcon name={tool.mobileIcon} size="sm" strokeWidth={1.6} />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                    {tool.label}
                  </div>
                  <div className="truncate text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {tool.mobileDesc}
                  </div>
                </div>
              </div>
              <StudioIcon name="chevron-right" size="sm" tone="muted" className="shrink-0" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
