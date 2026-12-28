import fs from "node:fs";
import path from "node:path";
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  type BoardWorkerJobStatus,
  type GlobalCoordStarterGenre,
  type KnowledgeCategory as ProtoKnowledgeCategory,
  type KnowledgeDocStatus as ProtoKnowledgeDocStatus,
  type KnowledgeFileKind as ProtoKnowledgeFileKind,
  type KnowledgeSortBy as ProtoKnowledgeSortBy,
  type KnowledgeSourceGroup as ProtoKnowledgeSourceGroup,
  type ModelCapabilityTier,
  type Project,
  type StudioGlobalTicketStatus,
  type StudioPluginRecord,
  type TrustLevel as ProtoTrustLevel,
  type UnityPreviewStatusResponse,
  type WorkerLiveActivityProtocol,
  type WorkerLivePhaseProtocol,
} from "@gamestudio/protocol";
import * as apiModule from "../src/lib/api";
import type {
  KnowledgeCategory,
  KnowledgeDocStatus,
  KnowledgeFileKind,
  KnowledgeSortBy,
  KnowledgeSourceGroup,
  ModelTier,
  SchedulingTicket,
  StarterGameGenre,
  TrustLevel,
  WorkerJobStatus,
  WorkerLiveActivity,
  WorkerLivePhase,
} from "../src/lib/api";
import { createCustomGamePreviewPlugin } from "../src/lib/plugins/builtin/CustomGamePreviewPlugin";
import { UnityGamePreviewStage } from "../src/lib/plugins/builtin/UnityGamePreviewPlugin";

const WEB_ROOT = path.resolve(__dirname, "..");
const API_FILE = path.join(WEB_ROOT, "src/lib/api.ts");
const CREATOR_VIEW_FILE = path.join(
  WEB_ROOT,
  "src/components/GameCreatorStudioView.tsx",
);

function assertExact<A, B>(
  _check: [A] extends [B] ? ([B] extends [A] ? true : never) : never,
): void {
  void _check;
}

function createJsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeProject(overrides?: Partial<Project>): Project {
  const now = 1_765_000_000_000;
  return {
    id: "proj-u",
    slug: "unity-parity",
    name: "UnityParity",
    description: "Unity parity test project",
    engineType: "unity",
    priority: 80,
    status: "active",
    defaultWorkspaceMode: "shared_locked",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeUnityStatus(projectId: string): UnityPreviewStatusResponse {
  return {
    projectId,
    pluginId: UNITY_GAME_PREVIEW_PLUGIN_ID,
    pluginInstalled: true,
    pluginEnabled: true,
    inspection: {
      isUnityProject: true,
      workspacePath: `/repo/${projectId}`,
      unityVersion: "6000.3.22f1",
      scenes: ["Assets/Scenes/Main.unity"],
      configuredBuildPath: null,
      discoveredEditors: [],
      webglBuildReady: false,
      buildSupportNote: "test",
    },
    build: {
      available: true,
      source: "sample_build",
      buildDir: `/data/unity-previews/${projectId}/sample-webgl`,
      entryFile: "index.html",
      loaderFile: "Build/Sample.loader.js",
      frameworkFile: "Build/Sample.framework.js",
      wasmFile: "Build/Sample.wasm",
      dataFile: "Build/Sample.data",
      compression: "none",
      fileCount: 6,
      totalSizeBytes: 8192,
      builtAt: 1_765_000_000_000,
      previewUrl: `/sandbox/projects/${projectId}/plugins/unity-preview/`,
    },
    buildJob: {
      status: "idle",
      startedAt: null,
      finishedAt: null,
      exitCode: null,
      error: null,
      logTail: [],
      editorVersion: null,
      outputDir: null,
    },
  };
}

function makeUnityPluginRecord(): StudioPluginRecord {
  const manifest = BUILTIN_STUDIO_PLUGIN_MANIFESTS.find(
    (m) => m.id === UNITY_GAME_PREVIEW_PLUGIN_ID,
  )!;
  return {
    manifest,
    installed: true,
    enabled: true,
    status: "active",
    config: { defaultPreviewMode: "webgl" },
    installedAt: 1_765_000_000_000,
    updatedAt: 1_765_000_000_000,
  };
}

function makeGodotPluginRecord(): StudioPluginRecord {
  return {
    manifest: {
      id: "custom.godot",
      name: "Godot HTML5 预览",
      description: "Godot preview adapter",
      version: "1.0.0",
      author: "Studio",
      icon: "gamepad",
      kind: "game_preview",
      source: "custom",
      engineTypes: ["godot"],
      capabilities: ["html5_sandbox"],
      tags: ["Godot"],
      priority: 150,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: true,
      previewSubdirs: ["export/web"],
      settingsSchema: [],
    },
    installed: true,
    enabled: true,
    status: "active",
    config: {},
    installedAt: 1_765_000_000_000,
    updatedAt: 1_765_000_000_000,
  };
}

describe("1. Protocol DTO parity in apps/web/src/lib/api.ts", () => {
  it("removes duplicated literal definitions, derives ModelTier, and eliminates inline protocol imports", () => {
    const src = fs.readFileSync(API_FILE, "utf8");

    const literalDupRe =
      /^export\s+(?:type|interface)\s+(TrustLevel|KnowledgeCategory|KnowledgeFileKind|KnowledgeDocStatus|KnowledgeSourceGroup|KnowledgeSortBy)\s*(?:=|\{)/m;
    expect(src).not.toMatch(literalDupRe);

    expect(src).not.toMatch(
      /^export\s+type\s+StarterGameGenre\s*=\s*(?:\r?\n\s*)?\|?\s*"tower_defense"/m,
    );
    expect(src).not.toMatch(
      /^export\s+type\s+WorkerJobStatus\s*=\s*(?:\r?\n\s*)?\|?\s*"queued"/m,
    );
    expect(src).not.toMatch(
      /^export\s+type\s+WorkerLivePhase\s*=\s*(?:\r?\n\s*)?\|?\s*"initializing"/m,
    );
    expect(src).not.toMatch(
      /^export\s+interface\s+WorkerLiveActivity\s*\{/m,
    );
    expect(src).toMatch(
      /^export\s+type\s+StarterGameGenre\s*=\s*GlobalCoordStarterGenre;/m,
    );
    expect(src).toMatch(
      /^export\s+type\s+WorkerJobStatus\s*=\s*BoardWorkerJobStatus;/m,
    );
    expect(src).toMatch(
      /^export\s+type\s+WorkerLivePhase\s*=\s*WorkerLivePhaseProtocol;/m,
    );
    expect(src).toMatch(
      /^export\s+type\s+WorkerLiveActivity\s*=\s*WorkerLiveActivityProtocol;/m,
    );
    expect(src).toMatch(
      /^export\s+type\s+ModelTier\s*=\s*Exclude<ModelCapabilityTier,\s*"free">;/m,
    );
    expect(src).not.toMatch(/^export\s+type\s+ModelTier\s*=\s*"t1"/m);
    expect(src).toMatch(/\bstatus:\s*StudioGlobalTicketStatus;/);
    expect(src).not.toContain('import("@gamestudio/protocol").');

    // Compile-time exact bidirectional parity checks
    assertExact<TrustLevel, ProtoTrustLevel>(true);
    assertExact<KnowledgeCategory, ProtoKnowledgeCategory>(true);
    assertExact<KnowledgeFileKind, ProtoKnowledgeFileKind>(true);
    assertExact<KnowledgeDocStatus, ProtoKnowledgeDocStatus>(true);
    assertExact<KnowledgeSourceGroup, ProtoKnowledgeSourceGroup>(true);
    assertExact<KnowledgeSortBy, ProtoKnowledgeSortBy>(true);
    assertExact<StarterGameGenre, GlobalCoordStarterGenre>(true);
    assertExact<WorkerJobStatus, BoardWorkerJobStatus>(true);
    assertExact<WorkerLivePhase, WorkerLivePhaseProtocol>(true);
    assertExact<WorkerLiveActivity, WorkerLiveActivityProtocol>(true);
    assertExact<ModelTier, Exclude<ModelCapabilityTier, "free">>(true);
    assertExact<ModelTier, "t1" | "t2" | "t3">(true);
    assertExact<SchedulingTicket["status"], StudioGlobalTicketStatus>(true);
  });
});

describe("2. Plugin sandbox token client & URL helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requests short-lived sandbox tokens and preserves query params in URL helpers", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        createJsonRes({
          token: "tok.sig",
          expiresAt: 1_765_000_900_000,
          unityPreviewUrl:
            "/sandbox/projects/proj-1/plugins/unity-preview/?previewToken=tok.sig",
          customPreviewUrl:
            "/sandbox/projects/proj-1/plugins/gs.unity-game-preview/preview/?previewToken=tok.sig",
        }),
      );

    const dynamicApi = apiModule.api as Record<string, unknown>;
    expect(typeof dynamicApi.requestPluginSandboxToken).toBe("function");

    const res = await (
      dynamicApi.requestPluginSandboxToken as (
        projectId: string,
        pluginId?: string,
      ) => Promise<{
        token: string;
        expiresAt: number;
        unityPreviewUrl: string;
        customPreviewUrl?: string;
      }>
    )("proj-1", "gs.unity-game-preview");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toContain(
      "/api/projects/proj-1/plugins/sandbox-token",
    );
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      pluginId: "gs.unity-game-preview",
    });
    expect(res.token).toBe("tok.sig");
    expect(res.unityPreviewUrl).toContain("previewToken=tok.sig");

    const resolveFn = (
      apiModule as unknown as {
        resolvePluginSandboxPreviewUrl?: (
          serverPreviewUrl: string,
          nonce?: number,
        ) => string;
      }
    ).resolvePluginSandboxPreviewUrl;
    expect(typeof resolveFn).toBe("function");
    expect(
      resolveFn!(
        "/sandbox/projects/proj-1/plugins/unity-preview/?previewToken=tok.sig",
        2,
      ),
    ).toBe(
      "/sandbox/projects/proj-1/plugins/unity-preview/?previewToken=tok.sig&v=2",
    );

    const unityUrlFn = apiModule.unityPreviewSandboxUrl as (
      projectId: string,
      nonce?: number,
      previewToken?: string | null,
    ) => string;
    const customUrlFn = apiModule.customPluginPreviewSandboxUrl as (
      projectId: string,
      pluginId: string,
      nonce?: number,
      previewToken?: string | null,
    ) => string;

    const unityUrl = unityUrlFn("proj-1", 3, "tok.sig");
    expect(unityUrl).toContain("previewToken=tok.sig");
    expect(unityUrl).toContain("v=3");

    const customUrl = customUrlFn("proj-1", "custom.godot", 3, "tok.sig");
    expect(customUrl).toContain("previewToken=tok.sig");
    expect(customUrl).toContain("v=3");
  });
});

