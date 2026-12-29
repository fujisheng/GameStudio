import {
  Children,
  Fragment,
  createContext,
  isValidElement,
  memo,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import type { StructuredMention } from "@gamestudio/protocol";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { segmentTextWithMentions } from "../lib/mentions/parser";
import type { MentionMemberLike } from "../lib/mentions/types";
import {
  defaultMarkdownPluginRegistry,
  isSafeUrl,
  PluginErrorBoundary,
  PluginSlot,
  resolveMarkdownResourceUrl,
  useMarkdownPlugins,
  type MarkdownPluginRegistry,
  type MarkdownPluginSnapshot,
  type MarkdownRenderContext,
} from "../lib/markdown-plugins";
import {
  isExternalLinkBypassEvent,
  useOptionalRightDockActions,
} from "../lib/right-dock";
import { InlineMentionToken } from "./chat/MentionPopover";
import { StudioIcon } from "./icons";
import { EmbeddedScrollRegion } from "./ui/EmbeddedScrollRegion";
import { MediaGalleryScope } from "./media";

export interface MarkdownContentProps {
  content: string;
  className?: string;
  context?: Partial<MarkdownRenderContext>;
  registry?: MarkdownPluginRegistry;
  mentions?: ReadonlyArray<StructuredMention>;
  mentionMembers?: ReadonlyArray<MentionMemberLike>;
  onMentionClick?: (mention: StructuredMention) => void;
  highlightMentions?: boolean;
}

interface MarkdownInternalContextValue {
  registry: MarkdownPluginRegistry;
  context: MarkdownRenderContext;
  pluginSnapshot: readonly MarkdownPluginSnapshot[];
  enableMentions: boolean;
  mentions?: ReadonlyArray<StructuredMention>;
  mentionMembers?: ReadonlyArray<MentionMemberLike>;
  onMentionClick?: (mention: StructuredMention) => void;
}

const DEFAULT_RENDER_CONTEXT: MarkdownRenderContext = {
  surface: "generic",
  projectId: null,
  docPath: null,
  depth: 0,
};

const MarkdownInternalContext = createContext<MarkdownInternalContextValue>({
  registry: defaultMarkdownPluginRegistry,
  context: DEFAULT_RENDER_CONTEXT,
  pluginSnapshot: [],
  enableMentions: false,
});

function renderMarkdownChildrenWithMentions(
  children: ReactNode,
  ctx: MarkdownInternalContextValue,
): ReactNode {
  if (!ctx.enableMentions) return children;
  return Children.map(children, (child, idx) => {
    if (typeof child !== "string" || !child.includes("@")) {
      return child;
    }
    const segs = segmentTextWithMentions(child, {
      mentions: ctx.mentions,
      members: ctx.mentionMembers,
      skipCodeScan: true,
    });
    if (segs.length === 1 && segs[0]!.type === "text") {
      return child;
    }
    return (
      <Fragment key={`m-frag-${idx}`}>
        {segs.map((seg, sIdx) =>
          seg.type === "mention" ? (
            <InlineMentionToken
              key={`m-tok-${idx}-${sIdx}-${seg.start}`}
              mention={seg.mention}
              text={seg.text}
              onClick={ctx.onMentionClick}
            />
          ) : (
            <Fragment key={`m-txt-${idx}-${sIdx}`}>{seg.text}</Fragment>
          ),
        )}
      </Fragment>
    );
  });
}

const CODE_LANG_DISPLAY_MAP: Readonly<Record<string, string>> = {
  csharp: "C#",
  cs: "C#",
  cpp: "C++",
  "c++": "C++",
  fsharp: "F#",
  fs: "F#",
  "objective-c": "Obj-C",
  objc: "Obj-C",
};

function formatCodeLanguageDisplay(language: string): string {
  const normalized = (language || "text").trim().toLowerCase() || "text";
  return CODE_LANG_DISPLAY_MAP[normalized] ?? normalized.toUpperCase();
}

function CodeBlockEnhancer({
  language,
  children,
}: {
  language: string;
  children: ReactNode;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const autoWrappedRef = useRef(false);

  useLayoutEffect(() => {
    const root = wrapperRef.current;
    if (!root) return;
    const block = root.querySelector<HTMLElement>('[data-testid="markdown-code-block"]');
    if (!block) return;

    const rawLang = (block.getAttribute("data-language") || language || "text")
      .trim()
      .toLowerCase();
    const displayLabel = formatCodeLanguageDisplay(rawLang);
    const header = block.querySelector<HTMLElement>(".gs-terminal-header");
    if (header) {
      const langSpans = Array.from(header.querySelectorAll<HTMLElement>("span"));
      const labelSpan = langSpans.find(
        (el) => el.textContent?.trim().toUpperCase() === rawLang.toUpperCase(),
      );
      if (labelSpan && labelSpan.textContent?.trim() !== displayLabel) {
        labelSpan.textContent = displayLabel;
        labelSpan.style.textTransform = "none";
      } else if (labelSpan && CODE_LANG_DISPLAY_MAP[rawLang]) {
        labelSpan.style.textTransform = "none";
      }

      if (
        !autoWrappedRef.current &&
        typeof window !== "undefined" &&
        window.innerWidth < 640
      ) {
        const wrapBtn = Array.from(header.querySelectorAll<HTMLButtonElement>("button")).find(
          (btn) => btn.textContent?.trim() === "自动换行",
        );
        if (wrapBtn) {
          autoWrappedRef.current = true;
          wrapBtn.click();
        }
      }
    }
  });

  return (
    <div ref={wrapperRef} className="contents">
      {children}
    </div>
  );
}

function PlainCodeFallback({
  language,
  code,
}: {
  language: string;
  code: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(code).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      });
    }
  };

  return (
    <div
      data-testid="markdown-code-block"
      className="gs-keep-dark gs-terminal my-3.5 overflow-hidden rounded-[12px] border border-[var(--gs-terminal-border)]"
    >
      <div className="gs-terminal-header flex min-h-[34px] items-center justify-between border-b border-[var(--gs-terminal-border)] px-3 py-1 text-[11px]">
        <span className="font-mono tracking-wider">{formatCodeLanguageDisplay(language)}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex h-[24px] items-center gap-1 rounded-md border-0 bg-transparent px-1.5 text-[11px] text-[var(--gs-terminal-muted)] hover:bg-[var(--gs-terminal-border)] hover:text-[var(--gs-terminal-text)] transition"
        >
          {copied ? (
            <>
              <StudioIcon name="check" size="xs" />
              <span className="text-[var(--gs-terminal-text)]">已复制</span>
            </>
          ) : (
            <>
              <StudioIcon name="copy" size="xs" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <EmbeddedScrollRegion
        axes="both"
        maxHeightClassName="max-h-[420px]"
        ariaLabel="代码块"
        viewportClassName="p-3.5"
      >
        <pre className="text-[var(--gs-terminal-text)] gs-code-block-pre font-mono w-max min-w-full overflow-visible whitespace-pre">
          <code>{code}</code>
        </pre>
      </EmbeddedScrollRegion>
    </div>
  );
}

function extractReactPlainText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") {
    return "";
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractReactPlainText).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractReactPlainText(node.props?.children);
  }
  return "";
}

