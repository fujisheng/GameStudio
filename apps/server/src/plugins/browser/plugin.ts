import path from "node:path";
import { WebSocket } from "ws";
import { z } from "zod";
import {
  BUILTIN_BROWSER_API_PREFIX,
  BUILTIN_BROWSER_PLUGIN_ID,
  BuiltinBrowserCdpBodySchema,
  BuiltinBrowserClientWsMessageSchema,
  BuiltinBrowserCreateTabBodySchema,
  BuiltinBrowserElectronBridgeRegisterBodySchema,
  BuiltinBrowserElectronBridgeUnregisterBodySchema,
  BuiltinBrowserEvaluateBodySchema,
  BuiltinBrowserInteractBodySchema,
  BuiltinBrowserLaunchBodySchema,
  BuiltinBrowserLoginWindowBodySchema,
  BuiltinBrowserNavigateBodySchema,
  BuiltinBrowserProvisionBodySchema,
  BuiltinBrowserRunStepsBodySchema,
  BuiltinBrowserSpaceCreateBodySchema,
  BuiltinBrowserSpaceHandoffBodySchema,
  BuiltinBrowserStorageExportBodySchema,
  BuiltinBrowserStorageImportBodySchema,
  BuiltinBrowserViewportBodySchema,
} from "@gamestudio/protocol";
import {
  assertUserPermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../../http/middleware.js";
import type { AuthUser } from "../../auth/auth-service.js";
import { AuthError } from "../../auth/tokens.js";
import type { SessionRole } from "../../scheduling/runtime-driver.js";
import type { ServerConfig } from "../../config.js";
import type { StudioPluginService } from "../../services/studio-plugin-service.js";
import type { StudioServerPlugin } from "../types.js";
import {
  BuiltinBrowserPluginService,
  type BuiltinBrowserPluginHooks,
} from "./browser-service.js";
import { resolveBrowserCliBinDir } from "./cli-wrapper.js";
import { migrateLegacyBrowserPluginDataDir } from "./data-migration.js";
import { loadBuiltinBrowserManifest } from "./manifest.js";
import { validateCustomMirrorUrl } from "./runtime-manager.js";

const BrowserSpaceOptionalBodySchema = z.object({
  spaceId: z.string().trim().min(1).optional(),
});

const BrowserTabTargetBodySchema = z.object({
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
});

const BrowserScreenshotBodySchema = z.object({
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
  fullPage: z.boolean().optional(),
});

function assertBrowserInteractivePermission(appCtx: AppContext, user: AuthUser): void {
  if (
    appCtx.authService.hasPermission(user, "capability_manage") ||
    appCtx.authService.hasPermission(user, "task_manage")
  ) {
    return;
  }
  throw new AuthError(
    "Interactive browser operations require editor or admin permission",
    403,
    "FORBIDDEN",
  );
}

const BROWSER_AGENT_CLI_ALLOWED_ROLES = new Set<SessionRole>([
  "worker",
  "integrator",
]);

/** 构建 内置浏览器 独立隔离内嵌浏览器服务端插件（严格走统一插件宿主，零核心硬编码） */
export function createBuiltinBrowserServerPlugin(deps: {
  config: ServerConfig;
  studioPluginService: StudioPluginService;
  hooks?: BuiltinBrowserPluginHooks;
}): StudioServerPlugin {
  const manifest = loadBuiltinBrowserManifest();
  migrateLegacyBrowserPluginDataDir(deps.config.dataDir);
  const pluginDataDir = path.join(deps.config.dataDir, "plugins", BUILTIN_BROWSER_PLUGIN_ID);
  const service = new BuiltinBrowserPluginService(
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
    id: BUILTIN_BROWSER_PLUGIN_ID,
    manifest,
    deprecatedConfigKeys: ["mode", "executablePath", "cliPath", "autoMountWorkerMcp"],

    registerRoutes(app, host) {
      const userGuard = requireUserSession(host.appCtx);
      const base = BUILTIN_BROWSER_API_PREFIX;

      app.get(`${base}/status`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        return service.getStatus();
      });

      app.post(
        `${base}/electron-bridge/register`,
        { preHandler: userGuard },
        async (req) => {
          assertBrowserInteractivePermission(host.appCtx, req.authUser!);
          const body = validateInput(
            BuiltinBrowserElectronBridgeRegisterBodySchema,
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
          assertBrowserInteractivePermission(host.appCtx, req.authUser!);
          const body = validateInput(
            BuiltinBrowserElectronBridgeUnregisterBodySchema,
            req.body ?? {},
            "INVALID_ELECTRON_BRIDGE_INPUT",
          );
          return service.unregisterElectronBridge(body.bridgeId);
        },
      );

      app.post(`${base}/runtime/provision`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserProvisionBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_PROVISION_INPUT",
        );
        if (body.mirror === "custom" || body.customMirrorUrl !== undefined) {
          validateCustomMirrorUrl(body.customMirrorUrl ?? "");
        }
        return service.provisionRuntime(body);
      });

      app.delete(`${base}/runtime`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        return service.removeRuntime();
      });

      app.post(`${base}/profile/reset`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        return service.resetProfile();
      });

      app.post(`${base}/login-window/open`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserLoginWindowBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_LOGIN_WINDOW_INPUT",
        );
        return service.openLoginWindow(body.url);
      });

      app.post(`${base}/login-window/close`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        return service.returnToHeadless();
      });

      app.post(`${base}/storage/export`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserStorageExportBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_STORAGE_EXPORT_INPUT",
        );
        return service.exportStorageState(body);
      });

      app.post(`${base}/storage/import`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const rawBody = req.body as Record<string, unknown> | undefined;
        const normalizedBody =
          rawBody && typeof rawBody === "object" && "storageState" in rawBody
            ? rawBody
            : { storageState: rawBody ?? {}, clearExisting: false };
        const body = validateInput(
          BuiltinBrowserStorageImportBodySchema,
          normalizedBody,
          "INVALID_BROWSER_STORAGE_IMPORT_INPUT",
        );
        return service.importStorageState(body);
      });

      app.post(`${base}/launch`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserLaunchBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_LAUNCH_INPUT",
        );
        return service.launch(body);
      });

      app.post(`${base}/stop`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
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
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserSpaceCreateBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_SPACE_INPUT",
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
          assertBrowserInteractivePermission(host.appCtx, req.authUser!);
          const { spaceId } = req.params as { spaceId: string };
          return service.watchSpace(spaceId);
        },
      );

      app.post(
        `${base}/spaces/:spaceId/handoff`,
        { preHandler: userGuard },
        async (req) => {
          assertBrowserInteractivePermission(host.appCtx, req.authUser!);
          const { spaceId } = req.params as { spaceId: string };
          const body = validateInput(
            BuiltinBrowserSpaceHandoffBodySchema,
            req.body ?? {},
            "INVALID_BROWSER_HANDOFF_INPUT",
          );
          return service.handOffSpace(spaceId, body.reason);
        },
      );

      app.post(
        `${base}/spaces/:spaceId/takeover`,
        { preHandler: userGuard },
        async (req) => {
          assertBrowserInteractivePermission(host.appCtx, req.authUser!);
          const { spaceId } = req.params as { spaceId: string };
          return service.takeOverSpace(spaceId);
        },
      );

      app.post(
        `${base}/spaces/:spaceId/handback`,
        { preHandler: userGuard },
        async (req) => {
          assertBrowserInteractivePermission(host.appCtx, req.authUser!);
          const { spaceId } = req.params as { spaceId: string };
          return service.handBackSpace(spaceId);
        },
      );

      app.post(
        `${base}/spaces/:spaceId/finish`,
        { preHandler: userGuard },
        async (req) => {
          assertBrowserInteractivePermission(host.appCtx, req.authUser!);
          const { spaceId } = req.params as { spaceId: string };
          return service.finishAgentSpace(spaceId);
        },
      );

      app.post(`${base}/run-steps`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserRunStepsBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_RUN_STEPS_INPUT",
        );
        return service.runSteps(body, undefined, { actor: "user" });
      });

      app.post(`${base}/tabs`, { preHandler: userGuard }, async (req, reply) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserCreateTabBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_TAB_INPUT",
        );
        return reply.status(201).send(await service.createTab(body));
      });

      app.post(
        `${base}/tabs/:tabId/activate`,
        { preHandler: userGuard },
        async (req) => {
          assertBrowserInteractivePermission(host.appCtx, req.authUser!);
          const { tabId } = req.params as { tabId: string };
          const body = validateInput(
            BrowserSpaceOptionalBodySchema,
            req.body ?? {},
            "INVALID_BROWSER_TAB_INPUT",
          );
          return service.activateTab(tabId, {
            actor: "user",
            spaceId: body.spaceId,
          });
        },
      );

      app.delete(`${base}/tabs/:tabId`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const { tabId } = req.params as { tabId: string };
        return service.closeTab(tabId, { actor: "user" });
      });

      app.post(`${base}/navigate`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserNavigateBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_NAVIGATE_INPUT",
        );
        return service.navigate(body);
      });

      app.post(`${base}/reload`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BrowserTabTargetBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_TAB_INPUT",
        );
        return service.reload(body.tabId, body.spaceId);
      });

      app.post(`${base}/back`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BrowserTabTargetBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_TAB_INPUT",
        );
        return service.goBack(body.tabId, body.spaceId);
      });

      app.post(`${base}/forward`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BrowserTabTargetBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_TAB_INPUT",
        );
        return service.goForward(body.tabId, body.spaceId);
      });

      app.post(`${base}/viewport`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserViewportBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_VIEWPORT_INPUT",
        );
        return service.setViewport(body);
      });

      app.post(`${base}/snapshot`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BrowserTabTargetBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_TAB_INPUT",
        );
        return service.captureSnapshot(body.tabId, { spaceId: body.spaceId });
      });

      app.post(`${base}/screenshot`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BrowserScreenshotBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_SCREENSHOT_INPUT",
        );
        return service.captureScreenshot({
          tabId: body.tabId,
          spaceId: body.spaceId,
          fullPage: Boolean(body.fullPage),
        });
      });

      app.post(`${base}/interact`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserInteractBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_INTERACT_INPUT",
        );
        return service.interact(body);
      });

      app.post(`${base}/eval`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserEvaluateBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_EVAL_INPUT",
        );
        return service.evaluate(body);
      });

      app.post(`${base}/cdp`, { preHandler: userGuard }, async (req) => {
        assertBrowserInteractivePermission(host.appCtx, req.authUser!);
        const body = validateInput(
          BuiltinBrowserCdpBodySchema,
          req.body ?? {},
          "INVALID_BROWSER_CDP_INPUT",
        );
        return service.sendCdp(body);
      });

      app.get(`${base}/console`, { preHandler: userGuard }, async (req) => {
        assertUserPermission(host.appCtx, req.authUser!, "view");
        service.assertPluginActive();
        const q = (req.query ?? {}) as { limit?: string; clear?: string };
        const parsedLimit = q.limit ? Number(q.limit) : 100;
        const limit = Number.isFinite(parsedLimit)
          ? Math.max(1, Math.min(200, Math.round(parsedLimit)))
          : 100;
        return {
          entries: service.getConsoleEntries(
            limit,
            q.clear === "1" || q.clear === "true",
          ),
        };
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
            const validated = BuiltinBrowserClientWsMessageSchema.safeParse(parsed);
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
                    : "BROWSER_WS_COMMAND_FAILED";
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

    agentCliProvider: {
      routeName: "browser",
      commandName: "gs-browser",
      allowedRoles: BROWSER_AGENT_CLI_ALLOWED_ROLES,
      isEnabled: () => service.shouldAutoInjectWorkerCli(),
      handleAgentRpc: (body, caller) => service.handleAgentRpc(body, caller),
      getPromptHint: (role) => service.getCliPromptHint(role),
      resolveBinDir: () => resolveBrowserCliBinDir({ dataDir: deps.config.dataDir }),
      buildEnv: ({ endpoint, socketPath, token }) => ({
        GS_BROWSER_ENDPOINT: endpoint,
        GS_BROWSER_TOKEN: token,
        ...(socketPath ? { GS_BROWSER_SOCKET: socketPath } : {}),
      }),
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
