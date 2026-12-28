import { useCallback, useState } from "react";
import {
  ALLOWED_USER_AVATAR_MIME_TYPES,
  USER_AVATAR_MAX_BYTES,
  isValidUserAvatarPresetId,
  type AvatarToneId,
  type User,
  type UserAvatarPresetId,
  type V3AvatarPresetId,
} from "@gamestudio/protocol";
import { ApiError, api } from "../api";

export interface UpdateCurrentUserProfileInput {
  username?: string;
  displayName: string;
  roleTitle?: string | null;
  showUsername?: boolean;
}

export interface ApplyCurrentUserAvatarInput {
  presetId: V3AvatarPresetId;
  tone: AvatarToneId;
}

export interface UseCurrentUserAvatarActionsOptions {
  onUserUpdated?: (user: User) => void;
  onRefreshAll?: () => Promise<unknown> | unknown;
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
}

export interface UseCurrentUserAvatarActionsResult {
  savingProfile: boolean;
  savingAvatar: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  clearFeedback: () => void;
  updateProfile: (input: UpdateCurrentUserProfileInput) => Promise<User | null>;
  applyAvatarPreset: (input: ApplyCurrentUserAvatarInput) => Promise<boolean>;
  uploadAvatar: (file: File) => Promise<boolean>;
  resetAvatar: () => Promise<boolean>;
}

/**
 * 桌面设置中心与移动端设置首页共享的当前用户资料/头像操作 Hook。
 * 统一校验 36 款风格 A 预设头像 ID（via `isValidUserAvatarPresetId`）、
 * 自定义图片 MIME/体积限制以及资料保存/重置错误反馈。
 */
export function useCurrentUserAvatarActions({
  onUserUpdated,
  onRefreshAll,
  onNotice,
  onError,
}: UseCurrentUserAvatarActionsOptions = {}): UseCurrentUserAvatarActionsResult {
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reportError = useCallback(
    (msg: string) => {
      setNotice(null);
      setError(msg);
      onError?.(msg);
    },
    [onError],
  );

  const reportNotice = useCallback(
    (msg: string) => {
      setError(null);
      setNotice(msg);
      onNotice?.(msg);
    },
    [onNotice],
  );

  const clearFeedback = useCallback(() => {
    setError(null);
    setNotice(null);
  }, []);

  const updateProfile = useCallback(
    async ({
      username,
      displayName,
      roleTitle,
      showUsername = false,
    }: UpdateCurrentUserProfileInput): Promise<User | null> => {
      const nextName = displayName.trim();
      if (!nextName) {
        reportError("显示名称不能为空");
        return null;
      }
      const nextUsername = (username ?? "").trim();
      if (showUsername && !nextUsername) {
        reportError("登录用户名不能为空");
        return null;
      }

      setSavingProfile(true);
      setError(null);
      setNotice(null);
      try {
        const res = await api.updateMe({
          ...(showUsername ? { username: nextUsername } : {}),
          displayName: nextName,
          roleTitle: (roleTitle ?? "").trim() || null,
        });
        if (res?.user) {
          onUserUpdated?.(res.user);
        }
        await onRefreshAll?.();
        reportNotice("个人资料已更新");
        return res.user;
      } catch (err) {
        reportError(err instanceof ApiError ? err.message : "保存个人资料失败");
        return null;
      } finally {
        setSavingProfile(false);
      }
    },
    [onRefreshAll, onUserUpdated, reportError, reportNotice],
  );

  const applyAvatarPreset = useCallback(
    async ({ presetId, tone }: ApplyCurrentUserAvatarInput): Promise<boolean> => {
      if (!isValidUserAvatarPresetId(presetId)) {
        reportError("无效的头像预设");
        return false;
      }
      setSavingAvatar(true);
      setError(null);
      setNotice(null);
      try {
        if (typeof api.updateMe === "function") {
          const res = await api.updateMe({
            avatarId: presetId as UserAvatarPresetId,
            avatarTone: tone,
          });
          if (res?.user) {
            onUserUpdated?.(res.user);
          }
        }
        await onRefreshAll?.();
        reportNotice("头像已更新");
        return true;
      } catch (err) {
        reportError(err instanceof Error ? err.message : "保存头像失败");
        return false;
      } finally {
        setSavingAvatar(false);
      }
    },
    [onRefreshAll, onUserUpdated, reportError, reportNotice],
  );

  const uploadAvatar = useCallback(
    async (file: File): Promise<boolean> => {
      if (
        file.type &&
        !(ALLOWED_USER_AVATAR_MIME_TYPES as readonly string[]).includes(file.type)
      ) {
        reportError("仅支持 PNG、JPEG 或 WEBP 格式图片");
        return false;
      }
      if (file.size > USER_AVATAR_MAX_BYTES) {
        reportError("头像图片不能超过 2MB");
        return false;
      }
      setSavingAvatar(true);
      setError(null);
      setNotice(null);
      try {
        if (typeof api.uploadMyAvatar === "function") {
          const res = await api.uploadMyAvatar(file);
          if (res?.user) {
            onUserUpdated?.(res.user);
          }
        }
        await onRefreshAll?.();
        reportNotice("自定义头像已上传");
        return true;
      } catch (err) {
        reportError(err instanceof Error ? err.message : "上传头像失败");
        return false;
      } finally {
        setSavingAvatar(false);
      }
    },
    [onRefreshAll, onUserUpdated, reportError, reportNotice],
  );

  const resetAvatar = useCallback(async (): Promise<boolean> => {
    setSavingAvatar(true);
    setError(null);
    setNotice(null);
    try {
      if (typeof api.resetMyAvatar === "function") {
        const res = await api.resetMyAvatar();
        if (res?.user) {
          onUserUpdated?.(res.user);
        }
      }
      await onRefreshAll?.();
      reportNotice("已恢复默认头像");
      return true;
    } catch (err) {
      reportError(err instanceof Error ? err.message : "重置头像失败");
      return false;
    } finally {
      setSavingAvatar(false);
    }
  }, [onRefreshAll, onUserUpdated, reportError, reportNotice]);

  return {
    savingProfile,
    savingAvatar,
    busy: savingProfile || savingAvatar,
    error,
    notice,
    clearFeedback,
    updateProfile,
    applyAvatarPreset,
    uploadAvatar,
    resetAvatar,
  };
}
