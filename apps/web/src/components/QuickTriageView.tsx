import { TurnBasedInboxView } from "./v3/inbox/TurnBasedInboxView";

export type TriageTabId =
  | "needs_you"
  | "assigned"
  | "unclaimed"
  | "messages"
  | "proposals";

export interface QuickTriageViewProps {
  initialTab?: TriageTabId;
  fromInboxAlias?: boolean;
}

/**
 * Turn-Based 四段收件箱统一入口（兼容旧 QuickTriageView 路由与 props 契约）。
 */
export function QuickTriageView({
  fromInboxAlias = false,
}: QuickTriageViewProps = {}) {
  return (
    <div
      data-testid="quick-triage-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <TurnBasedInboxView fromInboxAlias={fromInboxAlias} />
    </div>
  );
}
