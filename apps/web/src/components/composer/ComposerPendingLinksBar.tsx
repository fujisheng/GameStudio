import { StudioIcon } from "../icons";
import type { PendingLinkAttachment } from "../../lib/composer-controls";

export interface ComposerPendingLinksBarProps {
  links: ReadonlyArray<PendingLinkAttachment>;
  onRemove: (id: string) => void;
  onOpenLink?: (url: string) => void;
  testId?: string;
}

/**
 * 展示待发送的参考链接胶囊列表，支持直达内置浏览器或外链与单个移除。
 */
export function ComposerPendingLinksBar({
  links,
  onRemove,
  onOpenLink,
  testId = "dispatch-pending-links",
}: ComposerPendingLinksBarProps) {
  if (links.length === 0) {
    return null;
  }

  return (
    <div
      data-testid={testId}
      className="mb-2 flex flex-wrap items-center gap-1.5"
    >
      {links.map((link) => (
        <div
          key={link.id}
          data-testid={`pending-link-${link.id}`}
          className="inline-flex max-w-[260px] items-center gap-1.5 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] py-1 pl-2 pr-1 text-[11px] text-[var(--gs-text)]"
        >
          <StudioIcon
            name="link"
            size="xs"
            className="shrink-0 text-[var(--gs-text-muted)]"
          />
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            title={link.url}
            onClick={
              onOpenLink && /^https?:\/\//i.test(link.url)
                ? (e) => {
                    if (
                      e.metaKey ||
                      e.ctrlKey ||
                      e.shiftKey ||
                      e.altKey ||
                      e.button !== 0
                    ) {
                      return;
                    }
                    e.preventDefault();
                    onOpenLink(link.url);
                  }
                : undefined
            }
            className="min-w-0 truncate font-medium text-[var(--gs-text)] hover:underline"
          >
            {link.label}
          </a>
          <button
            type="button"
            data-testid="remove-pending-link"
            aria-label={`移除链接 ${link.label}`}
            onClick={() => onRemove(link.id)}
            className="gs-icon-btn inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        </div>
      ))}
    </div>
  );
}
