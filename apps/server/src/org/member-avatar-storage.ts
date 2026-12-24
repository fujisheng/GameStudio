import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  DEFAULT_BOT_AVATAR_PRESET_ID,
  USER_AVATAR_MAX_BYTES,
  isValidBotAvatarPresetId,
  validateMemberAvatarConfig,
  type BotAvatarPresetId,
  type UserAvatarMimeType,
} from "@gamestudio/protocol";
import { sniffAvatarMimeType } from "../auth/auth-service.js";
import { ServiceError, parseJson, stringifyJson } from "../services/json-helpers.js";

const AVATAR_MIME_TO_EXT: Readonly<Record<UserAvatarMimeType, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
};

const INTERNAL_AVATAR_KEYS = ["customFile", "customMime"] as const;

export function sanitizeMemberAvatarForClient(
  avatar: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!avatar || typeof avatar !== "object") return {};
  const cleaned: Record<string, unknown> = { ...avatar };
  for (const key of INTERNAL_AVATAR_KEYS) {
    delete cleaned[key];
  }
  return cleaned;
}

const LEGACY_SEMANTIC_AVATAR_TONES = new Set([
  "accent",
  "neutral",
  "success",
  "warning",
  "danger",
  "info",
]);

export function sanitizeMemberAvatarPatch(
  avatar: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!avatar || typeof avatar !== "object") return {};
  const hasLegacySemanticTone =
    typeof avatar.tone === "string" &&
    LEGACY_SEMANTIC_AVATAR_TONES.has(avatar.tone) &&
    avatar.presetId === undefined &&
    avatar.avatarId === undefined;
  const validation = validateMemberAvatarConfig(
    hasLegacySemanticTone ? { ...avatar, tone: undefined } : avatar,
  );
  if (!validation.valid) {
    throw new ServiceError(
      validation.error ?? "Invalid member avatar",
      400,
      "INVALID_MEMBER_AVATAR",
    );
  }
  const cleaned: Record<string, unknown> = { ...avatar };
  if (hasLegacySemanticTone) {
    delete cleaned.tone;
  }
  delete cleaned.customFile;
  delete cleaned.customMime;
  delete cleaned.customUrl;
  delete cleaned.customUpdatedAt;
  if (typeof cleaned.presetId === "string" && cleaned.avatarId === undefined) {
    cleaned.avatarId = cleaned.presetId;
  } else if (typeof cleaned.avatarId === "string" && cleaned.presetId === undefined) {
    cleaned.presetId = cleaned.avatarId;
  }
  return cleaned;
}

export function pickDefaultBotAvatarPreset(
  behaviorProfile?: string | null,
  slugOrNameHint?: string | null,
): BotAvatarPresetId {
  const hint = `${behaviorProfile ?? ""} ${slugOrNameHint ?? ""}`.toLowerCase();
  if (hint.includes("coordinator") || hint.includes("director") || hint.includes("总控") || hint.includes("总管")) {
    return "bot-1";
  }
  if (hint.includes("design") || hint.includes("planner") || hint.includes("策划") || hint.includes("叙事") || hint.includes("narrative")) {
    return "bot-2";
  }
  if (hint.includes("art") || hint.includes("ui") || hint.includes("vfx") || hint.includes("美术") || hint.includes("视觉")) {
    return "bot-3";
  }
  if (hint.includes("dev") || hint.includes("eng") || hint.includes("code") || hint.includes("unity") || hint.includes("程序") || hint.includes("开发")) {
    return "bot-4";
  }
  if (hint.includes("qa") || hint.includes("review") || hint.includes("test") || hint.includes("audit") || hint.includes("测试") || hint.includes("审查")) {
    return "bot-5";
  }
  if (hint.includes("audio") || hint.includes("sound") || hint.includes("music") || hint.includes("音频") || hint.includes("音效")) {
    return "bot-6";
  }
  if (hint.includes("ops") || hint.includes("release") || hint.includes("infra") || hint.includes("publish") || hint.includes("发布") || hint.includes("运维")) {
    return "bot-7";
  }
  if (hint.includes("research") || hint.includes("market") || hint.includes("data") || hint.includes("调研") || hint.includes("分析")) {
    return "bot-8";
  }
  return DEFAULT_BOT_AVATAR_PRESET_ID;
}

export function ensureBotAvatarPreset(
  avatar: Record<string, unknown> | null | undefined,
  behaviorProfile?: string | null,
  slugOrNameHint?: string | null,
): Record<string, unknown> {
  const base = sanitizeMemberAvatarForClient(avatar);
  const existingPresetId = isValidBotAvatarPresetId(base.presetId)
    ? base.presetId
    : isValidBotAvatarPresetId(base.avatarId)
      ? base.avatarId
      : null;
  if (existingPresetId) {
    return {
      ...base,
      presetId: existingPresetId,
      avatarId: existingPresetId,
      icon: typeof base.icon === "string" ? base.icon : "bot",
    };
  }
  const fallback = pickDefaultBotAvatarPreset(behaviorProfile, slugOrNameHint);
  return {
    ...base,
    icon: typeof base.icon === "string" ? base.icon : "bot",
    presetId: fallback,
    avatarId: fallback,
  };
}

export function getMemberAvatarsDir(dataDir: string): string {
  return path.join(dataDir, "avatars");
}

