import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  WINDOWS_DRIVES_VIRTUAL_ROOT,
  type BrowseWorkspaceDirsResponse,
  type WorkspaceDirEntry,
  type WorkspaceDriveInfo,
  type WorkspaceQuickRoot,
} from "@gamestudio/protocol";
import { stripWindowsExtendedPathPrefix } from "../scheduling/process-spawn.js";
import { ServiceError } from "./json-helpers.js";
import { detectEngineType } from "./local-skill-scanner.js";

const MAX_DIR_ENTRIES = 300;
const DEFAULT_DRIVE_PROBE_TIMEOUT_MS = 300;
const WINDOWS_DRIVE_LETTERS = Array.from({ length: 26 }, (_, idx) =>
  String.fromCharCode(65 + idx),
);
const MACOS_TCC_HOME_DIRS = new Set([
  "desktop",
  "documents",
  "downloads",
  "library",
  "movies",
  "music",
  "pictures",
  "trash",
  ".trash",
]);
const WINDOWS_HIDDEN_ROOT_DIRS = new Set([
  "system volume information",
  "$recycle.bin",
  "$winreagent",
  "recovery",
]);

export interface WorkspaceBrowserFsOps {
  existsSync: (p: string) => boolean;
  statSync: (p: string) => { isDirectory(): boolean };
  readdirSync: (
    p: string,
    opts: { withFileTypes: true },
  ) => Array<{
    name: string;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }>;
  accessSync: (p: string, mode?: number) => void;
  realpathSync: (p: string) => string;
  mkdirSync: (p: string, opts?: { recursive?: boolean }) => void;
  statAsync?: (p: string) => Promise<{ isDirectory(): boolean }>;
}

export interface WorkspaceBrowserDeps {
  platform?: NodeJS.Platform;
  homedir?: () => string;
  fsOps?: WorkspaceBrowserFsOps;
  probeWindowsDrives?: () => Promise<WorkspaceDriveInfo[]>;
  preEnumeratedWindowsDrives?: WorkspaceDriveInfo[];
  driveProbeTimeoutMs?: number;
}

const DEFAULT_FS_OPS: WorkspaceBrowserFsOps = {
  existsSync: (p) => fs.existsSync(p),
  statSync: (p) => fs.statSync(p),
  readdirSync: (p, opts) => fs.readdirSync(p, opts),
  accessSync: (p, mode) => fs.accessSync(p, mode),
  realpathSync: (p) => fs.realpathSync(p),
  mkdirSync: (p, opts) => fs.mkdirSync(p, opts),
  statAsync: (p) => fs.promises.stat(p),
};

function resolveRuntimeDeps(deps?: WorkspaceBrowserDeps) {
  const platform = deps?.platform ?? process.platform;
  const pathOps = platform === "win32" ? path.win32 : path.posix;
  const caseInsensitive = platform === "darwin" || platform === "win32";
  const fsOps = deps?.fsOps ?? DEFAULT_FS_OPS;
  const homedir = deps?.homedir ?? os.homedir;
  return { platform, pathOps, caseInsensitive, fsOps, homedir };
}

function uppercaseWindowsDriveLetter(p: string): string {
  if (/^[a-z]:(?:[\\/]|$)/.test(p)) {
    return `${p[0]!.toUpperCase()}${p.slice(1)}`;
  }
  return p;
}

function formatDriveLabel(letter: string): string {
  return `磁盘 (${letter}:)`;
}

function ensureTrailingSep(rootPath: string, sep: string): string {
  return rootPath.endsWith(sep) ? rootPath : `${rootPath}${sep}`;
}

type PathOps = typeof path.posix;

export function isPathContained(
  rootPath: string,
  targetPath: string,
  pathOps: PathOps = path,
  caseInsensitive = process.platform === "darwin" || process.platform === "win32",
): boolean {
  const normRoot = pathOps.resolve(rootPath);
  const normTarget = pathOps.resolve(targetPath);
  const cmpRoot = caseInsensitive ? normRoot.toLowerCase() : normRoot;
  const cmpTarget = caseInsensitive ? normTarget.toLowerCase() : normTarget;
  if (cmpTarget === cmpRoot) {
    return true;
  }
  return cmpTarget.startsWith(ensureTrailingSep(cmpRoot, pathOps.sep));
}

