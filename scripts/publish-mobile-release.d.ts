export interface DetectedNasVolume {
  mountPoint: string;
  fsType: string;
}

export interface PublishMobileCliOptions {
  source: string;
  archiveDir: string;
  latestArchivePath: string;
  nasDir: string | null;
  version: string;
  versionCode: number | null;
  platform: string;
  detectNas: boolean;
  help: boolean;
}

export interface PublishMobileReleaseInput {
  source: string;
  archiveDir: string;
  latestArchivePath?: string;
  nasDir?: string | null;
  version?: string;
  versionCode?: number | null;
  platform?: string;
  gitCommit?: string;
  now?: Date;
}

export interface PublishMobileReleaseResult {
  schemaVersion: number;
  version: string;
  versionCode: number | null;
  versionTag: string;
  platform: string;
  buildTimeIso: string;
  gitCommit: string;
  artifactFileName: string;
  sizeBytes: number;
  sha256: string;
  sourceFile: string;
  archiveReleaseDir: string;
  archiveArtifactFile: string;
  archiveManifestFile: string;
  nasPublished: boolean;
  nasTargetDir: string | null;
  nasReleaseDir: string | null;
  nasArtifactFile: string | null;
  nasVersionedFile: string | null;
  nasLatestFile: string | null;
}

export function detectMountedNasVolumes(mountOutput: string): DetectedNasVolume[];
export function computeFileSha256(filePath: string): string;
export function parseCliArgs(
  argv?: string[],
  env?: NodeJS.ProcessEnv,
): PublishMobileCliOptions;
export function publishMobileRelease(
  options: PublishMobileReleaseInput,
): PublishMobileReleaseResult;
