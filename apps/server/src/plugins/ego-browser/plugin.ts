import path from "node:path";
import { WebSocket } from "ws";
import {
  EGO_BROWSER_API_PREFIX,
  EGO_BROWSER_PLUGIN_ID,
  EgoBrowserCdpBodySchema,
  EgoBrowserClientWsMessageSchema,
  EgoBrowserCreateTabBodySchema,
  EgoBrowserElectronBridgeRegisterBodySchema,
  EgoBrowserElectronBridgeUnregisterBodySchema,
  EgoBrowserEvaluateBodySchema,
  EgoBrowserInteractBodySchema,
  EgoBrowserLaunchBodySchema,
  EgoBrowserLoginWindowBodySchema,
  EgoBrowserNavigateBodySchema,
  EgoBrowserProvisionBodySchema,
  EgoBrowserRunStepsBodySchema,
  EgoBrowserSpaceCreateBodySchema,
  EgoBrowserSpaceHandoffBodySchema,
  EgoBrowserStorageExportBodySchema,
  EgoBrowserStorageImportBodySchema,
  EgoBrowserViewportBodySchema,
} from "@gamestudio/protocol";
import {
  assertUserPermission,
  requireUserSession,
  validateInput,
} from "../../http/middleware.js";
import type { SessionRole } from "../../scheduling/runtime-driver.js";
import type { ServerConfig } from "../../config.js";
import type { StudioPluginService } from "../../services/studio-plugin-service.js";
import type { StudioServerPlugin } from "../types.js";
import {
  EgoBrowserPluginService,
  type EgoBrowserPluginHooks,
} from "./browser-service.js";
import { loadEgoBrowserManifest } from "./manifest.js";

const EGO_MCP_ALLOWED_ROLES = new Set<SessionRole>([
  "worker",
  "explorer",
  "integrator",
]);

