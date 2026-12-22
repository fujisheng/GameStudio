import { Fragment } from "react";
import { useOptionalRightDockActions } from "../../lib/right-dock/context";

const BARE_URL_RE = /((?:https?|gamestudio|gs):\/\/[^\s<>()]+[^\s<>().,;:!?"'\]])/gi;
const LINK_SCHEME_TEST_RE = /(?:https?|gamestudio|gs):\/\//i;
const LINK_SCHEME_PREFIX_RE = /^(?:https?|gamestudio|gs):\/\//i;
const PREVIEW_SCHEME_PREFIX_RE = /^(?:gamestudio|gs):\/\//i;

/**
 * Renders plain chat message text with bare `http(s)://`, `gamestudio://`, and
 * `gs://` URLs turned into clickable links that open in the corresponding
 * right-dock viewer pane when running inside the Studio right-dock context.
 */
export function ChatAutolinkText({ text }: { text: string }) {
  const rightDockActions = useOptionalRightDockActions();
  if (!text || !LINK_SCHEME_TEST_RE.test(text)) {
    return <>{text}</>;
  }

  const parts = text.split(BARE_URL_RE);
  return (
    <>
      {parts.map((part, idx) => {
        if (LINK_SCHEME_PREFIX_RE.test(part)) {
          const isInternalPreview = PREVIEW_SCHEME_PREFIX_RE.test(part);
          const canHandle = Boolean(
            rightDockActions?.canHandleExternalLink?.(part, "chat"),
          );
          return (
            <a
              key={`${idx}:${part}`}
              href={part}
              target={isInternalPreview ? undefined : "_blank"}
              rel={isInternalPreview ? undefined : "noopener noreferrer"}
              data-chat-browser-link={
                !isInternalPreview && canHandle ? "true" : undefined
              }
              data-right-dock-preview-link={
                isInternalPreview && canHandle ? "true" : undefined
              }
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
