import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";

export type RecoveryDialogMode = "stale_server" | "disconnected";

export interface StaleServerRecoveryDialogProps {
  open: boolean;
  mode: RecoveryDialogMode;
  clientBuild?: string | null;
  serverBuild?: string | null;
  clientVersion?: string | null;
  serverVersion?: string | null;
  reason?: string | null;
  activeTasksCount?: number;
  canRestartServer?: boolean;
  busy?: boolean;
  onPrimaryAction: () => void;
  onRestartServer?: () => void;
  onDismiss: () => void;
}

/**
 * UI v3 服务端版本漂移 / 断线恢复对话框（ext-recovery-stale-server）。
 * 清晰展示草稿与右栏标签保留承诺、版本/异常对比及一键恢复操作。
 */
export function StaleServerRecoveryDialog({
  open,
  mode,
  clientBuild,
  serverBuild,
  clientVersion,
  serverVersion,
  reason,
  activeTasksCount = 0,
  canRestartServer = false,
  busy = false,
  onPrimaryAction,
  onRestartServer,
  onDismiss,
}: StaleServerRecoveryDialogProps) {
  const isStale = mode === "stale_server";
  const title = isStale ? "检测到服务端已更新" : "与控制面连接中断";
  const description = isStale
    ? "刷新工作台即可与最新服务端状态同步，当前编辑内容不会丢失。"
    : "正在尝试自动恢复连接，你也可以立即重连或检查本地控制面状态。";

  return (
    <Dialog
      open={open}
      onClose={onDismiss}
      title={title}
      description={description}
      size="sm"
      testId="stale-server-recovery-dialog"
      footer={
        <>
          <Button
            variant="ghost"
            size="lg"
            testId="stale-server-recovery-dismiss"
            onClick={onDismiss}
          >
            稍后
          </Button>
          {canRestartServer && onRestartServer ? (
            <Button
              variant="secondary"
              size="lg"
              testId="stale-server-recovery-restart"
              loading={busy}
              onClick={onRestartServer}
            >
              重启本地服务
            </Button>
          ) : null}
          <Button
            variant="primary"
            size="lg"
            leadingIcon="refresh"
            loading={busy}
            testId="stale-server-recovery-primary"
            onClick={onPrimaryAction}
          >
            {isStale ? "重新加载工作台" : "立即重连"}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        {(clientBuild || serverBuild || clientVersion || serverVersion || reason) ? (
          <div className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-2.5 space-y-1.5">
            {(clientBuild || serverBuild) ? (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">前端构建</span>
                <span className="font-mono text-[var(--foreground,var(--gs-text))] tabular-nums">
                  {clientBuild || "未知"} → {serverBuild || "未知"}
                </span>
              </div>
            ) : null}
            {(clientVersion || serverVersion) ? (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">版本状态</span>
                <span className="font-mono text-[var(--foreground,var(--gs-text))] tabular-nums">
                  {clientVersion ? `客户端 v${clientVersion.replace(/^v/, "")}` : "客户端"}
                  {" / "}
                  {serverVersion ? `服务端 v${serverVersion.replace(/^v/, "")}` : "服务端"}
                </span>
              </div>
            ) : null}
            {reason ? (
              <div className="pt-1 gs-hairline-t text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] break-words">
                {reason}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-2.5 space-y-1.5 text-[12px]">
          <div className="flex items-center gap-2 text-[var(--foreground,var(--gs-text))]">
            <StudioIcon name="check" size="xs" tone="success" />
            <span>输入草稿已自动保存在本地</span>
          </div>
          <div className="flex items-center gap-2 text-[var(--foreground,var(--gs-text))]">
            <StudioIcon name="check" size="xs" tone="success" />
            <span>辅助面板已打开标签页状态已保留</span>
          </div>
          <div className="flex items-center gap-2 text-[var(--foreground,var(--gs-text))]">
            <StudioIcon name="check" size="xs" tone="success" />
            <span>
              {activeTasksCount > 0
                ? `${activeTasksCount} 项进行中的后台任务将在恢复后自动续接`
                : "进行中的后台任务将在恢复后自动续接"}
            </span>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
