import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import type { ChromiumBrowserDescriptor } from "./importer-types.js";

const PBKDF2_SALT = "saltysalt";
const PBKDF2_ITERATIONS_MAC = 1003;
const MAC_AES128_IV = Buffer.alloc(16, 0x20); // 16 ASCII spaces

function runExecFileAsync(
  cmd: string,
  args: string[],
  opts: { timeout: number; signal?: AbortSignal; windowsHide?: boolean },
): Promise<string | null> {
  return new Promise((resolve) => {
    if (opts.signal?.aborted) {
      resolve(null);
      return;
    }
    execFile(
      cmd,
      args,
      {
        encoding: "utf8",
        timeout: opts.timeout,
        signal: opts.signal,
        windowsHide: opts.windowsHide,
      },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        const trimmed = String(stdout ?? "").trim();
        resolve(trimmed || null);
      },
    );
  });
}

export async function defaultReadMacKeychainPasswordAsync(
  desc: ChromiumBrowserDescriptor,
  signal?: AbortSignal,
): Promise<string | null> {
  if (process.platform !== "darwin") return null;
  const primary = await runExecFileAsync(
    "security",
    ["find-generic-password", "-w", "-s", desc.keychainService, "-a", desc.keychainAccount],
    { timeout: 60_000, signal },
  );
  if (primary) return primary;
  if (signal?.aborted) return null;
  return runExecFileAsync(
    "security",
    ["find-generic-password", "-w", "-s", desc.keychainService],
    { timeout: 60_000, signal },
  );
}

export async function defaultWindowsDpapiUnwrapAsync(
  encryptedKey: Buffer,
  signal?: AbortSignal,
): Promise<Buffer | null> {
  if (process.platform !== "win32") return null;
  const b64 = encryptedKey.toString("base64");
  const ps = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String('${b64}'); $u=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'); [Convert]::ToBase64String($u)`;
  const out = await runExecFileAsync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps],
    { timeout: 20_000, signal, windowsHide: true },
  );
  return out ? Buffer.from(out, "base64") : null;
}

export async function readWindowsMasterKeyAsync(
  localStatePath: string,
  dpapiUnwrap: (buf: Buffer) => Buffer | null | Promise<Buffer | null>,
): Promise<Buffer | null> {
  try {
    const rawJson = await fs.promises.readFile(localStatePath, "utf8");
    const localState = JSON.parse(rawJson) as {
      os_crypt?: { encrypted_key?: string };
    };
    const b64 = localState.os_crypt?.encrypted_key;
    if (!b64) return null;
    const raw = Buffer.from(b64, "base64");
    if (raw.length <= 5 || raw.subarray(0, 5).toString("ascii") !== "DPAPI") {
      return null;
    }
    return await dpapiUnwrap(raw.subarray(5));
  } catch {
    return null;
  }
}

