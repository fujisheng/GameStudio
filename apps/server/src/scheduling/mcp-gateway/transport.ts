import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { z } from "zod";
import { getAllowedGsorgToolNames } from "@gamestudio/protocol";
import type {
  StudioPluginAgentCallerContext,
  StudioPluginMcpCallerContext,
} from "../../plugins/types.js";
import { ServiceError } from "../../services/json-helpers.js";
import {
  getDefaultLocalDiagnosticLogger,
  redactSensitiveValue,
  runWithDiagContext,
} from "../../diagnostics/index.js";
import type { SessionRole } from "../runtime-driver.js";
import {
  BOT_TOOLS,
  TOOLS_BY_ROLE,
  TOOL_NAMES_BY_ROLE,
  buildWorkerToolsForSession,
} from "./tool-schemas.js";
import type {
  PluginAgentCliProvider,
  PluginMcpProvider,
  SchedulingMcpGatewayDeps,
  ScopedMcpTokenRecord,
} from "./types.js";

export interface McpGatewayTransportHost {
  deps: SchedulingMcpGatewayDeps;
  tokens: Map<string, ScopedMcpTokenRecord>;
  sseClients: Set<http.ServerResponse>;
  toolsListedTokens: Set<string>;
  toolsListedWaiters: Map<string, Array<(ready: boolean) => void>>;
  pluginMcpProviders: Map<string, PluginMcpProvider>;
  agentCliProviders: Map<string, PluginAgentCliProvider>;
  agentCliByRoute: Map<string, PluginAgentCliProvider>;
  server: http.Server | null;
  unixServer: http.Server | null;
  unixSocketPath: string | null;
  localBrowserCliToken: string | null;
  localBrowserCliConfigPath: string | null;
  localAgentCliStates: Map<string, { token: string; configPath: string }>;
  boundPort: number | null;
  issueToken: (params: Omit<ScopedMcpTokenRecord, "token" | "createdAt">) => string;
  revokeToken: (token: string) => void;
  getAgentCliEndpoint: (routeName: string) => string;
  isAgentCliAllowedForRole: (provider: PluginAgentCliProvider, role: SessionRole) => boolean;
  isPluginMcpAllowedForRole: (provider: PluginMcpProvider, role: SessionRole) => boolean;
  executeTool: (
    session: ScopedMcpTokenRecord,
    toolName: string,
    rawArgs: Record<string, unknown>,
  ) => Promise<unknown>;
}

export function syncLocalBrowserCliConfig(state: McpGatewayTransportHost): void {
    if (!state.deps.dataDir || state.boundPort === null) return;
    if (!state.agentCliByRoute.has("browser")) return;
    const runDir = path.join(state.deps.dataDir, "run");
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    if (!state.localBrowserCliToken || !state.tokens.has(state.localBrowserCliToken)) {
      state.localBrowserCliToken = state.issueToken({
        role: "worker",
        projectId: "local-cli",
        isLocalCli: true,
      });
    }
    const cfgPath = path.join(runDir, "browser-cli.json");
    const payload = {
      schemaVersion: 1,
      pid: process.pid,
      endpoint: state.getAgentCliEndpoint("browser"),
      socketPath: state.unixSocketPath,
      token: state.localBrowserCliToken,
      updatedAt: Date.now(),
    };
    fs.writeFileSync(cfgPath, JSON.stringify(payload, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(cfgPath, 0o600);
      } catch {
        // ignore chmod errors on restricted filesystems
      }
    }
    state.localBrowserCliConfigPath = cfgPath;
  }

export function cleanupLocalBrowserCliConfig(state: McpGatewayTransportHost): void {
    if (state.localBrowserCliToken) {
      state.revokeToken(state.localBrowserCliToken);
      state.localBrowserCliToken = null;
    }
    if (state.localBrowserCliConfigPath && fs.existsSync(state.localBrowserCliConfigPath)) {
      try {
        const raw = JSON.parse(
          fs.readFileSync(state.localBrowserCliConfigPath, "utf8"),
        ) as { pid?: number };
        if (!raw.pid || raw.pid === process.pid) {
          fs.rmSync(state.localBrowserCliConfigPath, { force: true });
        }
      } catch {
        fs.rmSync(state.localBrowserCliConfigPath, { force: true });
      }
    }
    state.localBrowserCliConfigPath = null;
  }

