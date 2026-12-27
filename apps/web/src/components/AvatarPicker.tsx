import { Suspense, lazy, useRef, useState, type ChangeEvent } from "react";
import {
  ALLOWED_USER_AVATAR_MIME_TYPES,
  DEFAULT_V3_HUMAN_AVATAR_PRESET_ID,
  USER_AVATAR_MAX_BYTES,
  isValidUserAvatarPresetId,
  type AvatarToneId,
  type User,
  type UserAvatarPresetId,
  type V3AvatarPresetId,
} from "@gamestudio/protocol";
import { UserAvatar } from "./UserAvatar";
import { Button } from "./ui/Button";
import { ApiError, api } from "../lib/api";
import {
  getAvatarToneMeta,
  getV3AvatarPreset,
  resolveAvatarTone,
} from "../lib/v3/avatar-presets";

const LazyAvatarPickerModal = lazy(() =>
  import("./v3/avatar/AvatarPickerModal").then((mod) => ({
    default: mod.AvatarPickerModal,
  })),
);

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
  const [uploading, setUploading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activePreset = getV3AvatarPreset(user.avatarId, "human");
  const effectiveTone = resolveAvatarTone(activePreset, user.avatarTone);
  const activeToneMeta = getAvatarToneMeta(effectiveTone);
  const hasCustomAvatar = Boolean(user.avatarUrl);
  const isDefaultState =
    !hasCustomAvatar &&
    activePreset.id === DEFAULT_V3_HUMAN_AVATAR_PRESET_ID &&
    !user.avatarTone;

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

  const applyPresetAndTone = async (
    presetId: V3AvatarPresetId,
    tone: AvatarToneId,
    closeAfter = false,
  ) => {
    if (busy) return;
    if (!isValidUserAvatarPresetId(presetId)) {
      reportError("仅可为人类账号选择人类预设头像");
      return;
    }
    const safePresetId: UserAvatarPresetId = presetId;
    if (
      !hasCustomAvatar &&
      activePreset.id === safePresetId &&
      effectiveTone === tone
    ) {
      if (closeAfter) setModalOpen(false);
      return;
    }
    const previousUser = user;
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    onUserUpdated({
      ...user,
      avatarId: safePresetId,
      avatarTone: tone,
      avatarUrl: null,
    });
    try {
      const res = await api.updateMe({ avatarId: safePresetId, avatarTone: tone });
      onUserUpdated(res.user);
      reportSuccess("头像已更新");
      if (closeAfter) setModalOpen(false);
    } catch (err) {
      onUserUpdated(previousUser);
      reportError(err instanceof ApiError ? err.message : "切换头像失败");
    } finally {
      setBusy(false);
    }
  };

  const uploadCustomFile = async (file: File) => {
    if (busy) return;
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
    setUploading(true);
    try {
      const res = await api.uploadMyAvatar(file);
      onUserUpdated(res.user);
      reportSuccess("自定义头像已上传");
    } catch (err) {
      reportError(err instanceof ApiError ? err.message : "上传头像失败");
    } finally {
      setUploading(false);
      setBusy(false);
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void uploadCustomFile(file);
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
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            disabled={busy}
            aria-label="更换预设头像"
            title="点击选择预设与底色"
            onClick={() => setModalOpen(true)}
            className="shrink-0 rounded-full border-0 bg-transparent p-0 outline-none transition-opacity hover:opacity-85 focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <UserAvatar
              user={user}
              size={compact ? "lg" : "xl"}
              testId="avatar-picker-preview"
            />
          </button>
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">
              {hasCustomAvatar
                ? "自定义头像"
                : `预设 · ${activePreset.name}（${activeToneMeta.shortLabel}）`}
            </div>
            <div className="text-[11px] gs-text-muted">
              点击头像或「全部预设」切换 12 款预设与 6 种底色，支持 PNG / JPEG / WEBP（≤2MB）
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            data-testid="avatar-upload-input"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileChange}
            className="hidden"
          />
          <Button
            variant="ghost"
            size="md"
            leadingIcon="grid-overview"
            disabled={busy}
            testId="avatar-open-modal-button"
            onClick={() => setModalOpen(true)}
          >
            全部预设
          </Button>
          <Button
            variant="ghost"
            size="md"
            leadingIcon="plus"
            loading={uploading}
            disabled={busy}
            testId="avatar-upload-button"
            onClick={() => inputRef.current?.click()}
          >
            上传图片
          </Button>
          <Button
            variant="ghost"
            size="md"
            leadingIcon="retry"
            disabled={busy || isDefaultState}
            testId="avatar-reset-button"
            onClick={() => void handleReset()}
          >
            恢复默认
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          data-testid="avatar-picker-error"
          className="text-[11px] font-medium gs-status-text-danger"
        >
          {errorMsg}
        </div>
      )}
      {statusMsg && !errorMsg && (
        <div
          role="status"
          data-testid="avatar-picker-status"
          className="text-[11px] font-medium gs-status-text-success"
        >
          {statusMsg}
        </div>
      )}

      {modalOpen && (
        <Suspense fallback={null}>
          <LazyAvatarPickerModal
            open={modalOpen}
            subjectKind="human"
            subjectName={user.displayName || user.username}
            value={{
              presetId: activePreset.id,
              tone: effectiveTone,
              imageUrl: user.avatarUrl,
            }}
            restrictToSubjectKind
            busy={busy}
            error={errorMsg}
            status={statusMsg}
            onChange={(next) =>
              void applyPresetAndTone(next.presetId, next.tone, true)
            }
            onUpload={uploadCustomFile}
            onReset={() => void handleReset()}
            onClose={() => setModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
