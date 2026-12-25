import type { ReactNode } from "react";

export interface BoardHeaderProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  testId?: string;
  /** 移动端已由 MobileProjectHeader 呈现标题与新建按钮时隐藏，避免重复头。 */
  hideOnMobile?: boolean;
}

/**
 * UI v3 看板页头：标题 + 副标题 + ≤3 个右侧动作。
 * 保持极简，不含项目应用 Tab、统计芯片或禁用文案。
 */
export function BoardHeader({
  title,
  subtitle,
  actions,
  testId = "board-header",
  hideOnMobile = false,
}: BoardHeaderProps) {
  return (
    <header
      data-testid={testId}
      data-v3-title-row="true"
      className={`${hideOnMobile ? "hidden lg:flex" : "flex"} gs-hairline-b min-w-0 flex-wrap items-center justify-between gap-3 pb-3`}
    >
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[16px] font-semibold leading-6 tracking-[-0.01em] text-[var(--foreground,var(--gs-text-strong))]">
          {title}
        </h1>
        {subtitle ? (
          <p className="mt-0.5 truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            {subtitle}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}