describe("3. Explicit preview tokens in UnityGamePreviewStage and CustomGamePreviewPlugin", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("UnityGamePreviewStage uses ?previewToken= when available and notifies onCanPreviewChange", async () => {
    const project = makeProject({ id: "proj-u" });
    const onCanPreviewChange = vi.fn();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/status") && method === "GET") {
        return createJsonRes(makeUnityStatus(project.id));
      }
      if (url.includes("/plugins/sandbox-token") && method === "POST") {
        return createJsonRes({
          token: "u-tok.sig",
          expiresAt: Date.now() + 900_000,
          unityPreviewUrl:
            "/sandbox/projects/proj-u/plugins/unity-preview/?previewToken=u-tok.sig",
        });
      }
      return createJsonRes({});
    });

    const user = userEvent.setup();
    render(
      React.createElement(UnityGamePreviewStage, {
        project,
        dispatchState: null,
        pluginRecord: makeUnityPluginRecord(),
        viewport: {
          profileId: "responsive",
          orientation: "landscape",
        },
        bezelSizeClass: "w-full h-full",
        bezelStyle: {},
        reloadNonce: 0,
        loading: false,
        onRefresh: vi.fn(),
        onBackToChat: vi.fn(),
        onOpenReport: vi.fn(),
        onOpenPluginStore: vi.fn(),
        onCanPreviewChange,
        initialMode: "webgl",
      }),
    );

    await user.click(await screen.findByTestId("preview-start-btn"));
    const iframe = await screen.findByTestId("unity-preview-iframe");
    expect(iframe.getAttribute("src")).toContain("?previewToken=u-tok.sig");
    await waitFor(() => {
      expect(onCanPreviewChange).toHaveBeenCalledWith(
        true,
        expect.stringContaining("?previewToken=u-tok.sig"),
      );
    });
  });

  it("UnityGamePreviewStage gracefully falls back when sandbox-token endpoint returns 404", async () => {
    const project = makeProject({ id: "proj-u" });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/status") && method === "GET") {
        return createJsonRes(makeUnityStatus(project.id));
      }
      if (url.includes("/plugins/sandbox-token") && method === "POST") {
        return createJsonRes({ error: "NOT_FOUND", message: "Not found" }, 404);
      }
      return createJsonRes({});
    });

    const user = userEvent.setup();
    render(
      React.createElement(UnityGamePreviewStage, {
        project,
        dispatchState: null,
        pluginRecord: makeUnityPluginRecord(),
        viewport: {
          profileId: "responsive",
          orientation: "landscape",
        },
        bezelSizeClass: "w-full h-full",
        bezelStyle: {},
        reloadNonce: 0,
        loading: false,
        onRefresh: vi.fn(),
        onBackToChat: vi.fn(),
        onOpenReport: vi.fn(),
        onOpenPluginStore: vi.fn(),
        initialMode: "webgl",
      }),
    );

    await user.click(await screen.findByTestId("preview-start-btn"));
    const iframe = await screen.findByTestId("unity-preview-iframe");
    expect(iframe.getAttribute("src")).toBe(
      "/sandbox/projects/proj-u/plugins/unity-preview/",
    );
    expect(iframe.getAttribute("src")).not.toContain("previewToken=");
  });

  it("CustomGamePreviewPlugin uses ?previewToken= when available", async () => {
    const record = makeGodotPluginRecord();
    const plugin = createCustomGamePreviewPlugin(record);
    const project = makeProject({ id: "proj-g", engineType: "godot" });
    const onCanPreviewChange = vi.fn();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/custom.godot/preview-status")) {
        return createJsonRes({
          projectId: project.id,
          pluginId: "custom.godot",
          pluginInstalled: true,
          pluginEnabled: true,
          available: true,
          searchedSubdirs: ["export/web"],
          matchedSubdir: "export/web",
          entryFile: "index.html",
          previewUrl:
            "/sandbox/projects/proj-g/plugins/custom.godot/preview/",
        });
      }
      if (url.includes("/plugins/sandbox-token") && method === "POST") {
        return createJsonRes({
          token: "c-tok.sig",
          expiresAt: Date.now() + 900_000,
          unityPreviewUrl:
            "/sandbox/projects/proj-g/plugins/unity-preview/?previewToken=c-tok.sig",
          customPreviewUrl:
            "/sandbox/projects/proj-g/plugins/custom.godot/preview/?previewToken=c-tok.sig",
        });
      }
      return createJsonRes({});
    });

    const user = userEvent.setup();
    render(
      plugin.renderStage({
        project,
        dispatchState: null,
        pluginRecord: record,
        viewport: {
          profileId: "responsive",
          orientation: "landscape",
        },
        bezelSizeClass: "w-full h-full",
        bezelStyle: {},
        reloadNonce: 0,
        loading: false,
        onRefresh: vi.fn(),
        onBackToChat: vi.fn(),
        onOpenReport: vi.fn(),
        onOpenPluginStore: vi.fn(),
        onCanPreviewChange,
      }),
    );

    await user.click(await screen.findByTestId("preview-start-btn"));
    const iframe = await screen.findByTestId("custom-plugin-preview-iframe");
    expect(iframe.getAttribute("src")).toContain("?previewToken=c-tok.sig");
    await waitFor(() => {
      expect(onCanPreviewChange).toHaveBeenCalledWith(
        true,
        expect.stringContaining("?previewToken=c-tok.sig"),
      );
    });
  });

  it("CustomGamePreviewPlugin gracefully falls back when sandbox-token request fails", async () => {
    const record = makeGodotPluginRecord();
    const plugin = createCustomGamePreviewPlugin(record);
    const project = makeProject({ id: "proj-g", engineType: "godot" });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/custom.godot/preview-status")) {
        return createJsonRes({
          projectId: project.id,
          pluginId: "custom.godot",
          pluginInstalled: true,
          pluginEnabled: true,
          available: true,
          searchedSubdirs: ["export/web"],
          matchedSubdir: "export/web",
          entryFile: "index.html",
          previewUrl:
            "/sandbox/projects/proj-g/plugins/custom.godot/preview/",
        });
      }
      if (url.includes("/plugins/sandbox-token") && method === "POST") {
        throw new Error("network down");
      }
      return createJsonRes({});
    });

    const user = userEvent.setup();
    render(
      plugin.renderStage({
        project,
        dispatchState: null,
        pluginRecord: record,
        viewport: {
          profileId: "responsive",
          orientation: "landscape",
        },
        bezelSizeClass: "w-full h-full",
        bezelStyle: {},
        reloadNonce: 0,
        loading: false,
        onRefresh: vi.fn(),
        onBackToChat: vi.fn(),
        onOpenReport: vi.fn(),
        onOpenPluginStore: vi.fn(),
      }),
    );

    await user.click(await screen.findByTestId("preview-start-btn"));
    const iframe = await screen.findByTestId("custom-plugin-preview-iframe");
    expect(iframe.getAttribute("src")).toBe(
      "/sandbox/projects/proj-g/plugins/custom.godot/preview/",
    );
  });
});