export function isPathStrictlyInside(
  rootPath: string,
  targetPath: string,
  pathOps: PathOps = path,
  caseInsensitive = process.platform === "darwin" || process.platform === "win32",
): boolean {
  const normRoot = pathOps.resolve(rootPath);
  const normTarget = pathOps.resolve(targetPath);
  const cmpRoot = caseInsensitive ? normRoot.toLowerCase() : normRoot;
  const cmpTarget = caseInsensitive ? normTarget.toLowerCase() : normTarget;
  if (cmpTarget === cmpRoot) {
    return false;
  }
  return cmpTarget.startsWith(ensureTrailingSep(cmpRoot, pathOps.sep));
}

function safeRealpath(
  targetPath: string,
  fsOps: WorkspaceBrowserFsOps,
  platform: NodeJS.Platform,
): string {
  try {
    const raw = fsOps.realpathSync(targetPath);
    const cleaned =
      platform === "win32"
        ? uppercaseWindowsDriveLetter(stripWindowsExtendedPathPrefix(raw))
        : raw;
    return cleaned;
  } catch {
    if (fsOps.existsSync(targetPath)) {
      return platform === "win32"
        ? uppercaseWindowsDriveLetter(stripWindowsExtendedPathPrefix(targetPath))
        : targetPath;
    }
    throw new ServiceError(
      `无法解析目录路径：${targetPath}`,
      400,
      "INVALID_PATH",
    );
  }
}

export function expandHomePath(
  raw: string,
  homeDir: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
): string {
  const pathOps = platform === "win32" ? path.win32 : path.posix;
  const trimmed = raw.trim();
  if (trimmed === "~") {
    return homeDir;
  }
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return pathOps.join(homeDir, trimmed.slice(2));
  }
  return trimmed;
}

export function normalizeUserWorkspacePath(
  raw: string,
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir(),
): string {
  const stripped = stripWindowsExtendedPathPrefix(raw.trim());
  const expanded = expandHomePath(stripped, homeDir, platform);
  if (platform === "win32") {
    if (/^[A-Za-z]:$/.test(expanded)) {
      return `${expanded[0]!.toUpperCase()}:\\`;
    }
    const upper = uppercaseWindowsDriveLetter(expanded);
    if (path.win32.isAbsolute(upper)) {
      return uppercaseWindowsDriveLetter(
        stripWindowsExtendedPathPrefix(path.win32.resolve(upper)),
      );
    }
    return upper;
  }
  return expanded;
}

function isMacProtectedProbeTarget(
  fullPath: string,
  parentAbs: string,
  homeDir: string,
  platform: NodeJS.Platform,
  pathOps: PathOps,
): boolean {
  if (platform !== "darwin") return false;
  const normalizedParent = pathOps.resolve(parentAbs);
  if (normalizedParent === "/Volumes") {
    return true;
  }
  const normalizedHome = pathOps.resolve(homeDir);
  if (normalizedParent.toLowerCase() === normalizedHome.toLowerCase()) {
    return MACOS_TCC_HOME_DIRS.has(pathOps.basename(fullPath).toLowerCase());
  }
  return false;
}

