import { useState } from "react";
import { StudioIcon } from "./icons";
import { useStudio } from "../lib/store";
import { ToastStackPortal } from "./ui/Toast";

const PLATFORM_LABELS: Readonly<Record<string, string>> = {
  android: "Android",
  ios: "iOS",
  web: "Web",
  desktop: "Desktop",
};

/**
 * 桌面端局域网手机配对授权确认浮卡：
 * - 仅在存在待审批移动设备且当前账号具备 `governance_manage` 权限时呈现；
 * - 显示设备名称、型号、局域网 IP 与 6 位防误连核对码，明确点击「允许并记住设备」后才会签发会话令牌。
 */
function isQaLanPairingSuppressed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem("gamestudio_qa_suppress_lan_pairing") === "1";
  } catch {
    return false;
  }
}

export function LanPairingApprovalToast() {
  const {
    can,
    pendingLanPairings,
    approveLanPairing,
    rejectLanPairing,
    openSettings,
  } = useStudio();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (
    isQaLanPairingSuppressed() ||
    !can("governance_manage") ||
    pendingLanPairings.length === 0
  ) {
    return null;
  }

  const latest = pendingLanPairings[0]!;
  const extraCount = pendingLanPairings.length - 1;

  const handleDecision = async (action: "approve" | "reject") => {
    setBusyId(latest.id);
    setErrorMsg(null);
    try {
      if (action === "approve") {
        await approveLanPairing(latest.id);
      } else {
        await rejectLanPairing(latest.id);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "处理设备授权请求失败，请重试",
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <ToastStackPortal>
      <div
        data-testid="lan-pairing-approval-toast"
        role="dialog"
        aria-label="手机局域网连接授权确认"
        className="gs-v3-toast-card gs-floating w-[348px] max-w-[calc(100vw-2rem)] rounded-2xl p-4 text-xs space-y-3"
      >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)]">
            <StudioIcon name="smartphone" size="sm" tone="success" />
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-[var(--gs-text)] truncate">
              移动设备请求局域网连接
            </div>
            <div className="text-[11px] gs-text-muted truncate">
              核对手机端配对码一致后授权
            </div>
          </div>
        </div>
        {extraCount > 0 && (
          <button
            type="button"
            onClick={() => openSettings("network")}
            className="shrink-0 rounded-full bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)] px-2 py-0.5 text-[10px] gs-text-muted hover:text-[var(--gs-text)]"
          >
            +{extraCount} 待处理
          </button>
        )}
      </div>

      <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-[var(--gs-text)] truncate">
            {latest.deviceName}
          </span>
          <span className="shrink-0 rounded-md border border-[var(--gs-border)] px-1.5 py-0.5 text-[10px] gs-text-muted">
            {PLATFORM_LABELS[latest.devicePlatform] ?? latest.devicePlatform}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] gs-text-muted">
          {latest.deviceModel && (
            <span className="truncate max-w-[180px]">{latest.deviceModel}</span>
          )}
          {latest.clientIp && (
            <span className="font-mono">IP {latest.clientIp}</span>
          )}
        </div>
        <div className="pt-1 border-t border-[var(--gs-border)] flex items-center justify-between">
          <span className="text-[11px] gs-text-muted">6 位核对码</span>
          <span
            data-testid={`lan-pairing-code-${latest.id}`}
            className="font-mono text-base font-bold tracking-widest text-[var(--gs-text)]"
          >
            {latest.verificationCode}
          </span>
        </div>
      </div>

      {errorMsg && (
        <div className="gs-callout gs-callout-danger rounded-lg px-2.5 py-1.5 text-[11px]">
          {errorMsg}
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid={`lan-pairing-approve-${latest.id}`}
          disabled={busyId !== null}
          onClick={() => void handleDecision("approve")}
          className="gs-btn-primary flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 font-semibold transition disabled:opacity-50"
        >
          {busyId === latest.id ? (
            <StudioIcon name="loader" size="sm" spin />
          ) : (
            <StudioIcon name="shield-check" size="sm" />
          )}
          <span>允许并记住设备</span>
        </button>
        <button
          type="button"
          data-testid={`lan-pairing-reject-${latest.id}`}
          disabled={busyId !== null}
          onClick={() => void handleDecision("reject")}
          className="gs-btn-ghost inline-flex items-center justify-center gap-1 rounded-xl border px-3 py-2 font-medium transition disabled:opacity-50"
        >
          <StudioIcon name="close" size="sm" />
          <span>拒绝</span>
        </button>
      </div>
      </div>
    </ToastStackPortal>
  );
}
