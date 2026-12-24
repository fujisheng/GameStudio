import { QuickTriageView } from "./QuickTriageView";
import { InboxCardsView } from "./v3/pages/InboxCardsView";

interface InboxViewProps {
  projectIdOverride?: string;
  compact?: boolean;
}

/**
 * ext-global-inbox（type D 合并）：
 * - 独立页面入口（!compact && !projectIdOverride）自动别名跳转至 QuickTriageView 的「消息」页签，
 *   保持旧 inbox tab 链接兼容。
 * - 内嵌 compact / projectIdOverride 模式委托给 InboxCardsView（无循环引用）。
 */
export function InboxView({ projectIdOverride, compact = false }: InboxViewProps) {
  if (!compact && !projectIdOverride) {
    return (
      <div
        data-testid="inbox-merged-triage-alias"
        className="flex h-full min-h-0 flex-1 flex-col"
      >
        <QuickTriageView initialTab="messages" fromInboxAlias />
      </div>
    );
  }
  return (
    <InboxCardsView
      projectIdOverride={projectIdOverride}
      compact={compact}
    />
  );
}
