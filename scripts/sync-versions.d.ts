export function bumpSemver(current: string, kind: "patch" | "minor" | "major"): string;

export interface RepoVersionInspection {
  inSync: boolean;
  versions: {
    root: string | null;
    server: string | null;
    web: string | null;
    desktopPackage: string | null;
    desktopTauri: string | null;
    desktopCargo: string | null;
    mobilePackage: string | null;
    mobileAndroidVersionCode: number | null;
    iosMarketingVersion: string | null;
    iosProjectVersion: number | null;
  };
}

export function inspectRepoVersions(repoRoot?: string): RepoVersionInspection;

export function syncRepoVersions(options: {
  repoRoot?: string;
  version?: string | null;
  buildNumber?: number | null;
  bump?: "patch" | "minor" | "major" | null;
  allowDowngrade?: boolean;
}): {
  version: string;
  buildNumber: number;
  after: RepoVersionInspection;
};
