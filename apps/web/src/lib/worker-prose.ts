const FENCE_OPEN_RE = /^\s*(```|~~~)/;
const BLOCK_BOUNDARY_RE =
  /^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?|```|~~~|(?:---|\*\*\*|___)\s*$)/;
const LIST_ITEM_RE = /^\s*(?:[-*+]\s+|\d+[.)]\s+)/;
const HEADING_OR_QUOTE_OR_HR_RE = /^\s*(?:#{1,6}\s+|>\s?|(?:---|\*\*\*|___)\s*$)/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const SENTENCE_END_RE = /[。！？.!?:：;；）)】」』]$/;

function isBlankLine(line: string): boolean {
  return line.trim().length === 0;
}

function visibleLength(line: string): number {
  return line.trim().length;
}

function isProseTextLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (BLOCK_BOUNDARY_RE.test(trimmed)) return false;
  if (TABLE_ROW_RE.test(trimmed)) return false;
  return true;
}

/**
 * Formats Worker markdown responses so prose reads with clear paragraph rhythm:
 * - Strips leading/trailing blank lines
 * - Collapses 3+ consecutive newlines to single paragraph breaks
 * - Separates stuck block syntax (headings/lists/quotes/fences) from preceding prose
 * - Turns dense consecutive single-newline prose lines into clean paragraphs while
 *   keeping fenced code blocks, tight lists, and Markdown tables verbatim.
 */
export function normalizeWorkerProseMarkdown(raw: string): string {
  if (!raw || !raw.trim()) return "";

  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let inFence: string | null = null;
  let blankStreak = 0;
  let lastNonEmptyLine: string | null = null;
  let lastWasProseLine = false;

  for (const rawLine of lines) {
    const trimmedFence = rawLine.trimStart();
    const fenceMatch = FENCE_OPEN_RE.exec(trimmedFence);

    if (inFence) {
      out.push(rawLine);
      if (
        trimmedFence.startsWith(inFence) &&
        trimmedFence.slice(inFence.length).trim() === ""
      ) {
        inFence = null;
        lastNonEmptyLine = rawLine;
        lastWasProseLine = false;
        blankStreak = 0;
      }
      continue;
    }

    if (fenceMatch) {
      if (out.length > 0 && blankStreak === 0 && lastNonEmptyLine !== null) {
        out.push("");
      }
      inFence = fenceMatch[1]!;
      out.push(rawLine.replace(/[ \t]+$/, ""));
      lastNonEmptyLine = rawLine;
      lastWasProseLine = false;
      blankStreak = 0;
      continue;
    }

    if (isBlankLine(rawLine)) {
      if (out.length === 0) {
        continue;
      }
      blankStreak += 1;
      continue;
    }

    const line = rawLine.replace(/[ \t]+$/, "");
    const currentIsProse = isProseTextLine(line);
    const currentIsHeadingQuoteHr = HEADING_OR_QUOTE_OR_HR_RE.test(line);
    const currentIsList = LIST_ITEM_RE.test(line);
    const prevIsProse = lastWasProseLine;

    if (out.length > 0) {
      if (blankStreak >= 1) {
        out.push("");
      } else if (
        lastNonEmptyLine !== null &&
        ((prevIsProse && (currentIsHeadingQuoteHr || currentIsList)) ||
          (prevIsProse &&
            currentIsProse &&
            (SENTENCE_END_RE.test(lastNonEmptyLine.trim()) ||
              (visibleLength(lastNonEmptyLine) >= 28 &&
                visibleLength(line) >= 24))))
      ) {
        out.push("");
      }
    }

    out.push(line);
    lastNonEmptyLine = line;
    lastWasProseLine = currentIsProse;
    blankStreak = 0;
  }

  while (out.length > 0 && isBlankLine(out[out.length - 1]!)) {
    out.pop();
  }
  return out.join("\n");
}

/**
 * Normalizes plain-text Worker entries (thinking traces, origin prompt, user bubbles):
 * strips leading/trailing blank lines and collapses excessive empty lines.
 */
export function normalizePlainProseText(raw: string): string {
  if (!raw || !raw.trim()) return "";
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let blankStreak = 0;

  for (const rawLine of lines) {
    const line = rawLine.replace(/[ \t]+$/, "");
    if (isBlankLine(line)) {
      if (out.length === 0) continue;
      blankStreak += 1;
      continue;
    }
    if (out.length > 0 && blankStreak >= 1) {
      out.push("");
    }
    out.push(line);
    blankStreak = 0;
  }

  while (out.length > 0 && isBlankLine(out[out.length - 1]!)) {
    out.pop();
  }
  return out.join("\n");
}

/** Splits normalized plain prose into distinct paragraph blocks for readable `<p>` rendering. */
export function splitPlainProseParagraphs(raw: string): string[] {
  const normalized = normalizePlainProseText(raw);
  if (!normalized) return [];
  return normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}
