import { Fragment } from "react";
import { useOptionalRightDockActions } from "../../lib/right-dock/context";

const BARE_URL_RE = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?"'\]])/g;

/**
 * Renders plain chat message text with bare `http(s)://` URLs turned into
 * clickable links that open in the built-in right-dock browser pane when
 * running inside the Studio right-dock context.
 */
export function ChatAutolinkText({ text }: { text: string }) {
  const rightDockActions = useOptionalRightDockActions();
  if (!text || !/https?:\/\//i.test(text)) {
    return <>{text}</>;
  }

  const parts = text.split(BARE_URL_RE);
  return (
    <>
      {parts.map((part, idx) => {
        if (/^https?:\/\//i.test(part)) {
          const canHandle = Boolean(
            rightDockActions?.canHandleExternalLink?.(part, "chat"),
          );
          return (
            <a
              key={`${idx}:${part}`}
              href={part}
              target="_blank"
              rel="noopener noreferrer"
              data-chat-browser-link={canHandle ? "true" : undefined}
              onClick={
                canHandle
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
                      if (rightDockActions?.openExternalLink?.(part, "chat")) {
                        e.preventDefault();
                      }
                    }
                  : undefined
              }
              className="text-[var(--gs-text-strong)] underline underline-offset-[3px] decoration-[var(--gs-border-strong)] hover:decoration-[var(--gs-text-strong)] transition break-all"
            >
              {part}
            </a>
          );
        }
        return <Fragment key={idx}>{part}</Fragment>;
      })}
    </>
  );
}
