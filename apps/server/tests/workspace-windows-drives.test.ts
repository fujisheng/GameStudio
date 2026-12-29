import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WINDOWS_DRIVES_VIRTUAL_ROOT } from "@gamestudio/protocol";
import {
  browseWorkspaceDirectories,
  browseWorkspaceDirectoriesAsync,
  createWorkspaceSubdirectory,
  enumerateWindowsDrives,
  isPathContained,
  normalizeUserWorkspacePath,
  resolveValidatedParentDir,
  type WorkspaceBrowserDeps,
  type WorkspaceBrowserFsOps,
} from "../src/services/workspace-browser-service.js";
import { scaffoldStarterWebGame } from "../src/services/starter-game-generator.js";

const tempDirs: string[] = [];

function createTempDir(prefix = "gs-win-drives-"): string {
  const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  vi.useRealTimers();
});

function createMockWinFs(dirs: string[], opts?: { files?: string[] }) {
  const dirSet = new Set(dirs.map((d) => path.win32.resolve(d).toLowerCase()));
  const fileSet = new Set((opts?.files ?? []).map((f) => path.win32.resolve(f).toLowerCase()));
  const canonMap = new Map<string, string>();
  for (const d of dirs) {
    const resolved = path.win32.resolve(d);
    canonMap.set(resolved.toLowerCase(), resolved);
  }
  for (const f of opts?.files ?? []) {
    const resolved = path.win32.resolve(f);
    canonMap.set(resolved.toLowerCase(), resolved);
  }
  const createdDirs: string[] = [];

  const fsOps: WorkspaceBrowserFsOps = {
    existsSync: (p) => {
      const k = path.win32.resolve(p).toLowerCase();
      return dirSet.has(k) || fileSet.has(k);
    },
    statSync: (p) => {
      const k = path.win32.resolve(p).toLowerCase();
      if (!dirSet.has(k) && !fileSet.has(k)) {
        const err = new Error(`ENOENT: ${p}`) as NodeJS.ErrnoException;
        err.code = "ENOENT";
        throw err;
      }
      return { isDirectory: () => dirSet.has(k) };
    },
    readdirSync: (p) => {
      const normParent = path.win32.resolve(p).toLowerCase();
      const parentWithSep = normParent.endsWith("\\") ? normParent : `${normParent}\\`;
      const seen = new Set<string>();
      const out: Array<{ name: string; isDirectory(): boolean; isSymbolicLink(): boolean }> = [];
      for (const d of canonMap.values()) {
        const dl = d.toLowerCase();
        if (dl === normParent || !dl.startsWith(parentWithSep)) continue;
        const rest = d.slice(parentWithSep.length);
        const childName = rest.split("\\")[0];
        if (!childName || rest.includes("\\") || seen.has(childName.toLowerCase())) continue;
        seen.add(childName.toLowerCase());
        out.push({ name: childName, isDirectory: () => true, isSymbolicLink: () => false });
      }
      return out;
    },
    accessSync: () => undefined,
    realpathSync: (p) => {
      const resolved = path.win32.resolve(p);
      return canonMap.get(resolved.toLowerCase()) ?? resolved;
    },
    mkdirSync: (p) => {
      const resolved = path.win32.resolve(p);
      dirSet.add(resolved.toLowerCase());
      canonMap.set(resolved.toLowerCase(), resolved);
      createdDirs.push(resolved);
    },
    statAsync: async (p) => fsOps.statSync(p),
  };

  return { fsOps, createdDirs, dirSet };
}

