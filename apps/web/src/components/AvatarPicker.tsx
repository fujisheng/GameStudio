import { useRef, useState, type ChangeEvent } from "react";
import {
  ALLOWED_USER_AVATAR_MIME_TYPES,
  DEFAULT_USER_AVATAR_PRESET_ID,
  USER_AVATAR_MAX_BYTES,
  resolveEffectiveAvatarId,
  type User,
  type UserAvatarPresetId,
} from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import { UserAvatar } from "./UserAvatar";
import { ApiError, api } from "../lib/api";
import {
  getUserAvatarPreset,
  USER_AVATAR_PRESETS,
} from "../lib/user-avatars";

export interface AvatarPickerProps {
  user: User;
  onUserUpdated: (user: User) => void;
  compact?: boolean;
  onNotice?: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function AvatarPicker({
  user,
  onUserUpdated,
  compact = false,
  onNotice,
  onError,
}: AvatarPickerProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const effectivePresetId = resolveEffectiveAvatarId(user.avatarId);
  const activePreset = getUserAvatarPreset(effectivePresetId);
  const hasCustomAvatar = Boolean(user.avatarUrl);
  const isDefaultState =
    !hasCustomAvatar && effectivePresetId === DEFAULT_USER_AVATAR_PRESET_ID;

  const reportError = (msg: string) => {
    setStatusMsg(null);
    setErrorMsg(msg);
    onError?.(msg);
  };

  const reportSuccess = (msg: string) => {
    setErrorMsg(null);
    setStatusMsg(msg);
    onNotice?.(msg);
  };

  const handleSelectPreset = async (presetId: UserAvatarPresetId) => {
    if (busy) return;
    if (!hasCustomAvatar && effectivePresetId === presetId) {
      return;
    }
    const previousUser = user;
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    onUserUpdated({
      ...user,
      avatarId: presetId,
      avatarUrl: null,
    });
    try {
      const res = await api.updateMe({ avatarId: presetId });
      onUserUpdated(res.user);
      reportSuccess("头像已更新");
    } catch (err) {
      onUserUpdated(previousUser);
      reportError(err instanceof ApiError ? err.message : "切换头像失败");
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy) return;

    if (
      !(ALLOWED_USER_AVATAR_MIME_TYPES as readonly string[]).includes(file.type)
    ) {
      reportError("仅支持 PNG、JPEG 或 WEBP 格式图片");
      return;
    }
    if (file.size > USER_AVATAR_MAX_BYTES) {
      reportError("头像图片不能超过 2MB");
      return;
    }

    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const res = await api.uploadMyAvatar(file);
      onUserUpdated(res.user);
      reportSuccess("自定义头像已上传");
    } catch (err) {
      reportError(err instanceof ApiError ? err.message : "上传头像失败");
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (busy || isDefaultState) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const res = await api.resetMyAvatar();
      onUserUpdated(res.user);
      reportSuccess("已恢复默认头像");
    } catch (err) {
      reportError(err instanceof ApiError ? err.message : "重置头像失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="avatar-picker" className="space-y-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <UserAvatar
            user={user}
            size={compact ? "lg" : "xl"}
            testId="avatar-picker-preview"
          />
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs font-semibold text-[var(--gs-text)]">
              {hasCustomAvatar ? "自定义头像" : `预设 · ${activePreset.label}`}
            </div>
            <div className="text-[11px] gs-text-muted">
              支持 PNG / JPEG / WEBP（≤2MB），点击即刻生效
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={inputRef}
            type="file"
            data-testid="avatar-upload-input"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
          <button
            type="button"
            data-testid="avatar-upload-button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition disabled:opacity-50"
          >
            {busy ? (
              <StudioIcon name="loader" size="xs" spin />
            ) : (
              <StudioIcon name="plus" size="xs" />
            )}
            <span>上传图片</span>
          </button>
          <button
            type="button"
            data-testid="avatar-reset-button"
            disabled={busy || isDefaultState}
            onClick={() => void handleReset()}
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition disabled:opacity-45"
          >
            <StudioIcon name="retry" size="xs" />
            <span>恢复默认</span>
          </button>
        </div>
      </div>

      <div
        data-testid="avatar-preset-grid"
        className={`grid gap-2 ${
          compact ? "grid-cols-4" : "grid-cols-4 sm:grid-cols-8"
        }`}
      >
        {USER_AVATAR_PRESETS.map((preset) => {
          const isSelected =
            !hasCustomAvatar && effectivePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`avatar-preset-${preset.id}`}
              aria-pressed={isSelected}
              aria-label={`选择默认头像：${preset.label}`}
              title={preset.label}
              disabled={busy}
              onClick={() => void handleSelectPreset(preset.id)}
              className={`group flex flex-col items-center gap-1.5 rounded-xl p-2 transition disabled:opacity-60 ${
                isSelected
                  ? "bg-[var(--gs-surface-hover)] ring-2 ring-[var(--gs-accent)]"
                  : "hover:bg-[var(--gs-surface-hover)] ring-1 ring-inset ring-transparent hover:ring-[var(--gs-border)]"
              }`}
            >
              <UserAvatar
                avatarId={preset.id}
                displayName={preset.label}
                size={compact ? "md" : "lg"}
              />
              {!compact && (
                <span
                  className={`text-[10.5px] leading-none truncate max-w-full ${
                    isSelected
                      ? "font-semibold text-[var(--gs-text)]"
                      : "gs-text-muted group-hover:text-[var(--gs-text-secondary)]"
                  }`}
                >
                  {preset.label}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div
          role="alert"
          data-testid="avatar-picker-error"
          className="text-[11px] gs-status-text-danger font-medium"
        >
          {errorMsg}
        </div>
      )}
      {statusMsg && !errorMsg && (
        <div
          role="status"
          data-testid="avatar-picker-status"
          className="text-[11px] gs-status-text-success font-medium"
        >
          {statusMsg}
        </div>
      )}
    </div>
  );
}
