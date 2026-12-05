import type {
  AgentStreamEvent,
  CliDriver,
  CliDriverBuildContext,
  CliInvocation,
  DriverParseState,
} from "../types.js";
import {
  createStreamEvent,
  ensureSessionInitEvent,
  extractTextContent,
  isRecord,
  parseJsonLine,
  pickString,
} from "./helpers.js";

/** 解析 OpenCode (`opencode run --format json`) 单行 JSONL 事件 */
export function parseOpenCodeStreamLine(
  line: string,
  runId: string,
  state: DriverParseState,
): AgentStreamEvent[] {
  const obj = parseJsonLine(line);
  if (!obj) {
    return [];
  }

  const events: AgentStreamEvent[] = [];
  const part = isRecord(obj.part) ? obj.part : undefined;
  const sid = pickString(
    obj.sessionID,
    obj.sessionId,
    obj.session_id,
    obj.externalSessionId,
    part?.sessionID,
    part?.sessionId,
  );
  ensureSessionInitEvent(events, runId, state, sid, obj);

  const type = pickString(obj.type);
  const partType = pickString(part?.type);

  if (
    type === "session" ||
    type === "session.created" ||
    type === "session_init"
  ) {
    if (!sid) {
      const fallbackSid = pickString(obj.id);
      ensureSessionInitEvent(events, runId, state, fallbackSid, obj);
    }
    return events;
  }

  if (
    type === "reasoning" ||
    type === "thinking_summary" ||
    partType === "reasoning"
  ) {
    const text = extractTextContent(part?.text ?? obj.text ?? obj.delta);
    if (text) {
      events.push(
        createStreamEvent(runId, "thinking_summary", {
          text,
          externalSessionId: state.externalSessionId,
        }),
      );
    }
    return events;
  }

  if (
    type === "text" ||
    type === "assistant_delta" ||
    (type === "message.part.updated" && partType === "text")
  ) {
    const text = extractTextContent(part?.text ?? obj.text ?? obj.delta);
    if (text) {
      events.push(
        createStreamEvent(runId, "assistant_delta", {
          text,
          externalSessionId: state.externalSessionId,
        }),
      );
    }
    return events;
  }

  if (
    type === "tool_use" ||
    type === "tool" ||
    (type === "message.part.updated" && partType === "tool")
  ) {
    const toolName = pickString(part?.tool, obj.tool, part?.name, obj.name);
    const toolCallId = pickString(
      part?.callID,
      part?.id,
      obj.callID,
      obj.id,
    );
    const toolState = isRecord(part?.state) ? part.state : undefined;
    const status = pickString(toolState?.status);

    if (status === "completed" || status === "error") {
      const text =
        pickString(toolState?.output, toolState?.error) ??
        (extractTextContent(toolState?.output) || undefined);
      events.push(
        createStreamEvent(runId, "tool_result", {
          toolName,
          toolCallId,
          text,
          externalSessionId: state.externalSessionId,
          payload: toolState,
        }),
      );
    } else {
      events.push(
        createStreamEvent(runId, "tool_use", {
          toolName,
          toolCallId,
          externalSessionId: state.externalSessionId,
          payload: isRecord(toolState?.input)
            ? { input: toolState.input }
            : obj,
        }),
      );
    }
    return events;
  }

  if (type === "tool_result") {
    events.push(
      createStreamEvent(runId, "tool_result", {
        toolName: pickString(part?.tool, obj.tool, obj.name),
        toolCallId: pickString(part?.callID, obj.callID, obj.id),
        text: pickString(part?.output, obj.output, obj.text),
        externalSessionId: state.externalSessionId,
        payload: obj,
      }),
    );
    return events;
  }

  if (type === "step_finish") {
    const reason = pickString(part?.reason, obj.reason);
    if (!reason || reason === "stop" || reason === "end_turn") {
      state.emittedTurnDone = true;
      events.push(
        createStreamEvent(runId, "turn_done", {
          externalSessionId: state.externalSessionId,
          payload: obj,
        }),
      );
    }
    return events;
  }

  if (type === "session.idle" || type === "turn_done" || type === "done") {
    state.emittedTurnDone = true;
    events.push(
      createStreamEvent(runId, "turn_done", {
        externalSessionId: state.externalSessionId,
        text: pickString(obj.text, obj.result),
        payload: obj,
      }),
    );
    return events;
  }

  return events;
}

/** OpenCode CLI 驱动（兼容 opencode / opencode2） */
export class OpenCodeDriver implements CliDriver {
  readonly name: string;
  readonly displayName: string;
  readonly defaultBin: string;
  readonly supportsBidirectionalStream = false;
  readonly supportsMcpConfig = false;

  constructor(name = "opencode") {
    this.name = name;
    this.displayName = name === "opencode2" ? "OpenCode 2" : "OpenCode";
    this.defaultBin = name;
  }

  buildInvocation(ctx: CliDriverBuildContext): CliInvocation {
    const args = ["run", "--format", "json"];
    if (ctx.isResume && ctx.externalSessionId) {
      args.push("--session", ctx.externalSessionId);
    }
    if (ctx.model) {
      args.push("--model", ctx.model);
    }
    args.push(ctx.prompt);

    return {
      args,
      keepStdinOpen: false,
      bidirectional: false,
    };
  }

  parseStdoutLine(
    line: string,
    runId: string,
    state: DriverParseState,
  ): AgentStreamEvent[] {
    return parseOpenCodeStreamLine(line, runId, state);
  }
}
