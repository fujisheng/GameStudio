import {
  BUILTIN_BROWSER_PLUGIN_ID,
  GenerateUnitySampleBodySchema,
  TriggerUnityWebGLBuildBodySchema,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
} from "@gamestudio/protocol";
import type { AuthService } from "../auth/auth-service.js";
import type { ServerConfig } from "../config.js";
import type { ProjectService } from "../services/project-service.js";
import type { StudioPluginService } from "../services/studio-plugin-service.js";
import type { UnityPreviewService } from "../services/unity-preview-service.js";
import type { BuiltinBrowserPluginHooks } from "./browser/browser-service.js";
import { createBuiltinBrowserServerPlugin } from "./browser/plugin.js";
import type { StudioPluginHost } from "./host.js";
import type { UnityLiveHooks } from "./unity-preview/live-stream-service.js";
import { createUnityPreviewServerPlugin } from "./unity-preview/plugin.js";

/** 注册内置/本地扩展服务端插件（全部通过 StudioPluginHost 统一装配） */
export function registerLocalServerPlugins(
  host: StudioPluginHost,
  deps: {
    config: ServerConfig;
    authService: AuthService;
    projectService: ProjectService;
    studioPluginService: StudioPluginService;
    unityPreviewService: UnityPreviewService;
    pluginOptions?: Record<string, unknown>;
  },
): void {
  const browserHooks = deps.pluginOptions?.[BUILTIN_BROWSER_PLUGIN_ID] as
    | BuiltinBrowserPluginHooks
    | undefined;
  host.register(
    createBuiltinBrowserServerPlugin({
      config: deps.config,
      studioPluginService: deps.studioPluginService,
      hooks: browserHooks,
    }),
  );

  const unityLiveHooks = deps.pluginOptions?.[UNITY_GAME_PREVIEW_PLUGIN_ID] as
    | UnityLiveHooks
    | undefined;
  host.register(
    createUnityPreviewServerPlugin({
      config: deps.config,
      authService: deps.authService,
      projectService: deps.projectService,
      studioPluginService: deps.studioPluginService,
      unityPreviewService: deps.unityPreviewService,
      hooks: unityLiveHooks,
    }),
  );

  // Wave 3-4 transitional adapter: exposes UnityPreviewService through the standard
  // GamePreviewProvider contract without modifying W3-5-exclusive unity-preview files.
  host.registerGamePreviewProvider(UNITY_GAME_PREVIEW_PLUGIN_ID, {
    pluginId: UNITY_GAME_PREVIEW_PLUGIN_ID,
    engineTypes: ["unity"],
    supportsLiveStream: true,
    supportsHeadlessBuild: true,
    supportsVerificationSample: true,
    getStatus: (projectId) =>
      deps.unityPreviewService.getUnityPreviewStatus(projectId),
    resolveServableDir: (projectId) => ({
      buildDir: deps.unityPreviewService.resolveServableBuildDir(projectId),
    }),
    updateConfig: (projectId, config) =>
      deps.unityPreviewService.updateProjectConfig(
        projectId,
        typeof config.webglBuildPath === "string" || config.webglBuildPath === null
          ? config.webglBuildPath
          : null,
      ),
    startHeadlessBuild: (projectId, input) =>
      deps.unityPreviewService.startHeadlessWebGLBuild(
        projectId,
        TriggerUnityWebGLBuildBodySchema.parse(input),
      ),
    generateVerificationSample: (projectId, input) =>
      deps.unityPreviewService.generateVerificationSample(
        projectId,
        GenerateUnitySampleBodySchema.parse(input),
      ),
  });
}