interface HastElementLike {
  type?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  data?: Record<string, unknown>;
  children?: HastElementLike[];
  value?: string;
}

function extractHastText(node: HastElementLike | undefined): string {
  if (!node) return "";
  if (typeof node.value === "string") return node.value;
  if (Array.isArray(node.children)) {
    return node.children.map(extractHastText).join("");
  }
  return "";
}

function paragraphContainsBlockPlugin(
  node: HastElementLike | undefined,
  registry: MarkdownPluginRegistry,
  context: MarkdownRenderContext,
): boolean {
  const children = node?.children;
  if (!Array.isArray(children) || children.length === 0) {
    return false;
  }
  for (const child of children) {
    if (child.type !== "element") continue;
    if (child.tagName === "img") {
      return true;
    }
    if (child.tagName === "a") {
      const rawHref =
        typeof child.properties?.href === "string" ? child.properties.href : "";
      if (isSafeUrl(rawHref)) {
        const resolvedHref = resolveMarkdownResourceUrl(rawHref, context);
        const text = extractHastText(child);
        const match = registry.resolveLink(resolvedHref, rawHref, text, context);
        if (match?.isBlockLevel) {
          return true;
        }
      }
    }
  }
  return false;
}

interface MdastNodeLike {
  type?: string;
  value?: string;
  children?: MdastNodeLike[];
  data?: { hProperties?: Record<string, unknown> };
}

