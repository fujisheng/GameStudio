import { cloneElement, isValidElement, type ReactNode } from "react";
import { StudioIcon, type StudioIconName } from "../../../components/icons";
import {
  pickSafeCodeFence,
  stripHtmlTags,
  transformMarkdownOutsideFences,
} from "../resource-resolver";
import type { MarkdownRendererPlugin } from "../types";

export type CalloutType = "note" | "tip" | "important" | "warning" | "caution";

interface CalloutStyleMeta {
  label: string;
  icon: StudioIconName;
  tone: "secondary" | "muted" | "warning" | "danger";
  containerClass: string;
}

const CALLOUT_META: Readonly<Record<CalloutType, CalloutStyleMeta>> = {
  note: {
    label: "说明",
    icon: "info",
    tone: "muted",
    containerClass: "border-l-2 border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)]/45",
  },
  tip: {
    label: "提示",
    icon: "lightbulb",
    tone: "secondary",
    containerClass: "border-l-2 border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)]/45",
  },
  important: {
    label: "重要",
    icon: "sparkles",
    tone: "secondary",
    containerClass: "border-l-2 border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)]/60",
  },
  warning: {
    label: "注意",
    icon: "alert-triangle",
    tone: "warning",
    containerClass: "border-l-2 border-[var(--gs-warning)] bg-[var(--gs-warning-soft)]/55",
  },
  caution: {
    label: "警告",
    icon: "stop-alert",
    tone: "danger",
    containerClass: "border-l-2 border-[var(--gs-danger)] bg-[var(--gs-danger-soft)]/55",
  },
};

const ALERT_HEAD_RE = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:\r?\n)?/i;

export function detectCalloutType(rawText: string): CalloutType | null {
  const m = ALERT_HEAD_RE.exec(rawText.trimStart());
  if (!m?.[1]) return null;
  return m[1].toLowerCase() as CalloutType;
}

function stripAlertMarkerFromChildren(
  node: ReactNode,
  state: { stripped: boolean },
): ReactNode {
  if (state.stripped || node === null || node === undefined || typeof node === "boolean") {
    return node;
  }
  if (typeof node === "string") {
    if (ALERT_HEAD_RE.test(node)) {
      state.stripped = true;
      return node.replace(ALERT_HEAD_RE, "");
    }
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((child) => stripAlertMarkerFromChildren(child, state));
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    if (node.props && "children" in node.props) {
      const nextChildren = stripAlertMarkerFromChildren(
        node.props.children,
        state,
      );
      if (nextChildren !== node.props.children) {
        return cloneElement(node, undefined, nextChildren);
      }
    }
    return node;
  }
  return node;
}

function CalloutBlock({
  type,
  children,
}: {
  type: CalloutType;
  children: ReactNode;
}) {
  const meta = CALLOUT_META[type];
  const cleanedChildren = stripAlertMarkerFromChildren(children, {
    stripped: false,
  });

  return (
    <aside
      data-testid="markdown-callout"
      data-callout-type={type}
      className={`${meta.containerClass} gs-md-callout my-3 rounded-r-lg px-3.5 py-2.5 text-[13px] leading-relaxed`}
    >
      <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
        <StudioIcon name={meta.icon} size="sm" tone={meta.tone} />
        <span>{meta.label}</span>
      </div>
      <div className="gs-md-callout-body text-[var(--gs-text-secondary)]">
        {cleanedChildren}
      </div>
    </aside>
  );
}

function DetailsBlock({
  title,
  code,
}: {
  title: string;
  code: string;
}) {
  return (
    <details
      data-testid="markdown-details"
      className="gs-md-details my-3 border-y border-[var(--gs-hairline)] py-0.5"
    >
      <summary className="flex cursor-pointer select-none items-center justify-between gap-2 px-1 py-2 text-xs font-medium text-[var(--gs-text)] hover:text-[var(--gs-text-strong)] transition">
        <span className="inline-flex items-center gap-2 min-w-0">
          <StudioIcon name="chevron-right" size="xs" className="gs-md-details-chevron" />
          <span className="truncate">{title}</span>
        </span>
        <span className="text-[10.5px] gs-text-muted shrink-0">详情</span>
      </summary>
      <div className="border-t border-[var(--gs-hairline)] px-2 py-2.5 text-xs leading-relaxed text-[var(--gs-text-secondary)] whitespace-pre-wrap font-mono">
        {code}
      </div>
    </details>
  );
}

export function preprocessDetailsTags(markdown: string): string {
  if (!/<details\b/i.test(markdown)) return markdown;
  return transformMarkdownOutsideFences(markdown, (chunk) =>
    chunk.replace(
      /<details\b[^>]*>([\s\S]*?)<\/details>/gi,
      (_full, inner: string) => {
        const summaryMatch = /<summary\b[^>]*>([\s\S]*?)<\/summary>/i.exec(inner);
        const summaryTitle = summaryMatch?.[1]
          ? stripHtmlTags(summaryMatch[1]).replace(/\s+/g, " ").trim() || "展开详情"
          : "展开详情";
        const bodySource = summaryMatch
          ? inner.slice(0, summaryMatch.index) +
            inner.slice(summaryMatch.index + summaryMatch[0].length)
          : inner;
        const cleanBody = stripHtmlTags(bodySource).trim();
        const fence = pickSafeCodeFence(cleanBody);
        return `\n${fence}details ${summaryTitle}\n${cleanBody}\n${fence}\n`;
      },
    ),
  );
}

export const calloutPlugin: MarkdownRendererPlugin = {
  id: "gs.callout",
  name: "提示框与折叠详情块",
  description: "支持 GitHub Alert（NOTE / TIP / IMPORTANT / WARNING / CAUTION）与 details 可折叠块",
  version: "1.0.0",
  category: "callout",
  priority: 170,
  builtin: true,
  preprocessMarkdown: (md) => preprocessDetailsTags(md),
  blockquote: {
    match: (rawText) => detectCalloutType(rawText) !== null,
    render: ({ rawText, children }) => {
      const type = detectCalloutType(rawText) ?? "note";
      return <CalloutBlock type={type}>{children}</CalloutBlock>;
    },
  },
  codeBlock: {
    match: (lang) => {
      const l = lang.trim().toLowerCase();
      return l === "details" || l === "collapse";
    },
    render: ({ code, meta }) => {
      const title = meta?.trim() || "展开详情";
      return <DetailsBlock title={title} code={code} />;
    },
  },
};
