export function resolveMinVersionGates(input: {
  mode?: "full" | "web-only";
  version: string;
  minNativeVersion?: string;
  minServerApiVersion?: string;
  previousMobileManifest?: {
    webBundle?: { minNativeVersion?: string };
    androidApk?: { version?: string };
  } | null;
}): {
  minNativeVersion: string;
  minServerApiVersion: string;
};

export function resolveReleaseTag(input: {
  explicitTag?: string;
  githubRefType?: string;
  githubRefName?: string;
  version: string;
  mode?: "full" | "web-only";
  runNumber?: string;
}): string;

export function assembleGithubRelease(options: {
  assembledDir: string;
  workDir?: string;
  repo: string;
  tag: string;
  channel?: "stable" | "lan-dev";
  mode?: "full" | "web-only";
  version: string;
  versionCode: number;
  gitCommit?: string;
  notes?: string;
  ed25519PrivateKeyPem: string;
  ed25519PublicKeyBase64?: string;
  minNativeVersion?: string;
  minServerApiVersion?: string;
  previousMobileManifestPath?: string;
}): Promise<{
  tag: string;
  repo: string;
  channel: "stable" | "lan-dev";
  mode: "full" | "web-only";
  version: string;
  versionCode: number;
  buildId: string;
  baseUrl: string;
  hasWebBundle: boolean;
  hasAndroidApk: boolean;
  hasDesktop: boolean;
  desktopPlatforms: string[];
  mobileManifestPath: string;
  desktopManifestPath: string | null;
  checksumPath: string;
}>;
