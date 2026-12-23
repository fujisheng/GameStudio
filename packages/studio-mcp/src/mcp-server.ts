#!/usr/bin/env node
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  McpToolInputSchemas,
  McpToolNameSchema,
  type McpToolName,
} from "@gamestudio/protocol";
import { BridgeClient } from "./bridge-client.js";
import { OrgHttpClient } from "./org-client.js";
import { formatZodIssues, zodToJsonSchema } from "./schema-to-json.js";

/** 13 个标准 studio-mcp 工具的语义与行为说明 */
export const MCP_TOOL_DESCRIPTIONS: Record<McpToolName, string> = {
  studio_get_task_context:
    "拉取当前任务需求、验收标准、所属项目规范、上游依赖产物摘要与未闭环反馈（缺省 runId 自动取自 STUDIO_RUN_ID）。",
  studio_update_progress:
    "更新看板任务实时进度百分比（0–100）、阶段与一句话状态摘要，广播至 Web/手机端。",
  studio_create_subtask:
    "在当前项目下拆解创建子任务并建立 DAG 依赖边（含环检测），就绪后自动排队派发给目标角色或成员。",
  studio_list_subtasks:
    "查询子任务或同级任务的实时状态、负责人、产物与阻塞原因。",
  studio_complete_task:
    "显式宣告任务完成；普通任务流转至 done 并触发下游 DAG，主控拆解设 handoffToChildren=true 时仅结束当前拆解 Run。",
  studio_fail_task:
    "显式宣告执行失败，将任务置为 blocked 并自动生成 tool_or_env_error 卡点告警。",
  studio_ask_member:
    "向目标成员、角色或任务发起结构化提问；当 blocking=true 返回后应立即让出回合等待对方回复唤醒（受 3 轮防循环约束）。",
  studio_reply_message:
    "回复结构化提问消息并附带产物引用，自动唤醒等待中的提问方（若为 consultation Run 将随后回收）。",
  studio_report_blocker:
    "主动上报结构化卡点并将任务置为 blocked，立即推送至制作人或负责人收件箱。",
  studio_request_gate:
    "将任务置为 in_review 并创建富媒体审批闸门等待裁决，依据 onApprove 决定通过后完结任务或唤醒续作。",
  studio_acquire_lock:
    "动态申请 project 或 host 级独占/池化资源锁；短等待内未取得则返回 queued 并置为 waiting_lock，应立即让出回合等待唤醒。",
  studio_release_lock:
    "显式释放已持有的资源锁并归还 leaseToken，服务端立即唤醒排队中的下一任务。",
  studio_upload_artifact:
    "通过本地 Runner 桥流式上传本机产物文件/目录或登记 build_link，返回持久化 artifactId。",
};

export interface McpStdioServerOptions {
  defaultRunId?: string;
  serverName?: string;
  serverVersion?: string;
  enableOrgTools?: boolean;
  orgClient?: OrgHttpClient;
  onError?: (err: unknown) => void;
}