function isReadableDirectory(
  dirPath: string,
  fsOps: WorkspaceBrowserFsOps,
): boolean {
  try {
    fsOps.accessSync(dirPath, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function detectDirectoryEntryQuickMetadata(
  fullPath: string,
  parentAbs: string,
  homeDir: string,
  platform: NodeJS.Platform,
  pathOps: PathOps,
  fsOps: WorkspaceBrowserFsOps,
  isCustomFs: boolean,
): Pick<
  WorkspaceDirEntry,
  "isGitRepo" | "hasGamestudioDir" | "detectedEngine" | "readable"
> {
  if (isMacProtectedProbeTarget(fullPath, parentAbs, homeDir, platform, pathOps)) {
    return {
      isGitRepo: false,
      hasGamestudioDir: false,
      detectedEngine: "custom",
      readable: true,
    };
  }

  const readable = isReadableDirectory(fullPath, fsOps);
  if (!readable) {
    return {
      isGitRepo: false,
      hasGamestudioDir: false,
      detectedEngine: "custom",
      readable: false,
    };
  }

  if (isCustomFs) {
    return {
      isGitRepo: fsOps.existsSync(pathOps.join(fullPath, ".git")),
      hasGamestudioDir: fsOps.existsSync(pathOps.join(fullPath, ".gamestudio")),
      detectedEngine: "custom",
      readable: true,
    };
  }

  try {
    const detectedEngine = detectEngineType(fullPath, { scanChildren: false });
    return {
      isGitRepo: fsOps.existsSync(pathOps.join(fullPath, ".git")),
      hasGamestudioDir: fsOps.existsSync(pathOps.join(fullPath, ".gamestudio")),
      detectedEngine,
      readable: true,
    };
  } catch {
    return {
      isGitRepo: false,
      hasGamestudioDir: false,
      detectedEngine: "custom",
      readable: false,
    };
  }
}

export async function enumerateWindowsDrives(
  deps?: Pick<
    WorkspaceBrowserDeps,
    "platform" | "fsOps" | "probeWindowsDrives" | "driveProbeTimeoutMs"
  >,
): Promise<WorkspaceDriveInfo[]> {
  const platform = deps?.platform ?? process.platform;
  if (platform !== "win32") {
    return [];
  }
  if (deps?.probeWindowsDrives) {
    return deps.probeWindowsDrives();
  }
  const fsOps = deps?.fsOps ?? DEFAULT_FS_OPS;
  const statAsync =
    fsOps.statAsync ??
    (async (p: string) => fsOps.statSync(p));
  const timeoutMs =
    deps?.driveProbeTimeoutMs ?? DEFAULT_DRIVE_PROBE_TIMEOUT_MS;

  const probeOne = async (letter: string): Promise<WorkspaceDriveInfo | null> => {
    const drivePath = `${letter}:\\`;
    let timer: NodeJS.Timeout | undefined;
    try {
      const ok = await Promise.race<boolean>([
        statAsync(drivePath)
          .then((stat) => stat.isDirectory())
          .catch(() => false),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), timeoutMs);
          timer.unref?.();
        }),
      ]);
      if (!ok) {
        return null;
      }
      return {
        letter,
        path: drivePath,
        label: formatDriveLabel(letter),
      };
    } catch {
      return null;
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  };

  const results = await Promise.all(WINDOWS_DRIVE_LETTERS.map(probeOne));
  return results.filter((item): item is WorkspaceDriveInfo => item !== null);
}

function enumerateWindowsDrivesSync(
  fsOps: WorkspaceBrowserFsOps,
): WorkspaceDriveInfo[] {
  const drives: WorkspaceDriveInfo[] = [];
  for (const letter of WINDOWS_DRIVE_LETTERS) {
    const drivePath = `${letter}:\\`;
    try {
      if (fsOps.statSync(drivePath).isDirectory()) {
        drives.push({
          letter,
          path: drivePath,
          label: formatDriveLabel(letter),
        });
      }
    } catch {
      // ignore missing/unreadable/empty drives
    }
  }
  return drives;
}

