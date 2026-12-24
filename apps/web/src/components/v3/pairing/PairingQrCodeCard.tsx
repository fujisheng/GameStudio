import { useEffect, useMemo, useState } from "react";
import { parseRelayPairingString } from "@gamestudio/protocol";
import { buildQrSvgModel, type QrSvgModel } from "../../../lib/v3/qr-pairing";
import { StudioIcon } from "../../icons";

export interface PairingQrCodeCardProps {
  pairingString: string;
  title?: string;
  subtitle?: string;
  size?: number;
  collapsible?: boolean;
  defaultExpanded?: boolean;
  toggleLabel?: string;
  onCopy?: (text: string) => void;
  testIdPrefix?: string;
}

async function fallbackCopyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below
  }
  if (typeof document === "undefined") {
    return false;
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function getRelayHostSummary(pairingString: string): {
  nodeLabel: string;
  relayHost: string;
} | null {
  const parsed = parseRelayPairingString(pairingString);
  if (!parsed.ok) {
    return null;
  }
  let relayHost = parsed.bundle.relayUrl;
  try {
    relayHost = new URL(parsed.bundle.relayUrl).host;
  } catch {
    // keep raw url
  }
  return {
    nodeLabel: parsed.bundle.nodeName || parsed.bundle.nodeId,
    relayHost,
  };
}

/**
 * Quiet-themed pairing QR code card (G-15).
 * Dynamically renders an SVG QR matrix via local `qrcode` (zero CDN / zero network).
 * Uses named SVG fills (`white` / `black`) for reliable scanning contrast across Quiet Dark & Light themes.
 */
export function PairingQrCodeCard({
  pairingString,
  title = "扫码配对二维码",
  subtitle = "手机端在登录页「配对」拍照、选图或扫码即可自动填入配置",
  size = 160,
  collapsible = false,
  defaultExpanded = true,
  toggleLabel = "显示配对二维码",
  onCopy,
  testIdPrefix = "pairing-qr",
}: PairingQrCodeCardProps) {
  const [expanded, setExpanded] = useState(!collapsible || defaultExpanded);
  const [model, setModel] = useState<QrSvgModel | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const summary = useMemo(
    () => getRelayHostSummary(pairingString),
    [pairingString],
  );

  useEffect(() => {
    if (!expanded || !pairingString.trim()) {
      return;
    }
    let cancelled = false;
    setRenderError(null);
    void buildQrSvgModel(pairingString)
      .then((next) => {
        if (!cancelled) {
          setModel(next);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setModel(null);
          setRenderError(err instanceof Error ? err.message : "二维码生成失败");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [expanded, pairingString]);

  if (!pairingString.trim()) {
    return null;
  }

  if (collapsible && !expanded) {
    return (
      <button
        type="button"
        data-testid={`${testIdPrefix}-toggle`}
        onClick={() => setExpanded(true)}
        className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium"
      >
        <StudioIcon name="qr-code" size="xs" />
        <span>{toggleLabel}</span>
      </button>
    );
  }

  const handleCopy = async () => {
    if (onCopy) {
      onCopy(pairingString);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      return;
    }
    const ok = await fallbackCopyText(pairingString);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div
      data-testid={`${testIdPrefix}-card`}
      className="max-w-full overflow-hidden rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3"
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="shrink-0">
          {renderError ? (
            <div
              data-testid={`${testIdPrefix}-error`}
              role="alert"
              style={{ width: size, height: size }}
              className="gs-callout gs-callout-danger flex items-center justify-center rounded-md border p-2 text-center text-[11px]"
            >
              {renderError}
            </div>
          ) : model ? (
            <svg
              data-testid="pairing-qr-code"
              data-pairing-value={pairingString}
              data-ecc={model.errorCorrectionLevel}
              role="img"
              aria-label="配对二维码"
              viewBox={`0 0 ${model.viewBoxSize} ${model.viewBoxSize}`}
              width={size}
              height={size}
              shapeRendering="crispEdges"
              className="block shrink-0 rounded-md border border-[var(--gs-border)]"
            >
              <rect
                x={0}
                y={0}
                width={model.viewBoxSize}
                height={model.viewBoxSize}
                fill="white"
              />
              <path d={model.pathData} fill="black" />
            </svg>
          ) : (
            <div
              data-testid={`${testIdPrefix}-loading`}
              style={{ width: size, height: size }}
              className="flex items-center justify-center rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[11px] gs-text-muted"
            >
              <StudioIcon name="loader" size="sm" spin />
            </div>
          )}
        </div>

        <div className="min-w-[160px] flex-1 space-y-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--gs-text-strong)]">
              <StudioIcon name="qr-code" size="xs" tone="muted" />
              <span>{title}</span>
            </div>
            <p className="text-[11px] leading-relaxed gs-text-muted">
              {subtitle}
            </p>
          </div>

          {summary ? (
            <div className="space-y-0.5 text-[11px] font-mono gs-text-secondary">
              <div className="truncate">节点：{summary.nodeLabel}</div>
              <div className="truncate gs-text-muted">中转：{summary.relayHost}</div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button
              type="button"
              data-testid={`${testIdPrefix}-copy`}
              onClick={() => void handleCopy()}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
            >
              <StudioIcon name={copied ? "check" : "copy"} size="xs" />
              <span>{copied ? "已复制" : "复制配对串"}</span>
            </button>
            {collapsible ? (
              <button
                type="button"
                data-testid={`${testIdPrefix}-collapse`}
                onClick={() => setExpanded(false)}
                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
              >
                <span>收起二维码</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