function extractMdastText(node: MdastNodeLike): string {
  if (typeof node.value === "string") return node.value;
  if (Array.isArray(node.children)) {
    return node.children.map(extractMdastText).join("");
  }
  return "";
}

function slugifyHeadingText(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "section";
}

function remarkHeadingAnchors() {
  return (tree: MdastNodeLike) => {
    const seen = new Map<string, number>();
    const walk = (node: MdastNodeLike) => {
      if (node.type === "heading") {
        const base = slugifyHeadingText(extractMdastText(node));
        const count = seen.get(base) ?? 0;
        seen.set(base, count + 1);
        const id = count === 0 ? base : `${base}-${count}`;
        node.data ??= {};
        node.data.hProperties ??= {};
        node.data.hProperties.id = id;
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          walk(child);
        }
      }
    };
    walk(tree);
  };
}

const REMARK_PLUGINS = [remarkGfm, remarkHeadingAnchors];

function MarkdownParagraph({
  node,
  children,
}: ComponentPropsWithoutRef<"p"> & { node?: unknown }) {
  const internalCtx = useContext(MarkdownInternalContext);
  const { registry, context } = internalCtx;
  const renderedChildren = renderMarkdownChildrenWithMentions(children, internalCtx);
  if (
    paragraphContainsBlockPlugin(
      node as unknown as HastElementLike,
      registry,
      context,
    )
  ) {
    return (
      <div className="my-2.5 text-[var(--gs-text)]">
        {renderedChildren}
      </div>
    );
  }
  return (
    <p className="my-2 whitespace-pre-wrap text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
      {renderedChildren}
    </p>
  );
}

function MarkdownBlockquote({
  children,
}: ComponentPropsWithoutRef<"blockquote">) {
  const internalCtx = useContext(MarkdownInternalContext);
  const { registry, context } = internalCtx;
  const rawText = extractReactPlainText(children);
  const matched = registry.resolveBlockquote(rawText, context);
  if (matched) {
    return (
      <PluginErrorBoundary
        pluginId={matched.plugin.id}
        pluginName={matched.plugin.name}
        rawSource={rawText}
      >
        <PluginSlot
          render={matched.render}
          renderProps={{ rawText, children, context }}
        />
      </PluginErrorBoundary>
    );
  }
  return (
    <blockquote className="my-3.5 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-4 py-2.5 text-[var(--muted-foreground,var(--gs-text-secondary))]">
      {renderMarkdownChildrenWithMentions(children, internalCtx)}
    </blockquote>
  );
}

function MarkdownListItem({ className, children }: ComponentPropsWithoutRef<"li">) {
  const internalCtx = useContext(MarkdownInternalContext);
  return (
    <li
      className={
        className?.includes("task-list-item")
          ? "list-none flex min-w-0 items-start gap-2 break-words [overflow-wrap:anywhere]"
          : "min-w-0 break-words [overflow-wrap:anywhere]"
      }
    >
      {renderMarkdownChildrenWithMentions(children, internalCtx)}
    </li>
  );
}

function MarkdownTableCell({ children, style }: ComponentPropsWithoutRef<"td">) {
  const internalCtx = useContext(MarkdownInternalContext);
  const rawCell = extractReactPlainText(children).trim();
  const content =
    rawCell === "PASS" ? (
      <span
        data-status-token="pass"
        className="font-medium text-[var(--success,var(--gs-success))]"
      >
        通过
      </span>
    ) : (
      renderMarkdownChildrenWithMentions(children, internalCtx)
    );
  return (
    <td
      style={style}
      data-align={typeof style?.textAlign === "string" ? style.textAlign : undefined}
      className="border-b border-[var(--border,var(--gs-hairline))] px-3 py-2 text-[var(--foreground,var(--gs-text))] align-top"
    >
      {content}
    </td>
  );
}

