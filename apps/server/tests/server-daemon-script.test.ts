import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  LAUNCH_AGENT_LABEL,
  buildEnrichedPath,
  buildLaunchAgentPlist,
  resolveDaemonConfig,
  sanitizePathEntry,
} from "../../../scripts/server-daemon.mjs";

describe("scripts/server-daemon.mjs LaunchAgent generator (TDD)", () => {
  it("resolves canonical launchd config and builds a valid KeepAlive plist without secrets", () => {
    const config = resolveDaemonConfig(
      {
        PATH: "/opt/homebrew/bin:/usr/bin:/bin",
        TMPDIR: "/Volumes/FData/MacStorage/Temporary/gamestudio",
        STUDIO_DATA_DIR: "/Volumes/FData/MacStorage/GameStudioData",
        STUDIO_HOST: "0.0.0.0",
        STUDIO_PORT: "3900",
        STUDIO_ADMIN_PASSWORD: "super-secret-do-not-write",
      },
      {
        repoRoot: "/Volumes/FData/GameStudio",
        nodeBin: "/Users/tester/.nvm/versions/node/v24.22.2/bin/node",
        homeDir: "/Users/tester",
      },
    );

    expect(LAUNCH_AGENT_LABEL).toBe("com.gamestudio.server");
    expect(config.label).toBe("com.gamestudio.server");
    expect(config.entryPath).toBe(
      path.resolve("/Volumes/FData/GameStudio/apps/server/dist/index.js"),
    );
    expect(config.webDistDir).toBe(
      path.resolve("/Volumes/FData/GameStudio/apps/web/dist"),
    );
    expect(config.plistPath).toBe(
      "/Users/tester/Library/LaunchAgents/com.gamestudio.server.plist",
    );
    expect(config.logPath).toBe(
      "/Users/tester/Library/Logs/GameStudio/server-daemon.log",
    );

    const plist = buildLaunchAgentPlist(config);

    expect(plist).toContain("<key>Label</key>");
    expect(plist).toContain("<string>com.gamestudio.server</string>");
    expect(plist).toContain("<key>KeepAlive</key>\n  <true/>");
    expect(plist).toContain("<key>RunAtLoad</key>\n  <true/>");
    expect(plist).toContain("<key>ThrottleInterval</key>\n  <integer>3</integer>");
    expect(plist).toContain("<key>ExitTimeOut</key>\n  <integer>15</integer>");
    expect(plist).toContain(
      "<key>ProcessType</key>\n  <string>Interactive</string>",
    );
    expect(plist).toContain(
      "<string>/Users/tester/.nvm/versions/node/v24.22.2/bin/node</string>",
    );
    expect(plist).toContain(
      "<string>/Volumes/FData/GameStudio/apps/server/dist/index.js</string>",
    );
    expect(plist).toContain("<key>STUDIO_DATA_DIR</key>");
    expect(plist).toContain(
      "<string>/Volumes/FData/MacStorage/GameStudioData</string>",
    );
    expect(plist).toContain("<key>STUDIO_HOST</key>\n    <string>0.0.0.0</string>");
    expect(plist).toContain("<key>STUDIO_PORT</key>\n    <string>3900</string>");
    expect(plist).toContain("<key>STUDIO_SUPERVISED</key>\n    <string>1</string>");
    expect(plist).toContain("<key>STUDIO_WEB_DIST_DIR</key>");
    expect(plist).toContain(
      "<key>WorkingDirectory</key>\n  <string>/Users/tester</string>",
    );
    expect(plist).toContain(
      "<key>StandardOutPath</key>\n  <string>/Users/tester/Library/Logs/GameStudio/server-daemon.log</string>",
    );
    expect(plist).toContain(
      "<key>StandardErrorPath</key>\n  <string>/Users/tester/Library/Logs/GameStudio/server-daemon.log</string>",
    );

    // Enriched PATH must contain node bin dir, ~/.local/bin, and /opt/homebrew/bin
    expect(config.pathEnv).toContain(
      "/Users/tester/.nvm/versions/node/v24.22.2/bin",
    );
    expect(config.pathEnv).toContain("/Users/tester/.local/bin");
    expect(config.pathEnv).toContain("/opt/homebrew/bin");

    // Must never persist admin password in plist
    expect(plist).not.toContain("STUDIO_ADMIN_PASSWORD");
    expect(plist).not.toContain("super-secret-do-not-write");
  });

  it("falls back to <dataDir>/tmp without hardcoding any local username when TMPDIR is unset", () => {
    const config = resolveDaemonConfig(
      {
        PATH: "/opt/homebrew/bin:/usr/bin:/bin",
        STUDIO_DATA_DIR: "/custom/studio-data",
      },
      {
        repoRoot: "/custom/GameStudio",
        nodeBin: "/Users/tester/.nvm/versions/node/v24.22.2/bin/node",
        homeDir: "/Users/tester",
      },
    );

    expect(config.tmpDir).toBe(path.resolve("/custom/studio-data/tmp"));
  });

  it("strips both root-level and nested /Volumes/*/node_modules/.bin PATH entries", () => {
    expect(sanitizePathEntry("/Volumes/node_modules/.bin")).toBeNull();
    expect(sanitizePathEntry("/Volumes/FData/GameStudio/node_modules/.bin")).toBeNull();
    expect(sanitizePathEntry("/Volumes/node_modules/.bin/extra")).toBeNull();

    const enriched = buildEnrichedPath(
      "/Users/tester/.nvm/versions/node/v24.22.2/bin/node",
      "/Users/tester",
      "/Volumes/node_modules/.bin:/Volumes/FData/GameStudio/node_modules/.bin:/opt/homebrew/bin",
    );
    const parts = enriched.split(":");
    expect(parts).not.toContain("/Volumes/node_modules/.bin");
    expect(parts).not.toContain("/Volumes/FData/GameStudio/node_modules/.bin");
    expect(parts).toContain("/opt/homebrew/bin");
  });
});