describe("Windows multi-drive workspace browsing & containment", () => {
  it("enumerates Windows logical drives asynchronously with timeout guard and ignores EACCES/ENOENT/hanging drives", async () => {
    const start = Date.now();
    const valid = new Set(["c:\\", "d:\\", "e:\\"]);
    const fsOps: WorkspaceBrowserFsOps = {
      existsSync: () => false,
      statSync: () => {
        throw new Error("sync not expected");
      },
      readdirSync: () => [],
      accessSync: () => undefined,
      realpathSync: (p) => p,
      mkdirSync: () => undefined,
      statAsync: async (p) => {
        const lower = p.toLowerCase();
        if (lower === "z:\\") {
          return new Promise(() => {
            // Simulate hung network / empty removable drive
          });
        }
        if (lower === "f:\\") {
          const err = new Error("EACCES") as NodeJS.ErrnoException;
          err.code = "EACCES";
          throw err;
        }
        if (valid.has(lower)) {
          return { isDirectory: () => true };
        }
        const err = new Error("ENOENT") as NodeJS.ErrnoException;
        err.code = "ENOENT";
        throw err;
      },
    };

    const drives = await enumerateWindowsDrives({
      platform: "win32",
      fsOps,
      driveProbeTimeoutMs: 50,
    });
    const elapsed = Date.now() - start;

    expect(drives).toEqual([
      { letter: "C", path: "C:\\", label: "磁盘 (C:)" },
      { letter: "D", path: "D:\\", label: "磁盘 (D:)" },
      { letter: "E", path: "E:\\", label: "磁盘 (E:)" },
    ]);
    expect(elapsed).toBeLessThan(1000);
  });

  it("returns virtual drives root as parentPath at C:\\, hides Windows system dirs unless showHidden, and lists all drives in quickRoots", async () => {
    const mock = createMockWinFs([
      "C:\\",
      "C:\\Users",
      "C:\\Users\\Alice",
      "C:\\Users\\Alice\\.gamestudio",
      "C:\\Users\\Alice\\.gamestudio\\games",
      "C:\\$Recycle.Bin",
      "C:\\System Volume Information",
      "D:\\",
      "D:\\Projects",
      "D:\\Projects\\Demo",
      "E:\\",
      "E:\\Games",
    ]);
    const deps: WorkspaceBrowserDeps = {
      platform: "win32",
      homedir: () => "C:\\Users\\Alice",
      fsOps: mock.fsOps,
      probeWindowsDrives: async () => [
        { letter: "C", path: "C:\\", label: "磁盘 (C:)" },
        { letter: "D", path: "D:\\", label: "磁盘 (D:)" },
        { letter: "E", path: "E:\\", label: "磁盘 (E:)" },
      ],
    };

    const cRoot = await browseWorkspaceDirectoriesAsync(
      {
        dirPath: "C:\\",
        dataDir: "C:\\Users\\Alice\\.gamestudio",
        showHidden: false,
      },
      deps,
    );
    expect(cRoot.currentPath).toBe("C:\\");
    expect(cRoot.parentPath).toBe(WINDOWS_DRIVES_VIRTUAL_ROOT);
    expect(cRoot.isVirtualRoot).toBe(false);
    expect(cRoot.platform).toBe("win32");
    expect(cRoot.drives).toEqual([
      { letter: "C", path: "C:\\", label: "磁盘 (C:)" },
      { letter: "D", path: "D:\\", label: "磁盘 (D:)" },
      { letter: "E", path: "E:\\", label: "磁盘 (E:)" },
    ]);
    expect(cRoot.quickRoots.filter((r) => r.kind === "drive").map((r) => r.path)).toEqual([
      "C:\\",
      "D:\\",
      "E:\\",
    ]);
    expect(cRoot.entries.map((e) => e.name)).toEqual(["Users"]);

    const cRootHidden = await browseWorkspaceDirectoriesAsync(
      {
        dirPath: "C:\\",
        dataDir: "C:\\Users\\Alice\\.gamestudio",
        showHidden: true,
      },
      deps,
    );
    expect(cRootHidden.entries.map((e) => e.name)).toEqual(
      expect.arrayContaining(["$Recycle.Bin", "System Volume Information", "Users"]),
    );

    const virtualRoot = await browseWorkspaceDirectoriesAsync(
      {
        dirPath: WINDOWS_DRIVES_VIRTUAL_ROOT,
        dataDir: "C:\\Users\\Alice\\.gamestudio",
      },
      deps,
    );
    expect(virtualRoot.isVirtualRoot).toBe(true);
    expect(virtualRoot.currentPath).toBe(WINDOWS_DRIVES_VIRTUAL_ROOT);
    expect(virtualRoot.parentPath).toBeNull();
    expect(virtualRoot.entries.map((e) => ({ path: e.path, kind: e.kind }))).toEqual([
      { path: "C:\\", kind: "drive" },
      { path: "D:\\", kind: "drive" },
      { path: "E:\\", kind: "drive" },
    ]);
  });

  it("normalizes D:\\Projects, d:/Projects, bare D:, and extended prefixes across drives", async () => {
    const mock = createMockWinFs([
      "C:\\",
      "C:\\Users\\Alice",
      "C:\\Users\\Alice\\.gamestudio",
      "D:\\",
      "D:\\Projects",
      "D:\\Projects\\Demo",
      "E:\\",
      "E:\\Games",
    ]);
    const deps: WorkspaceBrowserDeps = {
      platform: "win32",
      homedir: () => "C:\\Users\\Alice",
      fsOps: mock.fsOps,
      preEnumeratedWindowsDrives: [
        { letter: "C", path: "C:\\", label: "磁盘 (C:)" },
        { letter: "D", path: "D:\\", label: "磁盘 (D:)" },
        { letter: "E", path: "E:\\", label: "磁盘 (E:)" },
      ],
    };

    expect(normalizeUserWorkspacePath("d:", "win32", "C:\\Users\\Alice")).toBe("D:\\");
    expect(normalizeUserWorkspacePath("d:/Projects", "win32", "C:\\Users\\Alice")).toBe(
      "D:\\Projects",
    );
    expect(normalizeUserWorkspacePath("\\\\?\\e:\\Games", "win32", "C:\\Users\\Alice")).toBe(
      "E:\\Games",
    );

    const bareD = browseWorkspaceDirectories(
      { dirPath: "D:", dataDir: "C:\\Users\\Alice\\.gamestudio" },
      deps,
    );
    expect(bareD.currentPath).toBe("D:\\");
    expect(bareD.parentPath).toBe(WINDOWS_DRIVES_VIRTUAL_ROOT);
    expect(bareD.entries.map((e) => e.path)).toEqual(["D:\\Projects"]);

    const mixedSlashD = browseWorkspaceDirectories(
      { dirPath: "d:/Projects", dataDir: "C:\\Users\\Alice\\.gamestudio" },
      deps,
    );
    expect(mixedSlashD.currentPath).toBe("D:\\Projects");
    expect(mixedSlashD.parentPath).toBe("D:\\");
    expect(mixedSlashD.entries.map((e) => e.path)).toEqual(["D:\\Projects\\Demo"]);
    expect(mixedSlashD.drives?.length).toBe(3);

    expect(resolveValidatedParentDir("d:/Projects", deps)).toBe("D:\\Projects");
    expect(resolveValidatedParentDir("D:", deps)).toBe("D:\\");
    expect(() => resolveValidatedParentDir(WINDOWS_DRIVES_VIRTUAL_ROOT, deps)).toThrow();
  });

  it("allows creating subdirectories directly on D:\\ and fixes trailing-separator containment checks", () => {
    const mock = createMockWinFs(["C:\\", "D:\\", "D:\\Games"]);
    const deps: WorkspaceBrowserDeps = {
      platform: "win32",
      homedir: () => "C:\\Users\\Alice",
      fsOps: mock.fsOps,
    };

    expect(isPathContained("D:\\", "D:\\MyGames", path.win32, true)).toBe(true);
    expect(isPathContained("D:\\", "C:\\MyGames", path.win32, true)).toBe(false);
    expect(isPathContained("D:\\Games", "D:\\Games2", path.win32, true)).toBe(false);
    expect(isPathContained("/", "/Volumes/FData", path.posix, false)).toBe(true);

    const created = createWorkspaceSubdirectory("D:\\", "MyGames", deps);
    expect(created).toEqual({ path: "D:\\MyGames", name: "MyGames" });
    expect(mock.createdDirs).toContain("D:\\MyGames");

    for (const badName of ["../escape", "..\\escape", "a/b", "a\\b", "D:foo"]) {
      expect(() => createWorkspaceSubdirectory("D:\\", badName, deps)).toThrow();
    }
    expect(() => createWorkspaceSubdirectory(WINDOWS_DRIVES_VIRTUAL_ROOT, "Games", deps)).toThrow();
  });

  it("preserves POSIX root behavior unchanged (parentPath is null at /)", () => {
    const tmp = createTempDir("gs-posix-keep-");
    const sub = path.join(tmp, "sub");
    fs.mkdirSync(sub, { recursive: true });
    const rootRes = browseWorkspaceDirectories(
      { dirPath: "/", dataDir: tmp },
      { platform: "darwin" },
    );
    expect(rootRes.currentPath).toBe("/");
    expect(rootRes.parentPath).toBeNull();
    expect(rootRes.isVirtualRoot).toBe(false);
    expect(rootRes.drives).toBeUndefined();
  });

  it("scaffolds starter web games even when root ends with a trailing separator", () => {
    const root = createTempDir("gs-sep-root-");
    const withSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
    const result = scaffoldStarterWebGame({
      gamesRoot: withSep,
      slug: "sep-safe-demo",
      name: "SepSafeDemo",
      idea: "test trailing separator containment",
      genre: "puzzle",
    });
    expect(fs.existsSync(result.indexPath)).toBe(true);
  });
});
