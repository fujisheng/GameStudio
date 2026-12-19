import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { AuthService } from "../src/auth/auth-service.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { WsHub, type WsHubOptions } from "../src/realtime/ws-hub.js";

describe("AuthService schema caching and WsHub broadcast filtering", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  function setupAuth() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-auth-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    runMigrations(db);
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dir,
      STUDIO_ADMIN_PASSWORD: "test-password-123",
    });
    const authService = new AuthService(db, config);
    const adminId = authService.ensureDefaultAdmin();
    return { db, authService, adminId };
  }

  it("caches PRAGMA table_info(users) after upgrade check while reflecting immediate SQL user deactivation", () => {
    const { db, authService, adminId } = setupAuth();
    try {
      const prepareSpy = vi.spyOn(db, "prepare");
      for (let i = 0; i < 20; i += 1) {
        expect(authService.canUserAccessProject(adminId, "proj-alpha")).toBe(true);
      }
      const pragmaCalls = prepareSpy.mock.calls.filter(([sql]) =>
        String(sql).includes("PRAGMA table_info(users)"),
      );
      expect(pragmaCalls.length).toBeLessThanOrEqual(1);

      // Direct SQL mutation must still take effect immediately (no stale user/permission cache)
      db.prepare("UPDATE users SET is_active = 0 WHERE id = ?").run(adminId);
      expect(authService.canUserAccessProject(adminId, "proj-alpha")).toBe(false);
    } finally {
      db.close();
    }
  });

  it("skips auth checks for unsubscribed sockets, deduplicates per userId, and avoids JSON.stringify when 0 recipients match", () => {
    const { db, authService, adminId } = setupAuth();
    try {
      const hub = new WsHub({ authService } as unknown as WsHubOptions);
      const clientSockets = (
        hub as unknown as {
          clientSockets: Map<
            WebSocket,
            { userId: string; subscribedProjectId: string | null }
          >;
        }
      ).clientSockets;

      const sentPayloads: string[][] = [];
      const makeSocket = (userId: string, subscribedProjectId: string | null) => {
        const sent: string[] = [];
        sentPayloads.push(sent);
        const fakeWs = {
          readyState: WebSocket.OPEN,
          send: vi.fn((data: string) => {
            sent.push(data);
          }),
        } as unknown as WebSocket;
        clientSockets.set(fakeWs, { userId, subscribedProjectId });
        return sent;
      };

      const sentB1 = makeSocket(adminId, "proj-b");
      const sentB2 = makeSocket(adminId, "proj-b");
      const sentA1 = makeSocket(adminId, "proj-a");
      const sentA2 = makeSocket(adminId, "proj-a");
      const sentAll = makeSocket(adminId, null);

      const accessSpy = vi.spyOn(authService, "canUserAccessProject");
      const stringifySpy = vi.spyOn(JSON, "stringify");

      // 1. Broadcast to proj-a: 3 matching sockets share 1 userId -> only 1 auth check
      hub.broadcastToWeb("proj-a", {
        type: "dispatch.updated",
        projectId: "proj-a",
        ts: 123,
      } as never);

      expect(accessSpy).toHaveBeenCalledTimes(1);
      expect(sentB1).toHaveLength(0);
      expect(sentB2).toHaveLength(0);
      expect(sentA1).toHaveLength(1);
      expect(sentA2).toHaveLength(1);
      expect(sentAll).toHaveLength(1);

      // 2. Remove wildcard socket and broadcast to proj-c (0 matching sockets) -> 0 auth checks & 0 JSON.stringify
      clientSockets.clear();
      makeSocket(adminId, "proj-b");
      accessSpy.mockClear();
      stringifySpy.mockClear();

      hub.broadcastToWeb("proj-c", {
        type: "dispatch.updated",
        projectId: "proj-c",
        ts: 456,
      } as never);

      expect(accessSpy).toHaveBeenCalledTimes(0);
      expect(stringifySpy).toHaveBeenCalledTimes(0);
    } finally {
      db.close();
    }
  });
});
