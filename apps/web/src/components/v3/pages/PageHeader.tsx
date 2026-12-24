import type { ReactNode } from "react";
import "../../../styles/v3/pages.css";

export interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  tabs?: ReactNode;
  testId?: string;
  className?: string;
}

/**
 * UI v3 Quiet 二级页 / 工作室级页面通用页头。
 * 通过直接 import styles/v3/pages.css 确保不修改 main.tsx / index.css。
 */
export function PageHeader({
  title,
  subtitle,
  badge,
  actions,
  tabs,
  testId,
  className = "",
}: PageHeaderProps) {
  return (
    <header
      data-testid={testId}
      className={`gs-v3-page-header shrink-0 ${className.includes("hidden") ? "flex-col" : "flex flex-col"} ${className}`.trim()}
    >
      <div className="gs-v3-page-header-row" data-v3-title-row="true">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="truncate text-[16px] font-semibold leading-6 tracking-[-0.01em] text-[var(--gs-text-strong)]">
              {title}
            </h1>
            {badge}
          </div>
          {subtitle ? (
            <p className="mt-0.5 truncate text-[12px] leading-4 text-[var(--gs-text-muted)]">
              {subtitle}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
      {tabs ? <div className="min-w-0">{tabs}</div> : null}
    </header>
  );
}
