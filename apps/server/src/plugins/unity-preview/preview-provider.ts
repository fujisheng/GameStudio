import path from "node:path";
import {
  GenerateUnitySampleBodySchema,
  TriggerUnityWebGLBuildBodySchema,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  type GenerateUnitySampleBody,
  type ProjectEngineType,
  type TriggerUnityWebGLBuildBody,
  type UnityLiveConsoleEntry,
  type UnityLiveControlBody,
  type UnityLiveInputEvent,
  type UnityLiveStartBody,
  type UnityLiveStatus,
  type UnityPreviewBuildJob,
  type UnityPreviewStatusResponse,
} from "@gamestudio/protocol";
import type { UnityPreviewService } from "../../services/unity-preview-service.js";
import type { GamePreviewProvider, GamePreviewServableTarget } from "../types.js";
import {
  UNITY_UPM_PACKAGE_NAME,
  cleanupLegacyAssetsBridge,
  inspectUnityLivePreviewUpmStatus,
  installUnityLivePreviewUpmPackage,
  rollbackUnityLivePreviewUpmPackage,
  uninstallUnityLivePreviewUpmPackage,
  updateUnityLivePreviewUpmPackage,
  type CleanupLegacyAssetsBridgeResult,
  type EnsureUnityLiveBridgeOptions,
  type InstalledUnityUpmPackage,
  type RollbackUnityUpmResult,
  type UninstallUnityUpmResult,
  type UnityUpmPackageStatus,
} from "./bridge-generator.js";
import type { UnityLiveStreamService } from "./live-stream-service.js";

export interface GamePreviewCapabilities {
  supportsLiveStream: boolean;
  supportsWebBuild: boolean;
  supportsSampleBuild: boolean;
  supportsManagedPackage: boolean;
  supportsInputInjection: boolean;
  supportsScreenshot: boolean;
  supportsConsoleLogs: boolean;
}

export interface GamePreviewPackageManager {
  inspect(projectId: string): UnityUpmPackageStatus | null;
  install(projectId: string, options?: EnsureUnityLiveBridgeOptions): InstalledUnityUpmPackage;
  update(projectId: string, options?: EnsureUnityLiveBridgeOptions): InstalledUnityUpmPackage;
  uninstall(projectId: string): UninstallUnityUpmResult;
  rollback(projectId: string): RollbackUnityUpmResult;
  cleanupLegacyAssets(projectId: string): CleanupLegacyAssetsBridgeResult;
}

/**
 * Engine-agnostic preview provider contract ready to be mounted onto
 * StudioServerPlugin.previewProvider during Wave 3 integration (W3-4).
 */
export interface GamePreviewProviderContract<
  TStatus = unknown,
  TLiveStatus = unknown,
  TBuildJob = unknown,
> {
  readonly engineType: ProjectEngineType;
  readonly capabilities: GamePreviewCapabilities;
  getStatus(projectId: string): TStatus;
  getLiveStatus(
    projectId: string,
    options?: { allowCachedInspection?: boolean },
  ): Promise<TLiveStatus>;
  resolveServableBuildDir(projectId: string): string | null;
  updateBuildConfig(projectId: string, buildPath: string | null): TStatus;
  startBuild(projectId: string, input: TriggerUnityWebGLBuildBody): TBuildJob;
  generateSample(projectId: string, body?: GenerateUnitySampleBody): TStatus;
  startLiveSession(
    projectId: string,
    input?: Partial<UnityLiveStartBody>,
  ): Promise<TLiveStatus>;
  stopLiveSession(projectId: string): Promise<TLiveStatus>;
  sendInput(projectId: string, event: UnityLiveInputEvent): void;
  sendControl(projectId: string, command: UnityLiveControlBody): { sent: boolean };
  captureScreenshot(
    projectId: string,
    options?: { fileName?: string; timeoutMs?: number },
  ): Promise<{ filePath: string; width: number; height: number; dataBase64: string }>;
  getConsoleEntries(projectId: string, limit?: number): UnityLiveConsoleEntry[];
  readonly packageManager: GamePreviewPackageManager;
  close(): Promise<void>;
}