describe("4. GameCreatorStudioView decoupling & Blueprint Chat client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("removes all /api/discussions/ and legacy discussion client references from GameCreatorStudioView.tsx", () => {
    const src = fs.readFileSync(CREATOR_VIEW_FILE, "utf8");

    const forbidden = [
      "/api/discussions/",
      "getDiscussion",
      "updateDiscussion",
      "uploadDiscussionAttachment",
      "sendDiscussionMessage",
      "cancelDiscussionRun",
      "createDiscussion",
      "openDiscussion",
      "discussionAttachmentUrl",
      "selectedDiscussionId",
    ];
    for (const token of forbidden) {
      expect(src, `GameCreatorStudioView.tsx must not contain ${token}`).not.toContain(
        token,
      );
    }

    const required = [
      "api.getProjectBlueprint",
      "api.updateBlueprintChat",
      "api.uploadBlueprintAttachment",
      "api.sendBlueprintChatMessage",
      "api.cancelBlueprintRun",
      "blueprintAttachmentUrl",
    ];
    for (const token of required) {
      expect(src, `GameCreatorStudioView.tsx must contain ${token}`).toContain(
        token,
      );
    }
  });

  it("routes Blueprint Chat API helpers strictly through /api/projects/:id/blueprint/chat*", async () => {
    const calledUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      calledUrls.push(url);
      if (url.includes("/blueprint/chat/attachments")) {
        return createJsonRes({
          attachment: {
            id: "att-1",
            discussionId: "d-1",
            uploadedByUserId: "u-1",
            name: "sketch.png",
            mimeType: "image/png",
            sizeBytes: 12,
            isImage: true,
            createdAt: 1,
          },
        });
      }
      return createJsonRes({
        ok: true,
        blueprint: { projectId: "proj-1" },
        chat: { sessionId: "d-1" },
        humanMessage: { id: "m-1" },
        dispatched: false,
        runId: null,
        warning: null,
      });
    });

    expect(apiModule.blueprintAttachmentUrl("proj-1", "att-1")).toBe(
      "/api/projects/proj-1/blueprint/chat/attachments/att-1",
    );

    await apiModule.api.getBlueprintChat("proj-1");
    await apiModule.api.updateBlueprintChat("proj-1", { mode: "editable" });
    await apiModule.api.sendBlueprintChatMessage("proj-1", { bodyMd: "hello" });
    await apiModule.api.cancelBlueprintRun("proj-1");
    await apiModule.api.uploadBlueprintAttachment(
      "proj-1",
      new File(["png"], "sketch.png", { type: "image/png" }),
    );

    expect(calledUrls.length).toBe(5);
    for (const url of calledUrls) {
      expect(url).toContain("/api/projects/proj-1/blueprint/chat");
      expect(url).not.toContain("/api/discussions/");
    }
  });
});
