import type { ReactNode } from "react";

export type MarkdownSurface =
  | "wiki"
  | "chat"
  | "report"
  | "capability"
  | "generic";

export type MarkdownPluginCategory =
  | "diagram"
  | "code"
  | "media"
  | "math"
  | "callout"
  | "link";

export interface MarkdownRenderContext {
  surface: MarkdownSurface;
  projectId?: string | null;
  docPath?: string | null;
  /** 内部 Wiki 文档跳转回调（如点击相对 .md 链接时就地打开目标文档） */
  onOpenKnowledgeDoc?: (docPath: string) => void;
  /** 内部递归防护深度 */
  depth?: number;
}

export interface MarkdownBlockRenderProps {
  language: string;
  code: string;
  meta?: string;
  context: MarkdownRenderContext;
}

export interface MarkdownImageRenderProps {
  src: string;
  resolvedSrc: string;
  alt: string;
  title?: string;
  context: MarkdownRenderContext;
}

export interface MarkdownLinkRenderProps {
  href: string;
  resolvedHref: string;
  children: ReactNode;
  text: string;
  title?: string;
  context: MarkdownRenderContext;
}

export interface MarkdownBlockquoteRenderProps {
  rawText: string;
  children: ReactNode;
  context: MarkdownRenderContext;
}

export interface MarkdownInlineCodeRenderProps {
  code: string;
  context: MarkdownRenderContext;
}

export interface MarkdownRendererPlugin {
  /** 全局唯一插件 ID（例如 gs.diagram / custom.dialogue） */
  id: string;
  /** 展示名称（用于设置中心与错误兜底卡片） */
  name: string;
  /** 简短能力说明 */
  description: string;
  /** 可选版本号，默认 1.0.0 */
  version?: string;
  /** 能力分类 */
  category: MarkdownPluginCategory;
  /** 匹配优先级（数值越高越先匹配，默认 100） */
  priority?: number;
  /** 是否默认启用（默认 true） */
  defaultEnabled?: boolean;
  /** 是否内置插件（默认 false） */
  builtin?: boolean;

  /** Hook 1: 预处理原始 Markdown 字符串（如行内/块级公式预处理） */
  preprocessMarkdown?: (
    markdown: string,
    context: MarkdownRenderContext,
  ) => string;

  /** Hook 2: 拦截并渲染围栏代码块（如 mermaid / bash / video / math / details） */
  codeBlock?: {
    match: (
      language: string,
      code: string,
      meta: string | undefined,
      context: MarkdownRenderContext,
    ) => boolean;
    render: (props: MarkdownBlockRenderProps) => ReactNode;
  };

  /** Hook 3: 拦截并渲染媒体嵌入 ![alt](src) */
  embed?: {
    match: (
      resolvedSrc: string,
      rawSrc: string,
      alt: string,
      context: MarkdownRenderContext,
    ) => boolean;
    render: (props: MarkdownImageRenderProps) => ReactNode;
  };

  /** Hook 4: 拦截并渲染链接 [label](href)（如音视频、内部文档、附件卡片） */
  link?: {
    match: (
      resolvedHref: string,
      rawHref: string,
      text: string,
      context: MarkdownRenderContext,
    ) => boolean;
    /** 若为 true，父级段落渲染为 div 容器避免 div-in-p 非法嵌套 */
    isBlockLevel?: boolean;
    render: (props: MarkdownLinkRenderProps) => ReactNode;
  };

  /** Hook 5: 拦截并渲染引用块 blockquote（如 GitHub Alerts） */
  blockquote?: {
    match: (rawText: string, context: MarkdownRenderContext) => boolean;
    render: (props: MarkdownBlockquoteRenderProps) => ReactNode;
  };

  /** Hook 6: 拦截并渲染行内代码（如行内数学公式哨兵） */
  inlineCode?: {
    match: (code: string, context: MarkdownRenderContext) => boolean;
    render: (props: MarkdownInlineCodeRenderProps) => ReactNode;
  };
}

export interface MarkdownPluginSnapshot {
  plugin: MarkdownRendererPlugin;
  enabled: boolean;
}