function buildQuickRoots(params: {
  platform: NodeJS.Platform;
  pathOps: PathOps;
  caseInsensitive: boolean;
  fsOps: WorkspaceBrowserFsOps;
  homeDir: string;
  defaultNewProjectParentDir: string;
  existingParents: string[];
  windowsDrives: WorkspaceDriveInfo[];
}): WorkspaceQuickRoot[] {
  const {
    platform,
    pathOps,
    caseInsensitive,
    fsOps,
    homeDir,
    defaultNewProjectParentDir,
    existingParents,
    windowsDrives,
  } = params;
  const quickRoots: WorkspaceQuickRoot[] = [];
  const seenRootKeys = new Set<string>();
  const addQuickRoot = (item: WorkspaceQuickRoot) => {
    const normalized =
      platform === "win32" ? uppercaseWindowsDriveLetter(item.path) : item.path;
    const key = caseInsensitive ? normalized.toLowerCase() : normalized;
    if (seenRootKeys.has(key)) return;
    seenRootKeys.add(key);
    quickRoots.push({ ...item, path: normalized });
  };

  addQuickRoot({
    id: "default-games",
    label: "默认项目目录",
    path: fsOps.existsSync(defaultNewProjectParentDir)
      ? safeRealpath(defaultNewProjectParentDir, fsOps, platform)
      : defaultNewProjectParentDir,
    kind: "default_games",
  });

  existingParents.slice(0, 3).forEach((parent, idx) => {
    addQuickRoot({
      id: `existing-parent-${idx + 1}`,
      label: `已有项目目录 (${pathOps.basename(parent) || parent})`,
      path: parent,
      kind: "existing_projects",
    });
  });

  if (fsOps.existsSync(homeDir)) {
    try {
      if (fsOps.statSync(homeDir).isDirectory()) {
        addQuickRoot({
          id: "home",
          label: "主目录 (~)",
          path: safeRealpath(homeDir, fsOps, platform),
          kind: "home",
        });
      }
    } catch {
      // ignore inaccessible homeDir
    }
  }

  for (const commonName of [
    "Projects",
    "Workspace",
    "Games",
    "Dev",
    "Documents",
    "Desktop",
  ]) {
    const candidate = pathOps.join(homeDir, commonName);
    try {
      if (fsOps.existsSync(candidate) && fsOps.statSync(candidate).isDirectory()) {
        addQuickRoot({
          id: `common-${commonName.toLowerCase()}`,
          label: commonName,
          path: safeRealpath(candidate, fsOps, platform),
          kind: "common",
        });
      }
    } catch {
      // ignore inaccessible common dirs
    }
  }

  if (platform === "win32") {
    for (const drive of windowsDrives) {
      addQuickRoot({
        id: `drive-${drive.letter.toLowerCase()}`,
        label: drive.label,
        path: drive.path,
        kind: "drive",
      });
    }
  }

  if (platform === "darwin" && fsOps.existsSync("/Volumes")) {
    try {
      const vols = fsOps.readdirSync("/Volumes", { withFileTypes: true });
      for (const vol of vols) {
        if (vol.name.startsWith(".") || vol.name === "Macintosh HD") continue;
        const volPath = pathOps.join("/Volumes", vol.name);
        try {
          if (fsOps.statSync(volPath).isDirectory()) {
            addQuickRoot({
              id: `vol-${vol.name}`,
              label: vol.name,
              path: safeRealpath(volPath, fsOps, platform),
              kind: "volume",
            });
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  return quickRoots;
}

export function resolveValidatedParentDir(
  rawParentDir: string,
  deps?: WorkspaceBrowserDeps,
): string {
  const { platform, pathOps, fsOps, homedir } = resolveRuntimeDeps(deps);
  const trimmed = rawParentDir.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new ServiceError("目标父目录路径不能为空", 400, "INVALID_PARENT_DIR");
  }
  if (trimmed === WINDOWS_DRIVES_VIRTUAL_ROOT) {
    throw new ServiceError(
      "请先进入具体磁盘后再选择或创建目录",
      400,
      "INVALID_PARENT_DIR",
    );
  }
  const normalized = normalizeUserWorkspacePath(trimmed, platform, homedir());
  if (!pathOps.isAbsolute(normalized)) {
    throw new ServiceError(
      `目标父目录必须是绝对路径：${trimmed}`,
      400,
      "INVALID_PARENT_DIR",
    );
  }
  const resolved =
    platform === "win32"
      ? uppercaseWindowsDriveLetter(pathOps.resolve(normalized))
      : pathOps.resolve(normalized);
  if (fsOps.existsSync(resolved)) {
    let stat: { isDirectory(): boolean };
    try {
      stat = fsOps.statSync(resolved);
    } catch (err) {
      throw new ServiceError(
        `无法访问目标父目录：${err instanceof Error ? err.message : resolved}`,
        400,
        "INVALID_PARENT_DIR",
      );
    }
    if (!stat.isDirectory()) {
      throw new ServiceError(
        `目标父路径不是有效目录：${resolved}`,
        400,
        "INVALID_PARENT_DIR",
      );
    }
  } else {
    try {
      fsOps.mkdirSync(resolved, { recursive: true });
    } catch (err) {
      throw new ServiceError(
        `创建目标父目录失败：${err instanceof Error ? err.message : resolved}`,
        400,
        "INVALID_PARENT_DIR",
      );
    }
  }

  try {
    fsOps.accessSync(resolved, fs.constants.W_OK);
  } catch {
    throw new ServiceError(
      `目标父目录没有写入权限：${resolved}`,
      400,
      "DIRECTORY_NOT_WRITABLE",
    );
  }

  return safeRealpath(resolved, fsOps, platform);
}

export function browseWorkspaceDirectories(
  params: {
    dirPath?: string;
    showHidden?: boolean;
    dataDir: string;
    existingProjectPaths?: string[];
  },
  deps?: WorkspaceBrowserDeps,
): BrowseWorkspaceDirsResponse {
  const { platform, pathOps, caseInsensitive, fsOps, homedir } =
    resolveRuntimeDeps(deps);
  const isCustomFs = Boolean(deps?.fsOps);
  const defaultNewProjectParentDir =
    platform === "win32"
      ? uppercaseWindowsDriveLetter(pathOps.resolve(params.dataDir, "games"))
      : pathOps.resolve(params.dataDir, "games");
  const showHidden = Boolean(params.showHidden);

  const existingParents: string[] = [];
  for (const p of params.existingProjectPaths ?? []) {
    const trimmed = p.trim();
    if (!trimmed) continue;
    try {
      const normalized = normalizeUserWorkspacePath(trimmed, platform, homedir());
      const parent = pathOps.dirname(pathOps.resolve(normalized));
      if (fsOps.existsSync(parent) && fsOps.statSync(parent).isDirectory()) {
        existingParents.push(safeRealpath(parent, fsOps, platform));
      }
    } catch {
      // ignore invalid project paths
    }
  }

  const homeDir = homedir();
  const windowsDrives =
    platform === "win32"
      ? deps?.preEnumeratedWindowsDrives ?? enumerateWindowsDrivesSync(fsOps)
      : [];

  const quickRoots = buildQuickRoots({
    platform,
    pathOps,
    caseInsensitive,
    fsOps,
    homeDir,
    defaultNewProjectParentDir,
    existingParents,
    windowsDrives,
  });

  if (
    platform === "win32" &&
    params.dirPath?.trim() === WINDOWS_DRIVES_VIRTUAL_ROOT
  ) {
    const driveEntries: WorkspaceDirEntry[] = windowsDrives.map((drive) => ({
      name: drive.label,
      path: drive.path,
      kind: "drive",
      isGitRepo: false,
      hasGamestudioDir: false,
      detectedEngine: "custom",
      readable: true,
    }));
    return {
      currentPath: WINDOWS_DRIVES_VIRTUAL_ROOT,
      parentPath: null,
      isVirtualRoot: true,
      platform,
      drives: windowsDrives,
      defaultNewProjectParentDir,
      quickRoots,
      entries: driveEntries,
      truncated: false,
    };
  }

  let targetAbs: string;
  if (params.dirPath?.trim()) {
    const raw = params.dirPath.trim();
    if (raw.includes("\0")) {
      throw new ServiceError("目录路径不合法", 400, "INVALID_PATH");
    }
    const normalized = normalizeUserWorkspacePath(raw, platform, homeDir);
    if (!pathOps.isAbsolute(normalized)) {
      throw new ServiceError(
        `目录路径必须为绝对路径：${raw}`,
        400,
        "INVALID_PATH",
      );
    }
    const resolved =
      platform === "win32"
        ? uppercaseWindowsDriveLetter(pathOps.resolve(normalized))
        : pathOps.resolve(normalized);
    if (!fsOps.existsSync(resolved) && fsOps.existsSync(params.dataDir)) {
      const candidateTargets = [defaultNewProjectParentDir];
      try {
        candidateTargets.push(
          pathOps.join(safeRealpath(params.dataDir, fsOps, platform), "games"),
        );
      } catch {
        // ignore realpath failure
      }
      const normalizeCmp = (p: string) =>
        caseInsensitive ? p.toLowerCase() : p;
      const normalizedResolved = normalizeCmp(resolved);
      if (candidateTargets.some((c) => normalizeCmp(c) === normalizedResolved)) {
        fsOps.mkdirSync(resolved, { recursive: true });
      }
    }
    if (!fsOps.existsSync(resolved)) {
      throw new ServiceError(
        `目录不存在：${resolved}`,
        400,
        "DIRECTORY_NOT_FOUND",
      );
    }
    if (!fsOps.statSync(resolved).isDirectory()) {
      throw new ServiceError(
        `目标路径不是文件夹：${resolved}`,
        400,
        "NOT_A_DIRECTORY",
      );
    }
    targetAbs = safeRealpath(resolved, fsOps, platform);
  } else {
    const fallbackCandidates = [
      ...existingParents,
      defaultNewProjectParentDir,
      params.dataDir,
      homeDir,
    ];
    const picked = fallbackCandidates.find((candidate) => {
      try {
        return fsOps.existsSync(candidate) && fsOps.statSync(candidate).isDirectory();
      } catch {
        return false;
      }
    });
    targetAbs = picked
      ? safeRealpath(picked, fsOps, platform)
      : pathOps.resolve(homeDir);
  }

  const parentCandidate = pathOps.dirname(targetAbs);
  const parentPath =
    parentCandidate && parentCandidate !== targetAbs
      ? parentCandidate
      : platform === "win32"
        ? WINDOWS_DRIVES_VIRTUAL_ROOT
        : null;

  let dirEntries: Array<{
    name: string;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }> = [];
  try {
    dirEntries = fsOps.readdirSync(targetAbs, { withFileTypes: true });
  } catch (err) {
    throw new ServiceError(
      `无法读取目录内容：${err instanceof Error ? err.message : targetAbs}`,
      400,
      "DIRECTORY_UNREADABLE",
    );
  }

  const isWinDriveRoot =
    platform === "win32" && /^[A-Za-z]:\\$/.test(targetAbs);
  const subDirs: Array<{ name: string; fullPath: string }> = [];
  for (const dirent of dirEntries) {
    if (!showHidden) {
      if (dirent.name.startsWith(".")) {
        continue;
      }
      if (
        isWinDriveRoot &&
        (dirent.name.startsWith("$") ||
          WINDOWS_HIDDEN_ROOT_DIRS.has(dirent.name.toLowerCase()))
      ) {
        continue;
      }
    }
    const fullPath = pathOps.join(targetAbs, dirent.name);
    let isDir = dirent.isDirectory();
    if (!isDir && dirent.isSymbolicLink()) {
      try {
        isDir = fsOps.statSync(fullPath).isDirectory();
      } catch {
        isDir = false;
      }
    }
    if (!isDir) continue;
    subDirs.push({ name: dirent.name, fullPath });
  }

  subDirs.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
  const truncated = subDirs.length > MAX_DIR_ENTRIES;
  const sliced = subDirs.slice(0, MAX_DIR_ENTRIES);

  const entries: WorkspaceDirEntry[] = sliced.map(({ name, fullPath }) => {
    const meta = detectDirectoryEntryQuickMetadata(
      fullPath,
      targetAbs,
      homeDir,
      platform,
      pathOps,
      fsOps,
      isCustomFs,
    );
    return {
      name,
      path: fullPath,
      kind: "directory",
      ...meta,
    };
  });

  return {
    currentPath: targetAbs,
    parentPath,
    isVirtualRoot: false,
    platform,
    ...(platform === "win32" ? { drives: windowsDrives } : {}),
    defaultNewProjectParentDir,
    quickRoots,
    entries,
    truncated,
  };
}

export async function browseWorkspaceDirectoriesAsync(
  params: {
    dirPath?: string;
    showHidden?: boolean;
    dataDir: string;
    existingProjectPaths?: string[];
  },
  deps?: WorkspaceBrowserDeps,
): Promise<BrowseWorkspaceDirsResponse> {
  const platform = deps?.platform ?? process.platform;
  if (platform === "win32" && !deps?.preEnumeratedWindowsDrives) {
    const drives = await enumerateWindowsDrives(deps);
    return browseWorkspaceDirectories(params, {
      ...deps,
      platform,
      preEnumeratedWindowsDrives: drives,
    });
  }
  return browseWorkspaceDirectories(params, deps);
}

export function createWorkspaceSubdirectory(
  parentPathRaw: string,
  folderNameRaw: string,
  deps?: WorkspaceBrowserDeps,
): { path: string; name: string } {
  const { platform, pathOps, caseInsensitive, fsOps } = resolveRuntimeDeps(deps);
  if (parentPathRaw.trim() === WINDOWS_DRIVES_VIRTUAL_ROOT) {
    throw new ServiceError(
      "请先进入具体磁盘后再新建文件夹",
      400,
      "INVALID_PARENT_DIR",
    );
  }
  const parentReal = resolveValidatedParentDir(parentPathRaw, deps);
  const name = folderNameRaw.trim();
  if (
    !name ||
    name.length > 120 ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    name.includes("..") ||
    (platform === "win32" && name.includes(":"))
  ) {
    throw new ServiceError(
      "文件夹名称不合法（不可包含路径分隔符、冒号或 ..）",
      400,
      "INVALID_FOLDER_NAME",
    );
  }

  const targetAbs = pathOps.resolve(parentReal, name);
  if (!isPathStrictlyInside(parentReal, targetAbs, pathOps, caseInsensitive)) {
    throw new ServiceError("目标文件夹越界", 400, "INVALID_FOLDER_NAME");
  }

  if (fsOps.existsSync(targetAbs)) {
    throw new ServiceError(
      `目标位置已存在同名文件或文件夹：${name}`,
      409,
      "DIRECTORY_ALREADY_EXISTS",
    );
  }

  try {
    fsOps.mkdirSync(targetAbs);
  } catch (err) {
    throw new ServiceError(
      `创建文件夹失败：${err instanceof Error ? err.message : name}`,
      400,
      "CREATE_DIRECTORY_FAILED",
    );
  }

  return {
    path: safeRealpath(targetAbs, fsOps, platform),
    name,
  };
}