/**
 * Unity implementation of GamePreviewProviderContract delegating to UnityPreviewService,
 * UnityLiveStreamService, and the standalone local UPM mount manager.
 */
export class UnityGamePreviewProvider
  implements
    GamePreviewProvider,
    GamePreviewProviderContract<
      UnityPreviewStatusResponse,
      UnityLiveStatus,
      UnityPreviewBuildJob
    >
{
  readonly pluginId = UNITY_GAME_PREVIEW_PLUGIN_ID;
  readonly engineTypes: ReadonlyArray<ProjectEngineType> = ["unity"];
  readonly supportsLiveStream = true;
  readonly supportsHeadlessBuild = true;
  readonly supportsVerificationSample = true;
  readonly engineType: ProjectEngineType = "unity";
  readonly capabilities: GamePreviewCapabilities = {
    supportsLiveStream: true,
    supportsWebBuild: true,
    supportsSampleBuild: true,
    supportsManagedPackage: true,
    supportsInputInjection: true,
    supportsScreenshot: true,
    supportsConsoleLogs: true,
  };

  readonly packageManager: GamePreviewPackageManager;

  constructor(
    private readonly deps: {
      unityPreviewService: UnityPreviewService;
      liveService: UnityLiveStreamService;
    },
  ) {
    this.packageManager = {
      inspect: (projectId) => {
        const unityDir = this.resolveUnityDir(projectId);
        return unityDir ? inspectUnityLivePreviewUpmStatus(unityDir) : null;
      },
      install: (projectId, options) => {
        const { unityDir, workspacePath, storageRoot } = this.requireUnityDir(projectId);
        this.deps.unityPreviewService.assertUnityEditorWorkspaceSafe(
          projectId,
          unityDir,
          { operation: "modify_manifest" },
        );
        return installUnityLivePreviewUpmPackage(unityDir, workspacePath, {
          stageDir: path.join(storageRoot, "upm", UNITY_UPM_PACKAGE_NAME),
          ...options,
        });
      },
      update: (projectId, options) => {
        const { unityDir, storageRoot } = this.requireUnityDir(projectId);
        this.deps.unityPreviewService.assertUnityEditorWorkspaceSafe(
          projectId,
          unityDir,
          { operation: "modify_manifest" },
        );
        return updateUnityLivePreviewUpmPackage(unityDir, {
          stageDir: path.join(storageRoot, "upm", UNITY_UPM_PACKAGE_NAME),
          ...options,
        });
      },
      uninstall: (projectId) => {
        const { unityDir } = this.requireUnityDir(projectId);
        this.deps.unityPreviewService.assertUnityEditorWorkspaceSafe(
          projectId,
          unityDir,
          { operation: "modify_manifest" },
        );
        return uninstallUnityLivePreviewUpmPackage(unityDir);
      },
      rollback: (projectId) => {
        const { unityDir } = this.requireUnityDir(projectId);
        this.deps.unityPreviewService.assertUnityEditorWorkspaceSafe(
          projectId,
          unityDir,
          { operation: "modify_manifest" },
        );
        return rollbackUnityLivePreviewUpmPackage(unityDir);
      },
      cleanupLegacyAssets: (projectId) => {
        const { unityDir } = this.requireUnityDir(projectId);
        this.deps.unityPreviewService.assertUnityEditorWorkspaceSafe(
          projectId,
          unityDir,
          { operation: "modify_manifest" },
        );
        return cleanupLegacyAssetsBridge(unityDir);
      },
    };
  }

  private resolveUnityDir(projectId: string): string | null {
    const inspection = this.deps.unityPreviewService.inspectUnityProject(projectId);
    return inspection.unityProjectPath ?? inspection.workspacePath ?? null;
  }

  private requireUnityDir(projectId: string): {
    unityDir: string;
    workspacePath: string | null;
    storageRoot: string;
  } {
    const inspection = this.deps.unityPreviewService.inspectUnityProject(projectId);
    const unityDir = inspection.unityProjectPath ?? inspection.workspacePath;
    if (!unityDir) {
      throw new Error(`No Unity project directory bound for project '${projectId}'`);
    }
    const storageRoot =
      this.deps.unityPreviewService.resolvePreviewStorageRootForProject(projectId);
    return { unityDir, workspacePath: inspection.workspacePath ?? null, storageRoot };
  }

  getStatus(projectId: string): UnityPreviewStatusResponse {
    return this.deps.unityPreviewService.getUnityPreviewStatus(projectId);
  }

  async getLiveStatus(
    projectId: string,
    options?: { allowCachedInspection?: boolean },
  ): Promise<UnityLiveStatus> {
    return this.deps.liveService.getLiveStatusAsync(projectId, options);
  }

  resolveServableBuildDir(projectId: string): string | null {
    return this.deps.unityPreviewService.resolveServableBuildDir(projectId);
  }

  resolveServableDir(projectId: string): GamePreviewServableTarget {
    return { buildDir: this.resolveServableBuildDir(projectId) };
  }

  updateConfig(
    projectId: string,
    config: Record<string, unknown>,
  ): UnityPreviewStatusResponse {
    const buildPath =
      typeof config.webglBuildPath === "string" || config.webglBuildPath === null
        ? config.webglBuildPath
        : null;
    return this.updateBuildConfig(projectId, buildPath);
  }

  startHeadlessBuild(
    projectId: string,
    input: Record<string, unknown>,
  ): UnityPreviewBuildJob {
    return this.startBuild(projectId, TriggerUnityWebGLBuildBodySchema.parse(input));
  }

  generateVerificationSample(
    projectId: string,
    input: Record<string, unknown>,
  ): UnityPreviewStatusResponse {
    return this.generateSample(projectId, GenerateUnitySampleBodySchema.parse(input));
  }

  updateBuildConfig(projectId: string, buildPath: string | null): UnityPreviewStatusResponse {
    return this.deps.unityPreviewService.updateProjectConfig(projectId, buildPath);
  }

  startBuild(projectId: string, input: TriggerUnityWebGLBuildBody): UnityPreviewBuildJob {
    return this.deps.unityPreviewService.startHeadlessWebGLBuild(projectId, input);
  }

  generateSample(
    projectId: string,
    body?: GenerateUnitySampleBody,
  ): UnityPreviewStatusResponse {
    return this.deps.unityPreviewService.generateVerificationSample(projectId, body);
  }

  async startLiveSession(
    projectId: string,
    input?: Partial<UnityLiveStartBody>,
  ): Promise<UnityLiveStatus> {
    return this.deps.liveService.startLiveSession(projectId, input);
  }

  async stopLiveSession(projectId: string): Promise<UnityLiveStatus> {
    return this.deps.liveService.stopLiveSession(projectId);
  }

  sendInput(projectId: string, event: UnityLiveInputEvent): void {
    this.deps.liveService.sendInput(projectId, event);
  }

  sendControl(projectId: string, command: UnityLiveControlBody): { sent: boolean } {
    return this.deps.liveService.sendControl(projectId, command);
  }

  async captureScreenshot(
    projectId: string,
    options?: { fileName?: string; timeoutMs?: number },
  ): Promise<{ filePath: string; width: number; height: number; dataBase64: string }> {
    return this.deps.liveService.captureScreenshot(projectId, options);
  }

  getConsoleEntries(projectId: string, limit?: number): UnityLiveConsoleEntry[] {
    return this.deps.liveService.getConsoleEntries(projectId, limit);
  }

  async close(): Promise<void> {
    await this.deps.liveService.close();
    this.deps.unityPreviewService.close();
  }
}
