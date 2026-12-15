export const MATH_INLINE_SENTINEL_PREFIX = "gs-math:";

const LATEX_SYMBOLS: Readonly<Record<string, string>> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ϵ",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  upsilon: "υ",
  phi: "φ",
  varphi: "ϕ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
  times: "×",
  div: "÷",
  cdot: "·",
  pm: "±",
  mp: "∓",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  equiv: "≡",
  sim: "∼",
  propto: "∝",
  infty: "∞",
  sum: "∑",
  prod: "∏",
  int: "∫",
  partial: "∂",
  nabla: "∇",
  forall: "∀",
  exists: "∃",
  in: "∈",
  notin: "∉",
  subset: "⊂",
  subseteq: "⊆",
  supset: "⊃",
  cup: "∪",
  cap: "∩",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  leftrightarrow: "↔",
  Leftrightarrow: "⇔",
  land: "∧",
  lor: "∨",
  neg: "¬",
  ldots: "…",
  cdots: "⋯",
  degree: "°",
  circ: "∘",
};

export type MathAstNode =
  | { type: "text"; value: string }
  | { type: "frac"; num: MathAstNode[]; den: MathAstNode[] }
  | { type: "sqrt"; inner: MathAstNode[] }
  | { type: "sup"; children: MathAstNode[] }
  | { type: "sub"; children: MathAstNode[] };

function readGroupOrAtom(
  expr: string,
  startIdx: number,
): { content: string; nextIdx: number } {
  let idx = startIdx;
  while (idx < expr.length && expr[idx] === " ") idx++;
  if (idx >= expr.length) return { content: "", nextIdx: idx };
  if (expr[idx] === "{") {
    let depth = 1;
    let j = idx + 1;
    while (j < expr.length && depth > 0) {
      if (expr[j] === "\\" && j + 1 < expr.length) {
        j += 2;
        continue;
      }
      if (expr[j] === "{") depth++;
      else if (expr[j] === "}") depth--;
      j++;
    }
    return {
      content: expr.slice(idx + 1, Math.max(idx + 1, j - 1)),
      nextIdx: j,
    };
  }
  if (expr[idx] === "\\") {
    const cmd = /^\\[A-Za-z]+/.exec(expr.slice(idx));
    if (cmd) {
      return { content: cmd[0], nextIdx: idx + cmd[0].length };
    }
  }
  return { content: expr[idx]!, nextIdx: idx + 1 };
}

/** 轻量离线 LaTeX 数学公式 AST 解析器（支持分数、根式、上下标与希腊字母） */
export function parseMathAst(expr: string): MathAstNode[] {
  const nodes: MathAstNode[] = [];
  const pushText = (value: string) => {
    if (!value) return;
    const prev = nodes[nodes.length - 1];
    if (prev && prev.type === "text") {
      prev.value += value;
    } else {
      nodes.push({ type: "text", value });
    }
  };

  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (ch === "^" || ch === "_") {
      const grp = readGroupOrAtom(expr, i + 1);
      nodes.push({
        type: ch === "^" ? "sup" : "sub",
        children: parseMathAst(grp.content),
      });
      i = grp.nextIdx;
      continue;
    }
    if (ch === "\\") {
      const rest = expr.slice(i);
      const cmdMatch = /^\\([A-Za-z]+)/.exec(rest);
      if (cmdMatch) {
        const name = cmdMatch[1]!;
        let nextIdx = i + cmdMatch[0].length;
        if (name === "frac" || name === "dfrac" || name === "tfrac") {
          const num = readGroupOrAtom(expr, nextIdx);
          const den = readGroupOrAtom(expr, num.nextIdx);
          nodes.push({
            type: "frac",
            num: parseMathAst(num.content),
            den: parseMathAst(den.content),
          });
          i = den.nextIdx;
          continue;
        }
        if (name === "sqrt") {
          const inner = readGroupOrAtom(expr, nextIdx);
          nodes.push({
            type: "sqrt",
            inner: parseMathAst(inner.content),
          });
          i = inner.nextIdx;
          continue;
        }
        if (
          name === "text" ||
          name === "mathrm" ||
          name === "mathbf" ||
          name === "mathit" ||
          name === "operatorname"
        ) {
          const grp = readGroupOrAtom(expr, nextIdx);
          pushText(grp.content);
          i = grp.nextIdx;
          continue;
        }
        if (name in LATEX_SYMBOLS) {
          pushText(LATEX_SYMBOLS[name]!);
          i = nextIdx;
          continue;
        }
        pushText(name);
        i = nextIdx;
        continue;
      }
      if (i + 1 < expr.length) {
        const escaped = expr[i + 1]!;
        pushText(escaped === "," || escaped === ";" || escaped === " " ? " " : escaped);
        i += 2;
        continue;
      }
    }
    if (ch === "{" || ch === "}") {
      i += 1;
      continue;
    }
    pushText(ch);
    i += 1;
  }

  return nodes;
}