export const GSORG_MCP_TOOL_SPECS: ReadonlyArray<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}> = [
  { name: "org_members", description: "列出项目成员或工作室跨项目共享成员目录。", inputSchema: { type: "object", properties: { projectId: { type: "string" }, studioSharedOnly: { type: "boolean" } } } },
  { name: "org_send", description: "通过认证桥接向项目成员/@发送结构化消息。", inputSchema: { type: "object", required: ["projectId", "bodyMd"], properties: { projectId: { type: "string" }, to: { type: "array", items: { type: "string" } }, msgType: { type: "string" }, subject: { type: "string" }, bodyMd: { type: "string" }, workItemId: { type: "string" } } } },
  { name: "org_inbox", description: "拉取当前身份的待办、决策卡与 @ 未读投递。", inputSchema: { type: "object", properties: { includeRead: { type: "boolean" } } } },
  { name: "org_item_list", description: "查询项目 Work Items 列表。", inputSchema: { type: "object", required: ["projectId"], properties: { projectId: { type: "string" }, status: { type: "string" }, q: { type: "string" } } } },
  { name: "org_item_show", description: "读取单个 Work Item 详情。", inputSchema: { type: "object", required: ["projectId", "itemId"], properties: { projectId: { type: "string" }, itemId: { type: "string" } } } },
  { name: "org_item_add", description: "创建新的 Work Item 承诺。", inputSchema: { type: "object", required: ["projectId", "title"], properties: { projectId: { type: "string" }, title: { type: "string" }, doneMeans: { type: "string" }, descriptionMd: { type: "string" }, priority: { type: "string" } } } },
  { name: "org_item_set", description: "流转 Work Item 状态或更新核心字段。", inputSchema: { type: "object", required: ["projectId", "itemId", "expectedVersion"], properties: { projectId: { type: "string" }, itemId: { type: "string" }, expectedVersion: { type: "integer" }, status: { type: "string" }, reason: { type: "string" } } } },
  { name: "org_persona_show", description: "只读查看成员人设档案。", inputSchema: { type: "object", required: ["projectId", "memberId"], properties: { projectId: { type: "string" }, memberId: { type: "string" } } } },
  { name: "org_templates_list", description: "列出可用的成员模板。", inputSchema: { type: "object", properties: { projectId: { type: "string" } } } },
  { name: "org_automations_list", description: "列出项目成员自动化与等待规则。", inputSchema: { type: "object", required: ["projectId"], properties: { projectId: { type: "string" } } } },
  { name: "org_channels_list", description: "列出外部渠道绑定（密钥已脱敏）。", inputSchema: { type: "object", properties: { projectId: { type: "string" } } } },
  { name: "org_bridge_send", description: "通过 /api/org/bridge/send 发送跨端桥接消息。", inputSchema: { type: "object", required: ["projectId", "bodyMd"], properties: { projectId: { type: "string" }, to: { type: "array", items: { type: "string" } }, msgType: { type: "string" }, subject: { type: "string" }, bodyMd: { type: "string" }, idempotencyKey: { type: "string" } } } },
  { name: "org_bridge_poll", description: "轮询未读桥接投递消息。", inputSchema: { type: "object", properties: { projectId: { type: "string" }, since: { type: "integer" }, limit: { type: "integer" } } } },
];

const GSORG_TOOL_NAME_SET = new Set(GSORG_MCP_TOOL_SPECS.map((t) => t.name));

async function invokeGsorgMcpTool(
  orgClient: OrgHttpClient,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const pid = typeof args.projectId === "string" ? args.projectId : undefined;
  switch (name) {
    case "org_members":
      return args.studioSharedOnly || !pid
        ? orgClient.request("GET", "/api/org/studio-members", {
            query: { sharedOnly: Boolean(args.studioSharedOnly) },
          })
        : orgClient.request("GET", `/api/projects/${pid}/org/members`);
    case "org_send":
    case "org_bridge_send":
      return orgClient.request("POST", "/api/org/bridge/send", { body: args });
    case "org_inbox":
      return orgClient.request("GET", "/api/org/inbox", {
        query: { includeRead: Boolean(args.includeRead) },
      });
    case "org_item_list":
      return orgClient.request("GET", `/api/projects/${orgClient.resolveProjectId(pid)}/work-items`, {
        query: {
          status: typeof args.status === "string" ? args.status : undefined,
          q: typeof args.q === "string" ? args.q : undefined,
        },
      });
    case "org_item_show":
      return orgClient.request(
        "GET",
        `/api/projects/${orgClient.resolveProjectId(pid)}/work-items/${String(args.itemId)}`,
      );
    case "org_item_add":
      return orgClient.request("POST", `/api/projects/${orgClient.resolveProjectId(pid)}/work-items`, {
        body: args,
      });
    case "org_item_set": {
      const resolvedPid = orgClient.resolveProjectId(pid);
      const itemId = String(args.itemId);
      if (typeof args.status === "string") {
        return orgClient.request("POST", `/api/projects/${resolvedPid}/work-items/${itemId}/transition`, {
          body: {
            toStatus: args.status,
            expectedVersion: args.expectedVersion,
            reason: args.reason,
          },
        });
      }
      return orgClient.request("PATCH", `/api/projects/${resolvedPid}/work-items/${itemId}`, {
        body: args,
      });
    }
    case "org_persona_show":
      return orgClient.request(
        "GET",
        `/api/projects/${orgClient.resolveProjectId(pid)}/members/${String(args.memberId)}/profile`,
      );
    case "org_templates_list":
      return orgClient.request("GET", "/api/member-templates", { query: { projectId: pid } });
    case "org_automations_list":
      return orgClient.request(
        "GET",
        `/api/projects/${orgClient.resolveProjectId(pid)}/org/automations`,
      );
    case "org_channels_list":
      return orgClient.request("GET", "/api/org/channels", { query: { projectId: pid } });
    case "org_bridge_poll":
      return orgClient.request("GET", "/api/org/bridge/poll", {
        query: {
          projectId: pid,
          since: typeof args.since === "number" ? args.since : undefined,
          limit: typeof args.limit === "number" ? args.limit : undefined,
        },
      });
    default:
      throw new Error(`Unsupported gsorg MCP tool: ${name}`);
  }
}

