export interface HighlightedTextProps {
  text: string;
  query?: string;
  className?: string;
  markClassName?: string;
  caseSensitive?: boolean;
}

/**
 * UI v3 统一搜索关键词高亮文本原语。
 */
export function HighlightedText({
  text,
  query,
  className,
  markClassName = "gs-v3-search-mark",
  caseSensitive = false,
}: HighlightedTextProps) {
  const q = query?.trim();
  if (!q) {
    return className ? <span className={className}>{text}</span> : <>{text}</>;
  }
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const flags = caseSensitive ? "g" : "gi";
  const re = new RegExp(`(${escaped})`, flags);
  const parts = text.split(re);
  if (parts.length === 1) {
    return className ? <span className={className}>{text}</span> : <>{text}</>;
  }

  const normalizedQuery = caseSensitive ? q : q.toLowerCase();
  const content = parts.map((part, idx) => {
    const isMatch = (caseSensitive ? part : part.toLowerCase()) === normalizedQuery;
    if (!isMatch) {
      return <span key={`${idx}-t`}>{part}</span>;
    }
    return (
      <mark key={`${idx}-m`} data-testid="search-highlight" className={markClassName}>
        {part}
      </mark>
    );
  });

  return className ? <span className={className}>{content}</span> : <>{content}</>;
}