export function defaultReadMacKeychainPassword(
  desc: ChromiumBrowserDescriptor,
): string | null {
  if (process.platform !== "darwin") return null;
  try {
    const out = execFileSync(
      "security",
      [
        "find-generic-password",
        "-w",
        "-s",
        desc.keychainService,
        "-a",
        desc.keychainAccount,
      ],
      { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
    return out || null;
  } catch {
    return null;
  }
}

export function defaultWindowsDpapiUnwrap(encryptedKey: Buffer): Buffer | null {
  if (process.platform !== "win32") return null;
  try {
    const b64 = encryptedKey.toString("base64");
    const ps = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String('${b64}'); $u=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'); [Convert]::ToBase64String($u)`;
    const out = execFileSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps],
      {
        encoding: "utf8",
        timeout: 15_000,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    ).trim();
    return out ? Buffer.from(out, "base64") : null;
  } catch {
    return null;
  }
}

export function readWindowsMasterKey(
  localStatePath: string,
  dpapiUnwrap: (buf: Buffer) => Buffer | null,
): Buffer | null {
  if (!fs.existsSync(localStatePath)) return null;
  try {
    const localState = JSON.parse(fs.readFileSync(localStatePath, "utf8")) as {
      os_crypt?: { encrypted_key?: string };
    };
    const b64 = localState.os_crypt?.encrypted_key;
    if (!b64) return null;
    const raw = Buffer.from(b64, "base64");
    // Strip leading "DPAPI" 5-byte prefix.
    if (raw.length <= 5 || raw.subarray(0, 5).toString("ascii") !== "DPAPI") {
      return null;
    }
    return dpapiUnwrap(raw.subarray(5));
  } catch {
    return null;
  }
}

export function deriveMacV10Key(safeStoragePassword: string): Buffer {
  return crypto.pbkdf2Sync(
    safeStoragePassword,
    PBKDF2_SALT,
    PBKDF2_ITERATIONS_MAC,
    16,
    "sha1",
  );
}

export type DecryptSecretResult =
  | { ok: true; value: string; strippedHostHash: boolean }
  | { ok: false; reason: "v20_blocked" | "missing_key" | "decrypt_failed" };

/**
 * 解密 Chromium 系 `encrypted_value`：
 * - macOS `v10`: PBKDF2-HMAC-SHA1('saltysalt', 1003, 16) + AES-128-CBC (16 spaces IV)
 * - Chrome 130+ Cookie 明文前若含 32 字节 `SHA256(host_key)` 校验前缀，自动剥离
 * - Windows `v10`: AES-256-GCM (`nonce=3..15`, `ct=15..-16`, `tag=-16..`)
 * - `v20` (App-Bound Encryption): 明确返回 `v20_blocked`
 */
export function decryptChromiumSecret(
  rawBuf: Uint8Array | Buffer | null | undefined,
  opts: {
    platform: NodeJS.Platform;
    kind: "cookie" | "password";
    hostKey?: string;
    macKey?: Buffer | null;
    windowsMasterKey?: Buffer | null;
  },
): DecryptSecretResult {
  if (!rawBuf || rawBuf.length === 0) {
    return { ok: true, value: "", strippedHostHash: false };
  }
  const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf);
  if (buf.length < 3) {
    return { ok: true, value: buf.toString("utf8"), strippedHostHash: false };
  }
  const prefix = buf.subarray(0, 3).toString("ascii");
  if (prefix === "v20") {
    return { ok: false, reason: "v20_blocked" };
  }
  if (prefix !== "v10" && prefix !== "v11") {
    return { ok: true, value: buf.toString("utf8"), strippedHostHash: false };
  }

  try {
    let plain: Buffer;
    if (opts.platform === "win32" || opts.windowsMasterKey) {
      const masterKey = opts.windowsMasterKey;
      if (!masterKey || masterKey.length !== 32) {
        return { ok: false, reason: "missing_key" };
      }
      if (buf.length < 3 + 12 + 16) {
        return { ok: false, reason: "decrypt_failed" };
      }
      const nonce = buf.subarray(3, 15);
      const authTag = buf.subarray(buf.length - 16);
      const ciphertext = buf.subarray(15, buf.length - 16);
      const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey, nonce);
      decipher.setAuthTag(authTag);
      plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } else {
      const macKey = opts.macKey;
      if (!macKey || macKey.length !== 16) {
        return { ok: false, reason: "missing_key" };
      }
      const ciphertext = buf.subarray(3);
      const decipher = crypto.createDecipheriv("aes-128-cbc", macKey, MAC_AES128_IV);
      plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    }

    let strippedHostHash = false;
    if (opts.kind === "cookie" && opts.hostKey && plain.length >= 32) {
      const expectedHash = crypto.createHash("sha256").update(opts.hostKey, "utf8").digest();
      const lowerHost = opts.hostKey.toLowerCase();
      const expectedLowerHash =
        lowerHost !== opts.hostKey
          ? crypto.createHash("sha256").update(lowerHost, "utf8").digest()
          : null;
      if (
        plain.subarray(0, 32).equals(expectedHash) ||
        (expectedLowerHash !== null && plain.subarray(0, 32).equals(expectedLowerHash))
      ) {
        plain = plain.subarray(32);
        strippedHostHash = true;
      }
    }
    const value = plain.toString("utf8");
    return { ok: true, value, strippedHostHash };
  } catch {
    return { ok: false, reason: "decrypt_failed" };
  }
}