export interface McpStdioServerHandle {
  close: () => void;
  closed: Promise<void>;
}

type FrameMode = "ndjson" | "content-length";

interface ParsedFrame {
  rawText: string;
  framing: FrameMode;
  consumedBytes: number;
}

class JsonRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = "JsonRpcError";
  }
}

/** 校验当前模块是否作为 CLI 入口直接运行（兼容 .bin 软链接） */
export function isMainModule(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findLeadingContentStart(buf: Buffer): number {
  let idx = 0;
  while (idx < buf.length) {
    const b = buf[idx];
    if (b === 0x0d || b === 0x0a || b === 0x20 || b === 0x09) {
      idx += 1;
    } else {
      break;
    }
  }
  return idx;
}

function findHeaderEnd(
  buf: Buffer,
  startOffset: number,
): { headerEnd: number; separatorLen: number } | null {
  const crlfEnd = buf.indexOf("\r\n\r\n", startOffset, "utf8");
  const lfEnd = buf.indexOf("\n\n", startOffset, "utf8");

  if (crlfEnd !== -1 && (lfEnd === -1 || crlfEnd < lfEnd)) {
    return { headerEnd: crlfEnd, separatorLen: 4 };
  }
  if (lfEnd !== -1) {
    return { headerEnd: lfEnd, separatorLen: 2 };
  }
  return null;
}

function extractNextFrame(buf: Buffer, isEnded: boolean): ParsedFrame | null {
  const start = findLeadingContentStart(buf);
  if (start >= buf.length) {
    return null;
  }

  const firstByte = buf[start];
  // JSON-RPC 裸行（NDJSON）必定以 '{' 或 '[' 起始
  if (firstByte === 0x7b || firstByte === 0x5b) {
    const nlIdx = buf.indexOf(0x0a, start);
    if (nlIdx === -1) {
      if (!isEnded) {
        return null;
      }
      const rawText = buf.subarray(start).toString("utf8").trim();
      return rawText.length > 0
        ? { rawText, framing: "ndjson", consumedBytes: buf.length }
        : null;
    }
    const rawText = buf
      .subarray(start, nlIdx)
      .toString("utf8")
      .replace(/\r$/, "");
    return {
      rawText,
      framing: "ndjson",
      consumedBytes: nlIdx + 1,
    };
  }

  const probeLen = Math.min(buf.length - start, 32);
  const probeLower = buf
    .subarray(start, start + probeLen)
    .toString("ascii")
    .toLowerCase();

  // 若还在分片接收 "content-length:" 前缀，继续等待后续字节
  if (
    probeLower.length < "content-length:".length &&
    "content-length:".startsWith(probeLower)
  ) {
    if (!isEnded) {
      return null;
    }
  }

  if (
    probeLower.startsWith("content-length:") ||
    probeLower.startsWith("content-type:")
  ) {
    const headerBoundary = findHeaderEnd(buf, start);
    if (!headerBoundary) {
      return null;
    }
    const headerText = buf
      .subarray(start, headerBoundary.headerEnd)
      .toString("ascii");
    const match = /^content-length:\s*(\d+)/im.exec(headerText);
    if (!match) {
      return {
        rawText: headerText,
        framing: "content-length",
        consumedBytes: headerBoundary.headerEnd + headerBoundary.separatorLen,
      };
    }

    const contentLength = Number.parseInt(match[1], 10);
    const bodyStart = headerBoundary.headerEnd + headerBoundary.separatorLen;
    if (buf.length < bodyStart + contentLength) {
      return null;
    }

    const rawText = buf
      .subarray(bodyStart, bodyStart + contentLength)
      .toString("utf8");
    return {
      rawText,
      framing: "content-length",
      consumedBytes: bodyStart + contentLength,
    };
  }

  // 非法头部或非 JSON 前缀行：按行消费并触发 JSON 解析错误响应
  const nlIdx = buf.indexOf(0x0a, start);
  if (nlIdx === -1) {
    if (!isEnded) {
      return null;
    }
    return {
      rawText: buf.subarray(start).toString("utf8"),
      framing: "ndjson",
      consumedBytes: buf.length,
    };
  }
  return {
    rawText: buf.subarray(start, nlIdx).toString("utf8").replace(/\r$/, ""),
    framing: "ndjson",
    consumedBytes: nlIdx + 1,
  };
}

function encodeFrame(payload: unknown, framing: FrameMode): string {
  const json = JSON.stringify(payload);
  if (framing === "content-length") {
    const byteLength = Buffer.byteLength(json, "utf8");
    return `Content-Length: ${byteLength}\r\n\r\n${json}`;
  }
  return `${json}\n`;
}

/** 启动兼容 NDJSON 与 Content-Length 双帧协议的 stdio MCP JSON-RPC 2.0 服务端 */
export function startMcpStdioServer(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  client: BridgeClient,
  options: McpStdioServerOptions = {},
): McpStdioServerHandle {
  const serverName = options.serverName ?? "gamestudio-mcp";
  const serverVersion = options.serverVersion ?? "0.1.0";

  let buffer: Buffer = Buffer.alloc(0);
  let closedFlag = false;
  let inputEnded = false;
  const inFlight = new Set<Promise<void>>();

  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  const maybeResolveClosed = () => {
    if ((closedFlag || inputEnded) && inFlight.size === 0) {
      resolveClosed();
    }
  };

  const writeResponse = (payload: unknown, framing: FrameMode) => {
    const isWritableEnded =
      "writableEnded" in output &&
      Boolean((output as { writableEnded?: unknown }).writableEnded);
    if (closedFlag || !output.writable || isWritableEnded) {
      return;
    }
    output.write(encodeFrame(payload, framing));
  };

  const handleParsedMessage = async (rawText: string, framing: FrameMode) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      writeResponse(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        },
        framing,
      );
      return;
    }

    if (!isPlainRecord(parsed)) {
      writeResponse(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Invalid Request" },
        },
        framing,
      );
      return;
    }

    const hasId =
      Object.prototype.hasOwnProperty.call(parsed, "id") &&
      parsed.id !== undefined;
    const reqId = hasId
      ? (parsed.id as string | number | null)
      : undefined;

    if (parsed.jsonrpc !== "2.0" || typeof parsed.method !== "string") {
      if (hasId) {
        writeResponse(
          {
            jsonrpc: "2.0",
            id: reqId ?? null,
            error: { code: -32600, message: "Invalid Request" },
          },
          framing,
        );
      }
      return;
    }

    // 所有通知（无 id）静默处理，不返回响应
    if (!hasId) {
      return;
    }

    try {
      const result = await dispatchJsonRpcMethod(
        parsed.method,
        parsed.params,
        client,
        {
          defaultRunId: options.defaultRunId,
          serverName,
          serverVersion,
          orgClient: options.orgClient ?? (options.enableOrgTools ? new OrgHttpClient() : undefined),
          enableOrgTools: Boolean(options.enableOrgTools || options.orgClient),
        },
      );
      writeResponse(
        {
          jsonrpc: "2.0",
          id: reqId,
          result,
        },
        framing,
      );
    } catch (err) {
      const code = err instanceof JsonRpcError ? err.code : -32603;
      const message =
        err instanceof Error ? err.message : "Internal JSON-RPC error";
      writeResponse(
        {
          jsonrpc: "2.0",
          id: reqId,
          error: { code, message },
        },
        framing,
      );
    }
  };

  const drainBuffer = (isEnded: boolean) => {
    while (!closedFlag) {
      const frame = extractNextFrame(buffer, isEnded);
      if (!frame) {
        const start = findLeadingContentStart(buffer);
        if (start > 0) {
          buffer = buffer.subarray(start);
        }
        break;
      }
      buffer = buffer.subarray(frame.consumedBytes);

      const task = handleParsedMessage(frame.rawText, frame.framing)
        .catch((err) => {
          options.onError?.(err);
        })
        .finally(() => {
          inFlight.delete(task);
          maybeResolveClosed();
        });
      inFlight.add(task);
    }
  };

  const onData = (chunk: Buffer | string) => {
    if (closedFlag) {
      return;
    }
    const chunkBuf =
      typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    buffer = buffer.length === 0 ? chunkBuf : Buffer.concat([buffer, chunkBuf]);
    drainBuffer(false);
  };

  const onEnd = () => {
    inputEnded = true;
    drainBuffer(true);
    maybeResolveClosed();
  };

  const onError = (err: unknown) => {
    options.onError?.(err);
    cleanup();
  };

  const cleanup = () => {
    if (closedFlag) {
      return;
    }
    closedFlag = true;
    input.off("data", onData);
    input.off("end", onEnd);
    input.off("error", onError);
    maybeResolveClosed();
  };

  input.on("data", onData);
  input.on("end", onEnd);
  input.on("error", onError);

  return {
    close: cleanup,
    closed,
  };
}