/** 构建 Ego Light 独立隔离内嵌浏览器服务端插件（严格走统一插件宿主，零核心硬编码） */
export function createEgoBrowserServerPlugin(deps: {
  config: ServerConfig;
  studioPluginService: StudioPluginService;
  hooks?: EgoBrowserPluginHooks;
}): StudioServerPlugin {
  const manifest = loadEgoBrowserManifest();
  const pluginDataDir = path.join(deps.config.dataDir, "plugins", EGO_BROWSER_PLUGIN_ID);
  const service = new EgoBrowserPluginService(
    pluginDataDir,
    deps.studioPluginService,
    deps.hooks,
  );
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
    id: EGO_BROWSER_PLUGIN_ID,
    manifest,
    deprecatedConfigKeys: ["mode", "executablePath", "cliPath"],

    registerRoutes(app, host) {
      const userGuard = requireUserSession(host.appCtx);
      const base = EGO_BROWSER_API_PREFIX;

      app.get(`${base}/status`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        return service.getStatus();
      });

      app.post(
        `${base}/electron-bridge/register`,
        { preHandler: userGuard },
        async (req) => {
          assertUserPermission(host.appCtx, req.authUser!, "view");
          const body = validateInput(
            EgoBrowserElectronBridgeRegisterBodySchema,
            req.body ?? {},
            "INVALID_ELECTRON_BRIDGE_INPUT",
          );
          return service.registerElectronBridge(body);
        },
      );

      app.post(
        `${base}/electron-bridge/unregister`,
        { preHandler: userGuard },
        async (req) => {
          assertUserPermission(host.appCtx, req.authUser!, "view");
          const body = validateInput(
            EgoBrowserElectronBridgeUnregisterBodySchema,
            req.body ?? {},
            "INVALID_ELECTRON_BRIDGE_INPUT",
          );
          return service.unregisterElectronBridge(body.bridgeId);
        },
      );

      app.post(`${base}/runtime/provision`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserProvisionBodySchema,
          req.body ?? {},
          "INVALID_EGO_PROVISION_INPUT",
        );
        return service.provisionRuntime(body);
      });

      app.delete(`${base}/runtime`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        return service.removeRuntime();
      });

      app.post(`${base}/profile/reset`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        return service.resetProfile();
      });

      app.post(`${base}/login-window/open`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserLoginWindowBodySchema,
          req.body ?? {},
          "INVALID_EGO_LOGIN_WINDOW_INPUT",
        );
        return service.openLoginWindow(body.url);
      });

      app.post(`${base}/login-window/close`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        return service.returnToHeadless();
      });

      app.post(`${base}/storage/export`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserStorageExportBodySchema,
          req.body ?? {},
          "INVALID_EGO_STORAGE_EXPORT_INPUT",
        );
        return service.exportStorageState(body);
      });

      app.post(`${base}/storage/import`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const rawBody = req.body as Record<string, unknown> | undefined;
        const normalizedBody =
          rawBody && typeof rawBody === "object" && "storageState" in rawBody
            ? rawBody
            : { storageState: rawBody ?? {}, clearExisting: false };
        const body = validateInput(
          EgoBrowserStorageImportBodySchema,
          normalizedBody,
          "INVALID_EGO_STORAGE_IMPORT_INPUT",
        );
        return service.importStorageState(body);
      });

      app.post(`${base}/launch`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserLaunchBodySchema,
          req.body ?? {},
          "INVALID_EGO_LAUNCH_INPUT",
        );
        return service.launch(body);
      });

      app.post(`${base}/stop`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        service.assertPluginActive();
        return service.stop();
      });

      app.get(`${base}/spaces`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const status = service.getStatus();
        return {
          spaces: status.spaces ?? service.listSpaces(),
          watchedSpaceId: status.watchedSpaceId ?? "space-user",
          pendingHandoffCount: status.pendingHandoffCount ?? 0,
        };
      });

      app.post(`${base}/spaces`, { preHandler: userGuard }, async (req, reply) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserSpaceCreateBodySchema,
          req.body ?? {},
          "INVALID_EGO_SPACE_INPUT",
        );
        const created = await service.openAgentSpace({
          name: body.name,
          url: body.url,
          isolated: body.isolated,
          createNew: body.createNew,
        });
        return reply.status(201).send(created);
      });

      app.post(
        `${base}/spaces/:spaceId/watch`,
        { preHandler: userGuard },
        async (req) => {
          assertUserPermission(host.appCtx, req.authUser!, "view");
          const { spaceId } = req.params as { spaceId: string };
          return service.watchSpace(spaceId);
        },
      );

      app.post(
        `${base}/spaces/:spaceId/handoff`,
        { preHandler: userGuard },
        async (req) => {
          assertUserPermission(host.appCtx, req.authUser!, "view");
          const { spaceId } = req.params as { spaceId: string };
          const body = validateInput(
            EgoBrowserSpaceHandoffBodySchema,
            req.body ?? {},
            "INVALID_EGO_HANDOFF_INPUT",
          );
          return service.handOffSpace(spaceId, body.reason);
        },
      );

      app.post(
        `${base}/spaces/:spaceId/takeover`,
        { preHandler: userGuard },
        async (req) => {
          assertUserPermission(host.appCtx, req.authUser!, "view");
          const { spaceId } = req.params as { spaceId: string };
          return service.takeOverSpace(spaceId);
        },
      );

      app.post(
        `${base}/spaces/:spaceId/handback`,
        { preHandler: userGuard },
        async (req) => {
          assertUserPermission(host.appCtx, req.authUser!, "view");
          const { spaceId } = req.params as { spaceId: string };
          return service.handBackSpace(spaceId);
        },
      );

      app.post(
        `${base}/spaces/:spaceId/finish`,
        { preHandler: userGuard },
        async (req) => {
          assertUserPermission(host.appCtx, req.authUser!, "view");
          const { spaceId } = req.params as { spaceId: string };
          return service.finishAgentSpace(spaceId);
        },
      );

      app.post(`${base}/run-steps`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserRunStepsBodySchema,
          req.body ?? {},
          "INVALID_EGO_RUN_STEPS_INPUT",
        );
        return service.runSteps(body, undefined, { actor: "user" });
      });

      app.post(`${base}/tabs`, { preHandler: userGuard }, async (req, reply) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserCreateTabBodySchema,
          req.body ?? {},
          "INVALID_EGO_TAB_INPUT",
        );
        return reply.status(201).send(await service.createTab(body));
      });

      app.post(
        `${base}/tabs/:tabId/activate`,
        { preHandler: userGuard },
        async (req) => {
          assertUserPermission(host.appCtx, req.authUser!, "view");
          const { tabId } = req.params as { tabId: string };
          const body = (req.body ?? {}) as { spaceId?: string };
          return service.activateTab(tabId, {
            actor: "user",
            spaceId: body.spaceId,
          });
        },
      );

      app.delete(`${base}/tabs/:tabId`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const { tabId } = req.params as { tabId: string };
        return service.closeTab(tabId, { actor: "user" });
      });

      app.post(`${base}/navigate`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserNavigateBodySchema,
          req.body ?? {},
          "INVALID_EGO_NAVIGATE_INPUT",
        );
        return service.navigate(body);
      });

      app.post(`${base}/reload`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = (req.body ?? {}) as { tabId?: string; spaceId?: string };
        return service.reload(body.tabId, body.spaceId);
      });

      app.post(`${base}/back`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = (req.body ?? {}) as { tabId?: string; spaceId?: string };
        return service.goBack(body.tabId, body.spaceId);
      });

      app.post(`${base}/forward`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = (req.body ?? {}) as { tabId?: string; spaceId?: string };
        return service.goForward(body.tabId, body.spaceId);
      });

      app.post(`${base}/viewport`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserViewportBodySchema,
          req.body ?? {},
          "INVALID_EGO_VIEWPORT_INPUT",
        );
        return service.setViewport(body);
      });

      app.post(`${base}/snapshot`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = (req.body ?? {}) as { tabId?: string; spaceId?: string };
        return service.captureSnapshot(body.tabId, { spaceId: body.spaceId });
      });

      app.post(`${base}/screenshot`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = (req.body ?? {}) as {
          tabId?: string;
          spaceId?: string;
          fullPage?: boolean;
        };
        return service.captureScreenshot({
          tabId: body.tabId,
          spaceId: body.spaceId,
          fullPage: Boolean(body.fullPage),
        });
      });

      app.post(`${base}/interact`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserInteractBodySchema,
          req.body ?? {},
          "INVALID_EGO_INTERACT_INPUT",
        );
        return service.interact(body);
      });

      app.post(`${base}/eval`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserEvaluateBodySchema,
          req.body ?? {},
          "INVALID_EGO_EVAL_INPUT",
        );
        return service.evaluate(body);
      });

      app.post(`${base}/cdp`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const body = validateInput(
          EgoBrowserCdpBodySchema,
          req.body ?? {},
          "INVALID_EGO_CDP_INPUT",
        );
        return service.sendCdp(body);
      });

      app.get(`${base}/console`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        service.assertPluginActive();
        const q = (req.query ?? {}) as { limit?: string; clear?: string };
        return {
          entries: service.getConsoleEntries(
            q.limit ? Number(q.limit) : 100,
            q.clear === "1" || q.clear === "true",
          ),
        };
      });

      app.post(`${base}/mcp`, { preHandler: userGuard }, async (req, reply) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        const res = await service.handleMcpRpcRequest(
          (req.body ?? {}) as Record<string, unknown>,
        );
        if (res === null) {
          return reply.status(202).send();
        }
        return res;
      });
    },

    wsChannels: [
      {
        channel: "stream",
        onConnect({ ws, searchParams }) {
          activeSockets.add(ws);
          const eventsOnly =
            searchParams.get("eventsOnly") === "1" ||
            searchParams.get("eventsOnly") === "true";
          const unsubscribe = service.subscribeClient(
            (evt) => {
              if (ws.readyState === WebSocket.OPEN) {
                try {
                  ws.send(JSON.stringify(evt));
                } catch {
                  // ignore
                }
              }
            },
            { eventsOnly },
          );

          ws.on("message", (raw) => {
            let parsed: unknown;
            try {
              parsed = JSON.parse(raw.toString("utf8"));
            } catch {
              return;
            }
            const validated = EgoBrowserClientWsMessageSchema.safeParse(parsed);
            if (!validated.success) return;
            if (validated.data.type === "ping") {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "pong", timestamp: Date.now() }));
              }
              return;
            }
            void service.handleClientWsMessage(validated.data).catch((err) => {
              if (ws.readyState === WebSocket.OPEN) {
                const errCode =
                  err && typeof err === "object" && "code" in err && typeof (err as { code?: unknown }).code === "string"
                    ? (err as { code: string }).code
                    : "EGO_WS_COMMAND_FAILED";
                ws.send(
                  JSON.stringify({
                    type: "error",
                    code: errCode,
                    message: err instanceof Error ? err.message : String(err),
                  }),
                );
              }
            });
          });

          const cleanup = () => {
            activeSockets.delete(ws);
            unsubscribe();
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

    attachWsBroadcaster(emitUtilityBadge) {
      service.setUtilityBadgeEmitter(emitUtilityBadge);
    },

    mcpProvider: {
      serverName: "gs-ego-browser",
      allowedRoles: EGO_MCP_ALLOWED_ROLES,
      isEnabled: () => service.shouldAutoMountWorkerMcp(),
      handleRpc: (body, caller) => service.handleMcpRpcRequest(body, caller),
      getPromptHint: (role) => service.getMcpPromptHint(role),
    },

    async onStateChanged(record) {
      if (!record.installed || !record.enabled) {
        await service.stop();
        closeActiveSockets();
      }
    },

    async close() {
      closeActiveSockets();
      await service.close();
    },
  };
}