function MarkdownStrong({ children }: ComponentPropsWithoutRef<"strong">) {
  const internalCtx = useContext(MarkdownInternalContext);
  return <strong>{renderMarkdownChildrenWithMentions(children, internalCtx)}</strong>;
}

function MarkdownEm({ children }: ComponentPropsWithoutRef<"em">) {
  const internalCtx = useContext(MarkdownInternalContext);
  return <em>{renderMarkdownChildrenWithMentions(children, internalCtx)}</em>;
}

function MarkdownImg({
  src,
  alt,
  title,
}: ComponentPropsWithoutRef<"img">) {
  const { registry, context } = useContext(MarkdownInternalContext);
  const rawSrc = typeof src === "string" ? src : "";
  if (!isSafeUrl(rawSrc)) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] px-2 py-0.5 text-[11px] gs-text-muted">
        [已拦截不安全媒体链接: {alt || rawSrc}]
      </span>
    );
  }
  const resolvedSrc = resolveMarkdownResourceUrl(rawSrc, context);
  const matched = registry.resolveEmbed(resolvedSrc, rawSrc, alt ?? "", context);
  if (matched) {
    return (
      <PluginErrorBoundary
        pluginId={matched.plugin.id}
        pluginName={matched.plugin.name}
        rawSource={rawSrc}
      >
        <PluginSlot
          render={matched.render}
          renderProps={{
            src: rawSrc,
            resolvedSrc,
            alt: alt ?? "",
            title,
            context,
          }}
        />
      </PluginErrorBoundary>
    );
  }
  return (
    <img
      src={resolvedSrc}
      alt={alt ?? ""}
      title={title}
      loading="lazy"
      className="my-2 max-w-full rounded-xl border border-[var(--gs-border)]"
    />
  );
}

function MarkdownAnchor({
  href,
  title,
  children,
}: ComponentPropsWithoutRef<"a">) {
  const { registry, context } = useContext(MarkdownInternalContext);
  const rightDockActions = useOptionalRightDockActions();
  const rawHref = typeof href === "string" ? href : "";
  if (!isSafeUrl(rawHref)) {
    return (
      <span
        title="已拦截不安全链接协议"
        className="underline decoration-dotted gs-text-muted"
      >
        {children}
      </span>
    );
  }
  const resolvedHref = resolveMarkdownResourceUrl(rawHref, context);
  const text = extractReactPlainText(children);
  const matched = registry.resolveLink(resolvedHref, rawHref, text, context);
  if (matched) {
    return (
      <PluginErrorBoundary
        pluginId={matched.plugin.id}
        pluginName={matched.plugin.name}
        rawSource={rawHref}
        inline={!matched.isBlockLevel}
      >
        <PluginSlot
          render={matched.render}
          renderProps={{
            href: rawHref,
            resolvedHref,
            children,
            text,
            title,
            context,
          }}
        />
      </PluginErrorBoundary>
    );
  }
  if (rawHref.startsWith("#")) {
    return (
      <a
        href={rawHref}
        title={title}
        className="text-[var(--gs-text-strong)] underline underline-offset-[3px] decoration-[var(--gs-border-strong)] hover:decoration-[var(--gs-text-strong)] transition break-all"
      >
        {children}
      </a>
    );
  }
  const finalHref = resolvedHref || rawHref;
  const isInternalPreviewLink = /^(?:gamestudio|gs):\/\//i.test(finalHref);
  const linkSurface =
    context.surface === "chat" ||
    context.surface === "report" ||
    context.surface === "wiki" ||
    context.surface === "capability" ||
    context.surface === "generic"
      ? context.surface
      : "generic";
  const shouldOpenInRightDock = Boolean(
    rightDockActions?.canHandleExternalLink?.(finalHref, linkSurface),
  );
  return (
    <a
      href={finalHref}
      title={title}
      target={isInternalPreviewLink ? undefined : "_blank"}
      rel={isInternalPreviewLink ? undefined : "noopener noreferrer"}
      data-chat-browser-link={
        !isInternalPreviewLink && context.surface === "chat" && shouldOpenInRightDock
          ? "true"
          : undefined
      }
      data-right-dock-browser-link={
        !isInternalPreviewLink && shouldOpenInRightDock ? "true" : undefined
      }
      data-right-dock-preview-link={
        isInternalPreviewLink && shouldOpenInRightDock ? "true" : undefined
      }
      onClick={
        shouldOpenInRightDock
          ? (e) => {
              if (isExternalLinkBypassEvent(e)) {
                return;
              }
              if (rightDockActions?.openExternalLink?.(finalHref, linkSurface)) {
                e.preventDefault();
              }
            }
          : undefined
      }
      className="text-[var(--gs-text-strong)] underline underline-offset-[3px] decoration-[var(--gs-border-strong)] hover:decoration-[var(--gs-text-strong)] transition break-all"
    >
      {children}
    </a>
  );
}