async function dispatchJsonRpcMethod(
  method: string,
  params: unknown,
  client: BridgeClient,
  context: {
    defaultRunId?: string;
    serverName: string;
    serverVersion: string;
    enableOrgTools?: boolean;
    orgClient?: OrgHttpClient;
  },
): Promise<unknown> {
  switch (method) {
    case "initialize": {
      const reqParams = isPlainRecord(params) ? params : {};
      const protocolVersion =
        typeof reqParams.protocolVersion === "string" &&
        reqParams.protocolVersion.trim().length > 0
          ? reqParams.protocolVersion.trim()
          : "2024-11-05";
      return {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: {
          name: context.serverName,
          version: context.serverVersion,
        },
      };
    }

    case "ping":
      return {};

    case "tools/list": {
      const tools = [
        ...McpToolNameSchema.options.map((toolName) => ({
          name: toolName,
          description: MCP_TOOL_DESCRIPTIONS[toolName],
          inputSchema: zodToJsonSchema(McpToolInputSchemas[toolName]),
        })),
        ...(context.enableOrgTools ? GSORG_MCP_TOOL_SPECS : []),
      ];
      return { tools };
    }

    case "tools/call": {
      if (!isPlainRecord(params) || typeof params.name !== "string") {
        throw new JsonRpcError(-32602, "Invalid params: missing tool name");
      }

      if (context.enableOrgTools && context.orgClient && GSORG_TOOL_NAME_SET.has(params.name)) {
        const rawArgs = isPlainRecord(params.arguments) ? params.arguments : {};
        try {
          const result = await invokeGsorgMcpTool(context.orgClient, params.name, rawArgs);
          return {
            content: [{ type: "text", text: JSON.stringify(result) }],
            isError: false,
          };
        } catch (err) {
          return {
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
            isError: true,
          };
        }
      }

      const parsedTool = McpToolNameSchema.safeParse(params.name);
      if (!parsedTool.success) {
        throw new JsonRpcError(-32602, `Unknown tool: ${params.name}`);
      }
      const toolName = parsedTool.data;

      const rawArgs = params.arguments === undefined ? {} : params.arguments;
      if (!isPlainRecord(rawArgs)) {
        return {
          content: [
            {
              type: "text",
              text: "Invalid tool arguments: expected a JSON object",
            },
          ],
          isError: true,
        };
      }

      const mergedArgs: Record<string, unknown> = { ...rawArgs };
      const fallbackRunId =
        context.defaultRunId ?? process.env.STUDIO_RUN_ID;
      if (
        mergedArgs.runId === undefined &&
        typeof fallbackRunId === "string" &&
        fallbackRunId.trim().length > 0
      ) {
        mergedArgs.runId = fallbackRunId.trim();
      }

      const validated = McpToolInputSchemas[toolName].safeParse(mergedArgs);
      if (!validated.success) {
        return {
          content: [
            {
              type: "text",
              text: `Invalid arguments for ${toolName}: ${formatZodIssues(validated.error.issues)}`,
            },
          ],
          isError: true,
        };
      }

      try {
        const result = await client.invoke(
          toolName,
          validated.data as Record<string, unknown>,
        );
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          isError: false,
        };
      } catch (err) {
        return {
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : String(err),
            },
          ],
          isError: true,
        };
      }
    }

    default:
      throw new JsonRpcError(-32601, `Method not found: ${method}`);
  }
}

if (isMainModule(import.meta.url)) {
  const client = new BridgeClient();
  const enableOrgTools =
    process.argv.includes("--org") || process.env.STUDIO_MCP_ENABLE_ORG === "1";
  startMcpStdioServer(process.stdin, process.stdout, client, {
    enableOrgTools,
    onError: (err) => {
      process.stderr.write(
        `[studio-mcp] ${err instanceof Error ? err.message : String(err)}\n`,
      );
    },
  });
}