export function syncLocalAgentCliConfig(
  state: McpGatewayTransportHost,
  routeName: string,
  fileName: string,
): void {
    if (!state.deps.dataDir || state.boundPort === null) return;
    if (!state.agentCliByRoute.has(routeName)) return;
    const runDir = path.join(state.deps.dataDir, "run");
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    let existing = state.localAgentCliStates.get(routeName);
    if (!existing || !state.tokens.has(existing.token)) {
      const token = state.issueToken({
        role: "worker",
        projectId: "local-cli",
        isLocalCli: true,
      });
      existing = { token, configPath: path.join(runDir, fileName) };
      state.localAgentCliStates.set(routeName, existing);
    }
    const payload = {
      schemaVersion: 1,
      pid: process.pid,
      endpoint: state.getAgentCliEndpoint(routeName),
      socketPath: state.unixSocketPath,
      token: existing.token,
      updatedAt: Date.now(),
    };
    fs.writeFileSync(existing.configPath, JSON.stringify(payload, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(existing.configPath, 0o600);
      } catch {
        // ignore chmod errors on restricted filesystems
      }
    }
  }

export function cleanupLocalAgentCliConfig(
  state: McpGatewayTransportHost,
  routeName: string,
): void {
    const existing = state.localAgentCliStates.get(routeName);
    if (!existing) return;
    state.localAgentCliStates.delete(routeName);
    state.revokeToken(existing.token);
    if (fs.existsSync(existing.configPath)) {
      try {
        const raw = JSON.parse(
          fs.readFileSync(existing.configPath, "utf8"),
        ) as { pid?: number };
        if (!raw.pid || raw.pid === process.pid) {
          fs.rmSync(existing.configPath, { force: true });
        }
      } catch {
        fs.rmSync(existing.configPath, { force: true });
      }
    }
  }

