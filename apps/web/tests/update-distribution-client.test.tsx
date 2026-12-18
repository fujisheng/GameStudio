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
  applyMobileWebOtaUpdate,
  rollbackMobileWebBundle,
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

    await user.type(
      within(card).getByTestId("update-mirror-url-input"),
      "https://updates.example.com",
    );
    const githubInput = within(card).getByTestId("update-github-repo-input");
    await user.clear(githubInput);
    await user.type(githubInput, "gamestudio/gamestudio");
    await user.click(within(card).getByTestId("update-save-prefs-button"));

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
});
