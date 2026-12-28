import { Fragment } from "react";
import { findMarkdownCodeRanges, type StructuredMention } from "@gamestudio/protocol";
import { segmentTextWithMentions } from "../../lib/mentions/parser";
import type { MentionMemberLike } from "../../lib/mentions/types";
import { useOptionalRightDockActions } from "../../lib/right-dock/context";
import { InlineMentionToken } from "../chat/MentionPopover";

const BARE_URL_RE = /((?:https?|gamestudio|gs):\/\/[^\s<>()]+[^\s<>().,;:!?"'\]])/gi;
const LINK_SCHEME_TEST_RE = /(?:https?|gamestudio|gs):\/\//i;
const LINK_SCHEME_PREFIX_RE = /^(?:https?|gamestudio|gs):\/\//i;
const PREVIEW_SCHEME_PREFIX_RE = /^(?:gamestudio|gs):\/\//i;

export interface ChatAutolinkTextProps {
  text: string;
  mentions?: ReadonlyArray<StructuredMention>;
  members?: ReadonlyArray<MentionMemberLike>;
  onMentionClick?: (mention: StructuredMention) => void;
  highlightMentions?: boolean;
}

/**
 * Renders plain chat message or annotation text with bare `http(s)://`, `gamestudio://`,
 * and `gs://` URLs turned into clickable links, and inline `@` mentions highlighted
 * (skipping code spans and emails) with optional click callbacks.
 */
export function ChatAutolinkText({
  text,
  mentions,
  members,
  onMentionClick,
  highlightMentions = true,
}: ChatAutolinkTextProps) {
  const rightDockActions = useOptionalRightDockActions();
  if (!text) {
    return null;
  }

  const hasUrls = LINK_SCHEME_TEST_RE.test(text);
  const mayHaveMentions = highlightMentions && text.includes("@");

  if (!hasUrls && !mayHaveMentions) {
    return <>{text}</>;
  }

  const codeRanges = mayHaveMentions ? findMarkdownCodeRanges(text) : [];
  const renderPlainSlice = (slice: string, baseOffset: number, keyPrefix: string) => {
    if (!mayHaveMentions || !slice.includes("@")) {
      return <Fragment key={keyPrefix}>{slice}</Fragment>;
    }
    const segs = segmentTextWithMentions(slice, {
      mentions,
      members,
      baseOffset,
      codeRanges,
    });
    if (segs.length === 1 && segs[0]!.type === "text") {
      return <Fragment key={keyPrefix}>{slice}</Fragment>;
    }
    return (
      <Fragment key={keyPrefix}>
        {segs.map((seg, sIdx) =>
          seg.type === "mention" ? (
            <InlineMentionToken
              key={`${keyPrefix}:m:${sIdx}:${seg.start}`}
              mention={seg.mention}
              text={seg.text}
              onClick={onMentionClick}
            />
          ) : (
            <Fragment key={`${keyPrefix}:t:${sIdx}`}>{seg.text}</Fragment>
          ),
        )}
      </Fragment>
    );
  };

  if (!hasUrls) {
    return renderPlainSlice(text, 0, "root");
  }

  const parts = text.split(BARE_URL_RE);
  let cursor = 0;
  return (
    <>
      {parts.map((part, idx) => {
        const startOffset = cursor;
        cursor += part.length;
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
        return renderPlainSlice(part, startOffset, `${idx}:p`);
      })}
    </>
  );
}
