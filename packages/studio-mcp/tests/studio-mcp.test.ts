import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  McpToolInputSchemas,
  McpToolNameSchema,
  type McpToolName,
} from "@gamestudio/protocol";
import {
  BridgeClient,
  BridgeClientError,
  MCP_TOOL_DESCRIPTIONS,
  runStudioCli,
  startMcpStdioServer,
  zodToJsonSchema,
} from "../src/index.js";

interface RecordedBridgeRequest {
  headers: http.IncomingHttpHeaders;
  body: {
    toolName: string;
    runId: string;
    args: Record<string, unknown>;
    taskToken?: unknown;
  };
}

interface LoopbackStub {
  url: string;
  requests: RecordedBridgeRequest[];
  setHandler: (
    fn: (
      req: RecordedBridgeRequest,
      res: http.ServerResponse,
    ) => void | Promise<void>,
  ) => void;
  close: () => Promise<void>;
}

async function startLoopbackStub(): Promise<LoopbackStub> {
  const requests: RecordedBridgeRequest[] = [];
  let handler: (
    req: RecordedBridgeRequest,
    res: http.ServerResponse,
  ) => void | Promise<void> = (req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ok: true,
        result: {
          ok: true,
          echoTool: req.body.toolName,
          echoRunId: req.body.runId,
          echoArgs: req.body.args,
        },
      }),
    );
  };

  const server = http.createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/mcp/invoke") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: { code: 404, message: "Not found" } }));
      return;
    }

    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const parsedBody = JSON.parse(raw) as RecordedBridgeRequest["body"];
      const recorded: RecordedBridgeRequest = {
        headers: req.headers,
        body: parsedBody,
      };
      requests.push(recorded);
      Promise.resolve(handler(recorded, res)).catch((err) => {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            error: {
              code: 500,
              message: err instanceof Error ? err.message : String(err),
            },
          }),
        );
      });
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected TCP address from loopback stub");
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    setHandler(fn) {
      handler = fn;
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

function encodeContentLengthFrame(payload: unknown): Buffer {
  const json = JSON.stringify(payload);
  const byteLength = Buffer.byteLength(json, "utf8");
  return Buffer.from(`Content-Length: ${byteLength}\r\n\r\n${json}`, "utf8");
}

function parseContentLengthFrames(rawBuffer: Buffer): unknown[] {
  const messages: unknown[] = [];
  let offset = 0;
  while (offset < rawBuffer.length) {
    while (
      offset < rawBuffer.length &&
      (rawBuffer[offset] === 0x0d || rawBuffer[offset] === 0x0a)
    ) {
      offset += 1;
    }
    if (offset >= rawBuffer.length) {
      break;
    }
    const headerEnd = rawBuffer.indexOf("\r\n\r\n", offset, "utf8");
    if (headerEnd === -1) {
      break;
    }
    const header = rawBuffer.subarray(offset, headerEnd).toString("utf8");
    const match = /^content-length:\s*(\d+)/im.exec(header);
    if (!match) {
      throw new Error(`Unexpected header: ${header}`);
    }
    const length = Number.parseInt(match[1], 10);
    const bodyStart = headerEnd + 4;
    if (rawBuffer.length < bodyStart + length) {
      break;
    }
    const bodyJson = rawBuffer
      .subarray(bodyStart, bodyStart + length)
      .toString("utf8");
    messages.push(JSON.parse(bodyJson));
    offset = bodyStart + length;
  }
  return messages;
}

const activeCleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  delete process.env.STUDIO_RUN_ID;
  delete process.env.STUDIO_BRIDGE_URL;
  while (activeCleanups.length > 0) {
    const fn = activeCleanups.pop();
    if (fn) {
      await fn();
    }
  }
});

