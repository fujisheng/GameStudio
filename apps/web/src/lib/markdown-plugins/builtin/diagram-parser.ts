export type DiagramKind =
  | "flowchart"
  | "state"
  | "sequence"
  | "class"
  | "er"
  | "architecture";

export type FlowchartDirection = "TB" | "LR" | "BT" | "RL";

export type DiagramNodeShape =
  | "rect"
  | "round"
  | "stadium"
  | "cylinder"
  | "diamond"
  | "circle"
  | "subroutine"
  | "start"
  | "end";

export type DiagramEdgeStyle = "solid" | "dashed" | "thick" | "open";

export interface DiagramNode {
  id: string;
  lines: string[];
  shape: DiagramNodeShape;
  groupId?: string;
  subtitle?: string;
  /** Optional class/ER member lines */
  members?: string[];
}

export interface DiagramGroup {
  id: string;
  label: string;
  nodeIds: string[];
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
  style: DiagramEdgeStyle;
  bidirectional?: boolean;
}

export interface SequenceParticipant {
  id: string;
  label: string;
}

export interface SequenceStep {
  kind: "message" | "note";
  from: string;
  to: string;
  label: string;
  dashed?: boolean;
  position?: "over" | "left" | "right";
}

export interface SequenceFrame {
  label: string;
  startStep: number;
  endStep: number;
}

export type ParsedDiagram =
  | {
      ok: true;
      kind: "flowchart" | "state" | "class" | "er" | "architecture";
      title?: string;
      direction: FlowchartDirection;
      nodes: DiagramNode[];
      groups: DiagramGroup[];
      edges: DiagramEdge[];
    }
  | {
      ok: true;
      kind: "sequence";
      title?: string;
      participants: SequenceParticipant[];
      steps: SequenceStep[];
      frames: SequenceFrame[];
    }
  | {
      ok: false;
      reason: string;
    };

export interface PositionedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PositionedNode extends PositionedBox {
  node: DiagramNode;
}

export interface PositionedGroup extends PositionedBox {
  group: DiagramGroup;
}

export interface PositionedEdge {
  edge: DiagramEdge;
  pathD: string;
  labelX: number;
  labelY: number;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
}

export interface LayeredDiagramLayout {
  width: number;
  height: number;
  nodes: PositionedNode[];
  groups: PositionedGroup[];
  edges: PositionedEdge[];
}

const DIAGRAM_LANGUAGES = new Set([
  "mermaid",
  "flowchart",
  "graph",
  "sequence",
  "sequencediagram",
  "state",
  "statediagram",
  "statediagram-v2",
  "class",
  "classdiagram",
  "er",
  "erdiagram",
  "architecture",
  "arch",
  "diagram",
  "topology",
]);

export function isDiagramLanguage(lang: string): boolean {
  return DIAGRAM_LANGUAGES.has(lang.trim().toLowerCase());
}

function splitLabelLines(raw: string): string[] {
  const unquoted = raw.trim().replace(/^["'](.*)["']$/, "$1");
  const normalized = unquoted
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/\\n/g, "\n");
  return normalized
    .split("\n")
    .map((l) => l.trim())
    .filter((l, _idx, arr) => l.length > 0 || arr.length === 1);
}

/** 估算中英文混排文本视觉宽度（中文按 ~1.85 倍半角字符） */
export function estimateTextUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      units += 1.85;
    } else if (/[MW@#%&QG]/.test(ch)) {
      units += 1.15;
    } else if (/[ijlI1.,:;|!'"`\s]/.test(ch)) {
      units += 0.55;
    } else {
      units += 0.96;
    }
  }
  return units;
}

function parseNodeToken(rawToken: string): {
  id: string;
  lines?: string[];
  shape?: DiagramNodeShape;
} {
  const token = rawToken.trim();
  const patterns: Array<{ re: RegExp; shape: DiagramNodeShape }> = [
    { re: /^([A-Za-z0-9_.:-]+)\s*\(\[([\s\S]+?)\]\)$/, shape: "stadium" },
    { re: /^([A-Za-z0-9_.:-]+)\s*\[\(([\s\S]+?)\)\]$/, shape: "cylinder" },
    { re: /^([A-Za-z0-9_.:-]+)\s*\[\[([\s\S]+?)\]\]$/, shape: "subroutine" },
    { re: /^([A-Za-z0-9_.:-]+)\s*\(\(([\s\S]+?)\)\)$/, shape: "circle" },
    { re: /^([A-Za-z0-9_.:-]+)\s*\[([\s\S]+?)\]$/, shape: "rect" },
    { re: /^([A-Za-z0-9_.:-]+)\s*\(([\s\S]+?)\)$/, shape: "round" },
    { re: /^([A-Za-z0-9_.:-]+)\s*\{([\s\S]+?)\}$/, shape: "diamond" },
  ];
  for (const { re, shape } of patterns) {
    const m = re.exec(token);
    if (m) {
      return {
        id: m[1]!.trim(),
        lines: splitLabelLines(m[2]!),
        shape,
      };
    }
  }
  const cleanId = token.replace(/:::[A-Za-z0-9_-]+$/, "").trim();
  return { id: cleanId };
}

