import { WebSocket } from "ws";
import { z } from "zod";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  UNITY_LIVE_MCP_SERVER_NAME,
  UNITY_LIVE_WS_CHANNEL,
  UnityLiveClientWsMessageSchema,
  UnityLiveControlBodySchema,
  UnityLiveInputEventSchema,
  UnityLiveStartBodySchema,
  UnityLiveTransportSchema,
  type UnityLiveClientKind,
  type UnityLiveTransport,
} from "@gamestudio/protocol";
import type { AuthService, AuthUser } from "../../auth/auth-service.js";
import { AuthError } from "../../auth/tokens.js";
import type { ServerConfig } from "../../config.js";
import { validateInput } from "../../http/middleware.js";
import type { SessionRole } from "../../scheduling/runtime-driver.js";
import type { ProjectService } from "../../services/project-service.js";
import type { StudioPluginService } from "../../services/studio-plugin-service.js";
import type { UnityPreviewService } from "../../services/unity-preview-service.js";
import type { StudioPluginAuthGuard, StudioServerPlugin } from "../types.js";
import { resolvePreviewCliBinDir } from "./cli-wrapper.js";
import {
  UnityLiveStreamService,
  type UnityLiveHooks,
  type UnityLiveSubscriberHandle,
  type UnityLiveSubscriberPreferencesPatch,
} from "./live-stream-service.js";
import { UnityGamePreviewProvider } from "./preview-provider.js";

const UNITY_MCP_ALLOWED_ROLES = new Set<SessionRole>([
  "worker",
  "explorer",
  "integrator",
]);

const UNITY_PREVIEW_CLI_ALLOWED_ROLES = new Set<SessionRole>([
  "worker",
  "integrator",
]);

const UnityLiveScreenshotBodySchema = z.object({
  fileName: z.string().trim().min(1).max(120).optional(),
  timeoutMs: z.number().int().min(100).max(15_000).optional(),
});

function parseBoolParam(raw: string | null): boolean {
  return raw === "1" || raw === "true";
}

function parseClientKindParam(raw: string | null): UnityLiveClientKind {
  return raw === "desktop_local" ? "desktop_local" : "remote_web";
}

function parseTransportParam(raw: string | null): UnityLiveTransport {
  const parsed = UnityLiveTransportSchema.safeParse(raw ?? "auto");
  return parsed.success ? parsed.data : "auto";
}

function hasUnityLiveControlPermission(
  auth: {
    hasPermission: (
      user: AuthUser,
      permission: "capability_manage" | "task_manage",
      projectId?: string,
    ) => boolean;
  },
  user: AuthUser,
  projectId: string,
): boolean {
  return (
    auth.hasPermission(user, "capability_manage", projectId) ||
    auth.hasPermission(user, "task_manage", projectId)
  );
}

function assertUnityLiveControlPermission(
  auth: StudioPluginAuthGuard,
  user: AuthUser,
  projectId: string,
): void {
  if (!hasUnityLiveControlPermission(auth, user, projectId)) {
    throw new AuthError(
      "Unity live session control requires editor or admin permission",
      403,
      "FORBIDDEN",
    );
  }
}

export interface UnityPreviewServerPlugin extends StudioServerPlugin {
  liveService: UnityLiveStreamService;
  previewProvider: UnityGamePreviewProvider;
}

/**
 * 构建 Unity 双模游戏预览服务端插件（原生实时画面推流 Live + Worker MCP）：
 * - 统一挂接于 StudioPluginHost：HTTP 路由 + /ws/plugins/gs.unity-game-preview/live + Worker MCP 网关；
 * - 总控（coordinator / global_coordinator）严禁访问 MCP 工具；
 * - 插件禁用/卸载时自动断开所有推流 WS 并回收后台 Standalone Player 进程。
 */