function replaceInlineMathInSegment(segment: string): string {
  let out = "";
  let i = 0;
  while (i < segment.length) {
    const ch = segment[i]!;
    if (ch !== "$") {
      out += ch;
      i += 1;
      continue;
    }
    const prev = i > 0 ? segment[i - 1]! : "";
    const next = i + 1 < segment.length ? segment[i + 1]! : "";
    if (prev === "\\" || next === "$" || !next || /\s/.test(next)) {
      out += ch;
      i += 1;
      continue;
    }

    // Find closing $ on same line
    let closeIdx = -1;
    for (let j = i + 1; j < segment.length; j++) {
      if (segment[j] === "\\" && j + 1 < segment.length) {
        j += 1;
        continue;
      }
      if (segment[j] === "$") {
        const beforeClose = segment[j - 1]!;
        const afterClose = j + 1 < segment.length ? segment[j + 1]! : "";
        if (!/\s/.test(beforeClose) && !/^\d/.test(afterClose)) {
          closeIdx = j;
        }
        // An unescaped $ cannot appear inside inline $...$; stop searching from i
        break;
      }
    }
    if (closeIdx === -1) {
      out += ch;
      i += 1;
      continue;
    }

    const expr = segment.slice(i + 1, closeIdx);
    const isPlainCurrencyPair = /^\d[\d,.\s]*$/.test(expr.trim());
    if (!expr.trim() || isPlainCurrencyPair) {
      out += segment.slice(i, closeIdx + 1);
      i = closeIdx + 1;
      continue;
    }

    const payload = `${MATH_INLINE_SENTINEL_PREFIX}${expr}`;
    out += payload.includes("`") ? `\`\` ${payload} \`\`` : `\`${payload}\``;
    i = closeIdx + 1;
  }
  return out;
}

function replaceInlineMathRespectingBackticks(line: string): string {
  let out = "";
  let i = 0;
  let plainStart = 0;
  while (i < line.length) {
    if (line[i] === "`") {
      out += replaceInlineMathInSegment(line.slice(plainStart, i));
      let tickCount = 1;
      while (i + tickCount < line.length && line[i + tickCount] === "`") {
        tickCount++;
      }
      const closer = "`".repeat(tickCount);
      const endIdx = line.indexOf(closer, i + tickCount);
      if (endIdx >= 0) {
        out += line.slice(i, endIdx + tickCount);
        i = endIdx + tickCount;
      } else {
        out += line.slice(i);
        i = line.length;
      }
      plainStart = i;
      continue;
    }
    i += 1;
  }
  if (plainStart < line.length) {
    out += replaceInlineMathInSegment(line.slice(plainStart));
  }
  return out;
}

/** 预处理 Markdown 中的 $$...$$ 与 $...$ 公式，严格跳过围栏代码块与行内代码 */
export function preprocessMathMarkdown(markdown: string): string {
  if (!markdown.includes("$")) return markdown;

  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];
  let activeFence: { marker: string; len: number } | null = null;
  let inBlockMath = false;
  let mathBuffer: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!inBlockMath) {
      const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
      if (fenceMatch) {
        const marker = fenceMatch[1]![0]!;
        const len = fenceMatch[1]!.length;
        if (!activeFence) {
          activeFence = { marker, len };
        } else if (
          activeFence.marker === marker &&
          len >= activeFence.len &&
          trimmed.slice(len).trim() === ""
        ) {
          activeFence = null;
        }
        out.push(line);
        continue;
      }
    }

    if (activeFence) {
      out.push(line);
      continue;
    }

    if (inBlockMath) {
      if (trimmed.endsWith("$$")) {
        const beforeClose = trimmed.slice(0, -2).trim();
        if (beforeClose) mathBuffer.push(beforeClose);
        out.push("```math", ...mathBuffer, "```");
        mathBuffer = [];
        inBlockMath = false;
      } else {
        mathBuffer.push(line);
      }
      continue;
    }

    // Single-line $$...$$ block
    if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) {
      const inner = trimmed.slice(2, -2).trim();
      out.push("```math", inner, "```");
      continue;
    }

    // Multi-line $$ start
    if (trimmed === "$$" || (trimmed.startsWith("$$") && !trimmed.slice(2).includes("$$"))) {
      inBlockMath = true;
      const firstBody = trimmed.slice(2).trim();
      mathBuffer = firstBody ? [firstBody] : [];
      continue;
    }

    out.push(replaceInlineMathRespectingBackticks(line));
  }

  if (inBlockMath) {
    out.push("$$", ...mathBuffer);
  }

  return out.join("\n");
}
