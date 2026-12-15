export function packageWebDistZip(webDistDir: string, outputZipPath: string): string;

export function publishReleaseArtifactsToSlot(options: {
  releasesDir: string;
  channel: "stable" | "lan-dev";
  version: string;
  versionCode: number;
  gitCommit?: string;
  notes?: string;
  ed25519PrivateKeyPath: string;
  baseUrl?: string | null;
  iosTestflightUrl?: string;
  webBundle?: {
    zipPath: string;
    buildId: string;
    minNativeVersion?: string;
    minServerApiVersion?: string;
  };
  androidApk?: {
    apkPath: string;
    minSdkVersion?: number;
  };
  desktopArtifact?: {
    platformKey: string;
    tarGzPath: string;
    filePath?: string;
    fileName?: string;
    signature: string;
  };
  desktopArtifacts?: Array<{
    platformKey: string;
    tarGzPath?: string;
    filePath?: string;
    fileName?: string;
    signature: string;
  }>;
  now?: Date;
}): {
  releaseId: string;
  channel: "stable" | "lan-dev";
  kind: "web-only" | "desktop" | "android" | "full";
  slotDir: string;
  historyDir: string;
  mobileManifestPath: string;
  desktopManifestPath: string | null;
  checksumPath: string;
  mobileManifest: unknown;
  desktopManifest: unknown;
};
