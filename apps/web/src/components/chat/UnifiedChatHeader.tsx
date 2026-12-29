import type { ReactNode } from "react";
import "../../styles/v3/comm.css";
import { RightDockUtilityCluster } from "../right-dock/RightDockUtilityCluster";
import { IconActionButton } from "../ui/IconActionButton";

export interface UnifiedChatHeaderProps {
  /** 桌面 48px，移动端 48px + env(safe-area-inset-top)，统一 hairline-b 与 --page-canvas */
  title: ReactNode;
  breadcrumbParent?: string | null;
  subtitle?: string | null;
  mobileSubtitle?: string | null;
  leading?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  /** ≤3 枚会话专属 28×28 无框图标按钮 */
  actions?: ReactNode;
  /** 右端默认挂载 <RightDockUtilityCluster /> */
  showRightDockTools?: boolean;
  /** 仅用于 1 行折叠进度条或临时搜索条 */
  belowHeader?: ReactNode;
  testId?: string;
}

/**
 * 全站唯一单行会话顶栏（桌面 48px / 移动 48px+safe-area，右端常驻 RightDockUtilityCluster）。
 */
export function UnifiedChatHeader({
  title,
  breadcrumbParent = null,
  subtitle = null,
  mobileSubtitle = null,
  leading,
  onBack,
  backLabel = "返回",
  actions,
  showRightDockTools = true,
  belowHeader,
  testId,
}: UnifiedChatHeaderProps) {
  const isPlainTitle = typeof title === "string" || typeof title === "number";
  return (
    <>
      <header
        data-testid={testId}
        data-v2-page-header="true"
        data-v3-title-row="true"
        className="gs-unified-chat-header"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {onBack ? (
            <IconActionButton
              icon="arrow-left"
              size="md"
              label={backLabel}
              tooltip={backLabel}
              testId="unified-chat-header-back"
              className="max-lg:!h-[48px] max-lg:!w-[44px] max-lg:-ml-1.5"
              onClick={onBack}
            />
          ) : null}

          {leading ? (
            <div className="inline-flex shrink-0 items-center">{leading}</div>
          ) : null}

          <div className="flex min-w-0 items-center gap-1.5">
            {breadcrumbParent ? (
              <>
                <span className="hidden truncate text-[13px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-muted))] sm:inline">
                  {breadcrumbParent}
                </span>
                <span
                  aria-hidden="true"
                  className="hidden text-[13px] text-[var(--faint-foreground,var(--gs-text-subtle))] sm:inline"
                >
                  /
                </span>
              </>
            ) : null}
            {mobileSubtitle && isPlainTitle ? (
              <div className="flex min-w-0 flex-col lg:flex-row lg:items-center lg:gap-1.5">
                <h1 className="truncate text-[14px] font-semibold leading-[18px] text-[var(--foreground,var(--gs-text-strong))] lg:leading-[20px]">
                  {title}
                </h1>
                <span className="truncate text-[11px] font-normal leading-[14px] text-[var(--muted-foreground,var(--gs-text-muted))] lg:hidden">
                  {mobileSubtitle}
                </span>
              </div>
            ) : (
              <h1 className="min-w-0 truncate text-[14px] font-semibold leading-[20px] text-[var(--foreground,var(--gs-text-strong))]">
                {title}
              </h1>
            )}
            {subtitle ? (
              <span className="hidden min-w-0 truncate text-[12px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))] md:inline lg:inline">
                · {subtitle}
              </span>
            ) : null}
          </div>
        </div>

        {actions || showRightDockTools ? (
          <div
            data-unified-chat-header-right="true"
            className="flex shrink-0 items-center gap-1"
          >
            {actions}
            {showRightDockTools ? (
              <div className="hidden lg:inline-flex items-center">
                <RightDockUtilityCluster showDivider={Boolean(actions)} />
              </div>
            ) : null}
          </div>
        ) : null}
      </header>
      {belowHeader}
    </>
  );
}
