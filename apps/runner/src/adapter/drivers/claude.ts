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

/** 解析 Claude Code `--output-format stream-json` 单行 NDJSON 为统一事件 */
export function parseClaudeStreamLine(
  line: string,
  runId: string,
  state: DriverParseState,
): AgentStreamEvent[] {
  const obj = parseJsonLine(line);
  if (!obj) {
    return [];
  }

  const events: AgentStreamEvent[] = [];
  const sessionId = pickString(
    obj.session_id,
    obj.sessionId,
    obj.externalSessionId,
  );
  if (sessionId) {
    state.externalSessionId = sessionId;
  }

  const type = pickString(obj.type);

  if (
    type === "system" ||
    type === "init" ||
    type === "session_init"
  ) {
    const sid = sessionId ?? state.externalSessionId;
    if (sid) {
      ensureSessionInitEvent(events, runId, state, sid, obj);
    } else if (type === "init" || type === "session_init") {
      state.seenSessionInit = true;
      events.push(createStreamEvent(runId, "session_init", { payload: obj }));
    }
    return events;
  }

  if (type === "stream_event" && isRecord(obj.event)) {
    const ev = obj.event;
    const evType = pickString(ev.type);
    if (evType === "message_start") {
      state.seenTextDelta = false;
      return events;
    }
    if (evType === "content_block_start" && isRecord(ev.content_block)) {
      const block = ev.content_block;
      if (block.type === "tool_use") {
        events.push(
          createStreamEvent(runId, "tool_use", {
            toolName: pickString(block.name),
            toolCallId: pickString(block.id),
            payload: isRecord(block.input) ? { input: block.input } : undefined,
          }),
        );
      }
      return events;
    }
    if (evType === "content_block_delta" && isRecord(ev.delta)) {
      const delta = ev.delta;
      const deltaType = pickString(delta.type);
      if (deltaType === "text_delta" && typeof delta.text === "string") {
        state.seenTextDelta = true;
        events.push(
          createStreamEvent(runId, "assistant_delta", {
            text: delta.text,
            externalSessionId: state.externalSessionId,
          }),
        );
      } else if (
        deltaType === "thinking_delta" &&
        typeof delta.thinking === "string"
      ) {
        events.push(
          createStreamEvent(runId, "thinking_summary", {
            text: delta.thinking,
            externalSessionId: state.externalSessionId,
          }),
        );
      }
      return events;
    }
    return events;
  }

  if (type === "assistant") {
    const messageContent = isRecord(obj.message)
      ? obj.message.content
      : obj.content;
    if (typeof messageContent === "string") {
      if (!state.seenTextDelta && messageContent.length > 0) {
        events.push(
          createStreamEvent(runId, "assistant_delta", {
            text: messageContent,
            externalSessionId: state.externalSessionId,
          }),
        );
      }
      return events;
    }

    if (Array.isArray(messageContent)) {
      for (const rawBlock of messageContent) {
        if (!isRecord(rawBlock)) {
          continue;
        }
        const blockType = pickString(rawBlock.type);
        if (blockType === "thinking") {
          const thinkingText = pickString(rawBlock.thinking, rawBlock.text);
          if (thinkingText) {
            events.push(
              createStreamEvent(runId, "thinking_summary", {
                text: thinkingText,
                externalSessionId: state.externalSessionId,
              }),
            );
          }
        } else if (blockType === "tool_use") {
          events.push(
            createStreamEvent(runId, "tool_use", {
              toolName: pickString(rawBlock.name),
              toolCallId: pickString(rawBlock.id),
              externalSessionId: state.externalSessionId,
              payload: isRecord(rawBlock.input)
                ? { input: rawBlock.input }
                : undefined,
            }),
          );
        } else if (blockType === "text") {
          const text = pickString(rawBlock.text);
          if (text && !state.seenTextDelta) {
            events.push(
              createStreamEvent(runId, "assistant_delta", {
                text,
                externalSessionId: state.externalSessionId,
              }),
            );
          }
        }
      }
    }
    return events;
  }

  if (type === "user") {
    const messageContent = isRecord(obj.message)
      ? obj.message.content
      : obj.content;
    if (Array.isArray(messageContent)) {
      for (const rawBlock of messageContent) {
        if (!isRecord(rawBlock) || rawBlock.type !== "tool_result") {
          continue;
        }
        const resultText = extractTextContent(rawBlock.content);
        events.push(
          createStreamEvent(runId, "tool_result", {
            toolCallId: pickString(rawBlock.tool_use_id, rawBlock.id),
            text: resultText || undefined,
            externalSessionId: state.externalSessionId,
            payload: {
              isError: Boolean(rawBlock.is_error),
            },
          }),
        );
      }
    }
    return events;
  }

  if (type === "result" || type === "turn_done") {
    state.seenTextDelta = false;
    state.emittedTurnDone = true;
    events.push(
      createStreamEvent(runId, "turn_done", {
        text: pickString(obj.result, obj.text),
        externalSessionId: state.externalSessionId,
        payload: {
          subtype: obj.subtype,
          isError: Boolean(obj.is_error),
          totalCostUsd: obj.total_cost_usd,
          durationMs: obj.duration_ms,
          numTurns: obj.num_turns,
        },
      }),
    );
    return events;
  }

  return events;
}

/** Claude Code CLI 驱动（支持一次性 -p 与双向 stream-json 热常驻） */
export class ClaudeDriver implements CliDriver {
  readonly name = "claude";
  readonly displayName = "Claude Code";
  readonly defaultBin = "claude";
  readonly supportsBidirectionalStream = true;
  readonly supportsMcpConfig = true;

  buildInvocation(ctx: CliDriverBuildContext): CliInvocation {
    const commonFlags: string[] = [];
    if (ctx.isResume && ctx.externalSessionId) {
      commonFlags.push("--resume", ctx.externalSessionId);
    }
    if (ctx.mcpConfigPath) {
      commonFlags.push("--mcp-config", ctx.mcpConfigPath);
    }
    if (ctx.model) {
      commonFlags.push("--model", ctx.model);
    }
    if (ctx.systemPrompt) {
      commonFlags.push("--append-system-prompt", ctx.systemPrompt);
    }

    const useBidirectional = ctx.preferBidirectional !== false;
    if (useBidirectional) {
      return {
        args: [
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
          "--verbose",
          ...commonFlags,
        ],
        stdinPayload: this.formatStdinTurn({
          prompt: ctx.prompt,
          externalSessionId: ctx.externalSessionId,
          runId: ctx.runId,
        }),
        keepStdinOpen: true,
        bidirectional: true,
      };
    }

    return {
      args: [
        "-p",
        ctx.prompt,
        "--output-format",
        "stream-json",
        "--verbose",
        ...commonFlags,
      ],
      keepStdinOpen: false,
      bidirectional: false,
    };
  }

  formatStdinTurn(ctx: {
    prompt: string;
    externalSessionId?: string | null;
    runId: string;
  }): string {
    const payload: Record<string, unknown> = {
      type: "user",
      message: {
        role: "user",
        content: ctx.prompt,
      },
    };
    if (ctx.externalSessionId) {
      payload.session_id = ctx.externalSessionId;
    }
    return `${JSON.stringify(payload)}\n`;
  }

  parseStdoutLine(
    line: string,
    runId: string,
    state: DriverParseState,
  ): AgentStreamEvent[] {
    return parseClaudeStreamLine(line, runId, state);
  }
}
