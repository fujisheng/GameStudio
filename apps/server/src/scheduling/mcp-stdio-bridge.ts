#!/usr/bin/env node
/**
 * Minimal zero-dependency stdio NDJSON <-> HTTP JSON-RPC MCP bridge for CLIs
 * like Antigravity (`agy acp`) that speak stdio MCP rather than direct HTTP MCP.
 * Immediately returns -32601 on unknown methods such as `server/discover` when
 * needed so ACP session startup never blocks.
 */
import http from "node:http";
import https from "node:https";
import { pathToFileURL } from "node:url";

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
        let out = "";
        res.on("data", (chunk) => {
          out += chunk.toString("utf8");
        });
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 500, body: out });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

export async function runStdioMcpBridge(targetUrl: string): Promise<void> {
  let buf = "";
  process.stdin.setEncoding("utf8");

  const handleLine = async (line: string) => {
    let reqId: string | number | null | undefined;
    try {
      const parsed = JSON.parse(line) as { id?: string | number | null };
      reqId = parsed.id;
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
      );
      return;
    }

    try {
      const res = await postJson(targetUrl, line);
      if (reqId === undefined || reqId === null) {
        return;
      }
      if (res.body.trim()) {
        process.stdout.write(`${res.body.trim()}\n`);
      } else if (res.status >= 400) {
        process.stdout.write(
          `${JSON.stringify({ jsonrpc: "2.0", id: reqId, error: { code: -32000, message: `HTTP ${res.status}` } })}\n`,
        );
      }
    } catch (err) {
      if (reqId !== undefined && reqId !== null) {
        process.stdout.write(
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

  process.stdin.on("data", (chunk: string) => {
    buf += chunk;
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
  process.stdin.resume();
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectEntry) {
  const url = parseTargetUrl(process.argv.slice(2));
  void runStdioMcpBridge(url);
}
