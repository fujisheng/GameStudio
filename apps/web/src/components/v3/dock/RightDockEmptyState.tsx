import { useMemo } from "react";
import {
  defaultStudioToolPluginRegistry,
  useStudioToolPlugins,
} from "../../../lib/plugins";
import type { OpenRightDockPaneInput } from "../../../lib/right-dock";
import { formatModKey } from "../../../lib/platform-shortcuts";
import { useOptionalStudio } from "../../../lib/store";
import { StudioIcon } from "../../icons";
import { resolveIndependentRightDockTools } from "../../right-dock/independentTools";

export interface RightDockEmptyStateProps {
  projectId: string | null;
  projectName?: string | null;
  onOpenPane: (input: OpenRightDockPaneInput) => void;
}

/**
 * 辅助面板空态启动器（方案 A）：
 * 仅展示可无上下文独立打开的 A 类工具快捷卡 + 一行轻提示，严禁列出 B 类上下文查看器。
 */
export function RightDockEmptyState({
  projectId,
  projectName,
  onOpenPane,
}: RightDockEmptyStateProps) {
  const studio = useOptionalStudio();
  const registeredPlugins = useStudioToolPlugins(defaultStudioToolPluginRegistry);

  const visibleCards = useMemo(
    () =>
      resolveIndependentRightDockTools(
        studio?.studioPlugins,
        registeredPlugins,
      ),
    [studio?.studioPlugins, registeredPlugins],
  );

  return (
    <div
      data-testid="right-dock-empty"
      className="gs-v3-dock-empty flex flex-1 min-h-0 flex-col overflow-y-auto gs-scroll-pane bg-[var(--page-canvas,var(--gs-surface))] px-4 py-5"
    >
      <div className="mb-3 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
        快捷工具
      </div>

      <div className="flex flex-col gap-2">
        {visibleCards.map((card) => (
          <button
            key={card.id}
            type="button"
            data-testid={card.emptyCardTestId}
            data-tool-kind={card.kind}
            onClick={() => onOpenPane(card.buildInput(projectId, projectName))}
            className="gs-v3-dock-empty-card gs-ring-hairline flex flex-row items-center gap-3 overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-surface))] px-3 py-2.5 text-left transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          >
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--foreground,var(--gs-text-secondary))]">
              <StudioIcon name={card.icon} size="xs" strokeWidth={1.6} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                {card.label}
              </span>
              <span className="mt-0.5 block text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                {card.description}
              </span>
            </span>
          </button>
        ))}
      </div>

      <p className="mt-4 text-[12px] leading-5 text-[var(--muted-foreground,var(--gs-text-muted))]">
        点击左侧文档、工单、报告或执行卡片也会在此自动打开
      </p>

      <div className="mt-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
        快捷键：{formatModKey(".")} 打开/收起辅助面板 · Esc 收起
      </div>
    </div>
  );
}
