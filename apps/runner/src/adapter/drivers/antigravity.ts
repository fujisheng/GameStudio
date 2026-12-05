import type { TranscriptEventKind } from "@gamestudio/protocol";
import type { CliTemplate } from "../../config.js";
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

/** 可配置流式 CLI 模板配置（兼容 config.CliTemplate 与简洁扩展字段） */
export interface CliTemplateConfig {
  name?: string;
  displayName?: string;
  bin: string;
  args?: string[];
  startArgs?: string[];
  resumeArgs?: string[];
  streamFormat?: "jsonl" | "text";
  env?: Record<string, string>;
  bidirectional?: boolean;
  supportsBidirectionalStream?: boolean;
}

const VALID_EVENT_KINDS = new Set<TranscriptEventKind>([
  "session_init",
  "thinking_summary",
  "assistant_delta",
  "tool_use",
  "tool_result",
  "turn_done",
]);

function applyTemplatePlaceholders(
  rawArgs: string[],
  ctx: CliDriverBuildContext,
): { args: string[]; usedPromptPlaceholder: boolean } {
  let usedPromptPlaceholder = false;
  const sessionId = ctx.externalSessionId ?? "";
  const modelValue = ctx.model?.trim() ?? "";
  const hasModel = modelValue.length > 0;
  const replacements: Record<string, string> = {
    "{{prompt}}": ctx.prompt,
    "{{sessionId}}": sessionId,
    "{{externalSessionId}}": sessionId,
    "{{runId}}": ctx.runId,
    "{{model}}": modelValue,
    "{{cwd}}": ctx.cwd,
    "{{briefPath}}": ctx.briefPath,
    "{{skillsDir}}": ctx.skillsDir,
    "{{mcpConfigPath}}": ctx.mcpConfigPath,
  };

  const args: string[] = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i]!;
    if (!hasModel) {
      if (
        arg.startsWith("-") &&
        !arg.includes("=") &&
        rawArgs[i + 1]?.trim() === "{{model}}"
      ) {
        i += 1;
        continue;
      }
      if (arg.includes("{{model}}")) {
        continue;
      }
    }

    let next = arg;
    if (next.includes("{{prompt}}")) {
      usedPromptPlaceholder = true;
    }
    for (const [token, value] of Object.entries(replacements)) {
      if (next.includes(token)) {
        next = next.split(token).join(value);
      }
    }
    args.push(next);
  }

  return { args, usedPromptPlaceholder };
}

/** 解析通用流式 CLI 输出：支持 JSONL 事件映射与纯文本行兜底 */
export function parseAntigravityStreamLine(
  line: string,
  runId: string,
  state: DriverParseState,
  streamFormat: "jsonl" | "text" = "jsonl",
): AgentStreamEvent[] {
  if (streamFormat === "text") {
    return line.length > 0
      ? [createStreamEvent(runId, "assistant_delta", { text: line })]
      : [];
  }

  const obj = parseJsonLine(line);
  if (!obj) {
    return line.length > 0
      ? [
          createStreamEvent(runId, "assistant_delta", {
            text: line,
            externalSessionId: state.externalSessionId,
          }),
        ]
      : [];
  }

  const events: AgentStreamEvent[] = [];
  const sid = pickString(
    obj.externalSessionId,
    obj.session_id,
    obj.sessionId,
    obj.sessionID,
  );
  if (sid) {
    state.externalSessionId = sid;
  }

  const explicitKind = pickString(obj.eventKind);
  if (
    explicitKind &&
    VALID_EVENT_KINDS.has(explicitKind as TranscriptEventKind)
  ) {
    const kind = explicitKind as TranscriptEventKind;
    if (kind === "session_init") {
      ensureSessionInitEvent(events, runId, state, sid, obj);
      if (!sid) {
        state.seenSessionInit = true;
        events.push(createStreamEvent(runId, "session_init", { payload: obj }));
      }
      return events;
    }
    if (kind === "turn_done") {
      state.emittedTurnDone = true;
    }
    events.push(
      createStreamEvent(runId, kind, {
        text: pickString(obj.text, obj.result, obj.delta),
        toolName: pickString(obj.toolName, obj.tool, obj.name),
        toolCallId: pickString(obj.toolCallId, obj.callId, obj.id),
        externalSessionId: state.externalSessionId,
        payload: isRecord(obj.payload) ? obj.payload : undefined,
      }),
    );
    return events;
  }

  const type = pickString(obj.type);
  if (
    type === "session_init" ||
    type === "init" ||
    type === "session" ||
    type === "system"
  ) {
    if (sid) {
      ensureSessionInitEvent(events, runId, state, sid, obj);
    } else {
      state.seenSessionInit = true;
      events.push(createStreamEvent(runId, "session_init", { payload: obj }));
    }
    return events;
  }

  if (type === "thinking" || type === "reasoning" || type === "thinking_summary") {
    const text = extractTextContent(obj.text ?? obj.thinking ?? obj.delta);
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
        toolName: pickString(obj.toolName, obj.tool, obj.name),
        toolCallId: pickString(obj.toolCallId, obj.callId, obj.id),
        externalSessionId: state.externalSessionId,
        payload: obj,
      }),
    );
    return events;
  }

  if (type === "tool_result") {
    events.push(
      createStreamEvent(runId, "tool_result", {
        toolName: pickString(obj.toolName, obj.tool, obj.name),
        toolCallId: pickString(obj.toolCallId, obj.callId, obj.id),
        text: pickString(obj.text, obj.output) || undefined,
        externalSessionId: state.externalSessionId,
        payload: obj,
      }),
    );
    return events;
  }

  if (type === "turn_done" || type === "result" || type === "done") {
    state.emittedTurnDone = true;
    events.push(
      createStreamEvent(runId, "turn_done", {
        text: pickString(obj.text, obj.result),
        externalSessionId: state.externalSessionId,
        payload: obj,
      }),
    );
    return events;
  }

  const text = extractTextContent(
    obj.delta ?? obj.text ?? obj.message ?? obj.content,
  );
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

