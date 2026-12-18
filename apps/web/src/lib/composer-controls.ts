import { useCallback, useEffect, useLayoutEffect, type RefObject } from "react";

export const COMPOSER_TEXTAREA_MIN_HEIGHT_PX = 36;
export const COMPOSER_TEXTAREA_MAX_HEIGHT_PX = 220;
export const COMPOSER_MAX_LINK_ATTACHMENTS = 5;

export interface PendingLinkAttachment {
  id: string;
  url: string;
  label: string;
}

export interface ComposerTextareaLayout {
  heightPx: number;
  overflowY: "hidden" | "auto";
  capped: boolean;
}

/**
 * 根据当前视口高度计算输入框的最大自适应高度，确保小窗下不挤占过多对话空间。
 */
export function resolveComposerMaxHeightPx(viewportHeight?: number): number {
  if (typeof viewportHeight !== "number" || !Number.isFinite(viewportHeight) || viewportHeight <= 0) {
    return COMPOSER_TEXTAREA_MAX_HEIGHT_PX;
  }
  const adaptive = Math.round(viewportHeight * 0.32);
  return Math.max(120, Math.min(COMPOSER_TEXTAREA_MAX_HEIGHT_PX, adaptive));
}

/**
 * 计算输入框在指定 scrollHeight 与最小/最大高度边界下的实际高度与纵向滚动策略。
 */
export function computeComposerTextareaLayout(params: {
  scrollHeight: number;
  minHeight?: number;
  maxHeight?: number;
}): ComposerTextareaLayout {
  const minHeight = Math.max(
    24,
    Math.round(params.minHeight ?? COMPOSER_TEXTAREA_MIN_HEIGHT_PX),
  );
  const maxHeight = Math.max(
    minHeight,
    Math.round(params.maxHeight ?? COMPOSER_TEXTAREA_MAX_HEIGHT_PX),
  );
  const safeScrollHeight =
    Number.isFinite(params.scrollHeight) && params.scrollHeight > 0
      ? Math.ceil(params.scrollHeight)
      : minHeight;

  const capped = safeScrollHeight > maxHeight;
  const heightPx = capped ? maxHeight : Math.max(minHeight, safeScrollHeight);
  return {
    heightPx,
    overflowY: capped ? "auto" : "hidden",
    capped,
  };
}

/**
 * 让文本域随内容自动增高至上限，清空时平滑回缩，并在容器宽度变化时重新测高。
 */
export function useAutoResizeTextarea(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  value: string,
  options?: {
    minHeight?: number;
    maxHeight?: number;
  },
): void {
  const minHeight = options?.minHeight ?? COMPOSER_TEXTAREA_MIN_HEIGHT_PX;
  const explicitMaxHeight = options?.maxHeight;

  const syncLayout = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;

    const maxHeight =
      explicitMaxHeight ??
      resolveComposerMaxHeightPx(
        typeof window !== "undefined" ? window.innerHeight : undefined,
      );

    if (value.length === 0) {
      el.style.height = `${minHeight}px`;
      el.style.overflowY = "hidden";
      el.dataset.autosizeCapped = "false";
      return;
    }

    const prevScrollTop = el.scrollTop;
    // 先缩至最小高度再读取 scrollHeight，保证删减换行后能准确回缩
    el.style.height = `${minHeight}px`;
    const measuredScrollHeight = el.scrollHeight;

    const layout = computeComposerTextareaLayout({
      scrollHeight: measuredScrollHeight,
      minHeight,
      maxHeight,
    });

    el.style.height = `${layout.heightPx}px`;
    el.style.overflowY = layout.overflowY;
    el.dataset.autosizeCapped = layout.capped ? "true" : "false";

    if (layout.capped) {
      el.scrollTop = prevScrollTop;
    }
  }, [textareaRef, value, minHeight, explicitMaxHeight]);

  useLayoutEffect(() => {
    syncLayout();
  }, [syncLayout]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        syncLayout();
      });
      observer.observe(el);
    }

    const handleResize = () => syncLayout();
    if (typeof window !== "undefined") {
      window.addEventListener("resize", handleResize);
    }

    return () => {
      observer?.disconnect();
      if (typeof window !== "undefined") {
        window.removeEventListener("resize", handleResize);
      }
    };
  }, [textareaRef, syncLayout]);
}

export type NormalizeComposerLinkResult =
  | { ok: true; link: PendingLinkAttachment }
  | { ok: false; message: string };

/**
 * 校验并规范化参考链接输入：支持自动补全 https:// 与可选显示标题，拦截危险或非 HTTP(S) 协议。
 */
export function normalizeComposerLinkInput(
  rawUrl: string,
  rawLabel?: string,
): NormalizeComposerLinkResult {
  const trimmedUrl = rawUrl.trim();
  if (!trimmedUrl) {
    return { ok: false, message: "请输入网页链接地址" };
  }

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmedUrl);
  if (hasScheme && !/^https?:\/\//i.test(trimmedUrl)) {
    return { ok: false, message: "仅支持 http:// 或 https:// 链接" };
  }

  const candidate = /^https?:\/\//i.test(trimmedUrl)
    ? trimmedUrl
    : `https://${trimmedUrl}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, message: "链接格式无效，请检查后重试" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, message: "仅支持 http:// 或 https:// 链接" };
  }

  const host = parsed.hostname.trim().toLowerCase();
  if (!host || (!host.includes(".") && host !== "localhost")) {
    return { ok: false, message: "请输入包含有效域名的链接" };
  }

  const cleanLabel = rawLabel?.trim() || trimmedUrl;
  const id = `lnk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  return {
    ok: true,
    link: {
      id,
      url: parsed.toString(),
      label: cleanLabel,
    },
  };
}

/**
 * 将输入框正文与附加参考链接合成为最终发送文本，支持仅附带链接发送。
 */
export function composeMessageTextWithLinks(
  rawText: string,
  links: ReadonlyArray<PendingLinkAttachment>,
): string {
  const trimmedText = rawText.trim();
  if (links.length === 0) {
    return trimmedText;
  }

  const formattedLinks = links.map((link) => {
    const label = link.label.trim();
    if (label && label !== link.url) {
      return `- [${label}](${link.url})`;
    }
    return `- ${link.url}`;
  });

  const linksSection = `参考链接：\n${formattedLinks.join("\n")}`;
  if (!trimmedText) {
    return linksSection;
  }
  return `${trimmedText}\n\n${linksSection}`;
}
