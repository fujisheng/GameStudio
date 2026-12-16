#!/usr/bin/env node
/**
 * Minimal zero-dependency stdio NDJSON <-> HTTP JSON-RPC MCP bridge for CLIs
 * like Antigravity (`agy acp`) that speak stdio MCP rather than direct HTTP MCP.
 * Immediately returns -32601 on unknown methods such as `server/discover` when
 * needed so ACP session startup never blocks.
 */
import http from "node:http";
import https from "node:https";
import { isDirectEntryPoint } from "./process-spawn.js";

function parseTargetUrl(argv: string[]): string {
  const idx = argv.indexOf("--url");
  if (idx !== -1 && typeof argv[idx + 1] === "string") {
    return argv[idx + 1]!;
  }
  const envUrl = process.env.STUDIO_MCP_HTTP_URL;
  if (envUrl && envUrl.trim()) {
    return envUrl.trim();
  }
  throw new Error("Missing --url <http://127.0.0.1:.../mcp/...>");
}

function postJson(targetUrl: string, body: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const transport = parsed.protocol === "https:" ? https : http;
    const req = transport.request(
      parsed,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 500,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function extractBridgeErrorMessage(rawBody: string, status: number): string {
  const trimmed = rawBody.trim();
  if (!trimmed) return `HTTP ${status}`;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        return parsed.error.trim();
      }
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        return parsed.message.trim();
      }
    }
  } catch {
    // Plain text fallback below
  }
  return trimmed.slice(0, 300);
}

export interface StdioMcpBridgeIo {
  stdin?: NodeJS.ReadableStream;
  stdout?: NodeJS.WritableStream;
}

export async function runStdioMcpBridge(
  targetUrl: string,
  io: StdioMcpBridgeIo = {},
): Promise<void> {
  const stdin: NodeJS.ReadableStream = io.stdin ?? process.stdin;
  const stdout: NodeJS.WritableStream = io.stdout ?? process.stdout;
  let buf = "";
  stdin.setEncoding?.("utf8");

  const handleLine = async (line: string) => {
    let reqId: string | number | null | undefined;
    try {
      const parsed = JSON.parse(line) as { id?: string | number | null };
      reqId = parsed.id;
    } catch {
      stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
      );
      return;
    }

    try {
      const res = await postJson(targetUrl, line);
      if (reqId === undefined || reqId === null) {
        return;
      }
      const trimmed = res.body.trim();
      if (trimmed) {
        try {
          const parsedBody = JSON.parse(trimmed) as Record<string, unknown>;
          if (
            parsedBody &&
            typeof parsedBody === "object" &&
            !Array.isArray(parsedBody) &&
            parsedBody.jsonrpc === "2.0" &&
            ("result" in parsedBody || "error" in parsedBody)
          ) {
            stdout.write(`${trimmed}\n`);
            return;
          }
        } catch {
          // Non-JSON-RPC response wrapped below
        }
      }
      if (res.status >= 400 || trimmed) {
        const msg = extractBridgeErrorMessage(trimmed, res.status);
        stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: reqId,
            error: {
              code: -32000,
              message: res.status >= 400 ? `HTTP ${res.status}: ${msg}` : msg,
            },
          })}\n`,
        );
      }
    } catch (err) {
      if (reqId !== undefined && reqId !== null) {
        stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: reqId,
            error: {
              code: -32603,
              message: err instanceof Error ? err.message : String(err),
            },
          })}\n`,
        );
      }
    }
  };

  stdin.on("data", (chunk: Buffer | string) => {
    buf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    for (;;) {
      const idx = buf.indexOf("\n");
      if (idx === -1) break;
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) {
        void handleLine(line);
      }
    }
  });
  stdin.resume();
}

if (isDirectEntryPoint(import.meta.url, process.argv[1])) {
  const url = parseTargetUrl(process.argv.slice(2));
  void runStdioMcpBridge(url);
}