function splitTopLevelAmpersands(side: string): string[] {
  const parts: string[] = [];
  let buf = "";
  let inQuote: string | null = null;
  let bracketDepth = 0;
  let parenDepth = 0;
  let braceDepth = 0;
  for (let i = 0; i < side.length; i++) {
    const ch = side[i]!;
    if (inQuote) {
      buf += ch;
      if (ch === inQuote && side[i - 1] !== "\\") inQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      buf += ch;
      continue;
    }
    if (ch === "[") bracketDepth++;
    else if (ch === "]" && bracketDepth > 0) bracketDepth--;
    else if (ch === "(") parenDepth++;
    else if (ch === ")" && parenDepth > 0) parenDepth--;
    else if (ch === "{") braceDepth++;
    else if (ch === "}" && braceDepth > 0) braceDepth--;

    if (
      ch === "&" &&
      bracketDepth === 0 &&
      parenDepth === 0 &&
      braceDepth === 0
    ) {
      if (buf.trim()) parts.push(buf.trim());
      buf = "";
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

interface ParsedFlowSegment {
  lhs: string;
  rhs: string;
  label?: string;
  style: DiagramEdgeStyle;
  bidirectional?: boolean;
}

function extractEdgeOperators(line: string): ParsedFlowSegment[] {
  // Tokenize line by edge connectors while respecting quoted/bracketed labels
  const edgeTokenRe =
    /(<-->|<-\.->|<==>|-->\|[^|]*\||-\.->\|[^|]*\||==>\|[^|]*\||---\|[^|]*\||--\s*"[^"]*"\s*-->|--\s+[^-][^>]*?\s+-->|-\.\s*[^.]+?\s*\.->|==\s*[^=]+?\s*==>|-->|-\.->|==>|---|->)/g;

  const matches: Array<{
    index: number;
    end: number;
    raw: string;
  }> = [];
  let m: RegExpExecArray | null;
  while ((m = edgeTokenRe.exec(line)) !== null) {
    // Skip operators inside node brackets/quotes
    const prefix = line.slice(0, m.index);
    const quoteCount = (prefix.match(/"/g) ?? []).length;
    const openB = (prefix.match(/\[/g) ?? []).length;
    const closeB = (prefix.match(/\]/g) ?? []).length;
    if (quoteCount % 2 === 1 || openB > closeB) {
      continue;
    }
    matches.push({
      index: m.index,
      end: m.index + m[0].length,
      raw: m[0],
    });
  }
  if (matches.length === 0) return [];

  const segments: ParsedFlowSegment[] = [];
  for (let i = 0; i < matches.length; i++) {
    const curr = matches[i]!;
    const prevEnd = i === 0 ? 0 : matches[i - 1]!.end;
    const nextStart = i + 1 < matches.length ? matches[i + 1]!.index : line.length;
    const lhs = line.slice(prevEnd, curr.index).trim();
    const rhs = line.slice(curr.end, nextStart).trim();
    if (!lhs || !rhs) continue;

    let label: string | undefined;
    let style: DiagramEdgeStyle = "solid";
    let bidirectional = false;
    const op = curr.raw.trim();

    if (op.startsWith("<")) bidirectional = true;
    if (op.includes(".")) style = "dashed";
    else if (op.includes("=")) style = "thick";
    else if (op.startsWith("---")) style = "open";

    const pipeLabel = /\|([^|]+)\|$/.exec(op);
    if (pipeLabel?.[1]) {
      label = pipeLabel[1].trim().replace(/^["']|["']$/g, "");
    } else {
      const midQuote = /^--\s*"([^"]+)"\s*-->$/.exec(op);
      const midText = /^--\s+(.+?)\s+-->$/.exec(op);
      const dotText = /^-\.\s*(.+?)\s*\.->$/.exec(op);
      const eqText = /^==\s*(.+?)\s*==>$/.exec(op);
      const picked =
        midQuote?.[1] ?? midText?.[1] ?? dotText?.[1] ?? eqText?.[1];
      if (picked) {
        label = picked.trim().replace(/^["']|["']$/g, "");
      }
    }

    segments.push({ lhs, rhs, label, style, bidirectional });
  }
  return segments;
}

function parseFlowchartDiagram(
  lines: string[],
  defaultDirection: FlowchartDirection,
  kind: "flowchart" | "architecture",
): ParsedDiagram {
  let direction: FlowchartDirection = defaultDirection;
  const nodeMap = new Map<string, DiagramNode>();
  const groupMap = new Map<string, DiagramGroup>();
  const groupStack: string[] = [];
  const edges: DiagramEdge[] = [];

  const ensureNode = (rawToken: string): string => {
    const parsed = parseNodeToken(rawToken);
    if (!parsed.id) return "";
    // If id matches an existing group, don't force create a duplicate node unless label provided
    if (groupMap.has(parsed.id) && !parsed.lines) {
      return parsed.id;
    }
    const existing = nodeMap.get(parsed.id);
    const activeGroupId = groupStack[groupStack.length - 1];
    if (existing) {
      if (parsed.lines) existing.lines = parsed.lines;
      if (parsed.shape) existing.shape = parsed.shape;
      if (!existing.groupId && activeGroupId) {
        existing.groupId = activeGroupId;
        const grp = groupMap.get(activeGroupId);
        if (grp && !grp.nodeIds.includes(parsed.id)) {
          grp.nodeIds.push(parsed.id);
        }
      }
    } else {
      nodeMap.set(parsed.id, {
        id: parsed.id,
        lines: parsed.lines ?? [parsed.id],
        shape: parsed.shape ?? "rect",
        ...(activeGroupId ? { groupId: activeGroupId } : {}),
      });
      if (activeGroupId) {
        const grp = groupMap.get(activeGroupId);
        if (grp && !grp.nodeIds.includes(parsed.id)) {
          grp.nodeIds.push(parsed.id);
        }
      }
    }
    return parsed.id;
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("%%")) continue;

    // Header line: flowchart TB / graph LR
    const headerMatch = /^(?:flowchart|graph)\s+(TB|TD|LR|RL|BT)\b/i.exec(trimmed);
    if (headerMatch) {
      const dir = headerMatch[1]!.toUpperCase();
      direction = dir === "TD" ? "TB" : (dir as FlowchartDirection);
      continue;
    }
    if (/^(?:flowchart|graph)\s*$/i.test(trimmed)) continue;

    // Ignore styling / directive statements gracefully
    if (/^(?:classDef|class|style|linkStyle|click|direction|accTitle|accDescr)\b/i.test(trimmed)) {
      const dirInGroup = /^direction\s+(TB|TD|LR|RL|BT)\b/i.exec(trimmed);
      if (dirInGroup && groupStack.length === 0) {
        const d = dirInGroup[1]!.toUpperCase();
        direction = d === "TD" ? "TB" : (d as FlowchartDirection);
      }
      continue;
    }

    // Subgraph open
    const subMatch = /^subgraph\s+(.+)$/i.exec(trimmed);
    if (subMatch) {
      const rest = subMatch[1]!.trim();
      const idWithLabel = /^([A-Za-z0-9_.:-]+)\s*\[([\s\S]+)\]$/.exec(rest);
      const id = idWithLabel
        ? idWithLabel[1]!.trim()
        : rest.replace(/^["']|["']$/g, "").replace(/\s+/g, "_");
      const label = idWithLabel
        ? idWithLabel[2]!.trim().replace(/^["']|["']$/g, "")
        : rest.replace(/^["']|["']$/g, "");
      if (!groupMap.has(id)) {
        groupMap.set(id, { id, label, nodeIds: [] });
      }
      groupStack.push(id);
      continue;
    }

    if (/^end$/i.test(trimmed)) {
      groupStack.pop();
      continue;
    }

    // Split multiple statements separated by `;` (outside quotes)
    const stmts = trimmed.split(";").map((s) => s.trim()).filter(Boolean);
    for (const stmt of stmts) {
      const segments = extractEdgeOperators(stmt);
      if (segments.length > 0) {
        for (const seg of segments) {
          const leftIds = splitTopLevelAmpersands(seg.lhs)
            .map(ensureNode)
            .filter(Boolean);
          const rightIds = splitTopLevelAmpersands(seg.rhs)
            .map(ensureNode)
            .filter(Boolean);
          for (const from of leftIds) {
            for (const to of rightIds) {
              edges.push({
                from,
                to,
                ...(seg.label ? { label: seg.label } : {}),
                style: seg.style,
                ...(seg.bidirectional ? { bidirectional: true } : {}),
              });
            }
          }
        }
      } else {
        // Standalone node declaration
        const parsed = parseNodeToken(stmt);
        if (parsed.id && /^[A-Za-z0-9_.:-]+$/.test(parsed.id)) {
          ensureNode(stmt);
        }
      }
    }
  }

  if (nodeMap.size === 0) {
    return { ok: false, reason: "未检测到有效节点或连接关系" };
  }

  return {
    ok: true,
    kind,
    direction,
    nodes: Array.from(nodeMap.values()),
    groups: Array.from(groupMap.values()),
    edges,
  };
}

function parseStateDiagram(lines: string[]): ParsedDiagram {
  const nodeMap = new Map<string, DiagramNode>();
  const edges: DiagramEdge[] = [];
  let startCount = 0;
  let endCount = 0;
  let direction: FlowchartDirection = "TB";

  const ensureState = (id: string, label?: string) => {
    const clean = id.trim();
    const existing = nodeMap.get(clean);
    if (existing) {
      if (label) existing.lines = splitLabelLines(label);
    } else {
      nodeMap.set(clean, {
        id: clean,
        lines: label ? splitLabelLines(label) : [clean],
        shape: "round",
      });
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("%%")) continue;
    if (/^stateDiagram(?:-v2)?$/i.test(trimmed)) continue;
    const dirMatch = /^direction\s+(TB|TD|LR|RL|BT)$/i.exec(trimmed);
    if (dirMatch) {
      const d = dirMatch[1]!.toUpperCase();
      direction = d === "TD" ? "TB" : (d as FlowchartDirection);
      continue;
    }
    const stateAlias = /^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_.-]+)$/i.exec(trimmed);
    if (stateAlias) {
      ensureState(stateAlias[2]!, stateAlias[1]!);
      continue;
    }
    const trans = /^(\[\*\]|[A-Za-z0-9_.-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/.exec(trimmed);
    if (trans) {
      let from = trans[1]!;
      let to = trans[2]!;
      const label = trans[3]?.trim();
      if (from === "[*]") {
        const startId = `__start_${++startCount}`;
        nodeMap.set(startId, { id: startId, lines: ["开始"], shape: "start" });
        from = startId;
      } else {
        ensureState(from);
      }
      if (to === "[*]") {
        const endId = `__end_${++endCount}`;
        nodeMap.set(endId, { id: endId, lines: ["结束"], shape: "end" });
        to = endId;
      } else {
        ensureState(to);
      }
      edges.push({ from, to, ...(label ? { label } : {}), style: "solid" });
    }
  }

  if (nodeMap.size === 0) {
    return { ok: false, reason: "未检测到有效的状态节点或状态迁移" };
  }

  return {
    ok: true,
    kind: "state",
    direction,
    nodes: Array.from(nodeMap.values()),
    groups: [],
    edges,
  };
}

function parseSequenceDiagram(lines: string[]): ParsedDiagram {
  const participants = new Map<string, SequenceParticipant>();
  const steps: SequenceStep[] = [];
  const frames: SequenceFrame[] = [];
  const openFrames: Array<{ label: string; startStep: number }> = [];

  const ensureParticipant = (rawId: string, label?: string) => {
    const id = rawId.trim();
    if (!id) return;
    if (!participants.has(id)) {
      participants.set(id, { id, label: label?.trim() || id });
    } else if (label?.trim()) {
      participants.set(id, { id, label: label.trim() });
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("%%")) continue;
    if (/^sequenceDiagram$/i.test(trimmed)) continue;

    const partMatch = /^(?:participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/i.exec(trimmed);
    if (partMatch) {
      ensureParticipant(partMatch[1]!, partMatch[2]);
      continue;
    }

    const frameStart = /^(alt|loop|opt|par|critical|break)\s*(.*)$/i.exec(trimmed);
    if (frameStart) {
      openFrames.push({
        label: `${frameStart[1]!.toUpperCase()}${frameStart[2] ? ` ${frameStart[2].trim()}` : ""}`,
        startStep: steps.length,
      });
      continue;
    }

    if (/^else\b/i.test(trimmed)) {
      continue;
    }
    if (/^end$/i.test(trimmed)) {
      const last = openFrames.pop();
      if (last && steps.length > last.startStep) {
        frames.push({
          label: last.label,
          startStep: last.startStep,
          endStep: steps.length - 1,
        });
      }
      continue;
    }

    const noteMatch = /^Note\s+(over|left of|right of)\s+([A-Za-z0-9_.,-]+)\s*:\s*(.+)$/i.exec(trimmed);
    if (noteMatch) {
      const targets = noteMatch[2]!.split(",").map((s) => s.trim()).filter(Boolean);
      const first = targets[0]!;
      const last = targets[targets.length - 1] ?? first;
      ensureParticipant(first);
      ensureParticipant(last);
      const posRaw = noteMatch[1]!.toLowerCase();
      steps.push({
        kind: "note",
        from: first,
        to: last,
        label: noteMatch[3]!.trim(),
        position: posRaw.startsWith("left")
          ? "left"
          : posRaw.startsWith("right")
            ? "right"
            : "over",
      });
      continue;
    }

    const msgMatch =
      /^([A-Za-z0-9_.-]+?)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))([+-]?)\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(
        trimmed,
      );
    if (msgMatch) {
      const from = msgMatch[1]!.trim();
      const arrow = msgMatch[2]!;
      const to = msgMatch[4]!.trim();
      const label = msgMatch[5]!.trim();
      ensureParticipant(from);
      ensureParticipant(to);
      steps.push({
        kind: "message",
        from,
        to,
        label,
        dashed: arrow.startsWith("--"),
      });
    }
  }

  if (participants.size === 0 || steps.length === 0) {
    return { ok: false, reason: "未检测到时序图参与者或消息交互" };
  }

  return {
    ok: true,
    kind: "sequence",
    participants: Array.from(participants.values()),
    steps,
    frames,
  };
}

function parseClassDiagram(lines: string[]): ParsedDiagram {
  const nodeMap = new Map<string, DiagramNode>();
  const edges: DiagramEdge[] = [];
  let activeClassId: string | null = null;

  const ensureClass = (id: string) => {
    const clean = id.trim();
    if (!nodeMap.has(clean)) {
      nodeMap.set(clean, {
        id: clean,
        lines: [clean],
        shape: "rect",
        members: [],
      });
    }
    return nodeMap.get(clean)!;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("%%")) continue;
    if (/^classDiagram$/i.test(trimmed)) continue;

    if (activeClassId) {
      if (trimmed === "}") {
        activeClassId = null;
      } else {
        ensureClass(activeClassId).members?.push(trimmed);
      }
      continue;
    }

    const classBlock = /^class\s+([A-Za-z0-9_.-]+)\s*\{$/.exec(trimmed);
    if (classBlock) {
      activeClassId = classBlock[1]!;
      ensureClass(activeClassId);
      continue;
    }

    const classDecl = /^class\s+([A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/.exec(trimmed);
    if (classDecl) {
      const cls = ensureClass(classDecl[1]!);
      if (classDecl[2]) cls.members?.push(classDecl[2].trim());
      continue;
    }

    const memberLine = /^([A-Za-z0-9_.-]+)\s*:\s*(.+)$/.exec(trimmed);
    if (memberLine && !trimmed.includes("-->") && !trimmed.includes("..>")) {
      ensureClass(memberLine[1]!).members?.push(memberLine[2]!.trim());
      continue;
    }

    const relMatch =
      /^([A-Za-z0-9_.-]+)(?:\s+"[^"]*")?\s*(<\|--|--\|>|\*--|o--|--\*|--o|<--|-->|\.\.>|<\.\.|--|\.\.)\s*(?:"[^"]*"\s+)?([A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/.exec(
        trimmed,
      );
    if (relMatch) {
      const lhs = relMatch[1]!;
      const op = relMatch[2]!;
      const rhs = relMatch[3]!;
      const label = relMatch[4]?.trim();
      ensureClass(lhs);
      ensureClass(rhs);
      edges.push({
        from: lhs,
        to: rhs,
        ...(label ? { label } : {}),
        style: op.includes("..") ? "dashed" : "solid",
      });
    }
  }

  if (nodeMap.size === 0) {
    return { ok: false, reason: "未检测到有效的类定义或关系" };
  }

  return {
    ok: true,
    kind: "class",
    direction: "TB",
    nodes: Array.from(nodeMap.values()),
    groups: [],
    edges,
  };
}

function parseErDiagram(lines: string[]): ParsedDiagram {
  const nodeMap = new Map<string, DiagramNode>();
  const edges: DiagramEdge[] = [];
  let activeEntity: string | null = null;

  const ensureEntity = (id: string) => {
    const clean = id.trim();
    if (!nodeMap.has(clean)) {
      nodeMap.set(clean, {
        id: clean,
        lines: [clean],
        shape: "rect",
        members: [],
      });
    }
    return nodeMap.get(clean)!;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("%%")) continue;
    if (/^erDiagram$/i.test(trimmed)) continue;

    if (activeEntity) {
      if (trimmed === "}") {
        activeEntity = null;
      } else {
        ensureEntity(activeEntity).members?.push(trimmed);
      }
      continue;
    }

    const entityBlock = /^([A-Za-z0-9_.-]+)\s*\{$/.exec(trimmed);
    if (entityBlock) {
      activeEntity = entityBlock[1]!;
      ensureEntity(activeEntity);
      continue;
    }

    const relMatch =
      /^([A-Za-z0-9_.-]+)\s+([|o}{]+--[|o}{]+|[|o}{]+\.\.[|o}{]+)\s+([A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/.exec(
        trimmed,
      );
    if (relMatch) {
      const lhs = relMatch[1]!;
      const op = relMatch[2]!;
      const rhs = relMatch[3]!;
      const label = relMatch[4]?.trim().replace(/^["']|["']$/g, "");
      ensureEntity(lhs);
      ensureEntity(rhs);
      edges.push({
        from: lhs,
        to: rhs,
        ...(label ? { label } : {}),
        style: op.includes("..") ? "dashed" : "solid",
      });
    }
  }

  if (nodeMap.size === 0) {
    return { ok: false, reason: "未检测到 ER 实体或关系" };
  }

  return {
    ok: true,
    kind: "er",
    direction: "LR",
    nodes: Array.from(nodeMap.values()),
    groups: [],
    edges,
  };
}

function parseArchitectureJson(source: string): ParsedDiagram {
  try {
    const data = JSON.parse(source) as {
      title?: string;
      direction?: string;
      groups?: Array<{ id: string; label?: string; nodes?: string[] }>;
      nodes?: Array<{
        id: string;
        label?: string;
        subtitle?: string;
        shape?: DiagramNodeShape;
        group?: string;
      }>;
      edges?: Array<{
        from: string;
        to: string;
        label?: string;
        style?: DiagramEdgeStyle;
        bidirectional?: boolean;
      }>;
    };
    if (!data || !Array.isArray(data.nodes) || data.nodes.length === 0) {
      return { ok: false, reason: "架构 JSON 缺少 nodes 数组" };
    }
    const groups: DiagramGroup[] = (data.groups ?? []).map((g) => ({
      id: g.id,
      label: g.label || g.id,
      nodeIds: Array.isArray(g.nodes) ? [...g.nodes] : [],
    }));
    const groupById = new Map(groups.map((g) => [g.id, g]));

    const nodes: DiagramNode[] = data.nodes.map((n) => {
      if (n.group) {
        let grp = groupById.get(n.group);
        if (!grp) {
          grp = { id: n.group, label: n.group, nodeIds: [] };
          groups.push(grp);
          groupById.set(n.group, grp);
        }
        if (!grp.nodeIds.includes(n.id)) grp.nodeIds.push(n.id);
      }
      return {
        id: n.id,
        lines: splitLabelLines(n.label || n.id),
        shape: n.shape ?? "rect",
        ...(n.group ? { groupId: n.group } : {}),
        ...(n.subtitle ? { subtitle: n.subtitle } : {}),
      };
    });
    const edges: DiagramEdge[] = (data.edges ?? [])
      .filter((e) => e.from && e.to)
      .map((e) => ({
        from: e.from,
        to: e.to,
        ...(e.label ? { label: e.label } : {}),
        style: e.style ?? "solid",
        ...(e.bidirectional ? { bidirectional: true } : {}),
      }));

    const dirRaw = String(data.direction ?? "TB").toUpperCase();
    const direction: FlowchartDirection =
      dirRaw === "LR" || dirRaw === "RL" || dirRaw === "BT" ? dirRaw : "TB";

    return {
      ok: true,
      kind: "architecture",
      ...(data.title ? { title: data.title } : {}),
      direction,
      nodes,
      groups,
      edges,
    };
  } catch {
    return { ok: false, reason: "JSON 架构描述解析失败，请检查 JSON 语法" };
  }
}

/** 将 Mermaid / Architecture DSL 解析为确定性结构化图模型 */
export function parseDiagramSource(
  language: string,
  source: string,
): ParsedDiagram {
  const trimmed = source.trim();
  if (!trimmed) {
    return { ok: false, reason: "图表内容为空" };
  }
  const lowerLang = language.trim().toLowerCase();
  if (
    (lowerLang === "architecture" ||
      lowerLang === "arch" ||
      lowerLang === "diagram" ||
      lowerLang === "topology") &&
    trimmed.startsWith("{")
  ) {
    return parseArchitectureJson(trimmed);
  }

  const lines = trimmed.split(/\r?\n/);
  const firstMeaningful =
    lines.find((l) => {
      const t = l.trim();
      return t.length > 0 && !t.startsWith("%%");
    })?.trim() ?? "";

  if (/^sequenceDiagram\b/i.test(firstMeaningful) || lowerLang.startsWith("sequence")) {
    return parseSequenceDiagram(lines);
  }
  if (/^stateDiagram(?:-v2)?\b/i.test(firstMeaningful) || lowerLang.startsWith("state")) {
    return parseStateDiagram(lines);
  }
  if (/^classDiagram\b/i.test(firstMeaningful) || lowerLang.startsWith("class")) {
    return parseClassDiagram(lines);
  }
  if (/^erDiagram\b/i.test(firstMeaningful) || lowerLang.startsWith("er")) {
    return parseErDiagram(lines);
  }
  if (
    /^(?:flowchart|graph)\b/i.test(firstMeaningful) ||
    lowerLang === "flowchart" ||
    lowerLang === "graph" ||
    lowerLang === "mermaid" ||
    lowerLang === "architecture" ||
    lowerLang === "arch" ||
    lowerLang === "diagram" ||
    lowerLang === "topology"
  ) {
    return parseFlowchartDiagram(
      lines,
      "TB",
      lowerLang === "architecture" ||
        lowerLang === "arch" ||
        lowerLang === "topology"
        ? "architecture"
        : "flowchart",
    );
  }
  return { ok: false, reason: "暂不支持的图表语法头" };
}

/** 计算节点尺寸 */
function measureNodeBox(node: DiagramNode): { w: number; h: number } {
  if (node.shape === "start" || node.shape === "end") {
    return { w: 28, h: 28 };
  }
  if (node.shape === "circle") {
    const maxUnits = Math.max(...node.lines.map(estimateTextUnits), 3);
    const d = Math.max(54, Math.min(130, Math.round(maxUnits * 7.5 + 24)));
    return { w: d, h: d };
  }
  const allLines = [
    ...node.lines,
    ...(node.subtitle ? [node.subtitle] : []),
    ...(node.members ?? []),
  ];
  const maxUnits = Math.max(...allLines.map(estimateTextUnits), 6);
  const w = Math.max(108, Math.min(280, Math.round(maxUnits * 7.2 + 34)));
  const memberCount = node.members?.length ?? 0;
  const headerH = node.lines.length * 18 + (node.subtitle ? 16 : 0) + 18;
  const membersH = memberCount > 0 ? memberCount * 16 + 12 : 0;
  const h = Math.max(42, headerH + membersH);
  return { w, h };
}

/** 为分层图（Flowchart / State / Class / ER / Architecture）计算无重叠确定性 SVG 布局 */
export function layoutLayeredDiagram(
  diagram: Extract<
    ParsedDiagram,
    { ok: true; kind: "flowchart" | "state" | "class" | "er" | "architecture" }
  >,
): LayeredDiagramLayout {
  const { nodes, groups, edges, direction } = diagram;
  const isHorizontal = direction === "LR" || direction === "RL";
  const reverse = direction === "BT" || direction === "RL";

  const nodeIds = new Set(nodes.map((n) => n.id));
  const groupById = new Map(groups.map((g) => [g.id, g]));

  // Map subgraph endpoints to representative node(s) for topological layering
  const resolveEndpointNodes = (id: string): string[] => {
    if (nodeIds.has(id)) return [id];
    const grp = groupById.get(id);
    if (grp && grp.nodeIds.length > 0) return [grp.nodeIds[0]!];
    return [];
  };

  const adj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const n of nodes) {
    adj.set(n.id, []);
    inDeg.set(n.id, 0);
  }

  for (const e of edges) {
    const froms = resolveEndpointNodes(e.from);
    const tos = resolveEndpointNodes(e.to);
    for (const f of froms) {
      for (const t of tos) {
        if (f === t) continue;
        adj.get(f)!.push(t);
        inDeg.set(t, (inDeg.get(t) ?? 0) + 1);
      }
    }
  }

  // Topological level assignment with cycle breaking
  const levelMap = new Map<string, number>();
  const remainingIn = new Map(inDeg);
  const queue: string[] = [];
  for (const n of nodes) {
    if ((remainingIn.get(n.id) ?? 0) === 0) {
      queue.push(n.id);
      levelMap.set(n.id, 0);
    }
  }

  const visited = new Set<string>();
  while (visited.size < nodes.length) {
    if (queue.length === 0) {
      // Break cycle deterministically by picking unvisited node with lowest remaining in-degree
      const candidate = nodes
        .filter((n) => !visited.has(n.id))
        .sort((a, b) => (remainingIn.get(a.id) ?? 0) - (remainingIn.get(b.id) ?? 0))[0];
      if (!candidate) break;
      queue.push(candidate.id);
      if (!levelMap.has(candidate.id)) levelMap.set(candidate.id, 0);
    }
    const curr = queue.shift()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    const currLvl = levelMap.get(curr) ?? 0;
    for (const next of adj.get(curr) ?? []) {
      if (!visited.has(next)) {
        levelMap.set(next, Math.max(levelMap.get(next) ?? 0, currLvl + 1));
      }
      const nextDeg = Math.max(0, (remainingIn.get(next) ?? 0) - 1);
      remainingIn.set(next, nextDeg);
      if (nextDeg === 0 && !visited.has(next)) {
        queue.push(next);
      }
    }
  }

  const maxLvl = Math.max(0, ...Array.from(levelMap.values()));
  if (reverse) {
    for (const [id, lvl] of levelMap.entries()) {
      levelMap.set(id, maxLvl - lvl);
    }
  }

  const byLevel = new Map<number, DiagramNode[]>();
  for (const n of nodes) {
    const lvl = levelMap.get(n.id) ?? 0;
    const arr = byLevel.get(lvl) ?? [];
    arr.push(n);
    byLevel.set(lvl, arr);
  }

  // Sort nodes inside each level so grouped nodes stay adjacent
  const groupOrder = new Map<string, number>();
  groups.forEach((g, idx) => groupOrder.set(g.id, idx));
  for (const arr of byLevel.values()) {
    arr.sort((a, b) => {
      const ga = a.groupId ? (groupOrder.get(a.groupId) ?? 999) : 999;
      const gb = b.groupId ? (groupOrder.get(b.groupId) ?? 999) : 999;
      if (ga !== gb) return ga - gb;
      return 0;
    });
  }

  const sizes = new Map<string, { w: number; h: number }>();
  for (const n of nodes) sizes.set(n.id, measureNodeBox(n));

  const PADDING = 40;
  const LEVEL_GAP = isHorizontal ? 76 : 64;
  const NODE_GAP = isHorizontal ? 34 : 36;
  const GROUP_HEAD_PAD = 34;
  const GROUP_SIDE_PAD = 20;

  const sortedLevels = Array.from(byLevel.keys()).sort((a, b) => a - b);
  const levelMainSizes = new Map<number, number>();
  const levelCrossSizes = new Map<number, number>();

  for (const lvl of sortedLevels) {
    const list = byLevel.get(lvl)!;
    let mainMax = 0;
    let crossSum = 0;
    for (let i = 0; i < list.length; i++) {
      const sz = sizes.get(list[i]!.id)!;
      if (isHorizontal) {
        mainMax = Math.max(mainMax, sz.w);
        crossSum += sz.h + (i > 0 ? NODE_GAP : 0);
      } else {
        mainMax = Math.max(mainMax, sz.h);
        crossSum += sz.w + (i > 0 ? NODE_GAP : 0);
      }
    }
    levelMainSizes.set(lvl, mainMax);
    levelCrossSizes.set(lvl, crossSum);
  }

  const maxCrossSpan = Math.max(120, ...Array.from(levelCrossSizes.values()));
  const extraGroupHead = groups.length > 0 ? 24 : 0;
  const posMap = new Map<string, PositionedNode>();

  let mainCursor = PADDING + extraGroupHead;
  for (let li = 0; li < sortedLevels.length; li++) {
    const lvl = sortedLevels[li]!;
    const list = byLevel.get(lvl)!;
    const mainSz = levelMainSizes.get(lvl)!;
    const crossSz = levelCrossSizes.get(lvl)!;
    // Extra space if this level starts a subgraph
    const hasGroupStart = list.some((n, idx, arr) => {
      if (!n.groupId) return false;
      const prevLvl = li > 0 ? byLevel.get(sortedLevels[li - 1]!) ?? [] : [];
      return (
        !prevLvl.some((p) => p.groupId === n.groupId) &&
        arr.findIndex((x) => x.groupId === n.groupId) === idx
      );
    });
    if (li > 0 && hasGroupStart && !isHorizontal) {
      mainCursor += 22;
    }

    let crossCursor = PADDING + (maxCrossSpan - crossSz) / 2;
    for (const node of list) {
      const sz = sizes.get(node.id)!;
      const x = isHorizontal
        ? mainCursor + (mainSz - sz.w) / 2
        : crossCursor;
      const y = isHorizontal
        ? crossCursor
        : mainCursor + (mainSz - sz.h) / 2;
      posMap.set(node.id, { node, x, y, w: sz.w, h: sz.h });
      crossCursor += (isHorizontal ? sz.h : sz.w) + NODE_GAP;
    }
    mainCursor += mainSz + LEVEL_GAP;
  }

  // Compute group bounding boxes around member nodes
  const positionedGroups: PositionedGroup[] = [];
  const groupPosMap = new Map<string, PositionedBox>();
  for (const grp of groups) {
    const members = grp.nodeIds
      .map((id) => posMap.get(id))
      .filter((p): p is PositionedNode => Boolean(p));
    if (members.length === 0) continue;
    const minX = Math.min(...members.map((m) => m.x)) - GROUP_SIDE_PAD;
    const minY = Math.min(...members.map((m) => m.y)) - GROUP_HEAD_PAD;
    const maxX = Math.max(...members.map((m) => m.x + m.w)) + GROUP_SIDE_PAD;
    const maxY = Math.max(...members.map((m) => m.y + m.h)) + 18;
    const titleMinW = Math.round(estimateTextUnits(grp.label) * 7.5 + 36);
    const w = Math.max(maxX - minX, titleMinW);
    const h = maxY - minY;
    const box = { x: minX, y: minY, w, h };
    positionedGroups.push({ group: grp, ...box });
    groupPosMap.set(grp.id, box);
  }

  // Normalize negative coordinates if any group padding pushed past 0
  const allBoxes: PositionedBox[] = [
    ...posMap.values(),
    ...positionedGroups,
  ];
  const minAllX = Math.min(...allBoxes.map((b) => b.x), PADDING);
  const minAllY = Math.min(...allBoxes.map((b) => b.y), PADDING);
  const shiftX = minAllX < 24 ? 24 - minAllX : 0;
  const shiftY = minAllY < 24 ? 24 - minAllY : 0;
  if (shiftX !== 0 || shiftY !== 0) {
    for (const n of posMap.values()) {
      n.x += shiftX;
      n.y += shiftY;
    }
    for (const g of positionedGroups) {
      g.x += shiftX;
      g.y += shiftY;
      groupPosMap.set(g.group.id, g);
    }
  }

  // Route edges with smooth cubic Bezier curves
  const resolveBox = (id: string): PositionedBox | undefined =>
    posMap.get(id) ?? groupPosMap.get(id);

  const positionedEdges: PositionedEdge[] = [];
  for (const edge of edges) {
    const src = resolveBox(edge.from);
    const dst = resolveBox(edge.to);
    if (!src || !dst) continue;

    if (edge.from === edge.to) {
      const sx = src.x + src.w;
      const sy = src.y + src.h * 0.35;
      const tx = src.x + src.w;
      const ty = src.y + src.h * 0.72;
      const pathD = `M ${sx} ${sy} C ${sx + 44} ${sy - 20}, ${tx + 44} ${ty + 20}, ${tx} ${ty}`;
      positionedEdges.push({
        edge,
        pathD,
        sourceX: sx,
        sourceY: sy,
        targetX: tx,
        targetY: ty,
        labelX: sx + 38,
        labelY: (sy + ty) / 2,
      });
      continue;
    }

    const srcCx = src.x + src.w / 2;
    const srcCy = src.y + src.h / 2;
    const dstCx = dst.x + dst.w / 2;
    const dstCy = dst.y + dst.h / 2;

    let sx: number;
    let sy: number;
    let tx: number;
    let ty: number;
    let c1x: number;
    let c1y: number;
    let c2x: number;
    let c2y: number;

    if (isHorizontal || Math.abs(dstCx - srcCx) > Math.abs(dstCy - srcCy) * 1.4) {
      const goRight = dstCx >= srcCx;
      sx = goRight ? src.x + src.w : src.x;
      sy = srcCy;
      tx = goRight ? dst.x : dst.x + dst.w;
      ty = dstCy;
      const dx = Math.max(28, Math.abs(tx - sx) * 0.45);
      c1x = goRight ? sx + dx : sx - dx;
      c1y = sy;
      c2x = goRight ? tx - dx : tx + dx;
      c2y = ty;
    } else {
      const goDown = dstCy >= srcCy;
      sx = srcCx;
      sy = goDown ? src.y + src.h : src.y;
      tx = dstCx;
      ty = goDown ? dst.y : dst.y + dst.h;
      const dy = Math.max(26, Math.abs(ty - sy) * 0.45);
      c1x = sx;
      c1y = goDown ? sy + dy : sy - dy;
      c2x = tx;
      c2y = goDown ? ty - dy : ty + dy;
    }

    const pathD = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${tx} ${ty}`;
    positionedEdges.push({
      edge,
      pathD,
      sourceX: sx,
      sourceY: sy,
      targetX: tx,
      targetY: ty,
      labelX: (sx + tx) / 2,
      labelY: (sy + ty) / 2,
    });
  }

  const maxAllX = Math.max(
    ...[...posMap.values(), ...positionedGroups].map((b) => b.x + b.w),
    300,
  );
  const maxAllY = Math.max(
    ...[...posMap.values(), ...positionedGroups].map((b) => b.y + b.h),
    140,
  );

  return {
    width: Math.ceil(maxAllX + PADDING),
    height: Math.ceil(maxAllY + PADDING),
    nodes: Array.from(posMap.values()),
    groups: positionedGroups,
    edges: positionedEdges,
  };
}