/** Antigravity 及任意可配置 CliTemplate 流式驱动 */
export class AntigravityDriver implements CliDriver {
  readonly name: string;
  readonly displayName: string;
  readonly defaultBin: string;
  readonly supportsBidirectionalStream: boolean;
  readonly supportsMcpConfig = false;

  private readonly template?: CliTemplateConfig;
  private readonly streamFormat: "jsonl" | "text";

  constructor(template?: CliTemplateConfig | CliTemplate, name = "antigravity") {
    this.template = template;
    this.name =
      (template && "name" in template && template.name) || name;
    this.displayName =
      (template && "displayName" in template && template.displayName) ||
      (this.name === "antigravity" ? "Antigravity CLI" : this.name);
    this.defaultBin = template?.bin || this.name;
    this.supportsBidirectionalStream = Boolean(
      (template &&
        "supportsBidirectionalStream" in template &&
        template.supportsBidirectionalStream) ??
        template?.bidirectional ??
        false,
    );
    this.streamFormat = template?.streamFormat ?? "jsonl";
  }

  buildInvocation(ctx: CliDriverBuildContext): CliInvocation {
    const useBidirectional =
      this.supportsBidirectionalStream && ctx.preferBidirectional !== false;

    const configuredStart =
      this.template && "args" in this.template && this.template.args
        ? this.template.args
        : this.template?.startArgs;

    let args: string[];
    if (this.template) {
      const rawTemplateArgs =
        ctx.isResume && ctx.externalSessionId && this.template.resumeArgs
          ? this.template.resumeArgs
          : configuredStart ?? [];
      const substituted = applyTemplatePlaceholders(rawTemplateArgs, ctx);
      args = substituted.args;

      if (
        ctx.isResume &&
        ctx.externalSessionId &&
        !this.template.resumeArgs &&
        !rawTemplateArgs.some(
          (a) =>
            a.includes("{{sessionId}}") ||
            a.includes("{{externalSessionId}}"),
        )
      ) {
        args.push("--resume", ctx.externalSessionId);
      }

      if (!useBidirectional && !substituted.usedPromptPlaceholder) {
        args.push(ctx.prompt);
      }
    } else {
      args = ["run", "--json"];
      if (ctx.isResume && ctx.externalSessionId) {
        args.push("--resume", ctx.externalSessionId);
      }
      if (ctx.model?.trim()) {
        args.push("--model", ctx.model.trim());
      }
      if (!useBidirectional) {
        args.push(ctx.prompt);
      }
    }

    const extraEnv =
      this.template?.env && Object.keys(this.template.env).length > 0
        ? { ...this.template.env }
        : undefined;

    if (useBidirectional) {
      return {
        args,
        stdinPayload: this.formatStdinTurn({
          prompt: ctx.prompt,
          externalSessionId: ctx.externalSessionId,
          runId: ctx.runId,
        }),
        keepStdinOpen: true,
        bidirectional: true,
        extraEnv,
      };
    }

    return {
      args,
      keepStdinOpen: false,
      bidirectional: false,
      extraEnv,
    };
  }

  formatStdinTurn(ctx: {
    prompt: string;
    externalSessionId?: string | null;
    runId: string;
  }): string {
    return `${JSON.stringify({
      type: "user",
      runId: ctx.runId,
      sessionId: ctx.externalSessionId ?? undefined,
      prompt: ctx.prompt,
    })}\n`;
  }

  parseStdoutLine(
    line: string,
    runId: string,
    state: DriverParseState,
  ): AgentStreamEvent[] {
    return parseAntigravityStreamLine(line, runId, state, this.streamFormat);
  }
}

/** 根据 RunnerConfig cliTemplates 条目构建驱动实例 */
export function createTemplateDriver(
  agentId: string,
  template: CliTemplate | CliTemplateConfig,
): CliDriver {
  return new AntigravityDriver(template, agentId);
}
