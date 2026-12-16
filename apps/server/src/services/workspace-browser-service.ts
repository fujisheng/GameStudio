import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  BrowseWorkspaceDirsResponse,
  WorkspaceDirEntry,
  WorkspaceQuickRoot,
} from "@gamestudio/protocol";
import { ServiceError } from "./json-helpers.js";

const MAX_DIR_ENTRIES = 300;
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

function isMacProtectedProbeTarget(
  fullPath: string,
  parentAbs: string,
  homeDir: string,
): boolean {
  if (process.platform !== "darwin") return false;
  const normalizedParent = path.resolve(parentAbs);
  if (normalizedParent === "/Volumes") {
    return true;
  }
  const normalizedHome = path.resolve(homeDir);
  if (normalizedParent.toLowerCase() === normalizedHome.toLowerCase()) {
    return MACOS_TCC_HOME_DIRS.has(path.basename(fullPath).toLowerCase());
  }
  return false;
}

function detectDirectoryEntryQuickMetadata(
  fullPath: string,
  parentAbs: string,
  homeDir: string,
): Pick<
  WorkspaceDirEntry,
  "isGitRepo" | "hasGamestudioDir" | "detectedEngine" | "readable"
> {
  if (isMacProtectedProbeTarget(fullPath, parentAbs, homeDir)) {
    return {
      isGitRepo: false,
      hasGamestudioDir: false,
      detectedEngine: "custom",
      readable: true,
    };
  }

  const readable = isReadableDirectory(fullPath);
  if (!readable) {
    return {
      isGitRepo: false,
      hasGamestudioDir: false,
      detectedEngine: "custom",
      readable: false,
    };
  }

  let detectedEngine: WorkspaceDirEntry["detectedEngine"] = "custom";
  if (
    fs.existsSync(
      path.join(fullPath, "ProjectSettings", "ProjectVersion.txt"),
    ) ||
    fs.existsSync(
      path.join(fullPath, "Client", "ProjectSettings", "ProjectVersion.txt"),
    ) ||
    fs.existsSync(path.join(fullPath, "Client", "Assets"))
  ) {
    detectedEngine = "unity";
  } else if (fs.existsSync(path.join(fullPath, "project.godot"))) {
    detectedEngine = "godot";
  } else if (
    fs.existsSync(path.join(fullPath, "Config", "DefaultEngine.ini")) &&
    fs.existsSync(path.join(fullPath, "Content"))
  ) {
    detectedEngine = "unreal";
  } else if (fs.existsSync(path.join(fullPath, "package.json"))) {
    detectedEngine = "web";
  }

  return {
    isGitRepo: fs.existsSync(path.join(fullPath, ".git")),
    hasGamestudioDir: fs.existsSync(path.join(fullPath, ".gamestudio")),
    detectedEngine,
    readable: true,
  };
}

export function expandHomePath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "~") {
    return os.homedir();
  }
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export function resolveValidatedParentDir(rawParentDir: string): string {
  const trimmed = rawParentDir.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new ServiceError("目标父目录路径不能为空", 400, "INVALID_PARENT_DIR");
  }
  const expanded = expandHomePath(trimmed);
  if (!path.isAbsolute(expanded)) {
    throw new ServiceError(
      `目标父目录必须是绝对路径：${trimmed}`,
      400,
      "INVALID_PARENT_DIR",
    );
  }
  const resolved = path.resolve(expanded);
  if (fs.existsSync(resolved)) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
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
      fs.mkdirSync(resolved, { recursive: true });
    } catch (err) {
      throw new ServiceError(
        `创建目标父目录失败：${err instanceof Error ? err.message : resolved}`,
        400,
        "INVALID_PARENT_DIR",
      );
    }
  }

  try {
    fs.accessSync(resolved, fs.constants.W_OK);
  } catch {
    throw new ServiceError(
      `目标父目录没有写入权限：${resolved}`,
      400,
      "DIRECTORY_NOT_WRITABLE",
    );
  }

  return fs.realpathSync(resolved);
}

