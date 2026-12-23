#!/usr/bin/env node
/**
 * Optional Orca <-> GameStudio bidirectional bridge helper.
 * Wraps GameStudio's authenticated `/api/org/bridge/*` endpoints and (when installed)
 * Orca's local `orca orchestration send` CLI. No fake external API calls.
 *
 * Usage:
 *   node scripts/gs-orca-bridge.mjs poll --project <id> [--since <ms>] [--ack]
 *   node scripts/gs-orca-bridge.mjs send --project <id> --to @director --subject "Sync" --body "Hello"
 *   node scripts/gs-orca-bridge.mjs relay-to-orca --subject "Sync" --body "Hello" [--from <orca_session_id>] [--type status]
 *
 * Environment:
 *   STUDIO_SERVER_URL    (default http://127.0.0.1:3900)
 *   STUDIO_BRIDGE_TOKEN  (required for GameStudio bridge endpoints; gsb_*)
 */
import { spawn } from "node:child_process";

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (!tok.startsWith("--")) {
      positionals.push(tok);
      continue;
    }
    const key = tok.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return { positionals, flags };
}

async function gsRequest(serverUrl, token, method, path, body) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${serverUrl.replace(/\/+$/, "")}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

function runOrcaSend(args) {
  return new Promise((resolve) => {
    const child = spawn("orca", args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr?.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("error", (err) => {
      resolve({
        ok: false,
        code: err.code === "ENOENT" ? "ORCA_CLI_UNAVAILABLE" : "ORCA_CLI_ERROR",
        error: err.message,
      });
    });
    child.on("exit", (exitCode) => {
      resolve({
        ok: exitCode === 0,
        exitCode,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      });
    });
  });
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0];
  const serverUrl = String(flags.server || process.env.STUDIO_SERVER_URL || "http://127.0.0.1:3900");
  const token = String(flags.token || process.env.STUDIO_BRIDGE_TOKEN || process.env.STUDIO_TOKEN || "");

  if (!cmd || cmd === "help" || flags.help) {
    process.stdout.write(
      "Usage: gs-orca-bridge.mjs <poll|send|relay-to-orca> [options]\n",
    );
    return;
  }

  if (cmd === "poll") {
    const project = flags.project ? `?projectId=${encodeURIComponent(String(flags.project))}` : "";
    const since = flags.since ? `${project ? "&" : "?"}since=${encodeURIComponent(String(flags.since))}` : "";
    const data = await gsRequest(serverUrl, token, "GET", `/api/org/bridge/poll${project}${since}`);
    if (flags.ack && Array.isArray(data?.deliveries) && data.deliveries.length > 0) {
      await gsRequest(serverUrl, token, "POST", "/api/org/bridge/ack", {
        deliveryIds: data.deliveries.map((d) => d.deliveryId),
        status: "read",
      });
    }
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }

  if (cmd === "send") {
    if (!flags.project || !flags.body) {
      throw new Error("send requires --project and --body");
    }
    const data = await gsRequest(serverUrl, token, "POST", "/api/org/bridge/send", {
      projectId: String(flags.project),
      to: flags.to ? [String(flags.to)] : undefined,
      msgType: String(flags.type || "question"),
      subject: String(flags.subject || ""),
      bodyMd: String(flags.body),
    });
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }

  if (cmd === "relay-to-orca") {
    if (!flags.subject || !flags.body) {
      throw new Error("relay-to-orca requires --subject and --body");
    }
    const args = ["orchestration", "send"];
    if (flags.from) args.push("--from", String(flags.from));
    if (flags.to) args.push("--to", String(flags.to));
    args.push("--type", String(flags.type || "status"));
    args.push("--subject", String(flags.subject));
    args.push("--body", String(flags.body));
    const res = await runOrcaSend(args);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    if (!res.ok) process.exitCode = 1;
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