function resolveMemberAvatarAbsPath(dataDir: string, fileName: string): string {
  const avatarsDir = path.resolve(getMemberAvatarsDir(dataDir));
  const safeName = path.basename(fileName);
  const abs = path.resolve(avatarsDir, safeName);
  if (!abs.startsWith(avatarsDir + path.sep)) {
    throw new ServiceError("Invalid avatar file path", 400, "INVALID_AVATAR_PATH");
  }
  return abs;
}

function removeFileQuietly(dataDir: string, fileName: unknown): void {
  if (typeof fileName !== "string" || !fileName.trim()) return;
  try {
    const abs = resolveMemberAvatarAbsPath(dataDir, fileName);
    if (fs.existsSync(abs)) {
      fs.unlinkSync(abs);
    }
  } catch {
    // ignore cleanup failure
  }
}

export function saveMemberCustomAvatar(
  db: Database.Database,
  dataDir: string,
  memberId: string,
  buffer: Buffer,
): Record<string, unknown> {
  const row = db
    .prepare("SELECT id, avatar_json FROM members WHERE id = ? LIMIT 1")
    .get(memberId) as { id: string; avatar_json: string | null } | undefined;
  if (!row) {
    throw new ServiceError(`Member '${memberId}' not found`, 404, "MEMBER_NOT_FOUND");
  }
  if (!buffer || buffer.length === 0) {
    throw new ServiceError("头像图片内容不能为空", 400, "EMPTY_AVATAR_FILE");
  }
  if (buffer.length > USER_AVATAR_MAX_BYTES) {
    throw new ServiceError("头像图片不能超过 2MB", 413, "AVATAR_TOO_LARGE");
  }
  const mimeType = sniffAvatarMimeType(buffer);
  if (!mimeType) {
    throw new ServiceError(
      "仅支持 PNG、JPEG 或 WEBP 格式的真实图片文件",
      400,
      "INVALID_AVATAR_FORMAT",
    );
  }

  const avatarsDir = getMemberAvatarsDir(dataDir);
  fs.mkdirSync(avatarsDir, { recursive: true });
  const ext = AVATAR_MIME_TO_EXT[mimeType];
  const safeKey = memberId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const targetFileName = `member-${safeKey}${ext}`;
  const targetAbsPath = resolveMemberAvatarAbsPath(dataDir, targetFileName);
  const tmpAbsPath = resolveMemberAvatarAbsPath(
    dataDir,
    `member-${safeKey}.${crypto.randomBytes(6).toString("hex")}.tmp`,
  );

  try {
    fs.writeFileSync(tmpAbsPath, buffer);
    fs.renameSync(tmpAbsPath, targetAbsPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpAbsPath)) fs.unlinkSync(tmpAbsPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }

  const currentAvatar = parseJson<Record<string, unknown>>(row.avatar_json ?? "{}", {});
  if (currentAvatar.customFile && currentAvatar.customFile !== targetFileName) {
    removeFileQuietly(dataDir, currentAvatar.customFile);
  }

  const now = Date.now();
  const nextAvatar: Record<string, unknown> = {
    ...currentAvatar,
    customFile: targetFileName,
    customMime: mimeType,
    customUpdatedAt: now,
    customUrl: `/api/org/members/${encodeURIComponent(memberId)}/avatar?v=${now}`,
  };
  db.prepare("UPDATE members SET avatar_json = ?, updated_at = ? WHERE id = ?").run(
    stringifyJson(nextAvatar),
    now,
    memberId,
  );
  return sanitizeMemberAvatarForClient(nextAvatar);
}

export function resetMemberCustomAvatar(
  db: Database.Database,
  dataDir: string,
  memberId: string,
): Record<string, unknown> {
  const row = db
    .prepare("SELECT id, avatar_json FROM members WHERE id = ? LIMIT 1")
    .get(memberId) as { id: string; avatar_json: string | null } | undefined;
  if (!row) {
    throw new ServiceError(`Member '${memberId}' not found`, 404, "MEMBER_NOT_FOUND");
  }
  const currentAvatar = parseJson<Record<string, unknown>>(row.avatar_json ?? "{}", {});
  removeFileQuietly(dataDir, currentAvatar.customFile);
  const nextAvatar = { ...currentAvatar };
  delete nextAvatar.customFile;
  delete nextAvatar.customMime;
  delete nextAvatar.customUpdatedAt;
  delete nextAvatar.customUrl;

  db.prepare("UPDATE members SET avatar_json = ?, updated_at = ? WHERE id = ?").run(
    stringifyJson(nextAvatar),
    Date.now(),
    memberId,
  );
  return sanitizeMemberAvatarForClient(nextAvatar);
}

export function getMemberAvatarFile(
  db: Database.Database,
  dataDir: string,
  memberId: string,
): { absPath: string; mimeType: string } | null {
  const row = db
    .prepare("SELECT avatar_json FROM members WHERE id = ? LIMIT 1")
    .get(memberId) as { avatar_json: string | null } | undefined;
  if (!row) return null;
  const avatar = parseJson<Record<string, unknown>>(row.avatar_json ?? "{}", {});
  const customFile = typeof avatar.customFile === "string" ? avatar.customFile : "";
  const customMime = typeof avatar.customMime === "string" ? avatar.customMime : "";
  if (!customFile || !customMime) return null;
  try {
    const absPath = resolveMemberAvatarAbsPath(dataDir, customFile);
    if (!fs.existsSync(absPath)) return null;
    return { absPath, mimeType: customMime };
  } catch {
    return null;
  }
}
