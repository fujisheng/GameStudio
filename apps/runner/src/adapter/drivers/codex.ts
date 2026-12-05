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

/** 解析 OpenAI Codex CLI (`codex exec --json`) 单行 JSONL 事件 */
export function parseCodexStreamLine(
  line: string,
  runId: string,
  state: DriverParseState,
): AgentStreamEvent[] {
  const obj = parseJsonLine(line);
  if (!obj) {
    return [];
  }

  const events: AgentStreamEvent[] = [];
  const type = pickString(obj.type);

  const maybeSid = pickString(
    obj.thread_id,
    obj.session_id,
    obj.sessionId,
    obj.externalSessionId,
  );
  if (maybeSid) {
    state.externalSessionId = maybeSid;
  }

  if (
    type === "thread.started" ||
    type === "session" ||
    type === "session.started" ||
    type === "session_init"
  ) {
    const sid = maybeSid ?? pickString(obj.id);
    ensureSessionInitEvent(events, runId, state, sid, obj);
    return events;
  }

  if (
    (type === "item.started" ||
      type === "item.completed" ||
      type === "item.updated") &&
    isRecord(obj.item)
  ) {
    const item = obj.item;
    const itemType = pickString(item.type);

    if (itemType === "reasoning") {
      const text = extractTextContent(item.text ?? item.summary ?? item.content);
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
      itemType === "agent_message" ||
      itemType === "message" ||
      itemType === "assistant_message"
    ) {
      const deltaText = pickString(item.delta);
      if (deltaText) {
        state.seenTextDelta = true;
        events.push(
          createStreamEvent(runId, "assistant_delta", {
            text: deltaText,
            externalSessionId: state.externalSessionId,
          }),
        );
        return events;
      }

      const fullText = extractTextContent(item.text ?? item.content);
      if (fullText && (!state.seenTextDelta || type === "item.completed")) {
        if (type === "item.completed" && state.seenTextDelta) {
          return events;
        }
        events.push(
          createStreamEvent(runId, "assistant_delta", {
            text: fullText,
            externalSessionId: state.externalSessionId,
          }),
        );
      }
      return events;
    }

    if (
      itemType === "command_execution" ||
      itemType === "mcp_tool_call" ||
      itemType === "tool_call" ||
      itemType === "function_call"
    ) {
      const toolName = pickString(
        item.tool,
        item.name,
        item.command,
        itemType,
      );
      const toolCallId = pickString(item.id, item.call_id);
      const status = pickString(item.status);
      if (type === "item.started" || status === "in_progress") {
        events.push(
          createStreamEvent(runId, "tool_use", {
            toolName,
            toolCallId,
            externalSessionId: state.externalSessionId,
            payload: item,
          }),
        );
      } else {
        const output =
          pickString(item.aggregated_output, item.output, item.error) ??
          (extractTextContent(item.result) || undefined);
        events.push(
          createStreamEvent(runId, "tool_result", {
            toolName,
            toolCallId,
            text: output,
            externalSessionId: state.externalSessionId,
            payload: item,
          }),
        );
      }
      return events;
    }

    return events;
  }

  if (
    type === "response.output_text.delta" ||
    type === "assistant_delta" ||
    type === "message.delta"
  ) {
    const delta = pickString(obj.delta, obj.text);
    if (delta) {
      state.seenTextDelta = true;
      events.push(
        createStreamEvent(runId, "assistant_delta", {
          text: delta,
          externalSessionId: state.externalSessionId,
        }),
      );
    }
    return events;
  }

  if (type === "reasoning" || type === "thinking" || type === "thinking_summary") {
    const text = extractTextContent(obj.text ?? obj.summary ?? obj.delta);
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

  if (type === "tool_use" || type === "tool_call") {
    events.push(
      createStreamEvent(runId, "tool_use", {
        toolName: pickString(obj.tool, obj.name),
        toolCallId: pickString(obj.call_id, obj.id),
        externalSessionId: state.externalSessionId,
        payload: obj,
      }),
    );
    return events;
  }

  if (type === "tool_result") {
    events.push(
      createStreamEvent(runId, "tool_result", {
        toolName: pickString(obj.tool, obj.name),
        toolCallId: pickString(obj.call_id, obj.id),
        text: pickString(obj.output, obj.text) || undefined,
        externalSessionId: state.externalSessionId,
        payload: obj,
      }),
    );
    return events;
  }

  if (
    type === "turn.completed" ||
    type === "turn.failed" ||
    type === "turn_done" ||
    type === "done"
  ) {
    state.seenTextDelta = false;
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

/** OpenAI Codex CLI 驱动 */
export class CodexDriver implements CliDriver {
  readonly name = "codex";
  readonly displayName = "OpenAI Codex CLI";
  readonly defaultBin = "codex";
  readonly supportsBidirectionalStream = false;
  readonly supportsMcpConfig = false;

  buildInvocation(ctx: CliDriverBuildContext): CliInvocation {
    const modelArgs = ctx.model ? ["--model", ctx.model] : [];
    if (ctx.isResume && ctx.externalSessionId) {
      return {
        args: [
          "exec",
          "resume",
          ctx.externalSessionId,
          ctx.prompt,
          "--json",
          ...modelArgs,
        ],
        keepStdinOpen: false,
        bidirectional: false,
      };
    }

    return {
      args: ["exec", "--json", ...modelArgs, ctx.prompt],
      keepStdinOpen: false,
      bidirectional: false,
    };
  }

  parseStdoutLine(
    line: string,
    runId: string,
    state: DriverParseState,
  ): AgentStreamEvent[] {
    return parseCodexStreamLine(line, runId, state);
  }
}