function MarkdownCode({
  node,
  className: codeClass,
  children,
}: ComponentPropsWithoutRef<"code"> & { node?: unknown }) {
  const { registry, context } = useContext(MarkdownInternalContext);
  const hastNode = node as unknown as HastElementLike | undefined;
  const pos = (
    node as { position?: { start?: { line?: number }; end?: { line?: number } } } | undefined
  )?.position;
  const isBlock =
    (typeof codeClass === "string" && codeClass.startsWith("language-")) ||
    String(children ?? "").includes("\n") ||
    Boolean(pos && (pos.end?.line ?? 0) > (pos.start?.line ?? 0));

  if (isBlock) {
    const match = /language-([^\s]+)/.exec(codeClass || "");
    const rawLangToken = match?.[1] || "text";
    const colonIdx = rawLangToken.indexOf(":");
    const language = colonIdx > 0 ? rawLangToken.slice(0, colonIdx) : rawLangToken;
    const colonTitle = colonIdx > 0 ? rawLangToken.slice(colonIdx + 1) : "";
    const rawCode = String(children ?? "").replace(/\n$/, "");
    const rawMetaAttr =
      typeof hastNode?.data?.meta === "string"
        ? hastNode.data.meta
        : typeof hastNode?.properties?.dataMeta === "string"
          ? hastNode.properties.dataMeta
          : undefined;
    const rawMeta = colonTitle
      ? `title="${colonTitle}" ${rawMetaAttr ?? ""}`.trim()
      : rawMetaAttr;

    const matched = registry.resolveCodeBlock(
      language,
      rawCode,
      rawMeta,
      context,
    );
    if (matched) {
      const slot = (
        <PluginErrorBoundary
          pluginId={matched.plugin.id}
          pluginName={matched.plugin.name}
          rawSource={rawCode}
        >
          <PluginSlot
            render={matched.render}
            renderProps={{
              language,
              code: rawCode,
              meta: rawMeta,
              context,
            }}
          />
        </PluginErrorBoundary>
      );
      if (matched.plugin.id === "gs.code-script") {
        return <CodeBlockEnhancer language={language}>{slot}</CodeBlockEnhancer>;
      }
      return slot;
    }
    return <PlainCodeFallback language={language} code={rawCode} />;
  }

  const inlineRaw = extractReactPlainText(children);
  const inlineMatch = registry.resolveInlineCode(inlineRaw, context);
  if (inlineMatch) {
    return (
      <PluginErrorBoundary
        pluginId={inlineMatch.plugin.id}
        pluginName={inlineMatch.plugin.name}
        rawSource={inlineRaw}
        inline
      >
        <PluginSlot
          render={inlineMatch.render}
          renderProps={{ code: inlineRaw, context }}
        />
      </PluginErrorBoundary>
    );
  }

  const inlineBreakClass =
    inlineRaw.length <= 20 &&
    !/\s/.test(inlineRaw) &&
    !inlineRaw.includes("/") &&
    !inlineRaw.includes("\\")
      ? "whitespace-nowrap"
      : "break-words [overflow-wrap:anywhere]";

  return (
    <code
      className={`${inlineBreakClass} rounded-[5px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-[1px] font-mono text-[12px] text-[var(--foreground,var(--gs-text-strong))]`}
    >
      {children}
    </code>
  );
}