describe("@gamestudio/studio-mcp", () => {
  it("converts all 13 McpToolInputSchemas and edge-case Zod types to valid JSON Schema Draft-07", () => {
    expect(McpToolNameSchema.options).toHaveLength(13);
    for (const toolName of McpToolNameSchema.options) {
      const schema = zodToJsonSchema(McpToolInputSchemas[toolName]);
      expect(schema.type, `tool ${toolName} should be object`).toBe("object");
      expect(schema.properties, `tool ${toolName} properties`).toBeTypeOf("object");
      expect(Array.isArray(schema.required), `tool ${toolName} required`).toBe(
        true,
      );
      expect(MCP_TOOL_DESCRIPTIONS[toolName]).toBeTypeOf("string");
      expect(MCP_TOOL_DESCRIPTIONS[toolName].length).toBeGreaterThan(5);
    }

    // ZodEffects wrapper on studio_ask_member
    const askSchema = zodToJsonSchema(McpToolInputSchemas.studio_ask_member);
    expect(askSchema.type).toBe("object");
    expect(askSchema.required).toEqual(["subject", "questionMd"]);
    expect(askSchema.properties?.blocking).toEqual({
      type: "boolean",
      default: true,
    });

    // Arrays, enums, defaults on studio_create_subtask
    const subtaskSchema = zodToJsonSchema(
      McpToolInputSchemas.studio_create_subtask,
    );
    expect(subtaskSchema.required).toEqual(["title"]);
    expect(subtaskSchema.properties?.taskType).toEqual({
      type: "string",
      enum: ["epic", "design", "art", "code", "config", "qa", "ops"],
      default: "code",
    });
    expect(subtaskSchema.properties?.dependsOnTaskIds).toEqual({
      type: "array",
      items: { type: "string", minLength: 1 },
      default: [],
    });

    // Number constraints on studio_update_progress
    const progressSchema = zodToJsonSchema(
      McpToolInputSchemas.studio_update_progress,
    );
    expect(progressSchema.properties?.progressPct).toEqual({
      type: "integer",
      minimum: 0,
      maximum: 100,
    });
    expect(progressSchema.required).toEqual(["progressPct", "summary"]);

    // URL format and record on studio_upload_artifact
    const artifactSchema = zodToJsonSchema(
      McpToolInputSchemas.studio_upload_artifact,
    );
    expect(artifactSchema.properties?.url).toEqual({
      type: "string",
      format: "uri",
    });
    expect(artifactSchema.properties?.metadata).toEqual({
      type: "object",
      additionalProperties: true,
    });

    // Nullable, literal, union, unknown, any, and description coverage
    const extraSchema = zodToJsonSchema(
      z
        .object({
          nullableStr: z.string().nullable().describe("可空字符串"),
          mode: z.literal("fast"),
          choice: z.union([z.string(), z.number().int()]),
          meta: z.unknown(),
          raw: z.any(),
        })
        .describe("测试扩展结构"),
    );
    expect(extraSchema.description).toBe("测试扩展结构");
    expect(extraSchema.properties?.nullableStr).toEqual({
      anyOf: [{ type: "string" }, { type: "null" }],
      description: "可空字符串",
    });
    expect(extraSchema.properties?.mode).toEqual({
      type: "string",
      const: "fast",
    });
    expect(extraSchema.properties?.choice).toEqual({
      anyOf: [{ type: "string" }, { type: "integer" }],
    });
    expect(extraSchema.properties?.meta).toEqual({});
    expect(extraSchema.properties?.raw).toEqual({});
  });

  it("BridgeClient invokes loopback bridge with x-studio-run-id without taskToken and surfaces errors cleanly", async () => {
    const stub = await startLoopbackStub();
    activeCleanups.push(() => stub.close());

    const clientNoRun = new BridgeClient({ bridgeUrl: stub.url });
    await expect(
      clientNoRun.invoke("studio_get_task_context", {}),
    ).rejects.toBeInstanceOf(BridgeClientError);

    process.env.STUDIO_RUN_ID = "run-from-env";
    const res1 = await clientNoRun.invoke("studio_update_progress", {
      progressPct: 45,
      summary: "推进中",
    });
    expect(res1).toMatchObject({
      echoTool: "studio_update_progress",
      echoRunId: "run-from-env",
    });
    expect(stub.requests[0].headers["x-studio-run-id"]).toBe("run-from-env");
    expect(stub.requests[0].headers["content-type"]).toContain("application/json");
    expect("taskToken" in stub.requests[0].body).toBe(false);

    const clientWithDefault = new BridgeClient({
      bridgeUrl: stub.url,
      defaultRunId: "run-default",
    });
    const res2 = await clientWithDefault.invoke("studio_get_task_context", {});
    expect(res2).toMatchObject({ echoRunId: "run-default" });

    const res3 = await clientWithDefault.invoke("studio_get_task_context", {
      runId: "run-explicit",
    });
    expect(res3).toMatchObject({ echoRunId: "run-explicit" });

    stub.setHandler((_req, res) => {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: 403, message: "RUN_SUPERSEDED" },
        }),
      );
    });
    await expect(
      clientWithDefault.invoke("studio_get_task_context", {}),
    ).rejects.toThrow(/RUN_SUPERSEDED/);

    stub.setHandler((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: 500, message: "BRIDGE_INTERNAL_ERR" },
        }),
      );
    });
    await expect(
      clientWithDefault.invoke("studio_get_task_context", {}),
    ).rejects.toThrow(/BRIDGE_INTERNAL_ERR/);
  });

  it("startMcpStdioServer handles NDJSON framing for initialize, notifications, ping, tools/list, tools/call, and errors", async () => {
    const stub = await startLoopbackStub();
    activeCleanups.push(() => stub.close());

    process.env.STUDIO_RUN_ID = "run-ndjson-env";
    const client = new BridgeClient({ bridgeUrl: stub.url });
    const input = new PassThrough();
    const output = new PassThrough();

    const receivedLines: Array<Record<string, unknown>> = [];
    let outBuffer = "";
    output.on("data", (chunk: Buffer) => {
      outBuffer += chunk.toString("utf8");
      let nlIdx = outBuffer.indexOf("\n");
      while (nlIdx !== -1) {
        const line = outBuffer.slice(0, nlIdx).trim();
        outBuffer = outBuffer.slice(nlIdx + 1);
        if (line.length > 0) {
          receivedLines.push(JSON.parse(line) as Record<string, unknown>);
        }
        nlIdx = outBuffer.indexOf("\n");
      }
    });

    const handle = startMcpStdioServer(input, output, client);
    activeCleanups.push(() => handle.close());

    const waitForCount = async (count: number) => {
      const deadline = Date.now() + 3000;
      while (receivedLines.length < count) {
        if (Date.now() > deadline) {
          throw new Error(
            `Timed out waiting for ${count} messages, got ${receivedLines.length}`,
          );
        }
        await new Promise((r) => setTimeout(r, 10));
      }
    };

    // 1. initialize + notification + ping (including chunked JSON line)
    const initStr = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });
    input.write(initStr.slice(0, 20));
    input.write(`${initStr.slice(20)}\n`);
    input.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
    );
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`);

    await waitForCount(2);
    expect(receivedLines[0]).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "gamestudio-mcp", version: "0.1.0" },
      },
    });
    expect(receivedLines[1]).toEqual({
      jsonrpc: "2.0",
      id: 2,
      result: {},
    });

    // 2. tools/list
    input.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" })}\n`,
    );
    await waitForCount(3);
    const listResult = receivedLines[2].result as {
      tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
    };
    expect(listResult.tools).toHaveLength(13);
    expect(listResult.tools.map((t) => t.name)).toEqual([
      ...McpToolNameSchema.options,
    ]);
    for (const tool of listResult.tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema.properties).toBeTypeOf("object");
      expect(Array.isArray(tool.inputSchema.required)).toBe(true);
    }

    // 3. tools/call auto-injecting STUDIO_RUN_ID
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "studio_update_progress",
          arguments: { progressPct: 50, summary: "半程完成" },
        },
      })}\n`,
    );
    await waitForCount(4);
    const callRes1 = receivedLines[3].result as {
      content: Array<{ type: string; text: string }>;
      isError: boolean;
    };
    expect(callRes1.isError).toBe(false);
    expect(JSON.parse(callRes1.content[0].text)).toMatchObject({
      echoTool: "studio_update_progress",
      echoRunId: "run-ndjson-env",
    });

    // 4. tools/call explicit runId override
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "studio_update_progress",
          arguments: {
            runId: "run-override",
            progressPct: 90,
            summary: "覆盖 runId",
          },
        },
      })}\n`,
    );
    await waitForCount(5);
    const callRes2 = receivedLines[4].result as {
      content: Array<{ type: string; text: string }>;
      isError: boolean;
    };
    expect(callRes2.isError).toBe(false);
    expect(JSON.parse(callRes2.content[0].text)).toMatchObject({
      echoRunId: "run-override",
    });

    // 5. unknown tool -> -32602
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "studio_nonexistent", arguments: {} },
      })}\n`,
    );
    await waitForCount(6);
    expect((receivedLines[5].error as { code: number }).code).toBe(-32602);

    // 6. bridge 500 failure -> isError: true
    stub.setHandler((_req, res) => {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: 500, message: "DATABASE_BUSY" },
        }),
      );
    });
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "studio_get_task_context",
          arguments: {},
        },
      })}\n`,
    );
    await waitForCount(7);
    const errCallRes = receivedLines[6].result as {
      content: Array<{ type: string; text: string }>;
      isError: boolean;
    };
    expect(errCallRes.isError).toBe(true);
    expect(errCallRes.content[0].text).toContain("DATABASE_BUSY");

    input.end();
    await handle.closed;
  });

  it("startMcpStdioServer handles chunked Content-Length framing with multi-byte UTF-8 payloads", async () => {
    const stub = await startLoopbackStub();
    activeCleanups.push(() => stub.close());

    process.env.STUDIO_RUN_ID = "run-cl-1";
    const client = new BridgeClient({ bridgeUrl: stub.url });
    const input = new PassThrough();
    const output = new PassThrough();

    const outChunks: Buffer[] = [];
    output.on("data", (chunk: Buffer) => outChunks.push(chunk));

    const handle = startMcpStdioServer(input, output, client);
    activeCleanups.push(() => handle.close());

    const payloadBytes = Buffer.concat([
      encodeContentLengthFrame({
        jsonrpc: "2.0",
        id: "init-1",
        method: "initialize",
        params: { protocolVersion: "2024-11-05" },
      }),
      encodeContentLengthFrame({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
      encodeContentLengthFrame({
        jsonrpc: "2.0",
        id: "call-1",
        method: "tools/call",
        params: {
          name: "studio_update_progress",
          arguments: {
            progressPct: 60,
            summary: "中文多字节测试：美术资源校验完成 ✅",
          },
        },
      }),
    ]);

    // Split across arbitrary tiny chunks including inside header and multi-byte UTF-8 characters
    for (let i = 0; i < payloadBytes.length; i += 7) {
      input.write(payloadBytes.subarray(i, i + 7));
      await new Promise((r) => setTimeout(r, 2));
    }

    const deadline = Date.now() + 3000;
    let decoded: unknown[] = [];
    while (Date.now() < deadline) {
      decoded = parseContentLengthFrames(Buffer.concat(outChunks));
      if (decoded.length >= 2) {
        break;
      }
      await new Promise((r) => setTimeout(r, 10));
    }

    expect(decoded).toHaveLength(2);
    expect(decoded[0]).toMatchObject({
      jsonrpc: "2.0",
      id: "init-1",
      result: {
        serverInfo: { name: "gamestudio-mcp", version: "0.1.0" },
      },
    });
    const callRes = (decoded[1] as { result: { isError: boolean; content: Array<{ text: string }> } }).result;
    expect(callRes.isError).toBe(false);
    expect(JSON.parse(callRes.content[0].text)).toMatchObject({
      echoRunId: "run-cl-1",
      echoArgs: {
        progressPct: 60,
        summary: "中文多字节测试：美术资源校验完成 ✅",
      },
    });

    input.end();
    await handle.closed;
  });

  it("runStudioCli supports tools listing, --json, --key value flags, STUDIO_RUN_ID merge, and errors", async () => {
    const stub = await startLoopbackStub();
    activeCleanups.push(() => stub.close());

    let stdout = "";
    let stderr = "";
    const makeIo = (env: Record<string, string | undefined> = {}) => {
      stdout = "";
      stderr = "";
      return {
        stdout: (s: string) => {
          stdout += s;
        },
        stderr: (s: string) => {
          stderr += s;
        },
        env: {
          STUDIO_BRIDGE_URL: stub.url,
          STUDIO_RUN_ID: "run-cli-env",
          ...env,
        },
      };
    };

    // 1. tools
    const codeTools = await runStudioCli(["tools"], makeIo());
    expect(codeTools).toBe(0);
    expect(stderr).toBe("");
    const parsedTools = JSON.parse(stdout) as {
      tools: Array<{ name: string; args: Record<string, unknown> }>;
    };
    expect(parsedTools.tools).toHaveLength(13);
    expect(parsedTools.tools.map((t) => t.name)).toContain(
      "studio_create_subtask",
    );

    // 2. --key value flags with int + JSON array + string + STUDIO_RUN_ID merge
    const codeSubtask = await runStudioCli(
      [
        "studio_create_subtask",
        "--title",
        "制作 UI 面板",
        "--dependsOnTaskIds",
        '["t1","t2"]',
        "--requireFinalGate",
        "true",
      ],
      makeIo(),
    );
    expect(codeSubtask).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({
      echoTool: "studio_create_subtask",
      echoRunId: "run-cli-env",
      echoArgs: {
        runId: "run-cli-env",
        title: "制作 UI 面板",
        dependsOnTaskIds: ["t1", "t2"],
        requireFinalGate: true,
      },
    });

    // 3. --json payload with explicit --runId override
    const codeJson = await runStudioCli(
      [
        "studio_update_progress",
        "--json",
        '{"progressPct":75,"summary":"JSON调用"}',
        "--runId",
        "run-cli-override",
      ],
      makeIo(),
    );
    expect(codeJson).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({
      echoRunId: "run-cli-override",
      echoArgs: {
        runId: "run-cli-override",
        progressPct: 75,
        summary: "JSON调用",
      },
    });

    // 4. invalid tool -> exit 1 + stderr
    const codeBad = await runStudioCli(["unknown_tool"], makeIo());
    expect(codeBad).toBe(1);
    expect(stderr.length).toBeGreaterThan(0);

    // 5. bridge error -> exit 1 + stderr
    stub.setHandler((_req, res) => {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: 403, message: "CLI_FORBIDDEN" },
        }),
      );
    });
    const codeBridgeErr = await runStudioCli(
      ["studio_get_task_context"],
      makeIo(),
    );
    expect(codeBridgeErr).toBe(1);
    expect(stderr).toContain("CLI_FORBIDDEN");

    // 6. malformed JSON array/object flags -> exit 1 with clear message (no uncaught SyntaxError)
    const codeBadArray = await runStudioCli(
      ["studio_create_subtask", "--title", "t", "--dependsOnTaskIds", "[invalid"],
      makeIo(),
    );
    expect(codeBadArray).toBe(1);
    expect(stderr).toContain("Invalid JSON array");

    const codeBadObject = await runStudioCli(
      [
        "studio_upload_artifact",
        "--kind",
        "report",
        "--name",
        "n",
        "--metadata",
        "{bad}",
      ],
      makeIo(),
    );
    expect(codeBadObject).toBe(1);
    expect(stderr).toContain("Invalid JSON object");
  });

  it("executes compiled dist/cli.js and dist/mcp-server.js as real Node subprocesses against loopback stub", async () => {
    const stub = await startLoopbackStub();
    activeCleanups.push(() => stub.close());

    const testDir = path.dirname(fileURLToPath(import.meta.url));
    const pkgRoot = path.resolve(testDir, "..");
    const cliDist = path.join(pkgRoot, "dist", "cli.js");
    const mcpDist = path.join(pkgRoot, "dist", "mcp-server.js");

    // 1. Subprocess studio-cli
    const cliResult = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          cliDist,
          "studio_update_progress",
          "--progressPct",
          "88",
          "--summary",
          "真实 CLI 子进程调用",
        ],
        {
          env: {
            ...process.env,
            STUDIO_BRIDGE_URL: stub.url,
            STUDIO_RUN_ID: "run-subprocess-cli",
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d: Buffer) => {
        stdout += d.toString("utf8");
      });
      child.stderr.on("data", (d: Buffer) => {
        stderr += d.toString("utf8");
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));
    });

    expect(cliResult.stderr).toBe("");
    expect(cliResult.code).toBe(0);
    expect(JSON.parse(cliResult.stdout)).toMatchObject({
      echoTool: "studio_update_progress",
      echoRunId: "run-subprocess-cli",
      echoArgs: {
        runId: "run-subprocess-cli",
        progressPct: 88,
        summary: "真实 CLI 子进程调用",
      },
    });

    // 2. Subprocess studio-mcp over stdio pipes
    const mcpResult = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      const child = spawn(process.execPath, [mcpDist], {
        env: {
          ...process.env,
          STUDIO_BRIDGE_URL: stub.url,
          STUDIO_RUN_ID: "run-subprocess-mcp",
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d: Buffer) => {
        stdout += d.toString("utf8");
      });
      child.stderr.on("data", (d: Buffer) => {
        stderr += d.toString("utf8");
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));

      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2024-11-05" },
        })}\n`,
      );
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/initialized",
        })}\n`,
      );
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "studio_get_task_context",
            arguments: {},
          },
        })}\n`,
      );
      child.stdin.end();
    });

    expect(mcpResult.stderr).toBe("");
    expect(mcpResult.code).toBe(0);
    const lines = mcpResult.stdout
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ id: 1, result: { serverInfo: { name: "gamestudio-mcp" } } });
    const toolRes = lines[1].result as {
      isError: boolean;
      content: Array<{ text: string }>;
    };
    expect(toolRes.isError).toBe(false);
    expect(JSON.parse(toolRes.content[0].text)).toMatchObject({
      echoTool: "studio_get_task_context",
      echoRunId: "run-subprocess-mcp",
    });
  });
});
