import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { desktopInstanceLockPath } from "../src/paths.js";
import {
  acquireOrHandoffSingleInstance,
  decideExistingInstanceAction,
  notifyExistingInstanceAt,
} from "../src/single-instance.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const tempDirs: string[] = [];

function mkTempDir(): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const d = fs.mkdtempSync(path.join(TEMP_BASE, "gs-single-inst-"));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});

describe("single-instance lock & handoff", () => {
  it("decides FocusExistingAndExit vs ReplaceExisting based on semver and forceReplace", () => {
    expect(decideExistingInstanceAction("0.4.20", "0.4.20", false)).toBe(
      "FocusExistingAndExit",
    );
    expect(decideExistingInstanceAction("0.4.21", "0.4.20", false)).toBe(
      "FocusExistingAndExit",
    );
    expect(decideExistingInstanceAction("0.4.20", "0.4.21", false)).toBe(
      "ReplaceExisting",
    );
    expect(decideExistingInstanceAction("0.4.20", "0.4.20", true)).toBe(
      "ReplaceExisting",
    );
  });

  it("handles FOCUS, rejects bad tokens, handles QUIT_FOR_UPDATE, and cleans lock on release", async () => {
    const dataDir = mkTempDir();
    let focused = 0;
    let quitForUpdate = 0;

    const first = await acquireOrHandoffSingleInstance({
      dataDir,
      appVersion: "0.4.20",
      forceReplace: false,
      onFocus: () => {
        focused += 1;
      },
      onQuitForUpdate: () => {
        quitForUpdate += 1;
      },
    });
    expect(first.outcome).toBe("acquired");
    if (first.outcome !== "acquired") return;

    const lockPath = desktopInstanceLockPath(dataDir);
    expect(fs.existsSync(lockPath)).toBe(true);
    const lockData = JSON.parse(fs.readFileSync(lockPath, "utf8")) as {
      pid: number;
      port: number;
      token: string;
    };
    expect(lockData.pid).toBe(process.pid);

    // Wrong token must receive ERR
    const badResp = await new Promise<string>((resolve) => {
      const sock = net.createConnection({ host: "127.0.0.1", port: lockData.port });
      let buf = "";
      sock.on("connect", () => sock.write("FOCUS wrong-token\n"));
      sock.on("data", (d) => {
        buf += d.toString("utf8");
      });
      sock.on("end", () => resolve(buf.trim()));
    });
    expect(badResp).toBe("ERR");
    expect(focused).toBe(0);

    // Same version hands off & focuses existing
    const sameAction = await notifyExistingInstanceAt(dataDir, "0.4.20", false);
    expect(sameAction).toBe("FocusExistingAndExit");
    expect(focused).toBe(1);

    // Newer version sends QUIT_FOR_UPDATE
    const newerAction = await notifyExistingInstanceAt(dataDir, "0.4.21", false);
    expect(newerAction).toBe("ReplaceExisting");
    expect(quitForUpdate).toBe(1);

    await first.guard.release();
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it("does not throw when acquiring single-instance lock against an unwritable directory", async () => {
    if (process.platform === "win32") return;
    const lockedDir = mkTempDir();
    fs.chmodSync(lockedDir, 0o500);
    try {
      const res = await acquireOrHandoffSingleInstance({
        dataDir: path.join(lockedDir, "nested"),
        appVersion: "0.5.1",
        forceReplace: false,
        onFocus: () => {},
        onQuitForUpdate: () => {},
      });
      expect(res.outcome).toBe("acquired");
      if (res.outcome === "acquired") {
        await res.guard.release();
      }
    } finally {
      fs.chmodSync(lockedDir, 0o700);
    }
  });
});