const STATIC_MARKDOWN_COMPONENTS: Components = {
  h1: ({ id, children }) => (
    <h1
      id={id}
      className="mt-6 mb-2.5 text-[18px] font-semibold tracking-[-0.015em] leading-[26px] text-[var(--foreground,var(--gs-text-strong))] border-b border-[var(--border,var(--gs-hairline))] pb-2 break-words [overflow-wrap:anywhere]"
    >
      {children}
    </h1>
  ),
  h2: ({ id, children }) => (
    <h2
      id={id}
      className="mt-6 mb-2 text-[16px] font-semibold tracking-[-0.01em] leading-[24px] text-[var(--foreground,var(--gs-text-strong))] break-words [overflow-wrap:anywhere]"
    >
      {children}
    </h2>
  ),
  h3: ({ id, children }) => (
    <h3
      id={id}
      className="mt-5 mb-1.5 text-[14px] font-semibold leading-[22px] text-[var(--foreground,var(--gs-text-strong))] break-words [overflow-wrap:anywhere]"
    >
      {children}
    </h3>
  ),
  h4: ({ id, children }) => (
    <h4
      id={id}
      className="mt-4 mb-1 text-[13px] font-semibold leading-[20px] text-[var(--muted-foreground,var(--gs-text-secondary))]"
    >
      {children}
    </h4>
  ),
  h5: ({ id, children }) => (
    <h5
      id={id}
      className="mt-2 mb-1 text-[12px] font-semibold leading-[1.45] text-[var(--gs-text-muted)]"
    >
      {children}
    </h5>
  ),
  h6: ({ id, children }) => (
    <h6
      id={id}
      className="mt-2 mb-1 text-[12px] font-medium leading-[1.45] text-[var(--gs-text-muted)]"
    >
      {children}
    </h6>
  ),
  p: MarkdownParagraph,
  ul: ({ className, children }) => (
    <ul
      className={
        className?.includes("contains-task-list")
          ? "my-2 list-none pl-0.5 space-y-1.5 text-[var(--gs-text)]"
          : "my-2 list-disc pl-5 space-y-1 text-[var(--gs-text)]"
      }
    >
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal pl-5 space-y-1 text-[var(--gs-text)]">
      {children}
    </ol>
  ),
  li: MarkdownListItem,
  strong: MarkdownStrong,
  em: MarkdownEm,
  input: ({ type, checked }) =>
    type === "checkbox" ? (
      <input
        type="checkbox"
        checked={Boolean(checked)}
        readOnly
        className="mt-1 h-3.5 w-3.5 shrink-0 accent-[var(--gs-accent)] cursor-default"
      />
    ) : (
      <input type={type} />
    ),
  blockquote: MarkdownBlockquote,
  table: ({ children }) => (
    <EmbeddedScrollRegion
      axes="horizontal"
      ariaLabel="数据表格"
      className="my-4 min-w-0 max-w-full overflow-x-auto border-y border-[var(--border,var(--gs-hairline))]"
    >
      <table className="min-w-full border-collapse text-left text-[13px] tabular-nums">
        {children}
      </table>
    </EmbeddedScrollRegion>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-[var(--surface-border,var(--gs-border))] bg-[var(--muted-fill,var(--gs-surface-subtle))]/50 text-[var(--muted-foreground,var(--gs-text-secondary))] font-medium">
      {children}
    </thead>
  ),
  th: ({ children, style }) => (
    <th
      style={style}
      data-align={typeof style?.textAlign === "string" ? style.textAlign : undefined}
      className="border-b border-[var(--surface-border,var(--gs-hairline))] px-3 py-2 text-[12px] font-medium whitespace-nowrap"
    >
      {children}
    </th>
  ),
  td: MarkdownTableCell,
  img: MarkdownImg,
  a: MarkdownAnchor,
  code: MarkdownCode,
  pre: ({ children }) => <>{children}</>,
  del: ({ children }) => (
    <del className="gs-text-muted line-through">{children}</del>
  ),
  section: ({ node: _node, className: secClass, children, ...rest }) => (
    <section
      {...rest}
      className={
        secClass?.includes("footnotes")
          ? "gs-md-footnotes mt-5 border-t border-[var(--gs-hairline)] pt-3 text-[12px] gs-text-secondary"
          : secClass
      }
    >
      {children}
    </section>
  ),
  hr: () => <hr className="my-3.5 border-[var(--gs-border)]" />,
};