export function createUnityPreviewServerPlugin(deps: {
  config: ServerConfig;
  authService: AuthService;
  projectService: ProjectService;
  studioPluginService: StudioPluginService;
  unityPreviewService: UnityPreviewService;
  hooks?: UnityLiveHooks;
  idleTimeoutMs?: number;
}): UnityPreviewServerPlugin {
  const manifest = BUILTIN_STUDIO_PLUGIN_MANIFESTS.find(
    (m) => m.id === UNITY_GAME_PREVIEW_PLUGIN_ID,
  );
  if (!manifest) {
    throw new Error(`Missing builtin manifest for ${UNITY_GAME_PREVIEW_PLUGIN_ID}`);
  }

  const liveService = new UnityLiveStreamService({
    config: deps.config,
    projectService: deps.projectService,
    pluginService: deps.studioPluginService,
    unityPreviewService: deps.unityPreviewService,
    hooks: deps.hooks,
    idleTimeoutMs: deps.idleTimeoutMs,
  });

  const previewProvider = new UnityGamePreviewProvider({
    unityPreviewService: deps.unityPreviewService,
    liveService,
  });

  const activeSockets = new Set<WebSocket>();

  const closeActiveSockets = () => {
    for (const sock of Array.from(activeSockets)) {
      activeSockets.delete(sock);
      try {
        sock.close(1000, "PLUGIN_DISABLED");
      } catch {
        try {
          sock.terminate();
        } catch {
          // ignore
        }
      }
    }
  };

  return {
    id: UNITY_GAME_PREVIEW_PLUGIN_ID,
    manifest,
    liveService,
    previewProvider,

    registerRoutes(app, host) {
      const userGuard = host.auth.requireUserSession();
      const base = "/api/projects/:projectId/plugins/unity-preview/live";

      app.get(`${base}/status`, { preHandler: userGuard }, async (req) => {
        const { projectId } = req.params as { projectId: string };
        host.projectAccess.assertProjectVisible(req.authUser!, projectId);
        host.auth.assertPermission(req.authUser!, "view", projectId);
        return await liveService.getLiveStatusAsync(projectId);
      });

      app.post(`${base}/start`, { preHandler: userGuard }, async (req) => {
        const { projectId } = req.params as { projectId: string };
        host.projectAccess.assertProjectVisible(req.authUser!, projectId);
        assertUnityLiveControlPermission(host.auth, req.authUser!, projectId);
        const rawBody =
          req.body && typeof req.body === "object"
            ? (req.body as Record<string, unknown>)
            : {};
        const body = validateInput(
          UnityLiveStartBodySchema,
          req.body ?? {},
          "INVALID_UNITY_LIVE_START_INPUT",
        );
        const startInput: Partial<typeof body> = { ...body };
        if (rawBody.width === undefined) delete startInput.width;
        if (rawBody.height === undefined) delete startInput.height;
        if (rawBody.streamWidth === undefined) {
          if (rawBody.width !== undefined && rawBody.height !== undefined) {
            startInput.streamWidth = body.width;
          } else {
            delete startInput.streamWidth;
          }
        }
        if (rawBody.streamHeight === undefined) {
          if (rawBody.width !== undefined && rawBody.height !== undefined) {
            startInput.streamHeight = body.height;
          } else {
            delete startInput.streamHeight;
          }
        }
        return liveService.startLiveSession(projectId, startInput);
      });

      app.post(`${base}/stop`, { preHandler: userGuard }, async (req) => {
        const { projectId } = req.params as { projectId: string };
        host.projectAccess.assertProjectVisible(req.authUser!, projectId);
        assertUnityLiveControlPermission(host.auth, req.authUser!, projectId);
        host.assertPluginActive(UNITY_GAME_PREVIEW_PLUGIN_ID);
        return liveService.stopLiveSession(projectId);
      });

      app.post(`${base}/control`, { preHandler: userGuard }, async (req) => {
        const { projectId } = req.params as { projectId: string };
        host.projectAccess.assertProjectVisible(req.authUser!, projectId);
        assertUnityLiveControlPermission(host.auth, req.authUser!, projectId);
        const body = validateInput(
          UnityLiveControlBodySchema,
          req.body ?? {},
          "INVALID_UNITY_LIVE_CONTROL_INPUT",
        );
        return liveService.sendControl(projectId, body);
      });

      app.post(`${base}/input`, { preHandler: userGuard }, async (req) => {
        const { projectId } = req.params as { projectId: string };
        host.projectAccess.assertProjectVisible(req.authUser!, projectId);
        assertUnityLiveControlPermission(host.auth, req.authUser!, projectId);
        const body = validateInput(
          UnityLiveInputEventSchema,
          req.body ?? {},
          "INVALID_UNITY_LIVE_INPUT",
        );
        return liveService.sendInput(projectId, body);
      });

      app.post(`${base}/screenshot`, { preHandler: userGuard }, async (req) => {
        const { projectId } = req.params as { projectId: string };
        host.projectAccess.assertProjectVisible(req.authUser!, projectId);
        assertUnityLiveControlPermission(host.auth, req.authUser!, projectId);
        const body = validateInput(
          UnityLiveScreenshotBodySchema,
          req.body ?? {},
          "INVALID_UNITY_LIVE_SCREENSHOT_INPUT",
        );
        return await liveService.captureScreenshot(projectId, body);
      });

      app.get(`${base}/console`, { preHandler: userGuard }, async (req) => {
        const { projectId } = req.params as { projectId: string };
        host.projectAccess.assertProjectVisible(req.authUser!, projectId);
        host.auth.assertPermission(req.authUser!, "view", projectId);
        host.assertPluginActive(UNITY_GAME_PREVIEW_PLUGIN_ID);
        const q = (req.query ?? {}) as { limit?: string };
        const parsedLimit = q.limit ? Number(q.limit) : 100;
        const limit = Number.isFinite(parsedLimit) ? parsedLimit : 100;
        return {
          entries: liveService.getConsoleEntries(projectId, limit),
        };
      });
    },

    wsChannels: [
      {
        channel: UNITY_LIVE_WS_CHANNEL,
        onConnect({ ws, user, searchParams }) {
          activeSockets.add(ws);
          let subscribedProjectId: string | null = null;
          let subscriberHandle: UnityLiveSubscriberHandle | null = null;

          const initialPrefs = {
            clientKind: parseClientKindParam(searchParams.get("clientKind")),
            preferredTransport: parseTransportParam(searchParams.get("preferredTransport")),
            supportsWebCodecs: parseBoolParam(searchParams.get("supportsWebCodecs")),
            supportsMseH264: parseBoolParam(searchParams.get("supportsMseH264")),
            binaryFrames: parseBoolParam(searchParams.get("binaryFrames")),
          };

          const safeSend = (payload: Record<string, unknown>) => {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify(payload));
              } catch {
                // ignore broken pipe
              }
            }
          };

          const safeSendBinary = (buf: Buffer) => {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(buf, { binary: true });
              } catch {
                // ignore broken pipe
              }
            }
          };

          const subscribeToProject = (
            projectId: string,
            patch?: UnityLiveSubscriberPreferencesPatch,
          ) => {
            if (!deps.authService.canUserAccessProject(user, projectId)) {
              safeSend({ type: "error", message: `无权访问项目 '${projectId}'` });
              try {
                ws.close(1008, "FORBIDDEN");
              } catch {
                // ignore
              }
              return;
            }
            if (!deps.projectService.getProjectById(projectId)) {
              safeSend({ type: "error", message: `项目 '${projectId}' 不存在` });
              try {
                ws.close(1008, "PROJECT_NOT_FOUND");
              } catch {
                // ignore
              }
              return;
            }
            if (subscriberHandle && subscribedProjectId === projectId) {
              if (patch) {
                subscriberHandle.updatePreferences(patch);
              }
              return;
            }
            if (subscriberHandle) {
              subscriberHandle.unsubscribe();
              subscriberHandle = null;
            }
            subscribedProjectId = projectId;
            subscriberHandle = liveService.subscribeClient(
              projectId,
              (evt) => {
                safeSend(evt as unknown as Record<string, unknown>);
              },
              {
                clientKind: patch?.clientKind ?? initialPrefs.clientKind,
                preferredTransport:
                  patch?.preferredTransport ?? initialPrefs.preferredTransport,
                supportsWebCodecs:
                  patch?.supportsWebCodecs ?? initialPrefs.supportsWebCodecs,
                supportsMseH264:
                  patch?.supportsMseH264 ?? initialPrefs.supportsMseH264,
                binaryFrames: patch?.binaryFrames ?? initialPrefs.binaryFrames,
                onBinaryFrame: safeSendBinary,
                getBufferedAmount: () => ws.bufferedAmount,
              },
            );
          };

          const initialProjectId = searchParams.get("projectId")?.trim();
          if (initialProjectId) {
            subscribeToProject(initialProjectId);
          }

          ws.on("message", (raw, isBinary) => {
            if (isBinary) return;
            let parsed: unknown;
            try {
              parsed = JSON.parse(raw.toString("utf8"));
            } catch {
              return;
            }
            const validated = UnityLiveClientWsMessageSchema.safeParse(parsed);
            if (!validated.success) return;
            const msg = validated.data;

            if (msg.type === "ping") {
              safeSend({ type: "pong", ts: Date.now() });
              return;
            }
            if (msg.type === "subscribe") {
              subscribeToProject(msg.projectId, {
                clientKind: msg.clientKind,
                preferredTransport: msg.preferredTransport,
                supportsWebCodecs: msg.supportsWebCodecs,
                supportsMseH264: msg.supportsMseH264,
                binaryFrames: msg.binaryFrames,
              });
              return;
            }
            if (!subscribedProjectId || !subscriberHandle) {
              safeSend({
                type: "error",
                message: "请先通过 ?projectId= 或 subscribe 消息绑定目标 Unity 项目。",
              });
              return;
            }
            try {
              if (msg.type === "set_transport") {
                subscriberHandle.updatePreferences({
                  preferredTransport: msg.transport,
                });
              } else if (msg.type === "request_keyframe") {
                subscriberHandle.requestKeyframe();
              } else if (msg.type === "input") {
                if (!hasUnityLiveControlPermission(deps.authService, user, subscribedProjectId)) {
                  safeSend({ type: "error", message: "无权操控 Unity 实时画面" });
                  return;
                }
                liveService.sendInput(subscribedProjectId, msg.event);
              } else if (msg.type === "control") {
                if (!hasUnityLiveControlPermission(deps.authService, user, subscribedProjectId)) {
                  safeSend({ type: "error", message: "无权控制 Unity 实时会话" });
                  return;
                }
                liveService.sendControl(subscribedProjectId, msg.command);
              }
            } catch (err) {
              safeSend({
                type: "error",
                message: err instanceof Error ? err.message : String(err),
              });
            }
          });

          const cleanup = () => {
            activeSockets.delete(ws);
            if (subscriberHandle) {
              subscriberHandle.unsubscribe();
              subscriberHandle = null;
            }
            subscribedProjectId = null;
          };

          ws.on("close", cleanup);
          ws.on("error", () => {
            cleanup();
            try {
              ws.terminate();
            } catch {
              // ignore
            }
          });
        },
      },
    ],

    mcpProvider: {
      serverName: UNITY_LIVE_MCP_SERVER_NAME,
      allowedRoles: UNITY_MCP_ALLOWED_ROLES,
      engineTypes: ["unity"],
      isEnabled: () => liveService.shouldAutoMountWorkerMcp(),
      handleRpc: (body) => liveService.handleMcpRpcRequest(body),
    },

    agentCliProvider: {
      routeName: "preview",
      commandName: "gs-preview",
      allowedRoles: UNITY_PREVIEW_CLI_ALLOWED_ROLES,
      engineTypes: ["unity"],
      isEnabled: () => liveService.shouldAutoInjectWorkerCli(),
      handleAgentRpc: (body, caller) => liveService.handleAgentRpc(body, caller),
      getPromptHint: (role) => liveService.getCliPromptHint(role),
      resolveBinDir: () => resolvePreviewCliBinDir({ dataDir: deps.config.dataDir }),
      buildEnv: ({ endpoint, socketPath, token, projectId }) => ({
        GS_PREVIEW_ENDPOINT: endpoint,
        GS_PREVIEW_TOKEN: token,
        ...(socketPath ? { GS_PREVIEW_SOCKET: socketPath } : {}),
        ...(projectId ? { GS_PREVIEW_PROJECT_ID: projectId } : {}),
      }),
    },

    async onStateChanged(record) {
      if (!record.installed || !record.enabled) {
        closeActiveSockets();
        await liveService.close();
      }
    },

    async close() {
      closeActiveSockets();
      await liveService.close();
    },
  };
}
