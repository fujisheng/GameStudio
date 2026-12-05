import type { TranscriptEventKind } from "@gamestudio/protocol";
import type { AgentStreamEvent, DriverParseState } from "../types.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 安全解析单行 JSON 对象；非 JSON 或非对象返回 null */
export function parseJsonLine(line: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function pickString(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.length > 0) {
      return candidate;
    }
  }
  return undefined;
}

/** 从字符串或嵌套内容块数组中提取纯文本 */
export function extractTextContent(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const item of value) {
      const text = extractTextContent(item);
      if (text) {
        parts.push(text);
      }
    }
    return parts.join("");
  }
  if (isRecord(value)) {
    if (typeof value.text === "string") {
      return value.text;
    }
    if (typeof value.thinking === "string") {
      return value.thinking;
    }
    if ("content" in value) {
      return extractTextContent(value.content);
    }
  }
  return "";
}

export function createStreamEvent(
  runId: string,
  eventKind: TranscriptEventKind,
  fields: Omit<AgentStreamEvent, "runId" | "eventKind" | "ts"> = {},
): AgentStreamEvent {
  return {
    runId,
    eventKind,
    ...fields,
    ts: Date.now(),
  };
}

/** 首次捕获外部会话 ID 时自动发射 session_init 并持久化状态 */
export function ensureSessionInitEvent(
  events: AgentStreamEvent[],
  runId: string,
  state: DriverParseState,
  sessionId: string | undefined,
  payload?: Record<string, unknown>,
): void {
  if (!sessionId) {
    return;
  }
  state.externalSessionId = sessionId;
  if (!state.seenSessionInit) {
    state.seenSessionInit = true;
    events.push(
      createStreamEvent(runId, "session_init", {
        externalSessionId: sessionId,
        ...(payload ? { payload } : {}),
      }),
    );
  }
}