export async function startGatewayServers(
  state: McpGatewayTransportHost,
): Promise<{ port: number; baseUrl: string }> {
    if (state.server && state.boundPort !== null) {
      return { port: state.boundPort, baseUrl: `http://127.0.0.1:${state.boundPort}` };
    }
    const srv = http.createServer((req, res) => {
      void handleHttpRequest(state, req, res);
    });
    await new Promise<void>((resolve, reject) => {
      srv.once("error", reject);
      srv.listen(0, "127.0.0.1", () => {
        srv.removeListener("error", reject);
        resolve();
      });
    });
    const addr = srv.address();
    if (!addr || typeof addr === "string") {
      srv.close();
      throw new Error("Failed to bind loopback port for SchedulingMcpGateway");
    }
    state.server = srv;
    state.boundPort = addr.port;

    if (state.deps.dataDir && process.platform !== "win32") {
      const runDir = path.join(state.deps.dataDir, "run");
      fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
      const sockPath = path.join(runDir, "gs-browser-agent.sock");
      if (Buffer.byteLength(sockPath, "utf8") < 100) {
        try {
          if (fs.existsSync(sockPath)) fs.rmSync(sockPath, { force: true });
        } catch {
          // ignore stale socket cleanup errors
        }
        try {
          const unixSrv = http.createServer((req, res) => {
            void handleHttpRequest(state, req, res);
          });
          await new Promise<void>((resolve, reject) => {
            unixSrv.once("error", reject);
            unixSrv.listen(sockPath, () => {
              unixSrv.removeListener("error", reject);
              resolve();
            });
          });
          try {
            fs.chmodSync(sockPath, 0o600);
          } catch {
            // ignore chmod errors
          }
          state.unixServer = unixSrv;
          state.unixSocketPath = sockPath;
        } catch {
          state.unixServer = null;
          state.unixSocketPath = null;
        }
      }
    }

    if (state.agentCliByRoute.has("browser")) {
      syncLocalBrowserCliConfig(state);
    }
    if (state.agentCliByRoute.has("preview")) {
      syncLocalAgentCliConfig(state, "preview", "preview-cli.json");
    }

    return { port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` };
  }

export async function stopGatewayServers(state: McpGatewayTransportHost): Promise<void> {
    cleanupLocalBrowserCliConfig(state);
    for (const routeName of Array.from(state.localAgentCliStates.keys())) {
      cleanupLocalAgentCliConfig(state, routeName);
    }
    if (state.unixServer) {
      const us = state.unixServer;
      const sp = state.unixSocketPath;
      state.unixServer = null;
      state.unixSocketPath = null;
      await new Promise<void>((resolve) => {
        us.close(() => resolve());
        us.closeIdleConnections?.();
        us.closeAllConnections?.();
      });
      if (sp) {
        try {
          fs.rmSync(sp, { force: true });
        } catch {
          // ignore
        }
      }
    }
    for (const sse of state.sseClients) {
      try {
        sse.end();
      } catch {}
    }
    state.sseClients.clear();
    if (state.server) {
      const s = state.server;
      state.server = null;
      state.boundPort = null;
      await new Promise<void>((resolve) => {
        s.close(() => resolve());
        s.closeIdleConnections?.();
        s.closeAllConnections?.();
      });
    }
  }

export async function handleHttpRequest(
  state: McpGatewayTransportHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
    const reqUrl = (req.url ?? "").split("?")[0] ?? "";
    const agentMatch = /^\/agent\/([a-z0-9._-]+)\/rpc$/.exec(reqUrl);
    if (agentMatch) {
      await handleAgentCliRpcRequest(state, 
        req,
        res,
        decodeURIComponent(agentMatch[1]!),
      );
      return;
    }
    const pluginMatch = /^\/mcp\/plugins\/([a-z0-9._-]+)\/([a-zA-Z0-9._-]+)$/.exec(
      reqUrl,
    );
    if (pluginMatch) {
      await handlePluginMcpRequest(state, 
        req,
        res,
        decodeURIComponent(pluginMatch[1]!),
        pluginMatch[2]!,
      );
      return;
    }
    const match = /^\/mcp\/([a-zA-Z0-9._-]+)$/.exec(reqUrl);
    if (!match) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }

    const tokenRecord = state.tokens.get(match[1]!);
    if (!tokenRecord) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized or revoked MCP session token" }));
      return;
    }

    if (req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      state.sseClients.add(res);
      req.on("close", () => {
        state.sseClients.delete(res);
      });
      return;
    }

    if (req.method === "DELETE") {
      state.revokeToken(tokenRecord.token);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Method not allowed" }));
      return;
    }

    const bodyText = await new Promise<string>((resolve) => {
      let acc = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        acc += chunk;
      });
      req.on("end", () => resolve(acc));
    });

    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        }),
      );
      return;
    }

    if (Array.isArray(parsed)) {
      const responses = (
        await Promise.all(parsed.map((item) => handleJsonRpcMessage(state, item, tokenRecord)))
      ).filter((r) => r !== null);
      if (responses.length === 0) {
        res.writeHead(202);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(responses));
      return;
    }

    const reply = await handleJsonRpcMessage(state, parsed, tokenRecord);
    if (reply === null) {
      res.writeHead(202);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(reply));
  }

async function handleAgentCliRpcRequest(
  state: McpGatewayTransportHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  routeName: string,
): Promise<void> {
    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is allowed" },
        }),
      );
      return;
    }
    const authHeader = String(req.headers.authorization ?? "").trim();
    const routeHeaderName = `x-gs-${routeName.toLowerCase()}-token`;
    const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : String(
          req.headers[routeHeaderName] ?? req.headers["x-gs-browser-token"] ?? "",
        ).trim();
    const tokenRecord = bearerToken ? state.tokens.get(bearerToken) : undefined;
    if (!tokenRecord) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: "UNAUTHORIZED", message: "Missing, invalid, or revoked agent session token" },
        }),
      );
      return;
    }
    const provider = state.agentCliByRoute.get(routeName);
    if (!provider) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: "AGENT_CLI_PROVIDER_NOT_FOUND", message: `Agent CLI provider '${routeName}' not found` },
        }),
      );
      return;
    }
    if (!state.isAgentCliAllowedForRole(provider, tokenRecord.role)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: {
            code: "FORBIDDEN_ROLE",
            message: `Role '${tokenRecord.role}' is not allowed to invoke '${provider.commandName}'`,
          },
        }),
      );
      return;
    }
    if (
      provider.engineTypes &&
      provider.engineTypes.length > 0 &&
      tokenRecord.projectId &&
      state.deps.resolveProjectEngineType
    ) {
      const projEngine = state.deps.resolveProjectEngineType(tokenRecord.projectId);
      if (projEngine && !provider.engineTypes.includes(projEngine)) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            error: {
              code: "PLUGIN_ENGINE_MISMATCH",
              message: `Agent CLI provider '${routeName}' is not applicable to engine '${projEngine}'`,
            },
          }),
        );
        return;
      }
    }
    if (!provider.isPluginActive()) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: {
            code: "PLUGIN_DISABLED",
            message: `Plugin '${provider.pluginId}' is not installed or is disabled`,
          },
        }),
      );
      return;
    }

    const bodyText = await new Promise<string>((resolve) => {
      let acc = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        acc += chunk;
      });
      req.on("end", () => resolve(acc));
    });

    let parsed: Record<string, unknown>;
    try {
      const raw = JSON.parse(bodyText) as unknown;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new Error("Body must be a JSON object");
      }
      parsed = raw as Record<string, unknown>;
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: "INVALID_JSON", message: "Invalid JSON request body" },
        }),
      );
      return;
    }

    const caller: StudioPluginAgentCallerContext = {
      role: tokenRecord.role,
      projectId: tokenRecord.projectId,
      ...(tokenRecord.ticketId ? { ticketId: tokenRecord.ticketId } : {}),
      ...(tokenRecord.assignmentId ? { assignmentId: tokenRecord.assignmentId } : {}),
      ...(tokenRecord.allowedWorkspaceRoot !== undefined
        ? { allowedWorkspaceRoot: tokenRecord.allowedWorkspaceRoot }
        : {}),
      ...(tokenRecord.isLocalCli ? { isLocalCli: true } : {}),
      tokenKey: crypto.createHash("sha256").update(bearerToken).digest("hex").slice(0, 12),
    };

    try {
      const result = await provider.handleAgentRpc(parsed, caller);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (err) {
      if (err instanceof ServiceError) {
        res.writeHead(err.statusCode, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            error: { code: err.code, message: err.message, status: err.statusCode },
          }),
        );
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: { code: "AGENT_RPC_ERROR", message, status: 500 },
        }),
      );
    }
  }

async function handlePluginMcpRequest(
  state: McpGatewayTransportHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pluginId: string,
  token: string,
): Promise<void> {
    const tokenRecord = state.tokens.get(token);
    if (!tokenRecord) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized or revoked MCP session token" }));
      return;
    }
    const provider = state.pluginMcpProviders.get(pluginId);
    if (!provider) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: "PLUGIN_MCP_NOT_FOUND",
          message: `Plugin MCP provider '${pluginId}' not found`,
        }),
      );
      return;
    }
    // 严格隔离：总控（coordinator / global_coordinator）永远禁止调用插件工具
    if (!state.isPluginMcpAllowedForRole(provider, tokenRecord.role)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: "FORBIDDEN_ROLE",
          message: `Role '${tokenRecord.role}' is not allowed to invoke plugin '${pluginId}' MCP tools`,
        }),
      );
      return;
    }
    if (
      provider.engineTypes &&
      provider.engineTypes.length > 0 &&
      tokenRecord.projectId &&
      state.deps.resolveProjectEngineType
    ) {
      const projEngine = state.deps.resolveProjectEngineType(tokenRecord.projectId);
      if (projEngine && !provider.engineTypes.includes(projEngine)) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: "PLUGIN_ENGINE_MISMATCH",
            message: `Plugin '${pluginId}' MCP tools are not applicable to engine '${projEngine}'`,
          }),
        );
        return;
      }
    }
    if (!provider.isEnabled()) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: "PLUGIN_DISABLED",
          message: `Plugin '${pluginId}' or its MCP mounting is disabled`,
        }),
      );
      return;
    }

    if (req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      state.sseClients.add(res);
      req.on("close", () => {
        state.sseClients.delete(res);
      });
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Method not allowed" }));
      return;
    }

    const bodyText = await new Promise<string>((resolve) => {
      let acc = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        acc += chunk;
      });
      req.on("end", () => resolve(acc));
    });

    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        }),
      );
      return;
    }

    try {
      const caller: StudioPluginMcpCallerContext = {
        role: tokenRecord.role,
        projectId: tokenRecord.projectId,
        ...(tokenRecord.ticketId ? { ticketId: tokenRecord.ticketId } : {}),
        ...(tokenRecord.assignmentId ? { assignmentId: tokenRecord.assignmentId } : {}),
        tokenKey: crypto.createHash("sha256").update(token).digest("hex").slice(0, 12),
      };
      const result = await provider.handleRpc(
        (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>,
        caller,
      );
      if (result === null) {
        res.writeHead(202);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: (parsed as { id?: unknown })?.id ?? null,
          error: {
            code: -32000,
            message: err instanceof Error ? err.message : String(err),
          },
        }),
      );
    }
  }

async function handleJsonRpcMessage(
  state: McpGatewayTransportHost,
  msg: unknown,
  session: ScopedMcpTokenRecord,
): Promise<Record<string, unknown> | null> {
    if (!msg || typeof msg !== "object") {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid JSON-RPC request" },
      };
    }

    const req = msg as {
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    const hasId = req.id !== undefined && req.id !== null;
    const method = req.method ?? "";

    if (!method) {
      return hasId
        ? { jsonrpc: "2.0", id: req.id, error: { code: -32600, message: "Missing method" } }
        : null;
    }

    if (method === "notifications/initialized" || method.startsWith("notifications/")) {
      return null;
    }

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: {
            name: `gamestudio-${session.role}-mcp`,
            version: "3.0.0",
          },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id: req.id, result: {} };
    }

    if (method === "tools/list") {
      state.toolsListedTokens.add(session.token);
      const waiters = state.toolsListedWaiters.get(session.token);
      if (waiters) {
        state.toolsListedWaiters.delete(session.token);
        for (const resolve of waiters) resolve(true);
      }
      const allowedBotToolNames =
        session.role === "bot"
          ? new Set(
              getAllowedGsorgToolNames(session.readScopeTier ?? "R0", {
                autonomy: session.botAutonomy ?? null,
                includeWorkItemReviewTools: true,
                ...(typeof session.canCreateGroup === "boolean"
                  ? { canCreateGroup: session.canCreateGroup }
                  : {}),
              }),
            )
          : null;
      const tools =
        session.role === "worker"
          ? buildWorkerToolsForSession(state.deps.engine, session)
          : allowedBotToolNames
            ? BOT_TOOLS.filter((t) => allowedBotToolNames.has(t.name))
            : TOOLS_BY_ROLE[session.role];
      const resolvedWorkItemId =
        session.workItemId ??
        (session.ticketId
          ? (state.deps.engine.getTicket(session.ticketId)?.itemId ?? undefined)
          : undefined);
      if (session.role === "worker") {
        getDefaultLocalDiagnosticLogger().logDebug({
          domain: "worker",
          event: "worker.tools_injected",
          traceId: session.traceId ?? undefined,
          parentSpanId: session.rootSpanId ?? undefined,
          projectId: session.projectId,
          workItemId: resolvedWorkItemId,
          ticketId: session.ticketId,
          payload: {
            source: "mcp_tools_list",
            tools: tools.map((t) => t.name),
          },
        });
      }
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: { tools },
      };
    }

    if (method === "tools/call") {
      const toolName = String(req.params?.name ?? "");
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      if (session.role !== "bot" && toolName.startsWith("org_")) {
        return {
          jsonrpc: "2.0",
          id: req.id,
          error: {
            code: -32601,
            message: `WORKER_FORBIDDEN_WORK_ITEM_MUTATION: Role '${session.role}' is forbidden from calling org tool '${toolName}'`,
            data: { code: "WORKER_FORBIDDEN_WORK_ITEM_MUTATION" },
          },
        };
      }
      if (!TOOL_NAMES_BY_ROLE[session.role].has(toolName)) {
        return {
          jsonrpc: "2.0",
          id: req.id,
          error: {
            code: -32601,
            message: `Tool '${toolName}' is not permitted for role '${session.role}'`,
          },
        };
      }

      const isWorkerCall = session.role === "worker";
      const isCoordCall =
        session.role === "coordinator" || session.role === "global_coordinator";
      const resolvedWorkItemId =
        session.workItemId ??
        (session.ticketId
          ? (state.deps.engine.getTicket(session.ticketId)?.itemId ?? undefined)
          : undefined);
      const mcpToolSpan =
        isWorkerCall || isCoordCall
          ? getDefaultLocalDiagnosticLogger().startSpan({
              domain: isWorkerCall ? "worker" : "orchestrator",
              event: isWorkerCall ? "worker.tool_call" : "turn.tool_call",
              level: "debug",
              traceId: session.traceId ?? undefined,
              parentSpanId: session.rootSpanId ?? undefined,
              projectId: session.projectId,
              workItemId: resolvedWorkItemId,
              ticketId: session.ticketId,
              memberId: session.memberId,
              turnId: session.botTurnId,
              payload: {
                toolName,
                role: session.role,
                argsSummary: redactSensitiveValue(args),
              },
            })
          : null;
      try {
        const result = await runWithDiagContext(
          {
            traceId: mcpToolSpan?.traceId ?? session.traceId ?? undefined,
            spanId: mcpToolSpan?.spanId ?? session.rootSpanId ?? undefined,
            projectId: session.projectId,
            workItemId: resolvedWorkItemId,
            ticketId: session.ticketId,
            memberId: session.memberId,
            turnId: session.botTurnId,
          },
          () => state.executeTool(session, toolName, args),
        );
        mcpToolSpan?.end({ payload: { toolName, status: "ok" } });
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: {
            content: [{ type: "text", text: JSON.stringify(result) }],
          },
        };
      } catch (err) {
        mcpToolSpan?.fail(err, { payload: { toolName, status: "error" } });
        const message =
          err instanceof z.ZodError
            ? `Invalid arguments for '${toolName}': ${err.issues
                .map((issue) => `${issue.path.join(".") || "args"}: ${issue.message}`)
                .join("; ")}${
                toolName === "worker_request_merge"
                  ? " (required subfields: summary; taskReport.decisions[].{title, decision}; taskReport.technicalChoices[].{topic, chosen, rationale}; taskReport.architecture.modules[].{name, responsibility})"
                  : ""
              }`
            : err instanceof Error
              ? err.message
              : String(err);
        return {
          jsonrpc: "2.0",
          id: req.id,
          error: {
            code: -32003,
            message,
          },
        };
      }
    }

    // Crucial: any unknown method (such as `server/discover` from `agy acp`) receives -32601
    if (!hasId) return null;
    return {
      jsonrpc: "2.0",
      id: req.id,
      error: { code: -32601, message: `Method '${method}' not found` },
    };
  }