function isReadableDirectory(dirPath: string): boolean {
  try {
    fs.accessSync(dirPath, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export function browseWorkspaceDirectories(params: {
  dirPath?: string;
  showHidden?: boolean;
  dataDir: string;
  existingProjectPaths?: string[];
}): BrowseWorkspaceDirsResponse {
  const defaultNewProjectParentDir = path.resolve(params.dataDir, "games");
  const showHidden = Boolean(params.showHidden);

  const existingParents: string[] = [];
  for (const p of params.existingProjectPaths ?? []) {
    const trimmed = p.trim();
    if (!trimmed) continue;
    try {
      const parent = path.dirname(path.resolve(trimmed));
      if (fs.existsSync(parent) && fs.statSync(parent).isDirectory()) {
        existingParents.push(fs.realpathSync(parent));
      }
    } catch {
      // ignore invalid project paths
    }
  }

  const homeDir = os.homedir();
  let targetAbs: string;
  if (params.dirPath?.trim()) {
    const raw = params.dirPath.trim();
    if (raw.includes("\0")) {
      throw new ServiceError("目录路径不合法", 400, "INVALID_PATH");
    }
    const expanded = expandHomePath(raw);
    if (!path.isAbsolute(expanded)) {
      throw new ServiceError(
        `目录路径必须为绝对路径：${raw}`,
        400,
        "INVALID_PATH",
      );
    }
    const resolved = path.resolve(expanded);
    if (!fs.existsSync(resolved) && fs.existsSync(params.dataDir)) {
      const candidateTargets = [defaultNewProjectParentDir];
      try {
        candidateTargets.push(
          path.join(fs.realpathSync(params.dataDir), "games"),
        );
      } catch {
        // ignore realpath failure
      }
      const normalizeCmp = (p: string) =>
        process.platform === "darwin" || process.platform === "win32"
          ? p.toLowerCase()
          : p;
      const normalizedResolved = normalizeCmp(resolved);
      if (candidateTargets.some((c) => normalizeCmp(c) === normalizedResolved)) {
        fs.mkdirSync(resolved, { recursive: true });
      }
    }
    if (!fs.existsSync(resolved)) {
      throw new ServiceError(
        `目录不存在：${resolved}`,
        400,
        "DIRECTORY_NOT_FOUND",
      );
    }
    if (!fs.statSync(resolved).isDirectory()) {
      throw new ServiceError(
        `目标路径不是文件夹：${resolved}`,
        400,
        "NOT_A_DIRECTORY",
      );
    }
    targetAbs = fs.realpathSync(resolved);
  } else {
    const fallbackCandidates = [
      ...existingParents,
      defaultNewProjectParentDir,
      params.dataDir,
      homeDir,
    ];
    const picked = fallbackCandidates.find(
      (candidate) =>
        fs.existsSync(candidate) && fs.statSync(candidate).isDirectory(),
    );
    targetAbs = picked ? fs.realpathSync(picked) : path.resolve(homeDir);
  }

  const parentCandidate = path.dirname(targetAbs);
  const parentPath =
    parentCandidate && parentCandidate !== targetAbs ? parentCandidate : null;

  let dirEntries: fs.Dirent[] = [];
  try {
    dirEntries = fs.readdirSync(targetAbs, { withFileTypes: true });
  } catch (err) {
    throw new ServiceError(
      `无法读取目录内容：${err instanceof Error ? err.message : targetAbs}`,
      400,
      "DIRECTORY_UNREADABLE",
    );
  }

  const subDirs: Array<{ name: string; fullPath: string }> = [];
  for (const dirent of dirEntries) {
    if (!showHidden && dirent.name.startsWith(".")) {
      continue;
    }
    const fullPath = path.join(targetAbs, dirent.name);
    let isDir = dirent.isDirectory();
    if (!isDir && dirent.isSymbolicLink()) {
      try {
        isDir = fs.statSync(fullPath).isDirectory();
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
    const meta = detectDirectoryEntryQuickMetadata(fullPath, targetAbs, homeDir);
    return {
      name,
      path: fullPath,
      ...meta,
    };
  });

  const quickRoots: WorkspaceQuickRoot[] = [];
  const seenRootKeys = new Set<string>();
  const addQuickRoot = (item: WorkspaceQuickRoot) => {
    const key =
      process.platform === "darwin" || process.platform === "win32"
        ? item.path.toLowerCase()
        : item.path;
    if (seenRootKeys.has(key)) return;
    seenRootKeys.add(key);
    quickRoots.push(item);
  };

  addQuickRoot({
    id: "default-games",
    label: "默认项目目录",
    path: fs.existsSync(defaultNewProjectParentDir)
      ? fs.realpathSync(defaultNewProjectParentDir)
      : defaultNewProjectParentDir,
    kind: "default_games",
  });

  existingParents.slice(0, 3).forEach((parent, idx) => {
    addQuickRoot({
      id: `existing-parent-${idx + 1}`,
      label: `已有项目目录 (${path.basename(parent) || parent})`,
      path: parent,
      kind: "existing_projects",
    });
  });

  if (fs.existsSync(homeDir) && fs.statSync(homeDir).isDirectory()) {
    addQuickRoot({
      id: "home",
      label: "主目录 (~)",
      path: fs.realpathSync(homeDir),
      kind: "home",
    });
  }

  for (const commonName of [
    "Projects",
    "Workspace",
    "Games",
    "Dev",
    "Documents",
    "Desktop",
  ]) {
    const candidate = path.join(homeDir, commonName);
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        addQuickRoot({
          id: `common-${commonName.toLowerCase()}`,
          label: commonName,
          path: fs.realpathSync(candidate),
          kind: "common",
        });
      }
    } catch {
      // ignore inaccessible common dirs
    }
  }

  if (process.platform === "darwin" && fs.existsSync("/Volumes")) {
    try {
      const vols = fs.readdirSync("/Volumes", { withFileTypes: true });
      for (const vol of vols) {
        if (vol.name.startsWith(".") || vol.name === "Macintosh HD") continue;
        const volPath = path.join("/Volumes", vol.name);
        try {
          if (fs.statSync(volPath).isDirectory()) {
            addQuickRoot({
              id: `vol-${vol.name}`,
              label: vol.name,
              path: fs.realpathSync(volPath),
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

  return {
    currentPath: targetAbs,
    parentPath,
    defaultNewProjectParentDir,
    quickRoots,
    entries,
    truncated,
  };
}

export function createWorkspaceSubdirectory(
  parentPathRaw: string,
  folderNameRaw: string,
): { path: string; name: string } {
  const parentReal = resolveValidatedParentDir(parentPathRaw);
  const name = folderNameRaw.trim();
  if (
    !name ||
    name.length > 120 ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    name.includes("..")
  ) {
    throw new ServiceError(
      "文件夹名称不合法（不可包含路径分隔符或 ..）",
      400,
      "INVALID_FOLDER_NAME",
    );
  }

  const targetAbs = path.resolve(parentReal, name);
  if (!targetAbs.startsWith(`${parentReal}${path.sep}`)) {
    throw new ServiceError("目标文件夹越界", 400, "INVALID_FOLDER_NAME");
  }

  if (fs.existsSync(targetAbs)) {
    throw new ServiceError(
      `目标位置已存在同名文件或文件夹：${name}`,
      409,
      "DIRECTORY_ALREADY_EXISTS",
    );
  }

  try {
    fs.mkdirSync(targetAbs);
  } catch (err) {
    throw new ServiceError(
      `创建文件夹失败：${err instanceof Error ? err.message : name}`,
      400,
      "CREATE_DIRECTORY_FAILED",
    );
  }

  return {
    path: fs.realpathSync(targetAbs),
    name,
  };
}
