import crypto from "node:crypto";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAndroidApkSigningPayload,
  buildWebBundleSigningPayload,
  DEFAULT_GITHUB_UPDATE_REPO,
} from "@gamestudio/protocol";
import { UpdateDistributionSettingsCard } from "../src/components/UpdateDistributionSettingsCard";
import { NativeUpdateToast } from "../src/components/NativeUpdateToast";
import {
  buildUpdateSources,
  checkForUpdates,
  applyAndroidApkUpdate,
  applyMobileWebOtaUpdate,
  formatUpdateError,
  notifyMobileAppReady,
  rollbackMobileWebBundle,
  subscribeMobileUpdateProgress,
  getBlacklistedUpdateVersions,
  loadUpdatePreferences,
  saveUpdatePreferences,
  DEFAULT_UPDATE_PREFERENCES,
} from "../src/lib/update-manager";
import { registerStudioServiceWorker } from "../src/lib/web-build";

describe("Unified Client Update Manager (LAN -> Mirror -> GitHub, L1/L2, Rollback & Offline)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    delete (window as unknown as Record<string, unknown>).Capacitor;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    delete (window as unknown as Record<string, unknown>).Capacitor;
    vi.restoreAllMocks();
  });

  it("orders update sources as LAN -> Self-hosted HTTPS Mirror -> GitHub Releases and rejects insecure public HTTP", () => {
    window.localStorage.setItem("gamestudio_server_url", "http://192.168.1.25:3900");
    saveUpdatePreferences({
      ...loadUpdatePreferences(),
      channel: "stable",
      mirrorBaseUrl: "https://updates.my-studio.dev",
      githubRepo: "myorg/gamestudio",
    });

    const sources = buildUpdateSources({
      channel: "stable",
      lanServerBaseUrl: "http://192.168.1.25:3900",
      mirrorBaseUrl: "https://updates.my-studio.dev",
      githubRepo: "myorg/gamestudio",
    });

    expect(sources.map((s) => s.kind)).toEqual(["lan", "mirror", "github"]);
    expect(sources[0]!.mobileManifestUrl).toBe(
      "http://192.168.1.25:3900/api/updates/mobile/manifest.json?channel=stable",
    );
    expect(sources[1]!.mobileManifestUrl).toBe(
      "https://updates.my-studio.dev/stable/mobile-manifest.json",
    );
    expect(sources[2]!.mobileManifestUrl).toBe(
      "https://github.com/myorg/gamestudio/releases/latest/download/mobile-manifest.json",
    );

    // Insecure public HTTP mirror MUST be dropped
    const filtered = buildUpdateSources({
      channel: "stable",
      lanServerBaseUrl: "",
      mirrorBaseUrl: "http://insecure.example.com",
      githubRepo: "",
    });
    expect(filtered).toEqual([]);
  });

  it("verifies Ed25519 signature before triggering L1 CapacitorUpdater download and rejects tampered bundles", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");

    const webBundle = {
      version: "0.4.2",
      buildId: "build-042",
      url: "http://192.168.1.25:3900/api/updates/artifacts/stable/gamestudio-web-0.4.2.zip",
      sha256: "e".repeat(64),
      sizeBytes: 1500000,
      minNativeVersion: "0.4.0",
      minServerApiVersion: "0.4.0",
      notes: "Hot UI fix",
    };
    const validSig = crypto
      .sign(null, Buffer.from(buildWebBundleSigningPayload(webBundle), "utf8"), privateKey)
      .toString("base64");

    const downloadSpy = vi.fn(async () => ({ id: "bundle-042", version: "0.4.2" }));
    const setSpy = vi.fn(async () => undefined);
    const resetSpy = vi.fn(async () => undefined);

    const fakeCapUpdater = {
      download: downloadSpy,
      set: setSpy,
      next: vi.fn(async () => undefined),
      reset: resetSpy,
      notifyAppReady: vi.fn(async () => undefined),
      current: vi.fn(async () => ({ bundle: { id: "builtin", version: "0.4.0" } })),
    };

    // Tampered signature MUST throw before download is ever invoked
    await expect(
      applyMobileWebOtaUpdate(
        { ...webBundle, signature: Buffer.alloc(64, 7).toString("base64") },
        { publicKeyBase64: pubBase64, capacitorUpdater: fakeCapUpdater, applyImmediately: true },
      ),
    ).rejects.toThrow(/签名|验签|signature/i);
    expect(downloadSpy).not.toHaveBeenCalled();

    // Valid Ed25519 signature passes -> downloads with SHA-256 checksum & applies
    const applied = await applyMobileWebOtaUpdate(
      { ...webBundle, signature: validSig },
      { publicKeyBase64: pubBase64, capacitorUpdater: fakeCapUpdater, applyImmediately: true },
    );
    expect(applied.version).toBe("0.4.2");
    expect(downloadSpy).toHaveBeenCalledWith({
      url: webBundle.url,
      version: "0.4.2",
      checksum: webBundle.sha256,
    });
    expect(setSpy).toHaveBeenCalledWith({ id: "bundle-042" });

    // Manual rollback resets bundle and blacklists the bad version so it won't loop
    await rollbackMobileWebBundle("0.4.2", { capacitorUpdater: fakeCapUpdater });
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(getBlacklistedUpdateVersions()).toContain("0.4.2");
  });

  it("handles LAN unreachable by falling back cleanly to HTTPS Mirror and reports offline gracefully when all sources fail", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");

    const apk = {
      version: "0.4.0",
      versionCode: 6,
      url: "https://updates.my-studio.dev/stable/artifacts/app.apk",
      sha256: "f".repeat(64),
      sizeBytes: 4700000,
      minSdkVersion: 23,
      notes: "Release APK",
    };
    const apkSig = crypto
      .sign(null, Buffer.from(buildAndroidApkSigningPayload(apk), "utf8"), privateKey)
      .toString("base64");

    // Simulate Capacitor Android runtime on 0.3.2 (b5) where LAN fails and HTTPS mirror succeeds
    (window as unknown as Record<string, unknown>).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        AppUpdater: {
          getInstalledAppInfo: async () => ({
            versionName: "0.3.2",
            versionCode: 5,
            canRequestPackageInstalls: true,
            isDirectFlavor: true,
          }),
        },
      },
    };

    const webBundle = {
      version: "0.4.1",
      buildId: "b-041",
      url: "https://updates.my-studio.dev/stable/artifacts/web.zip",
      sha256: "a".repeat(64),
      sizeBytes: 1500000,
      minNativeVersion: "0.4.0",
      minServerApiVersion: "0.4.0",
      notes: "Needs 0.4.0 shell",
    };
    const webSig = crypto
      .sign(null, Buffer.from(buildWebBundleSigningPayload(webBundle), "utf8"), privateKey)
      .toString("base64");

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("http://192.168.1.25:3900")) {
        throw new Error("LAN timeout");
      }
      if (url.startsWith("https://updates.my-studio.dev")) {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            channel: "stable",
            publishedAt: "2026-12-15T10:00:00Z",
            gitCommit: "abc1234",
            webBundle: { ...webBundle, signature: webSig },
            androidApk: { ...apk, signature: apkSig },
            ios: { minVersion: "0.4.0", testflightUrl: "" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const result = await checkForUpdates({
      lanServerBaseUrl: "http://192.168.1.25:3900",
      mirrorBaseUrl: "https://updates.my-studio.dev",
      publicKeyBase64: pubBase64,
      serverVersion: "0.4.0",
    });

    expect(result.status).toBe("update_available");
    expect(result.sourceKind).toBe("mirror");
    expect(result.mobilePlan?.action).toBe("native_apk_required");

    // Now simulate complete offline -> returns graceful offline/error without throwing
    globalThis.fetch = vi.fn(async () => {
      throw new Error("Failed to fetch");
    }) as unknown as typeof fetch;

    const offline = await checkForUpdates({
      lanServerBaseUrl: "http://192.168.1.25:3900",
      mirrorBaseUrl: "https://updates.my-studio.dev",
      publicKeyBase64: pubBase64,
    });
    expect(offline.status).toBe("offline_or_unreachable");
    expect(offline.errors.length).toBeGreaterThan(0);
  });

  it("renders UpdateDistributionSettingsCard, saves mirror/GitHub preferences, and triggers server rollback", async () => {
    const rollbackCalls: Array<{ channel: string; releaseId: string }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/updates/status")) {
        return new Response(
          JSON.stringify({
            serverVersion: "0.4.0",
            channel: "stable",
            hasDesktopLatest: true,
            hasMobileManifest: true,
            desktopLatest: null,
            mobileManifest: null,
            history: [
              {
                releaseId: "rel-20261213-040",
                channel: "stable",
                publishedAt: "2026-12-13T10:00:00Z",
                version: "0.4.0",
                kind: "full",
                gitCommit: "abc1234",
                hasDesktop: true,
                hasMobile: true,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/updates/rollback") && init?.method === "POST") {
        rollbackCalls.push(JSON.parse(String(init.body)));
        return new Response(
          JSON.stringify({
            serverVersion: "0.4.0",
            channel: "stable",
            hasDesktopLatest: true,
            hasMobileManifest: true,
            desktopLatest: null,
            mobileManifest: null,
            history: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    const notices: string[] = [];
    render(
      <UpdateDistributionSettingsCard
        canManage={true}
        onNotice={(m) => notices.push(m)}
      />,
    );

    const card = await screen.findByTestId("update-settings-card");
    expect(within(card).getByTestId("update-version-summary")).toHaveTextContent("v0.4.0");
    await user.click(within(card).getByTestId("update-sources-rollback-toggle"));

    await user.type(
      within(card).getByTestId("update-mirror-url-input"),
      "https://updates.example.com",
    );
    const githubInput = within(card).getByTestId("update-github-repo-input");
    await user.clear(githubInput);
    await user.type(githubInput, "gamestudio/gamestudio");
    githubInput.blur();

    expect(loadUpdatePreferences().mirrorBaseUrl).toBe("https://updates.example.com");
    expect(loadUpdatePreferences().githubRepo).toBe("gamestudio/gamestudio");

    const rollbackBtn = await within(card).findByTestId("update-server-rollback-button");
    await user.click(rollbackBtn);
    await waitFor(() => {
      expect(rollbackCalls).toEqual([
        { channel: "stable", releaseId: "rel-20261213-040" },
      ]);
    });
    expect(notices.some((n) => n.includes("回滚"))).toBe(true);
  });

  it("triggers POST /api/updates/sync-github from UpdateDistributionSettingsCard and displays synced GitHub tag", async () => {
    const syncPayloads: Array<{ repo?: string; channel?: string }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/updates/status")) {
        return new Response(
          JSON.stringify({
            serverVersion: "0.4.12",
            channel: "stable",
            hasDesktopLatest: true,
            hasMobileManifest: true,
            desktopLatest: null,
            mobileManifest: null,
            history: [],
            githubSync:
              syncPayloads.length > 0
                ? {
                    repo: "fujisheng/GameStudio",
                    tag: "v0.4.12",
                    version: "0.4.12",
                    syncedAt: "2026-12-15T16:00:00Z",
                    releaseUrl: "https://github.com/fujisheng/GameStudio/releases/tag/v0.4.12",
                  }
                : null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/updates/sync-github") && init?.method === "POST") {
        syncPayloads.push(JSON.parse(String(init.body)));
        return new Response(
          JSON.stringify({
            sync: {
              ok: true,
              repo: "fujisheng/GameStudio",
              tag: "v0.4.12",
              releaseUrl: "https://github.com/fujisheng/GameStudio/releases/tag/v0.4.12",
              channel: "stable",
              version: "0.4.12",
              versionCode: 18,
              webBuildId: "gh0412",
              syncedAssets: ["gamestudio-web-0.4.12-gh0412.zip"],
              releaseId: "rel-v0.4.12-github-sync",
              syncedAt: "2026-12-15T16:00:00Z",
            },
            status: {
              serverVersion: "0.4.12",
              channel: "stable",
              hasDesktopLatest: true,
              hasMobileManifest: true,
              desktopLatest: null,
              mobileManifest: null,
              history: [],
              githubSync: {
                repo: "fujisheng/GameStudio",
                tag: "v0.4.12",
                version: "0.4.12",
                syncedAt: "2026-12-15T16:00:00Z",
                releaseUrl: "https://github.com/fujisheng/GameStudio/releases/tag/v0.4.12",
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    const notices: string[] = [];
    render(
      <UpdateDistributionSettingsCard
        canManage={true}
        onNotice={(m) => notices.push(m)}
      />,
    );

    const card = await screen.findByTestId("update-settings-card");
    await user.click(within(card).getByTestId("update-sources-rollback-toggle"));
    const syncBtn = within(card).getByTestId("update-sync-github-button");
    await user.click(syncBtn);

    await waitFor(() => {
      expect(syncPayloads.length).toBe(1);
    });
    expect(syncPayloads[0]?.channel).toBe("stable");
    expect(await within(card).findByTestId("update-github-sync-badge")).toHaveTextContent(
      "v0.4.12",
    );
    expect(notices.some((n) => n.includes("v0.4.12"))).toBe(true);
  });

  it("renders NativeUpdateToast for Desktop Tauri update and calls install_desktop_update on click", async () => {
    window.localStorage.setItem("gamestudio_server_url", "http://192.168.1.25:3900");
    const invokeSpy = vi.fn(async (cmd: string) => {
      if (cmd === "check_desktop_update") {
        return {
          available: true,
          currentVersion: "0.3.2",
          version: "0.4.0",
          notes: "Auto update ready",
          pubDate: "2026-12-13T10:00:00Z",
          sourceEndpoint: "http://192.168.1.25:3900/api/updates/desktop/darwin/aarch64/0.3.2",
          checkedEndpoints: ["http://192.168.1.25:3900/api/updates/desktop/darwin/aarch64/0.3.2"],
          errors: [],
          installDirWritable: true,
        };
      }
      if (cmd === "install_desktop_update") {
        return "0.4.0";
      }
      return null;
    });
    (window as unknown as Record<string, unknown>).__TAURI__ = {
      core: { invoke: invokeSpy },
    };

    const user = userEvent.setup();
    render(<NativeUpdateToast serverVersion="0.4.0" />);

    const toast = await screen.findByTestId("native-update-toast", {}, { timeout: 4500 });
    expect(toast).toHaveTextContent("v0.4.0");
    await user.click(within(toast).getByTestId("native-update-apply-btn"));
    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith(
        "install_desktop_update",
        expect.objectContaining({ relaunch: true }),
      );
    });
  });

  it("defaults githubRepo to fujisheng/GameStudio so fresh desktop builds check GitHub Releases automatically, and skips SW registration inside Tauri", async () => {
    expect(DEFAULT_UPDATE_PREFERENCES.githubRepo).toBe(DEFAULT_GITHUB_UPDATE_REPO);
    const defaultSources = buildUpdateSources({
      channel: "stable",
      lanServerBaseUrl: "http://127.0.0.1:3900",
    });
    expect(defaultSources.map((s) => s.kind)).toEqual(["lan", "github"]);
    expect(defaultSources[1]?.desktopEndpointUrl).toBe(
      `https://github.com/${DEFAULT_GITHUB_UPDATE_REPO}/releases/latest/download/latest.json`,
    );

    // Inside Tauri WebView, registerStudioServiceWorker must NOT register /sw.js (avoids stale WebView2 cache)
    const registerSpy = vi.fn(async () => ({ unregister: vi.fn() }));
    const unregisterSpy = vi.fn(async () => true);
    const getRegistrationsSpy = vi.fn(async () => [{ unregister: unregisterSpy }]);
    Object.defineProperty(window.navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: registerSpy,
        getRegistrations: getRegistrationsSpy,
      },
    });
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: vi.fn(async (cmd: string) => {
        if (cmd === "get_desktop_runtime_info") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: true,
            appVersion: "0.4.14",
            localServerAvailable: true,
          };
        }
        return null;
      }),
    };

    registerStudioServiceWorker();
    window.dispatchEvent(new Event("load"));
    await waitFor(() => {
      expect(getRegistrationsSpy).toHaveBeenCalled();
    });
    expect(registerSpy).not.toHaveBeenCalled();
    expect(unregisterSpy).toHaveBeenCalled();

    // UpdateDistributionSettingsCard displays desktop shell version alongside serverVersion
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/updates/status")) {
        return new Response(
          JSON.stringify({
            serverVersion: "0.4.14",
            channel: "stable",
            hasDesktopLatest: false,
            hasMobileManifest: false,
            desktopLatest: null,
            mobileManifest: null,
            history: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    render(<UpdateDistributionSettingsCard canManage={true} />);
    const card = await screen.findByTestId("update-settings-card");
    await waitFor(() => {
      expect(within(card).getByTestId("update-version-summary")).toHaveTextContent(
        "桌面端 v0.4.14",
      );
    });
  });

  it("mobile checkForUpdates evaluates all sources and picks the highest version instead of short-circuiting on stale LAN", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");

    const makeManifest = (version: string, buildId: string, versionCode: number, baseUrl: string) => {
      const webBundle = {
        version,
        buildId,
        url: `${baseUrl}/gamestudio-web-${version}-${buildId}.zip`,
        sha256: "a".repeat(64),
        sizeBytes: 1500000,
        minNativeVersion: "0.4.0",
        minServerApiVersion: "0.4.0",
        notes: `Web ${version}`,
      };
      const androidApk = {
        version,
        versionCode,
        url: `${baseUrl}/GameStudio-android-v${version}-b${versionCode}.apk`,
        sha256: "b".repeat(64),
        sizeBytes: 4700000,
        minSdkVersion: 23,
        notes: `APK ${version}`,
      };
      return {
        schemaVersion: 1,
        channel: "stable",
        publishedAt: "2026-12-18T10:00:00Z",
        gitCommit: "abc1234",
        webBundle: {
          ...webBundle,
          signature: crypto
            .sign(null, Buffer.from(buildWebBundleSigningPayload(webBundle), "utf8"), privateKey)
            .toString("base64"),
        },
        androidApk: {
          ...androidApk,
          signature: crypto
            .sign(null, Buffer.from(buildAndroidApkSigningPayload(androidApk), "utf8"), privateKey)
            .toString("base64"),
        },
        ios: { minVersion: "0.4.0", testflightUrl: "" },
      };
    };

    (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__ = "build-0413";
    (window as unknown as Record<string, unknown>).__GS_APP_VERSION__ = "0.4.13";
    (window as unknown as Record<string, unknown>).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        AppUpdater: {
          getInstalledAppInfo: async () => ({
            versionName: "0.4.13",
            versionCode: 19,
            canRequestPackageInstalls: true,
            isDirectFlavor: true,
          }),
        },
      },
    };

    try {
      // Case 1: LAN is stale (0.4.13 -> up_to_date), GitHub has newer 0.4.15 -> MUST pick GitHub 0.4.15
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("http://192.168.1.25:3900")) {
          return new Response(
            JSON.stringify(makeManifest("0.4.13", "build-0413", 19, "http://192.168.1.25:3900/api/updates/artifacts/stable")),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("https://github.com/fujisheng/GameStudio")) {
          return new Response(
            JSON.stringify(makeManifest("0.4.15", "build-0415", 21, "https://github.com/fujisheng/GameStudio/releases/download/v0.4.15")),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      const res1 = await checkForUpdates({
        lanServerBaseUrl: "http://192.168.1.25:3900",
        githubRepo: "fujisheng/GameStudio",
        publicKeyBase64: pubBase64,
        serverVersion: "0.4.15",
      });
      expect(res1.status).toBe("update_available");
      expect(res1.sourceKind).toBe("github");
      expect(res1.mobilePlan?.webBundle?.version).toBe("0.4.15");

      // Case 2: LAN has 0.4.14 (newer than 0.4.13), GitHub has 0.4.15 (highest) -> MUST pick GitHub 0.4.15
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("http://192.168.1.25:3900")) {
          return new Response(
            JSON.stringify(makeManifest("0.4.14", "build-0414", 20, "http://192.168.1.25:3900/api/updates/artifacts/stable")),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("https://github.com/fujisheng/GameStudio")) {
          return new Response(
            JSON.stringify(makeManifest("0.4.15", "build-0415", 21, "https://github.com/fujisheng/GameStudio/releases/download/v0.4.15")),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      const res2 = await checkForUpdates({
        lanServerBaseUrl: "http://192.168.1.25:3900",
        githubRepo: "fujisheng/GameStudio",
        publicKeyBase64: pubBase64,
        serverVersion: "0.4.15",
      });
      expect(res2.status).toBe("update_available");
      expect(res2.sourceKind).toBe("github");
      expect(res2.mobilePlan?.webBundle?.version).toBe("0.4.15");

      // Case 3: Both LAN and GitHub have 0.4.15 -> prefer LAN for fast local download
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("http://192.168.1.25:3900")) {
          return new Response(
            JSON.stringify(makeManifest("0.4.15", "build-0415", 21, "http://192.168.1.25:3900/api/updates/artifacts/stable")),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("https://github.com/fujisheng/GameStudio")) {
          return new Response(
            JSON.stringify(makeManifest("0.4.15", "build-0415", 21, "https://github.com/fujisheng/GameStudio/releases/download/v0.4.15")),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      const res3 = await checkForUpdates({
        lanServerBaseUrl: "http://192.168.1.25:3900",
        githubRepo: "fujisheng/GameStudio",
        publicKeyBase64: pubBase64,
        serverVersion: "0.4.15",
      });
      expect(res3.status).toBe("update_available");
      expect(res3.sourceKind).toBe("lan");
      expect(res3.mobilePlan?.webBundle?.version).toBe("0.4.15");
    } finally {
      delete (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__;
      delete (window as unknown as Record<string, unknown>).__GS_APP_VERSION__;
    }
  });

  it("disambiguates same-semver web-only OTA bundle version tags and verifies buildId in notifyMobileAppReady", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");

    const webBundle = {
      version: "0.4.15",
      buildId: "hotfix-r2",
      url: "https://github.com/fujisheng/GameStudio/releases/download/ota-0.4.15-r2/gamestudio-web-0.4.15-hotfix-r2.zip",
      sha256: "c".repeat(64),
      sizeBytes: 1500000,
      minNativeVersion: "0.4.0",
      minServerApiVersion: "0.4.0",
      notes: "Same semver hotfix",
    };
    const validSig = crypto
      .sign(null, Buffer.from(buildWebBundleSigningPayload(webBundle), "utf8"), privateKey)
      .toString("base64");

    const downloadSpy = vi.fn(async (opts: { version: string }) => ({
      id: "bundle-hotfix-r2",
      version: opts.version,
    }));
    const setSpy = vi.fn(async () => undefined);
    const fakeCapUpdater = {
      download: downloadSpy,
      set: setSpy,
      next: vi.fn(async () => undefined),
      reset: vi.fn(async () => undefined),
      notifyAppReady: vi.fn(async () => undefined),
      current: vi.fn(async () => ({ bundle: { id: "bundle-old", version: "0.4.15" } })),
    };

    await applyMobileWebOtaUpdate(
      { ...webBundle, signature: validSig },
      { publicKeyBase64: pubBase64, capacitorUpdater: fakeCapUpdater, applyImmediately: true },
    );

    // Since active bundle already had version "0.4.15", download MUST pass unique version tag to avoid stale cache collision
    expect(downloadSpy).toHaveBeenCalledWith({
      url: webBundle.url,
      version: "0.4.15+hotfix-r2",
      checksum: webBundle.sha256,
    });

    // Simulate successful boot into hotfix-r2 -> notifyMobileAppReady must NOT falsely blacklist it
    (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__ = "hotfix-r2";
    fakeCapUpdater.current = vi.fn(async () => ({
      bundle: { id: "bundle-hotfix-r2", version: "0.4.15+hotfix-r2" },
    }));
    try {
      const readyRes = await notifyMobileAppReady({ capacitorUpdater: fakeCapUpdater });
      expect(readyRes.rolledBackVersion).toBeNull();
      expect(getBlacklistedUpdateVersions()).toEqual([]);
    } finally {
      delete (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__;
    }
  });

  it("passes preferredEndpoint and expectedVersion from NativeUpdateToast to install_desktop_update", async () => {
    window.localStorage.setItem("gamestudio_server_url", "http://127.0.0.1:3900");
    const githubEndpoint =
      "https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json";
    const invokeSpy = vi.fn(async (cmd: string) => {
      if (cmd === "check_desktop_update") {
        return {
          available: true,
          currentVersion: "0.4.13",
          version: "0.4.15",
          notes: "Latest release",
          pubDate: "2026-12-18T10:00:00Z",
          sourceEndpoint: githubEndpoint,
          checkedEndpoints: [
            "http://127.0.0.1:3900/api/updates/desktop/windows/x86_64/0.4.13",
            githubEndpoint,
          ],
          errors: [],
          installDirWritable: true,
        };
      }
      if (cmd === "install_desktop_update") {
        return "0.4.15";
      }
      return null;
    });
    (window as unknown as Record<string, unknown>).__TAURI__ = {
      core: { invoke: invokeSpy },
    };

    const user = userEvent.setup();
    render(<NativeUpdateToast serverVersion="0.4.13" />);
    const toast = await screen.findByTestId("native-update-toast", {}, { timeout: 4500 });
    await user.click(within(toast).getByTestId("native-update-apply-btn"));

    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith(
        "install_desktop_update",
        expect.objectContaining({
          relaunch: true,
          preferredEndpoint: githubEndpoint,
          expectedVersion: "0.4.15",
        }),
      );
    });
  });

  it("shows server restart action in UpdateDistributionSettingsCard when local desktop server is stale or backend reports serverCodeStale", async () => {
    // 1. Desktop runtime: desktop v0.4.15 > server v0.4.14 -> clicking triggers Tauri restart_local_server
    window.localStorage.setItem("gamestudio_server_url", "http://127.0.0.1:3900");
    let restartedLocal = false;
    const invokeSpy = vi.fn(async (cmd: string) => {
      if (cmd === "get_desktop_runtime_info") {
        return {
          serverUrl: "http://127.0.0.1:3900",
          managedServer: true,
          appVersion: "0.4.15",
          localServerAvailable: true,
          localServerRunning: true,
        };
      }
      if (cmd === "restart_local_server") {
        restartedLocal = true;
        return {
          serverUrl: "http://127.0.0.1:3900",
          managedServer: true,
          appVersion: "0.4.15",
          localServerAvailable: true,
          localServerRunning: true,
        };
      }
      return null;
    });
    (window as unknown as Record<string, unknown>).__TAURI__ = {
      core: { invoke: invokeSpy },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/updates/status")) {
        return new Response(
          JSON.stringify({
            serverVersion: restartedLocal ? "0.4.15" : "0.4.14",
            channel: "stable",
            hasDesktopLatest: false,
            hasMobileManifest: false,
            desktopLatest: null,
            mobileManifest: null,
            history: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/healthz")) {
        return new Response(
          JSON.stringify({
            status: "ok",
            serverVersion: restartedLocal ? "0.4.15" : "0.4.14",
            uptimeSec: 120,
            runnersOnline: 0,
            serverStartedAt: Date.now() - 120000,
            loadedWebBuildId: "b1",
            webBuildId: "b1",
            buildMismatch: false,
            serverCodeStale: false,
            pendingMigrationsCount: 0,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    const notices: string[] = [];
    const { unmount } = render(
      <UpdateDistributionSettingsCard
        canManage={true}
        onNotice={(m) => notices.push(m)}
      />,
    );

    const card = await screen.findByTestId("update-settings-card");
    const restartBtn = await within(card).findByTestId("update-restart-server-button");
    await user.click(restartBtn);
    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith("restart_local_server", undefined);
    });
    expect(notices.some((n) => n.includes("重启"))).toBe(true);
    unmount();

    // 2. Browser/remote admin mode: /healthz reports serverCodeStale=true -> clicking triggers POST /api/updates/restart-server
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    let remoteRestartCalls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/updates/status")) {
        return new Response(
          JSON.stringify({
            serverVersion: "0.4.15",
            channel: "stable",
            hasDesktopLatest: false,
            hasMobileManifest: false,
            desktopLatest: null,
            mobileManifest: null,
            history: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/healthz")) {
        return new Response(
          JSON.stringify({
            status: "ok",
            serverVersion: "0.4.15",
            uptimeSec: 120,
            runnersOnline: 0,
            serverStartedAt: Date.now() - 120000,
            loadedWebBuildId: "b1",
            webBuildId: "b2",
            buildMismatch: true,
            serverCodeStale: true,
            pendingMigrationsCount: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/updates/restart-server") && init?.method === "POST") {
        remoteRestartCalls += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            mode: "self_respawn",
            scheduledAt: Date.now(),
            serverVersion: "0.4.15",
            message: "服务端正在平滑重启",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    render(
      <UpdateDistributionSettingsCard
        canManage={true}
        onNotice={(m) => notices.push(m)}
      />,
    );
    const card2 = await screen.findByTestId("update-settings-card");
    const remoteRestartBtn = await within(card2).findByTestId("update-restart-server-button");
    await user.click(remoteRestartBtn);
    await waitFor(() => {
      expect(remoteRestartCalls).toBe(1);
    });
  });

  it("bypasses WebView CORS on Capacitor via AppUpdater.fetchManifest and falls back to CapacitorHttp.get on legacy APKs", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");

    const arm64Sha = "2".repeat(64);
    const universalSha = "1".repeat(64);
    const signApk = (sha256: string, sizeBytes: number) =>
      crypto
        .sign(
          null,
          Buffer.from(
            buildAndroidApkSigningPayload({
              version: "0.9.4",
              versionCode: 43,
              sha256,
              sizeBytes,
              minSdkVersion: 23,
            }),
            "utf8",
          ),
          privateKey,
        )
        .toString("base64");

    const manifest = {
      schemaVersion: 1,
      channel: "stable",
      publishedAt: "2026-12-30T10:00:00Z",
      gitCommit: "abcdef1",
      androidApk: {
        version: "0.9.4",
        versionCode: 43,
        url: "https://github.com/fujisheng/GameStudio/releases/download/v0.9.4/GameStudio-android-v0.9.4-b43.apk",
        sha256: universalSha,
        signature: signApk(universalSha, 9200000),
        sizeBytes: 9200000,
        minSdkVersion: 23,
        notes: "Release 0.9.4",
        abis: {
          "arm64-v8a": {
            url: "https://github.com/fujisheng/GameStudio/releases/download/v0.9.4/GameStudio-android-v0.9.4-b43-arm64-v8a.apk",
            sha256: arm64Sha,
            signature: signApk(arm64Sha, 6100000),
            sizeBytes: 6100000,
          },
        },
      },
    };

    // Global window.fetch throws CORS TypeError on GitHub redirect — must NOT be hit!
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;

    const nativeFetchManifest = vi.fn(async () => ({
      status: 200,
      body: JSON.stringify(manifest),
      finalUrl: "https://release-assets.githubusercontent.com/mobile-manifest.json",
    }));
    const downloadApkSpy = vi.fn(async () => ({ started: true }));

    (window as unknown as Record<string, unknown>).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        AppUpdater: {
          getInstalledAppInfo: async () => ({
            versionName: "0.9.3",
            versionCode: 42,
            canRequestPackageInstalls: true,
            isDirectFlavor: true,
            supportedAbis: ["arm64-v8a", "armeabi-v7a"],
          }),
          fetchManifest: nativeFetchManifest,
          downloadAndInstallApk: downloadApkSpy,
        },
      },
    };

    const resNative = await checkForUpdates({
      lanServerBaseUrl: "",
      githubRepo: "fujisheng/GameStudio",
      publicKeyBase64: pubBase64,
      serverVersion: "0.9.4",
    });
    expect(nativeFetchManifest).toHaveBeenCalledTimes(1);
    expect(resNative.status).toBe("update_available");
    expect(resNative.mobilePlan?.androidApk?.version).toBe("0.9.4");

    // Selected ABI must be arm64-v8a when supportedAbis includes arm64-v8a
    await applyAndroidApkUpdate(resNative.mobilePlan!.androidApk!, {
      publicKeyBase64: pubBase64,
    });
    expect(downloadApkSpy).toHaveBeenCalledWith({
      url: "https://github.com/fujisheng/GameStudio/releases/download/v0.9.4/GameStudio-android-v0.9.4-b43-arm64-v8a.apk",
      sha256: arm64Sha,
      version: "0.9.4",
    });

    // Legacy APK (no AppUpdater.fetchManifest) must fall back to built-in CapacitorHttp.get
    const capHttpGet = vi.fn(async () => ({
      status: 200,
      data: manifest,
    }));
    (window as unknown as Record<string, unknown>).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        AppUpdater: {
          getInstalledAppInfo: async () => ({
            versionName: "0.9.3",
            versionCode: 42,
            canRequestPackageInstalls: true,
            isDirectFlavor: true,
          }),
        },
        CapacitorHttp: {
          get: capHttpGet,
        },
      },
    };
    const resLegacy = await checkForUpdates({
      lanServerBaseUrl: "",
      githubRepo: "fujisheng/GameStudio",
      publicKeyBase64: pubBase64,
      serverVersion: "0.9.4",
    });
    expect(capHttpGet).toHaveBeenCalledTimes(1);
    expect(resLegacy.status).toBe("update_available");
  });

  it("formats Electron IPC errors cleanly, subscribes to mobile progress, and lets users retry after Android permission prompt", async () => {
    const formatted = formatUpdateError(
      new Error("Error invoking remote method 'gs:desktop:invoke': Error: This operation was aborted"),
    );
    expect(formatted.summary).not.toContain("Error invoking remote method");
    expect(formatted.summary).toMatch(/超时|中断/);
    expect(formatted.detail).toContain("This operation was aborted");

    const permFormatted = formatUpdateError(new Error("INSTALL_PERMISSION_REQUIRED: 请先授权安装未知应用"));
    expect(permFormatted.isPermissionRequired).toBe(true);

    // Subscribe to mobile APK progress events
    let apkListener: ((payload: Record<string, unknown>) => void) | null = null;
    const removeSpy = vi.fn();
    (window as unknown as Record<string, unknown>).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        AppUpdater: {
          addListener: async (_name: string, fn: (payload: Record<string, unknown>) => void) => {
            apkListener = fn;
            return { remove: removeSpy };
          },
          openUnknownSourcesSettings: async () => ({ opened: true }),
          downloadAndInstallApk: async () => {
            throw new Error("INSTALL_PERMISSION_REQUIRED: 尚未授予「安装未知应用」权限");
          },
          getInstalledAppInfo: async () => ({
            versionName: "0.9.2",
            versionCode: 41,
            canRequestPackageInstalls: false,
            isDirectFlavor: true,
          }),
        },
      },
    };

    const events: Array<{ phase: string; percent: number }> = [];
    const unsub = subscribeMobileUpdateProgress((ev) => {
      events.push({ phase: ev.phase, percent: ev.percent });
    });
    await waitFor(() => expect(apkListener).not.toBeNull());
    apkListener!({ phase: "downloading", percent: 45, downloadedBytes: 450, totalBytes: 1000 });
    expect(events).toEqual([{ phase: "downloading", percent: 45 }]);
    unsub();

    // NativeUpdateToast shows BOTH 去授权 and 重试安装 (no stuck button!) + expandable technical detail
    const previewOutcome = {
      platform: "mobile" as const,
      status: "update_available" as const,
      sourceKind: "github" as const,
      sourceLabel: "GitHub Releases",
      checkedAt: Date.now(),
      currentVersion: "0.9.2",
      currentWebBuildId: "b41",
      mobilePlan: {
        action: "native_apk_available" as const,
        reason: "发现新版 Android 原生壳 0.9.3",
        androidApk: {
          version: "0.9.3",
          versionCode: 42,
          url: "https://github.com/fujisheng/GameStudio/releases/download/v0.9.3/GameStudio-android-v0.9.3-b42.apk",
          sha256: "a".repeat(64),
          signature: "",
          sizeBytes: 9189566,
          minSdkVersion: 23,
          notes: "v0.9.3",
        },
      },
      message: "发现新版 Android 原生壳 0.9.3",
      errors: [],
    };
    const user = userEvent.setup();
    render(<NativeUpdateToast serverVersion="0.9.3" previewOutcome={previewOutcome} />);
    const toast = await screen.findByTestId("native-update-toast");
    await user.click(within(toast).getByTestId("native-update-apply-btn"));
    expect(await within(toast).findByTestId("native-update-perm-btn")).toBeInTheDocument();
    expect(within(toast).getByTestId("native-update-retry-btn")).toBeInTheDocument();
    expect(within(toast).getByTestId("native-update-manual-link")).toBeInTheDocument();
    expect(within(toast).getByTestId("native-update-error-details")).toBeInTheDocument();
  });

  it("renders startup handoff failure banner in settings card and toast with retry, open error log dir, and dismiss actions", async () => {
    let dismissed = false;
    const invokeSpy = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "get_desktop_runtime_info") {
        return {
          serverUrl: "http://127.0.0.1:3900",
          managedServer: true,
          appVersion: "0.9.4",
          localServerAvailable: true,
          localServerRunning: true,
        };
      }
      if (cmd === "get_desktop_update_handoff_state") {
        if (dismissed) {
          return {
            handoffId: "h-fail-ui",
            platform: "win32",
            fromVersion: "0.9.4",
            targetVersion: "0.9.6",
            phase: "failed",
            helperPid: 1234,
            stagedArtifactPath: "C:\\staging\\update-0.9.6-setup.exe",
            stagedSignature: "sig-ok",
            errorCode: "INSTALLER_EXIT_NONZERO",
            errorMessage: "安装器退出码非零 (5)",
            errorLogPath: "C:\\data\\logs\\error-2027-01-01.ndjson",
            updatedAt: "2027-01-01T10:00:00.000Z",
            acknowledged: true,
          };
        }
        return {
          handoffId: "h-fail-ui",
          platform: "win32",
          fromVersion: "0.9.4",
          targetVersion: "0.9.6",
          phase: "failed",
          helperPid: 1234,
          stagedArtifactPath: "C:\\staging\\update-0.9.6-setup.exe",
          stagedSignature: "sig-ok",
          errorCode: "INSTALLER_EXIT_NONZERO",
          errorMessage: "安装器退出码非零 (5)",
          errorLogPath: "C:\\data\\logs\\error-2027-01-01.ndjson",
          updatedAt: "2027-01-01T10:00:00.000Z",
          acknowledged: false,
        };
      }
      if (cmd === "open_desktop_update_error_log_dir") {
        return { ok: true, path: "C:\\data\\logs", error: null };
      }
      if (cmd === "dismiss_desktop_update_handoff_state") {
        dismissed = true;
        return { ok: true };
      }
      if (cmd === "install_desktop_update") {
        expect(args?.reuseStagedArtifact).toBe(true);
        return "0.9.6";
      }
      return null;
    });

    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      arch: "x64",
      versions: { electron: "45.8.2", chrome: "156.0.0.0", node: "22.24.0" },
      invoke: invokeSpy,
      listen: () => () => undefined,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/updates/status")) {
        return new Response(
          JSON.stringify({
            serverVersion: "0.9.4",
            channel: "stable",
            hasDesktopLatest: false,
            hasMobileManifest: false,
            desktopLatest: null,
            mobileManifest: null,
            history: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          status: "ok",
          serverVersion: "0.9.4",
          uptimeSec: 60,
          runnersOnline: 0,
          serverStartedAt: Date.now() - 60000,
          loadedWebBuildId: "b45",
          webBuildId: "b45",
          buildMismatch: false,
          serverCodeStale: false,
          pendingMigrationsCount: 0,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    const { unmount } = render(<UpdateDistributionSettingsCard canManage={true} />);
    const banner = await screen.findByTestId("update-handoff-failure-banner");
    expect(banner.textContent).toContain("0.9.6");
    expect(banner.textContent).toContain("error-2027-01-01.ndjson");

    await user.click(within(banner).getByTestId("update-handoff-open-log-btn"));
    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith("open_desktop_update_error_log_dir", undefined);
    });

    await user.click(within(banner).getByTestId("update-handoff-retry-btn"));
    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith(
        "install_desktop_update",
        expect.objectContaining({
          reuseStagedArtifact: true,
          expectedVersion: "0.9.6",
          relaunch: true,
        }),
      );
    });

    await user.click(within(banner).getByTestId("update-handoff-dismiss-btn"));
    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith("dismiss_desktop_update_handoff_state", undefined);
      expect(screen.queryByTestId("update-handoff-failure-banner")).toBeNull();
    });
    unmount();

    // Toast also displays unacknowledged failure state when no new update check is active
    dismissed = false;
    window.localStorage.setItem(
      "gamestudio_update_prefs_v1",
      JSON.stringify({ autoCheck: false }),
    );
    render(<NativeUpdateToast serverVersion="0.9.4" />);
    const toast = await screen.findByTestId("native-update-handoff-failure-toast");
    expect(toast.textContent).toContain("0.9.6");
    await user.click(within(toast).getByTestId("native-update-handoff-dismiss-btn"));
    await waitFor(() => {
      expect(screen.queryByTestId("native-update-handoff-failure-toast")).toBeNull();
    });
    delete (window as unknown as Record<string, unknown>).gsDesktop;
  });
});