function areMarkdownPropsEqual(
  prev: MarkdownContentProps,
  next: MarkdownContentProps,
): boolean {
  return (
    prev.content === next.content &&
    (prev.className ?? "") === (next.className ?? "") &&
    prev.registry === next.registry &&
    prev.mentions === next.mentions &&
    prev.mentionMembers === next.mentionMembers &&
    prev.onMentionClick === next.onMentionClick &&
    prev.highlightMentions === next.highlightMentions &&
    (prev.context?.surface ?? "generic") === (next.context?.surface ?? "generic") &&
    (prev.context?.projectId ?? null) === (next.context?.projectId ?? null) &&
    (prev.context?.docPath ?? null) === (next.context?.docPath ?? null) &&
    Boolean(prev.context?.onOpenKnowledgeDoc) ===
      Boolean(next.context?.onOpenKnowledgeDoc) &&
    (prev.context?.depth ?? 0) === (next.context?.depth ?? 0)
  );
}

function safeMarkdownUrlTransform(url: string, key: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  const compact = trimmed.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (key === "href" && compact.startsWith("data:")) {
    return "";
  }
  return isSafeUrl(trimmed) ? trimmed : "";
}

/** 插件化安全 Markdown 富文本渲染器（支持 GFM、架构图、脚本高亮、多媒体内联播放、公式、提示框与插件隔离） */
export const MarkdownContent = memo(function MarkdownContent({
  content,
  className = "",
  context,
  registry = defaultMarkdownPluginRegistry,
  mentions,
  mentionMembers,
  onMentionClick,
  highlightMentions,
}: MarkdownContentProps) {
  const pluginSnapshot = useMarkdownPlugins(registry);
  const onOpenKnowledgeDocRef = useRef(context?.onOpenKnowledgeDoc);
  onOpenKnowledgeDocRef.current = context?.onOpenKnowledgeDoc;

  const hasOpenDocHandler = Boolean(context?.onOpenKnowledgeDoc);
  const stableOpenDoc = useCallback((docPath: string) => {
    onOpenKnowledgeDocRef.current?.(docPath);
  }, []);

  const effectiveContext = useMemo<MarkdownRenderContext>(
    () => ({
      surface: context?.surface ?? "generic",
      projectId: context?.projectId ?? null,
      docPath: context?.docPath ?? null,
      onOpenKnowledgeDoc: hasOpenDocHandler ? stableOpenDoc : undefined,
      depth: context?.depth ?? 0,
    }),
    [
      context?.surface,
      context?.projectId,
      context?.docPath,
      hasOpenDocHandler,
      stableOpenDoc,
      context?.depth,
    ],
  );

  const preprocessedContent = useMemo(
    () => registry.preprocess(content, effectiveContext),
    [content, registry, effectiveContext, pluginSnapshot],
  );

  const enableMentions =
    highlightMentions === true ||
    (highlightMentions !== false &&
      (effectiveContext.surface === "chat" ||
        Boolean(mentions && mentions.length > 0) ||
        Boolean(onMentionClick)));

  const internalContextValue = useMemo<MarkdownInternalContextValue>(
    () => ({
      registry,
      context: effectiveContext,
      pluginSnapshot,
      enableMentions,
      mentions,
      mentionMembers,
      onMentionClick,
    }),
    [
      registry,
      effectiveContext,
      pluginSnapshot,
      enableMentions,
      mentions,
      mentionMembers,
      onMentionClick,
    ],
  );

  const surfaceClass =
    effectiveContext.surface === "chat"
      ? "gs-chat-prose"
      : "text-[14px] leading-[1.72]";

  return (
    <MarkdownInternalContext.Provider value={internalContextValue}>
      <MediaGalleryScope>
        <div
          data-markdown-surface={effectiveContext.surface}
          className={`studio-markdown gs-selectable ${surfaceClass} text-[var(--gs-text)] break-words ${className}`}
        >
          <Markdown
            remarkPlugins={REMARK_PLUGINS}
            urlTransform={safeMarkdownUrlTransform}
            components={STATIC_MARKDOWN_COMPONENTS}
          >
            {preprocessedContent}
          </Markdown>
        </div>
      </MediaGalleryScope>
    </MarkdownInternalContext.Provider>
  );
}, areMarkdownPropsEqual);
