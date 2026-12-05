import crypto from "node:crypto";

const SCRYPT_PREFIX = "scrypt";
const KEY_LENGTH = 64;

/** 使用 scrypt + 随机盐生成不可逆口令哈希 */
export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(plain, salt, KEY_LENGTH).toString("hex");
  return `${SCRYPT_PREFIX}:${salt}:${derived}`;
}

/** 恒定时间校验明文口令与存储哈希 */
export function verifyPassword(plain: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== SCRYPT_PREFIX) {
    return false;
  }

  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (expectedBuf.length !== KEY_LENGTH) {
    return false;
  }

  const derivedBuf = crypto.scryptSync(plain, salt, KEY_LENGTH);
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}
