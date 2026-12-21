import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { StudioIcon } from "../../../components/icons";
import { useBackOverlay } from "../../back-overlay-registry";
import type { ElectronVaultSaveOfferPayload } from "../../runtime";

export interface BrowserSavePasswordPromptProps {
  offer: ElectronVaultSaveOfferPayload | null;
  anchorRef?: RefObject<HTMLElement | null>;
  onDecision: (offerId: string, decision: "save" | "dismiss" | "never") => void;
}

/** 非阻塞密码保存 / 更新轻卡片（Portal + data-gs-overlay 触发原生视图自动冻结）。 */
export function BrowserSavePasswordPrompt({
  offer,
  anchorRef,
  onDecision,
}: BrowserSavePasswordPromptProps) {
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 48,
    left: 12,
  });

  useBackOverlay(
    Boolean(offer && !offer.expired),
    () => {
      if (offer) onDecision(offer.offerId, "dismiss");
    },
    "browser-save-password-prompt",
  );

  useEffect(() => {
    if (!offer || offer.expired) return;
    const update = () => {
      const vw = window.innerWidth || 1024;
      const cardW = Math.min(284, vw - 16);
      const rect = anchorRef?.current?.getBoundingClientRect();
      if (rect) {
        setCoords({
          top: Math.max(8, rect.bottom + 8),
          left: Math.max(8, Math.min(rect.right - cardW, vw - cardW - 8)),
        });
      } else {
        setCoords({ top: 48, left: Math.max(8, vw - cardW - 16) });
      }
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [offer, anchorRef]);

  if (!offer || offer.expired) return null;

  const isUpdate = offer.mode === "update";

  const node = (
    <div
      role="dialog"
      aria-label={isUpdate ? "更新已保存密码" : "保存密码"}
      data-gs-overlay="true"
      data-testid="browser-save-password-prompt"
      style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
      className="gs-select-popover fixed z-[88] w-[284px] max-w-[calc(100vw-16px)] rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] p-3 text-xs space-y-2.5"
    >
      <div className="flex items-start gap-2">
        <StudioIcon name="key" size="sm" tone="primary" className="mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="font-semibold text-[var(--gs-text)]">
            {isUpdate ? `更新 ${offer.host ?? ""} 的密码？` : `保存 ${offer.host ?? ""} 的密码？`}
          </div>
          <div className="truncate text-[11px] gs-text-muted">
            账号：{offer.usernameHint || "(未填写用户名)"}
          </div>
        </div>
        <button
          type="button"
          aria-label="忽略保存密码"
          onClick={() => onDecision(offer.offerId, "dismiss")}
          className="shrink-0 gs-text-muted hover:text-[var(--gs-text)]"
        >
          <StudioIcon name="close" size="xs" />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <button
          type="button"
          data-testid="browser-save-password-never"
          onClick={() => onDecision(offer.offerId, "never")}
          className="gs-btn-ghost rounded-md border px-2 py-1 text-[10.5px] gs-text-muted"
        >
          永不保存此站点
        </button>
        <button
          type="button"
          data-testid="browser-save-password-dismiss"
          onClick={() => onDecision(offer.offerId, "dismiss")}
          className="gs-btn-ghost rounded-md border px-2 py-1 text-[10.5px]"
        >
          忽略
        </button>
        <button
          type="button"
          data-testid="browser-save-password-confirm"
          onClick={() => onDecision(offer.offerId, "save")}
          className="gs-btn-primary rounded-md px-2.5 py-1 text-[10.5px] font-semibold"
        >
          {isUpdate ? "更新" : "保存"}
        </button>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(node, document.body) : node;
}
