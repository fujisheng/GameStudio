import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  ALLOWED_NATIVE_APP_ORIGINS,
  resolveAllowedCorsOrigin,
} from "../src/http/middleware.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Electron privileged origin CORS allowlist", () => {
  it("allows gamestudio://localhost alongside tauri://localhost and capacitor://localhost", () => {
    expect(ALLOWED_NATIVE_APP_ORIGINS.has("gamestudio://localhost")).toBe(true);
    expect(ALLOWED_NATIVE_APP_ORIGINS.has("tauri://localhost")).toBe(true);
    expect(ALLOWED_NATIVE_APP_ORIGINS.has("capacitor://localhost")).toBe(true);
    expect(resolveAllowedCorsOrigin("gamestudio://localhost")).toBe(
      "gamestudio://localhost",
    );
    expect(resolveAllowedCorsOrigin("https://evil.example.com")).toBeNull();
  });

  it("emits Access-Control-Max-Age: 7200 on preflight requests from gamestudio://localhost", async () => {
    const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
      ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
      : os.tmpdir();
    const dataDir = fs.mkdtempSync(path.join(base, "gs-cors-maxage-"));
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "cors-secret-0123456789abcdef",
    });
    const server = await buildServer(config);
    await server.app.ready();
    try {
      const res = await server.app.inject({
        method: "OPTIONS",
        url: "/api/projects",
        headers: {
          origin: "gamestudio://localhost",
          "access-control-request-method": "GET",
          "access-control-request-headers": "authorization,x-gamestudio-client",
        },
      });
      expect(res.statusCode).toBe(204);
      expect(res.headers["access-control-allow-origin"]).toBe("gamestudio://localhost");
      expect(res.headers["access-control-max-age"]).toBe("7200");
    } finally {
      await server.close();
    }
  });
});
