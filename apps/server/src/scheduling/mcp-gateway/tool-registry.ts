import { COORD_TOOL_HANDLERS } from "./handlers-coord.js";
import { GLOBAL_COORD_TOOL_HANDLERS } from "./handlers-global-coord.js";
import { WORKER_TOOL_HANDLERS } from "./handlers-worker.js";
import {
  createWorkspaceToolHandlers,
  type WorkspaceToolHandlerDeps,
} from "./handlers-workspace.js";
import type { McpToolHandler, McpToolHandlerContext, ScopedMcpTokenRecord } from "./types.js";

export const MCP_TOOL_HANDLERS: Record<string, McpToolHandler> = {
  ...COORD_TOOL_HANDLERS,
  ...GLOBAL_COORD_TOOL_HANDLERS,
  ...WORKER_TOOL_HANDLERS,
};

export function createWorkspaceMcpHandlers(
  deps: WorkspaceToolHandlerDeps,
): Record<string, McpToolHandler> {
  return createWorkspaceToolHandlers(deps);
}

export async function executeMcpTool(
  ctx: McpToolHandlerContext,
  session: ScopedMcpTokenRecord,
  toolName: string,
  rawArgs: Record<string, unknown>,
  botToolHandler:
    | ((session: ScopedMcpTokenRecord, toolName: string, args: Record<string, unknown>) => Promise<unknown>)
    | null,
  extraHandlers?: Record<string, McpToolHandler>,
): Promise<unknown> {
  if (session.role === "bot") {
    if (!botToolHandler) {
      throw new Error("Bot gsorg tool handler is not configured");
    }
    return botToolHandler(session, toolName, rawArgs);
  }
  const handler = extraHandlers?.[toolName] ?? MCP_TOOL_HANDLERS[toolName];
  if (!handler) {
    throw new Error(`Unknown MCP tool '${toolName}'`);
  }
  return handler(ctx, session, rawArgs);
}
