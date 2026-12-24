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
import { StudioIcon } from "./icons";
import { UserAvatar } from "./UserAvatar";
import { ApiError, api } from "../lib/api";
import {
  AVATAR_TONE_META,
  V3_HUMAN_AVATAR_PRESETS,
  getAvatarToneMeta,
  getV3AvatarPreset,
  resolveAvatarTone,
} from "../lib/v3/avatar-presets";
import { PresetAvatar } from "./v3/avatar/PresetAvatar";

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
          <UserAvatar
            user={user}
            size={compact ? "lg" : "xl"}
            testId="avatar-picker-preview"
          />
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs font-semibold text-[var(--gs-text)]">
              {hasCustomAvatar
                ? "自定义头像"
                : `预设 · ${activePreset.name}（${activeToneMeta.shortLabel}）`}
            </div>
            <div className="text-[11px] gs-text-muted">
              支持 PNG / JPEG / WEBP（≤2MB），点击即刻生效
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
          <button
            type="button"
            data-testid="avatar-open-modal-button"
            disabled={busy}
            onClick={() => setModalOpen(true)}
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition disabled:opacity-50"
          >
            <span>全部预设</span>
          </button>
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
        data-testid="avatar-picker-tone-palette"
        className="flex flex-wrap items-center gap-1.5"
      >
        <span className="mr-1 text-[10.5px] text-[var(--gs-text-muted)]">
          底色
        </span>
        {AVATAR_TONE_META.map((tone) => {
          const isSelected = !hasCustomAvatar && effectiveTone === tone.id;
          return (
            <button
              key={tone.id}
              type="button"
              data-testid={`avatar-picker-tone-${tone.id}`}
              aria-pressed={isSelected}
              aria-label={`选择头像底色：${tone.label}`}
              title={tone.label}
              disabled={busy}
              onClick={() => void applyPresetAndTone(activePreset.id, tone.id)}
              style={{
                backgroundColor: `var(--gs-avatar-${tone.id}-bg, var(--gs-surface-elevated))`,
                borderColor: isSelected
                  ? `var(--gs-avatar-${tone.id}-mid, var(--gs-accent))`
                  : "var(--gs-border)",
              }}
              className="rounded-md border px-2 py-1 text-[10px] font-medium text-[var(--gs-text-secondary)] transition hover:text-[var(--gs-text)] disabled:opacity-50"
            >
              {tone.shortLabel}
            </button>
          );
        })}
      </div>

      <div
        data-testid="avatar-preset-grid"
        className={`grid gap-2 ${
          compact ? "grid-cols-4 sm:grid-cols-6" : "grid-cols-4 sm:grid-cols-6"
        }`}
      >
        {V3_HUMAN_AVATAR_PRESETS.map((preset) => {
          const isSelected =
            !hasCustomAvatar && activePreset.id === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`avatar-preset-${preset.id}`}
              aria-pressed={isSelected}
              aria-label={`选择默认头像：${preset.name}`}
              title={preset.name}
              disabled={busy}
              onClick={() =>
                void applyPresetAndTone(preset.id, preset.defaultTone)
              }
              className={`group flex flex-col items-center gap-1.5 rounded-xl p-2 transition disabled:opacity-60 ${
                isSelected
                  ? "bg-[var(--gs-surface-hover)] ring-2 ring-[var(--gs-accent)]"
                  : "ring-1 ring-inset ring-transparent hover:bg-[var(--gs-surface-hover)] hover:ring-[var(--gs-border)]"
              }`}
            >
              <PresetAvatar
                kind="human"
                presetId={preset.id}
                tone={isSelected ? effectiveTone : preset.defaultTone}
                size={compact ? 28 : 40}
                active={isSelected}
                alt={preset.name}
              />
              {!compact && (
                <span
                  className={`max-w-full truncate text-[10.5px] leading-none ${
                    isSelected
                      ? "font-semibold text-[var(--gs-text)]"
                      : "gs-text-muted group-hover:text-[var(--gs-text-secondary)]"
                  }`}
                >
                  {preset.name}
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
